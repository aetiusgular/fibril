import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  request: vi.fn(),
  resolveBinary: vi.fn(),
  spawnChild: vi.fn(),
  killChild: vi.fn(),
  writeChild: vi.fn(),
  insideOnDisk: vi.fn((_paths: string[]) => true),
  frames: [] as Array<(record: Record<string, unknown>) => void>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (name: string, args?: { paths?: string[] }) => {
    if (name === "pi_ask_first_path") return "/data/pi/ask-first.ts";
    if (name === "approval_paths_within") return mocks.insideOnDisk(args?.paths ?? []);
    throw new Error(name);
  }),
}));

vi.mock("../../core/child", () => ({
  killChild: mocks.killChild,
  resolveOmpBinary: vi.fn(),
  resolvePiBinary: mocks.resolveBinary,
  spawnChild: mocks.spawnChild,
  unwatchChild: vi.fn(),
  watchChild: vi.fn(),
  writeChild: mocks.writeChild,
}));

vi.mock("./piClient", () => ({
  PiRpc: class {
    constructor(
      _sessionId: string,
      onFrame: (record: Record<string, unknown>) => void,
    ) {
      mocks.frames.push(onFrame);
    }

    request = mocks.request;
    close = mocks.close;
    cancelRequest = vi.fn();
    pushLine = vi.fn();
  },
}));

import { bindPiSession, cancelPiTurn, compactPiContext, respondPiApproval, sendPiTurn, steerPiTurn, stopPiSession, withdrawPiSteer, hurryPiSteer } from "./pi";
import { piAdapter } from "./piAdapter";
import type { HarnessEvent } from "../../core/types";
import { toolExecutionEndFromEvent } from "./piProtocol";
import { applyHarnessEvent } from "../../core/apply";
import { newSession } from "../../../../features/sessions/model/session";
import { toolCallLabel, toolCategory } from "../../../../features/sessions/model/transcriptActivity";

describe("Pi live session", () => {
  beforeEach(() => {
    mocks.close.mockReset();
    mocks.request.mockReset();
    mocks.resolveBinary.mockReset();
    mocks.spawnChild.mockReset();
    mocks.killChild.mockReset();
    mocks.frames.length = 0;
    mocks.resolveBinary.mockResolvedValue({ path: "/fake/pi" });
    mocks.spawnChild.mockResolvedValue(undefined);
    mocks.killChild.mockResolvedValue(undefined);
    mocks.request.mockImplementation(
      async (command: Record<string, unknown>) => {
        if (command.type === "get_state") {
          return {
            data: {
              sessionId: "pi_session",
              model: { contextWindow: 200_000 },
            },
          };
        }
        if (command.type === "compact") {
          return { data: { estimatedTokensAfter: 32_000 } };
        }
        return { data: {} };
      },
    );
  });

  describe("asking before a tool changes something", () => {
    const start = async (
      id: string,
      runtimeMode: "supervised" | "auto-accept-edits" | "auto" | "full-access",
      toolAccess?: { always?: string[]; never?: string[] },
      intent?: "plan",
    ) => {
      const events: HarnessEvent[] = [];
      mocks.writeChild.mockReset();
      mocks.writeChild.mockResolvedValue(undefined);
      await compactPiContext({
        sessionId: id, cwd: "/repo", model: "pi:default", runtimeMode, toolAccess, intent,
        onEvent: (event) => events.push(event),
      } as Parameters<typeof compactPiContext>[0]);
      const ask = (tool: string, input: Record<string, unknown>) =>
        mocks.frames[mocks.frames.length - 1]!({
          type: "extension_ui_request", id: "ui-1", method: "confirm", title: "fibril:tool-call",
          message: JSON.stringify({ tool, callId: "call_1", input }),
        });
      const replies = () => mocks.writeChild.mock.calls.map((call) => JSON.parse(call[1] as string));
      return { events, ask, replies };
    };

    it("starts Pi with the extension that asks, whatever the mode", async () => {
      for (const mode of ["supervised", "full-access"] as const) {
        await start(`pi-args-${mode}`, mode);
        const args = mocks.spawnChild.mock.calls[mocks.spawnChild.mock.calls.length - 1]![2] as string[];
        expect(args.join(" ")).toContain("--extension /data/pi/ask-first.ts");
        await stopPiSession(`pi-args-${mode}`);
      }
    });

    it("shows the command and waits; Pi hears nothing until someone answers", async () => {
      const { events, ask, replies } = await start("pi-ask", "supervised");
      ask("bash", { command: "git push origin main" });
      await vi.waitFor(() => expect(events.some((event) => event.type === "approval.requested")).toBe(true));
      const asked = events.find((event) => event.type === "approval.requested");
      expect(asked).toMatchObject({ title: "git push origin main", kind: "execute", callId: "call_1", tool: { key: "bash" } });
      expect(replies()).toEqual([]);
      respondPiApproval("pi-ask", (asked as { requestId: number }).requestId, "deny");
      await vi.waitFor(() => expect(replies()).toEqual([{ type: "extension_ui_response", id: "ui-1", cancelled: true }]));
      await stopPiSession("pi-ask");
    });

    it("shows a step through pi-mcp-adapter as the step it is", async () => {
      const { events } = await start("pi-adapter", "supervised");
      const send = mocks.frames[mocks.frames.length - 1]!;
      const input = { tool: "fibril_computer_use_launch_app", args: '{"bundle_id":"com.apple.calculator"}' };
      send({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", id: "call_7", toolName: "mcp", contentIndex: 0 } });
      send({ type: "message_update", assistantMessageEvent: { type: "toolcall_delta", contentIndex: 0, delta: JSON.stringify(input) } });
      send({ type: "tool_execution_start", toolCallId: "call_7", toolName: "mcp", args: input });
      send({ type: "tool_execution_end", toolCallId: "call_7", toolName: "mcp", result: { content: [] } });
      const steps = events.filter((event) => event.type === "tool.updated");
      expect(steps[0]).toMatchObject({ callId: "call_7", title: "Opened Calculator", kind: "computer-use" });
      expect(steps[steps.length - 1]).toMatchObject({ title: "Opened Calculator", kind: "computer-use", status: "completed" });
      await stopPiSession("pi-adapter");
    });

    it("says what a connection's step is, whatever its words", async () => {
      const { events } = await start("pi-words", "supervised");
      const send = mocks.frames[mocks.frames.length - 1]!;
      let session = { ...newSession("pi", "/repo"), id: "pi-words" };
      const steps: [string, string, object][] = [["shopify", "store_info", {}], ["context7", "resolve-library-id", { query: "React" }], ["hugging-face", "hub_repo_details", { path: "a/b" }], ["paper", "write_html", { html: "x" }]];
      for (const [index, [server, tool, args]] of steps.entries()) {
        const id = `call_w${index}`;
        send({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", id, toolName: "mcp", contentIndex: index } });
        send({ type: "tool_execution_start", toolCallId: id, toolName: "mcp", args: { tool, server, args } });
        send({ type: "tool_execution_end", toolCallId: id, toolName: "mcp", result: { content: [{ type: "text", text: "ok" }] } });
      }
      for (const event of events) session = applyHarnessEvent(session, event);
      const blocks = session.blocks.filter((block) => block.tool);
      expect(blocks.map((block) => toolCallLabel(block))).toEqual(["store info from Shopify", "resolve-library-id from Context7, query: React", "hub repo details from Hugging face, path: a/b", "write html from Paper, html: x"]);
      expect(blocks.map((block) => toolCategory(block))).toEqual(["other", "other", "other", "other"]);
      await stopPiSession("pi-words");
    });

    it("shows a step once when the adapter hands it on to the connection's own tool", async () => {
      const { events } = await start("pi-nested", "supervised");
      const send = mocks.frames[mocks.frames.length - 1]!;
      const args = { query: "news" };
      send({ type: "tool_execution_start", toolCallId: "call_8", toolName: "mcp__exa", args: { tool: "exa_web_search_exa", args } });
      send({ type: "tool_execution_start", toolCallId: "call_8/1", parentToolCallId: "call_8", toolName: "mcp__exa__web_search_exa", args });
      send({ type: "tool_execution_end", toolCallId: "call_8/1", parentToolCallId: "call_8", toolName: "mcp__exa__web_search_exa", result: { content: [] } });
      send({ type: "tool_execution_end", toolCallId: "call_8", toolName: "mcp__exa", result: { content: [] } });
      // A tool that runs others of its own still shows them.
      send({ type: "tool_execution_start", toolCallId: "call_9", toolName: "codemode", args: { code: "x" } });
      send({ type: "tool_execution_start", toolCallId: "call_9/1", parentToolCallId: "call_9", toolName: "mcp__exa__web_search_exa", args });
      const started = events.filter((event) => event.type === "tool.started") as { callId: string; title: string }[];
      expect(started.map((event) => event.callId)).toEqual(["call_8", "call_9", "call_9/1"]);
      expect(started[0].title).toBe("web search exa from Exa, query: news");
      await stopPiSession("pi-nested");
    });

    it("takes a rule set in the middle of a turn for the very next request", async () => {
      const { events, ask, replies } = await start("pi-mid-turn", "supervised");
      const asked = () => events.filter((event) => event.type === "approval.requested") as { requestId: number }[];
      ask("bash", { command: "ls" });
      await vi.waitFor(() => expect(asked()).toHaveLength(1));
      // "Allow for this chat" saves the rule first, then says yes.
      piAdapter.setToolAccess?.("pi-mid-turn", { always: ["bash"], never: [] });
      respondPiApproval("pi-mid-turn", asked()[0]!.requestId, "allow");
      await vi.waitFor(() => expect(replies()).toHaveLength(1));
      ask("bash", { command: "cat a.txt" });
      await vi.waitFor(() => expect(replies()).toHaveLength(2));
      expect(asked()).toHaveLength(1);
      // A rule that says never also answers what is on screen.
      ask("write", { path: "a.txt" });
      await vi.waitFor(() => expect(asked()).toHaveLength(2));
      piAdapter.setToolAccess?.("pi-mid-turn", { always: [], never: ["write"] });
      await vi.waitFor(() => expect(replies()[2]).toEqual({ type: "extension_ui_response", id: "ui-1", cancelled: true }));
      await stopPiSession("pi-mid-turn");
    });

    it.each([
      ["auto-accept-edits", "write", undefined, "allow"],
      ["auto-accept-edits", "bash", undefined, "ask"],
      ["auto", "write", undefined, "ask"],
      ["full-access", "bash", undefined, "allow"],
      ["full-access", "bash", { never: ["bash"] }, "deny"],
      ["supervised", "bash", { always: ["bash"] }, "allow"],
      ["supervised", "write", { always: ["bash"] }, "ask"],
      ["auto-accept-edits", "my_write_tool", undefined, "ask"],
    ] as const)("in %s, %s with rules %o: %s", async (mode, tool, access, outcome) => {
      const id = `pi-${mode}-${tool}-${outcome}`;
      const { events, ask, replies } = await start(id, mode, access as { always?: string[]; never?: string[] });
      ask(tool, { path: "a.txt", command: "x" });
      if (outcome === "ask") {
        await vi.waitFor(() => expect(events.some((event) => event.type === "approval.requested")).toBe(true));
        expect(replies()).toEqual([]);
      } else {
        await vi.waitFor(() => expect(replies()).toHaveLength(1));
        expect(replies()[0]).toEqual(
          outcome === "allow"
            ? { type: "extension_ui_response", id: "ui-1", confirmed: true }
            : { type: "extension_ui_response", id: "ui-1", cancelled: true },
        );
      }
      await stopPiSession(id);
    });
  });

  describe("a yes given by a setting or a rule", () => {
    const edits = { always: ["edit", "write"], never: [] };
    const outcome = async (tool: string, input: Record<string, unknown>, mode: "supervised" | "auto-accept-edits" | "full-access", access?: { always?: string[]; never?: string[] }, intent?: "plan") => {
      const events: HarnessEvent[] = [];
      const id = "pi-automatic";
      mocks.writeChild.mockReset();
      mocks.writeChild.mockResolvedValue(undefined);
      await compactPiContext({
        sessionId: id, cwd: "/repo", model: "pi:default", runtimeMode: mode, toolAccess: access, intent,
        onEvent: (event) => events.push(event),
      } as Parameters<typeof compactPiContext>[0]);
      mocks.frames[mocks.frames.length - 1]!({
        type: "extension_ui_request", id: "ui-1", method: "confirm", title: "fibril:tool-call",
        message: JSON.stringify({ tool, callId: "call_1", input }),
      });
      const asked = () => events.some((event) => event.type === "approval.requested");
      await vi.waitFor(() => expect(asked() || mocks.writeChild.mock.calls.length > 0).toBe(true));
      await stopPiSession(id);
      return asked() ? "ask" : "allow";
    };

    it.each([
      ["a.txt", "allow"],
      ["/repo/docs/a.txt", "allow"],
      ["/etc/hosts", "ask"],
      ["/repository/a.txt", "ask"],
      ["../a.txt", "ask"],
      // Pi reads these two as places of their own, not as names in the folder.
      ["~/.zshrc", "ask"],
      ["file:///etc/hosts", "ask"],
      ["", "ask"],
    ])("holds a change to %s to the chat's folder: %s", async (path, expected) => {
      expect(await outcome("write", { path, content: "x" }, "auto-accept-edits")).toBe(expected);
      expect(await outcome("edit", { path, edits: [] }, "supervised", edits)).toBe(expected);
      expect(await outcome("write", { path, content: "x" }, "full-access")).toBe("allow");
    });

    it("asks when a link in the folder leads out of it", async () => {
      mocks.insideOnDisk.mockReturnValue(false);
      expect(await outcome("write", { path: "link/a.txt", content: "x" }, "auto-accept-edits")).toBe("ask");
      mocks.insideOnDisk.mockReturnValue(true);
    });

    it("does not count while the chat is only planning", async () => {
      expect(await outcome("bash", { command: "ls" }, "full-access", undefined, "plan")).toBe("ask");
      expect(await outcome("bash", { command: "ls" }, "supervised", { always: ["bash"], never: [] }, "plan")).toBe("ask");
    });
  });

  describe("a conversation that does not start again", () => {
    const send = (events: HarnessEvent[] = []) =>
      sendPiTurn({
        sessionId: "pi-again", cwd: "/repo", model: "pi:default", runtimeMode: "supervised", text: "And a third?",
        recap: () => "You: name two fruits. Pi: plum and fig.", onEvent: (event) => events.push(event),
      });
    /** Answers the starts in turn: an error, or the conversation Pi opened. */
    const starts = (...answers: (Error | string)[]) => {
      const usual = mocks.request.getMockImplementation()!;
      mocks.request.mockImplementation(async (command: Record<string, unknown>) => {
        if (command.type !== "get_state") return usual(command);
        const answer = answers.shift()!;
        if (answer instanceof Error) throw answer;
        return { data: { sessionId: answer } };
      });
    };
    const args = (start: number) => (mocks.spawnChild.mock.calls[start]![2] as string[]).join(" ");
    const prompted = async () => {
      const said = () => mocks.request.mock.calls.map(([command]) => command as { type: string; message?: string }).filter((command) => command.type === "prompt");
      await vi.waitFor(() => expect(said()).not.toEqual([]));
      return said().at(-1)!.message;
    };
    beforeEach(() => bindPiSession("pi-again", "old", "/repo"));

    it("begins anew and tells Pi what was said before", async () => {
      const events: HarnessEvent[] = [];
      starts(new Error("Pi exited: No session found matching 'old'"), "new");
      void send(events);
      expect(await prompted()).toContain("plum and fig");
      expect(args(0)).toContain("--session old");
      expect(args(1)).not.toContain("--session");
      expect(events).toContainEqual({ type: "status", text: "Pi no longer has this conversation, so it goes on from what is written here." });
      await stopPiSession("pi-again");
    });

    it.each([
      ["nothing starts right now", 2, new Error("Model unavailable"), new Error("Model unavailable")],
      ["Pi was slow", 1, new Error("Pi get_state timed out")],
    ])("keeps the conversation when %s", async (_why, tries, ...answers) => {
      starts(...answers, "old");
      await expect(send()).rejects.toThrow(answers[0].message);
      expect(mocks.spawnChild).toHaveBeenCalledTimes(tries);
      void send();
      expect(await prompted()).toBe("And a third?");
      expect(args(tries)).toContain("--session old");
      await stopPiSession("pi-again");
    });
  });

  it("keeps the pictures a tool returned, bitmaps only", () => {
    const ended = toolExecutionEndFromEvent({
      type: "tool_execution_end", toolCallId: "c1", toolName: "browser_screenshot",
      result: { content: [
        { type: "text", text: "Opened" },
        { type: "image", data: "AAAA", mimeType: "image/png" },
        { type: "image", data: "BBBB", mimeType: "image/svg+xml" },
      ] },
    });
    expect(ended).toMatchObject({ detail: "Opened", images: [{ data: "AAAA", mimeType: "image/png" }] });
  });

  it("publishes the resolved Pi default model for provider usage", async () => {
    mocks.request.mockImplementation(async (command: Record<string, unknown>) => {
      if (command.type === "get_state") return { data: {
        sessionId: "pi_default",
        model: { provider: "openai-codex", id: "gpt-5.4", contextWindow: 200_000 },
      } };
      return { data: {} };
    });
    const events: HarnessEvent[] = [];
    await compactPiContext({
      sessionId: "pi-default", cwd: "/repo", model: "pi:default",
      runtimeMode: "supervised", onEvent: event => events.push(event),
    });
    expect(events).toContainEqual({
      type: "session.configChanged", model: "pi:openai-codex/gpt-5.4",
    });
    await stopPiSession("pi-default");
  });

  it("does not publish an intermediate default when explicit model selection fails", async () => {
    mocks.request.mockImplementation(async (command: Record<string, unknown>) => {
      if (command.type === "get_state") return { data: {
        sessionId: "pi_explicit",
        model: { provider: "anthropic", id: "claude-sonnet-5", contextWindow: 200_000 },
      } };
      if (command.type === "set_model") throw new Error("Model unavailable");
      return { data: {} };
    });
    const events: HarnessEvent[] = [];
    await expect(compactPiContext({
      sessionId: "pi-explicit", cwd: "/repo", model: "pi:openai-codex/gpt-5.4",
      runtimeMode: "supervised", onEvent: event => events.push(event),
    })).rejects.toThrow("Model unavailable");
    expect(events.filter(event => event.type === "session.configChanged")).toEqual([]);
    expect(mocks.request).toHaveBeenCalledWith({ type: "set_model", provider: "openai-codex", modelId: "gpt-5.4" });
    await stopPiSession("pi-explicit");
  });

  it("uses the compact RPC command and publishes the post-compact estimate", async () => {
    const events: HarnessEvent[] = [];

    await compactPiContext({
      sessionId: "pi-compact",
      cwd: "/repo",
      model: "pi:default",
      runtimeMode: "supervised",
      onEvent: (event) => events.push(event),
    });

    expect(mocks.request).toHaveBeenCalledWith(
      { type: "compact" },
      30 * 60_000,
    );
    expect(events).toContainEqual({
      type: "context",
      used: 32_000,
      window: 200_000,
    });
    await stopPiSession("pi-compact");
  });

  it("publishes readable Ponytail status and extension notifications", async () => {
    const events: HarnessEvent[] = [];
    await compactPiContext({
      sessionId: "pi-ansi",
      cwd: "/repo",
      model: "pi:default",
      runtimeMode: "supervised",
      onEvent: (event) => events.push(event),
    });
    const frame = mocks.frames[0]!;
    frame({
      type: "extension_ui_request",
      id: "ponytail-status",
      method: "setStatus",
      statusKey: "ponytail",
      statusText:
        "\u001b[38;5;241m○\u001b[39m \u001b[38;5;244mponytail:\u001b[39m \u001b[38;5;188m⚡ FULL\u001b[0m",
    });
    frame({
      type: "extension_ui_request",
      id: "plugin-notify",
      method: "notify",
      message: "\u001b[32mPlugin ready\u001b[0m",
    });
    frame({
      type: "extension_ui_request",
      id: "empty-status",
      method: "setStatus",
      statusText: "\u001b[0m",
    });
    expect(events.filter((event) => event.type === "status")).toEqual([
      { type: "status", key: "ponytail", text: "○ ponytail: ⚡ FULL" },
      { type: "status", text: "Plugin ready" },
    ]);
    await stopPiSession("pi-ansi");
  });

  it("publishes animated extension status as one keyed slot", async () => {
    const events: HarnessEvent[] = [];
    await compactPiContext({
      sessionId: "pi-caveman",
      cwd: "/repo",
      model: "pi:default",
      runtimeMode: "supervised",
      onEvent: (event) => events.push(event),
    });
    const frame = mocks.frames[0]!;
    for (const [id, statusText] of [
      ["frame-1", "⠋ \u001b[2mcaveman level: \u001b[0mULTRA"],
      ["frame-2", "⠙ \u001b[2mcaveman level: \u001b[0mULTRA"],
      ["clear", ""],
    ]) {
      frame({
        type: "extension_ui_request",
        id,
        method: "setStatus",
        statusKey: "caveman",
        statusText,
      });
    }
    expect(events.filter((event) => event.type === "status")).toEqual([
      { type: "status", key: "caveman", text: "⠋ caveman level: ULTRA" },
      { type: "status", key: "caveman", text: "⠙ caveman level: ULTRA" },
      { type: "status", key: "caveman", text: "" },
    ]);
    await stopPiSession("pi-caveman");
  });

  describe("helpers that work on after Pi's answer", () => {
    const chat = async (id: string) => {
      const events: HarnessEvent[] = [];
      const calls: Record<string, unknown>[] = [];
      let ended = false;
      mocks.request.mockImplementation(async (command: Record<string, unknown>) => {
        calls.push(command);
        return { data: command.type === "get_state" ? { sessionId: "pi_session", isStreaming: false } : {} };
      });
      const frame = (record: Record<string, unknown>) => mocks.frames[mocks.frames.length - 1]!(record);
      void sendPiTurn({ sessionId: id, cwd: "/repo", model: "pi:default", runtimeMode: "full-access", text: "work", onEvent: (event) => events.push(event) } as Parameters<typeof sendPiTurn>[0]).then(() => { ended = true; });
      await vi.waitFor(() => expect(calls.some(({ type }) => type === "prompt")).toBe(true));
      const list = (...runs: [string, string][]) =>
        frame({ type: "extension_ui_request", id: "w", method: "setWidget", widgetKey: "subagent-async", ...(runs.length ? { widgetLines: [`PI_SUBAGENT_ASYNC_JSON:${JSON.stringify({ runs: runs.map(([run, state]) => ({ id: run, label: `the ${run}`, state })) })}`] } : {}) });
      const settle = () => { frame({ type: "agent_end", willRetry: false }); frame({ type: "agent_settled" }); };
      const wake = (...runs: string[]) => { frame({ type: "agent_start" }); frame({ type: "message_start", message: { role: "custom", customType: "subagent-notify", details: { runs: runs.map((runId) => ({ runId, status: "completed" })) } } }); };
      const later = async (ms = 30) => { await vi.advanceTimersByTimeAsync(ms); };
      const said = () => calls.map(({ type, message }) => (message ? `${type}: ${message}` : type));
      return { events, frame, list, settle, wake, later, said, calls, done: () => ended };
    };
    beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
    afterEach(() => { vi.useRealTimers(); });

    it("keeps the turn open until the turn after the last one", async () => {
      const pi = await chat("pi-help-1");
      pi.list(["builder", "queued"], ["reviewer", "running"]);
      pi.settle();
      await pi.later(3_600_000);
      expect(pi.done()).toBe(false);
      expect(pi.events.map(({ type }) => type)).toContain("message.completed");
      expect(pi.events).toContainEqual({ type: "background.updated", tasks: ["the builder", "the reviewer"] });
      pi.list(["builder", "complete"], ["reviewer", "running"]);
      await pi.later(100);
      pi.wake("builder");
      pi.settle();
      await pi.later(60_000);
      expect(pi.done()).toBe(false);
      pi.list(["builder", "complete"], ["reviewer", "failed"]);
      await pi.later(1_000);
      expect(pi.done()).toBe(false);
      pi.wake("reviewer");
      await pi.later(20_000);
      expect(pi.done()).toBe(false);
      pi.settle();
      await vi.waitFor(() => expect(pi.done()).toBe(true));
      expect(pi.events.filter(({ type }) => type === "background.updated").at(-1)).toEqual({ type: "background.updated", tasks: [] });
      await stopPiSession("pi-help-1");
    });

    it("waits for the wake when a helper ends just as Pi settles", async () => {
      const pi = await chat("pi-help-2");
      pi.list(["builder", "running"]);
      pi.list(["builder", "complete"]);
      pi.settle();
      await pi.later(100);
      expect(pi.done()).toBe(false);
      pi.wake("builder");
      pi.settle();
      await vi.waitFor(() => expect(pi.done()).toBe(true));
      await stopPiSession("pi-help-2");
    });

    it("does not wait for good for a wake that never comes, or a list that is gone", async () => {
      const pi = await chat("pi-help-3");
      pi.list(["builder", "running"]);
      pi.settle();
      pi.list();
      await pi.later(9_000);
      expect(pi.done()).toBe(false);
      await pi.later(1_500);
      await vi.waitFor(() => expect(pi.done()).toBe(true));
      await stopPiSession("pi-help-3");
    });

    it("lets the person write meanwhile: an idle Pi reads a prompt, not its queue", async () => {
      const pi = await chat("pi-help-4");
      pi.list(["builder", "running"]);
      pi.settle();
      await pi.later();
      await steerPiTurn({ sessionId: "pi-help-4", cwd: "/repo", model: "pi:default", text: "How far?", messageId: "m1" });
      expect(pi.calls.at(-1)).toMatchObject({ type: "prompt", message: "How far?", streamingBehavior: "steer" });
      expect(pi.events).toContainEqual({ type: "message.read", messageId: "m1" });
      pi.frame({ type: "agent_start" });
      pi.settle();
      await pi.later(1_000);
      expect(pi.done()).toBe(false);
      await stopPiSession("pi-help-4");
    });

    it("ends the helpers and the turn on Stop", async () => {
      const pi = await chat("pi-help-5");
      pi.list(["builder", "running"], ["reviewer", "complete"]);
      pi.settle();
      await pi.later();
      await cancelPiTurn("pi-help-5");
      expect(pi.said().slice(-3)).toEqual(["prompt: /subagents-stop builder", "clear_queue", "abort"]);
      await vi.waitFor(() => expect(pi.done()).toBe(true));
      await stopPiSession("pi-help-5");
    });

    it("shows a helper as working until its run has ended", async () => {
      const pi = await chat("pi-help-6");
      pi.frame({ type: "tool_execution_start", toolCallId: "c1", toolName: "subagent", args: { agent: "worker", task: "Build it" } });
      pi.list(["r1", "running"]);
      pi.frame({ type: "tool_execution_end", toolCallId: "c1", toolName: "subagent", result: { content: [], details: { asyncId: "r1", results: [] } } });
      const row = () => pi.events.filter((event) => event.type === "tool.updated" && event.callId === "c1").at(-1);
      expect(row()).toMatchObject({ kind: "agent", status: "in_progress" });
      pi.list(["r1", "failed"]);
      expect(row()).toMatchObject({ kind: "agent", status: "failed" });
      await stopPiSession("pi-help-6");
    });
  });

  describe("commands of pi-background that work on after Pi's answer", () => {
    const open = async (id: string) => {
      const events: HarnessEvent[] = [];
      const said: string[] = [];
      let ended = false;
      mocks.request.mockImplementation(async (command: Record<string, unknown>) => {
        said.push(command.message ? `${command.type}: ${command.message}` : String(command.type));
        return { data: command.type === "get_state" ? { sessionId: "pi_session", isStreaming: false } : {} };
      });
      const frame = (record: Record<string, unknown>) => mocks.frames[mocks.frames.length - 1]!(record);
      void sendPiTurn({ sessionId: id, cwd: "/repo", model: "pi:default", runtimeMode: "full-access", text: "work", onEvent: (event) => events.push(event) } as Parameters<typeof sendPiTurn>[0]).then(() => { ended = true; });
      await vi.waitFor(() => expect(said).toContain("prompt: work"));
      let calls = 0;
      const call = (toolName: string, args: object, result: object) => {
        const toolCallId = `c${++calls}`;
        frame({ type: "tool_execution_start", toolCallId, toolName, args });
        frame({ type: "tool_execution_end", toolCallId, toolName, result });
      };
      return {
        events, said, call,
        start: (job: string, args: object = {}) => call("bg_run", { command: "npm test", name: `the ${job}`, ...args }, { content: [{ type: "text", text: `Started ${job}; log: /l. You will be notified when it exits.` }], details: { id: job, log: "/l" } }),
        settle: () => { frame({ type: "agent_end", willRetry: false }); frame({ type: "agent_settled" }); },
        report: (headline: string, wakes = true, earlier: string[] = []) => {
          if (wakes) frame({ type: "agent_start" });
          frame({ type: "message_start", message: { role: "custom", customType: "background-job", content: "", details: { headline, ...(earlier.length ? { earlier: earlier.map((one) => ({ headline: one })) } : {}) } } });
        },
        later: async (ms = 30) => { await vi.advanceTimersByTimeAsync(ms); },
        done: () => ended,
      };
    };
    beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
    afterEach(() => { vi.useRealTimers(); });

    it("keeps the turn open until the turn after the last one", async () => {
      const pi = await open("pi-bg-1");
      pi.start("bg1");
      pi.start("bg2");
      pi.settle();
      await pi.later(40 * 60_000);
      expect(pi.done()).toBe(false);
      expect(pi.events).toContainEqual({ type: "background.updated", tasks: ["the bg1", "the bg2"] });
      // One is only silent, and says so in a turn of its own.
      pi.report("bg2 silent for 10m");
      pi.settle();
      // One of two is told without a turn.
      pi.report("bg1 exited 0 · 40m", false);
      await pi.later(30_000);
      expect(pi.done()).toBe(false);
      pi.report("bg2 exited 1 · 41m", true, ["bg1 exited 0 · 40m"]);
      await pi.later(30_000);
      expect(pi.done()).toBe(false);
      pi.settle();
      await vi.waitFor(() => expect(pi.done()).toBe(true));
      await stopPiSession("pi-bg-1");
    });

    it("waits for a command that moved there by itself or that Pi watches for a line, and not for one it has stopped", async () => {
      const pi = await open("pi-bg-2");
      pi.start("bg1", { wake_on: "ready" });
      pi.start("bg2");
      pi.report("bg2 stopped · 3s", false);
      pi.settle();
      await pi.later(60_000);
      expect(pi.done()).toBe(false);
      // A server may never end. Its line has come, so it holds nothing back.
      pi.report("bg1 matched");
      pi.call("bash", { command: "cat notes" }, { content: [{ type: "text", text: "notes: Still running after 2m, so it moved to the background as bg9. You" }] });
      pi.call("bash", { command: "npm run e2e" }, { content: [{ type: "text", text: "Still running after 2m, so it moved to the background as bg3. You will be notified when it exits" }] });
      pi.settle();
      await pi.later(1_000);
      expect(pi.done()).toBe(false);
      expect(pi.events.filter(({ type }) => type === "background.updated").at(-1)).toEqual({ type: "background.updated", tasks: ["npm run e2e"] });
      // The person stops it: no turn comes from that.
      pi.report("bg3 stopped · 5m", false);
      await vi.waitFor(() => expect(pi.done()).toBe(true));
      await stopPiSession("pi-bg-2");
    });

    it("ends them on Stop", async () => {
      const pi = await open("pi-bg-3");
      pi.start("bg1");
      pi.settle();
      await pi.later();
      await cancelPiTurn("pi-bg-3");
      expect(pi.said.slice(-3)).toEqual(["prompt: /bg kill bg1", "clear_queue", "abort"]);
      await vi.waitFor(() => expect(pi.done()).toBe(true));
      await stopPiSession("pi-bg-3");
    });
  });

  describe("a message that waits for Pi to read it", () => {
    /** Pi's own queue, as it answers over RPC. */
    const working = async (id: string, plugin?: "works" | "cannot") => {
      const events: HarnessEvent[] = [];
      let queue: string[] = [];
      let isStreaming = false;
      let ended = false;
      const calls: Record<string, unknown>[] = [];
      const frame = (record: Record<string, unknown>) => mocks.frames[mocks.frames.length - 1]!(record);
      const show = (next: string[]) => { queue = next; frame({ type: "queue_update", steering: queue, followUp: [] }); };
      mocks.request.mockImplementation(async (command: Record<string, unknown>) => {
        calls.push(command);
        if (command.type === "get_state") return { data: { sessionId: "pi_session", isStreaming, model: { contextWindow: 200_000 } } };
        if (command.type === "steer") { show([...queue, String(command.message)]); return { data: { disposition: "queued" } }; }
        if (command.type === "get_commands") return { data: { commands: plugin ? [{ name: "mid-task" }] : [] } };
        if (plugin && command.message === "/now") { frame({ type: "extension_ui_request", id: "s", method: "setStatus", statusKey: "mid-task", statusText: "In the background: sleep" }); if (plugin === "works") show([]); }
        if (command.type === "clear_queue") { const steering = queue; show([]); return { data: { steering, followUp: [] } }; }
        return { data: {} };
      });
      void sendPiTurn({ sessionId: id, cwd: "/repo", model: "pi:default", runtimeMode: "full-access", text: "work", onEvent: (event) => events.push(event) } as Parameters<typeof sendPiTurn>[0]).then(() => { ended = true; });
      await vi.waitFor(() => expect(calls.some(({ type }) => type === "prompt")).toBe(true));
      const steer = (text: string, messageId: string) => steerPiTurn({ sessionId: id, cwd: "/repo", model: "pi:default", text, messageId });
      const reads = () => events.filter((event) => event.type === "message.read").map((event) => (event as { messageId: string }).messageId);
      const run = () => frame({ type: "tool_execution_start", toolCallId: "t", toolName: "bash", args: { command: "sleep 9" } });
      const told = () => calls.map(({ type, message }) => message ?? type);
      const end = (type: string) => frame({ type });
      return { events, steer, reads, calls, show, run, told, end, done: () => ended, streaming: (on: boolean) => { isStreaming = on; }, queue: () => queue };
    };

    it("reaches Pi as it was written, and is reported once Pi has taken it", async () => {
      const pi = await working("pi-wait-1");
      await pi.steer("What is 2+2?", "m1");
      await pi.steer("/skill:look", "m2");
      expect(pi.queue()).toEqual(["What is 2+2?", "/skill:look"]);
      expect(pi.reads()).toEqual([]);
      pi.show(pi.queue().slice(1));
      expect(pi.reads()).toEqual(["m1"]);
      await stopPiSession("pi-wait-1");
    });

    it("can be taken back, and the others stay in line", async () => {
      const pi = await working("pi-wait-2");
      for (const [text, id] of [["one", "m1"], ["two", "m2"], ["three", "m3"]]) await pi.steer(text, id);
      expect(await withdrawPiSteer("pi-wait-2", "m2")).toBe(true);
      expect(pi.queue()).toEqual(["one", "three"]);
      expect(pi.reads()).toEqual([]);
      pi.show([]);
      expect(pi.reads()).toEqual(["m1", "m3"]);
      expect(await withdrawPiSteer("pi-wait-2", "m3")).toBe(false);
      await stopPiSession("pi-wait-2");
    });

    it("is read now with the plugin for it, and Stop then ends the background too", async () => {
      const pi = await working("pi-now-1", "works");
      pi.run();
      await pi.steer("one", "m1");
      expect(await hurryPiSteer("pi-now-1", "m1")).toBe(true);
      expect(pi.reads()).toEqual(["m1"]);
      expect(pi.events).toContainEqual({ type: "background.updated", tasks: ["In the background: sleep"] });
      await cancelPiTurn("pi-now-1");
      expect(pi.told().slice(-3)).toEqual(["/mid-task stop", "clear_queue", "abort"]);
      await stopPiSession("pi-now-1");
    });

    it("needs Pi stopped without it, and with it when no command runs", async () => {
      const bare = await working("pi-now-2");
      bare.run();
      await bare.steer("one", "m1");
      expect(await hurryPiSteer("pi-now-2", "m1")).toBe(false);
      expect(bare.told().at(-1)).toBe("get_commands");
      await stopPiSession("pi-now-2");
      const idle = await working("pi-now-3", "works");
      await idle.steer("one", "m1");
      expect(await hurryPiSteer("pi-now-3", "m1")).toBe(false);
      expect(idle.told().slice(-2)).toEqual(["get_commands", "/mid-task interrupted"]);
      await stopPiSession("pi-now-3");
    });

    it("needs Pi stopped too when the plugin cannot let the step go", async () => {
      const pi = await working("pi-now-4", "cannot");
      pi.run();
      await pi.steer("one", "m1");
      expect(await hurryPiSteer("pi-now-4", "m1")).toBe(false);
      expect(pi.told().slice(-2)).toEqual(["/now", "/mid-task interrupted"]);
      await stopPiSession("pi-now-4");
    });

    it("keeps the turn open while Pi goes on after its answer", async () => {
      const pi = await working("pi-open", "works");
      pi.streaming(true);
      pi.end("agent_end");
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(pi.done()).toBe(false);
      expect(pi.events.map(({ type }) => type)).toContain("message.completed");
      await pi.steer("one", "m1");
      pi.end("agent_settled");
      await vi.waitFor(() => expect(pi.done()).toBe(true));
      await stopPiSession("pi-open");
    });

    it("ends the turn with an older Pi, which only says agent_end", async () => {
      const pi = await working("pi-old");
      pi.streaming(true);
      pi.end("agent_end");
      pi.streaming(false);
      await vi.waitFor(() => expect(pi.done()).toBe(true), 2_000);
      await stopPiSession("pi-old");
    });

    it("is out of Pi's queue before Stop, which would go on with it", async () => {
      const pi = await working("pi-wait-3");
      await pi.steer("one", "m1");
      await cancelPiTurn("pi-wait-3");
      const last = pi.calls.map(({ type }) => type).slice(-2);
      expect(last).toEqual(["clear_queue", "abort"]);
      expect(pi.reads()).toEqual([]);
      await stopPiSession("pi-wait-3");
    });
  });
});
