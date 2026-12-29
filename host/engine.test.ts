import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import type { HostProvider } from "./providers";
import { configureChildBackend } from "../src/integrations/harness/core/child";
import { HostChildBackend } from "./child-backend";
import { HostEngine, parseCommand } from "./engine";
import { HostStore } from "./store";
import { readAttachmentChunk, writeAttachmentChunk } from "./attachments";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function setup(harness: "codex" | "claude" = "codex") {
  const directory = mkdtempSync(join(tmpdir(), "fibril-engine-test-"));
  const store = new HostStore(join(directory, "host.db"));
  const project = store.addProject(directory, "Test");
  const turns: Array<{ input: SendTurnInput; finish: () => void }> = [];
  const provider: HostProvider = {
    send: vi.fn(
      (input) =>
        new Promise<void>((resolve) => {
          turns.push({ input, finish: resolve });
        }),
    ),
    cancel: vi.fn(async () => {
      turns.at(-1)?.finish();
    }),
    stop: vi.fn(async () => {
      turns.at(-1)?.finish();
    }),
    bind: vi.fn(),
    approve: vi.fn(),
    answer: vi.fn(),
  };
  const engine = new HostEngine(store, { codex: provider, claude: provider });
  const created = engine.command({
    type: "create",
    commandId: "create",
    projectId: project.id,
    harness,
    model: `${harness}:test`,
    runtimeMode: "supervised",
  });
  cleanups.push(async () => {
    await engine.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    directory,
    store,
    provider,
    project,
    engine,
    turns,
    id: created.sessionId,
  };
}

describe("headless session ownership", () => {
  it.each(["send", "compact"] as const)("clears the old draft when a normal %s starts", async (type) => {
    const { engine, store, turns, provider, id } = setup();
    provider.compact = (input) => provider.send({ ...input, text: "/compact" });
    engine.command({ type: "draft", commandId: "draft", sessionId: id, text: "Later" });
    engine.command({ type, commandId: "next", sessionId: id, text: "New work" });
    expect(store.session(id).session.blocks.some((block) => block.draft)).toBe(false);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    turns[0].finish();
  });

  it("says nothing after a stop, and says once what a failed turn failed with", async () => {
    const { engine, store, turns, provider, project, id } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    turns[0].input.onEvent({ type: "message.delta", text: "Reading.\n" });
    engine.command({ type: "cancel", commandId: "stop", sessionId: id, runId: store.session(id).runId! });
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    expect(store.session(id).session.blocks.map((block) => block.role)).toEqual(["user", "assistant"]);
    expect(store.summaries(project.id)[0]).toMatchObject({ lastLine: "Reading" });
    expect(store.summaries(project.id)[0].error).toBeUndefined();

    vi.mocked(provider.send).mockImplementationOnce(async (input) => {
      input.onEvent({ type: "session.error", message: "The model is not there" });
      throw new Error("The model is not there");
    });
    engine.command({ type: "send", commandId: "two", sessionId: id, text: "Again" });
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    const said = store.session(id).session.blocks.filter((block) => block.role === "system");
    expect(said.map((block) => [block.text, block.notice])).toEqual([["The model is not there", "error"]]);
    expect(store.summaries(project.id)[0].error).toBe("The model is not there");

    vi.mocked(provider.send).mockRejectedValueOnce(new Error("Pi is not installed"));
    engine.command({ type: "send", commandId: "three", sessionId: id, text: "Again" });
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    expect(store.session(id).session.blocks.at(-1)).toMatchObject({ role: "system", text: "Pi is not installed", notice: "error" });
  });

  it("sends a message again in place of its failure, unless the agent had begun on it", async () => {
    const { engine, store, turns, id } = setup();
    const idle = () => vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Say hi", intent: "plan" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    turns[0].input.onEvent({ type: "session.error", message: "Not logged in" });
    turns[0].finish();
    await idle();
    engine.command(parseCommand({ type: "send", commandId: "two", sessionId: id, text: "", retryBlockId: "one" }));
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1].input).toMatchObject({ text: "Say hi", intent: "plan" });
    expect(store.session(id).session.blocks.map((block) => [block.id, block.role, block.text])).toEqual([["two", "user", "Say hi"]]);
    turns[1].input.onEvent({ type: "tool.started", callId: "read", title: "Read a.ts" });
    turns[1].input.onEvent({ type: "session.error", message: "Connection lost" });
    turns[1].finish();
    await idle();
    expect(() => engine.command({ type: "send", commandId: "three", sessionId: id, text: "", retryBlockId: "two" })).toThrow("cannot be sent again");
    expect(store.session(id).session.blocks.length).toBeGreaterThan(1);
  });

  it("can tell an agent that lost the conversation what was said before a message", async () => {
    const { engine, store, turns, id } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Name two fruits" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0].input.recap?.()).toBe("");
    turns[0].input.onEvent({ type: "message.delta", text: "Plum and fig." });
    turns[0].finish();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    engine.command({ type: "send", commandId: "two", sessionId: id, text: "And a third?" });
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    const recap = turns[1].input.recap!();
    expect(recap).toContain("Name two fruits");
    expect(recap).toContain("Plum and fig.");
    expect(recap).not.toContain("And a third?");
  });

  it("keeps the ID the app gave a chat, once", () => {
    const { engine, store, project } = setup();
    const sessionId = "0b8f0c5e-6a0e-4d55-9f0a-3f1f0f6f7a11";
    const create = { type: "create", projectId: project.id, harness: "codex", model: "codex:test", runtimeMode: "supervised", sessionId };
    expect(engine.command({ ...create, commandId: "mine" }).sessionId).toBe(sessionId);
    expect(store.session(sessionId).session.id).toBe(sessionId);
    expect(() => engine.command({ ...create, commandId: "again" })).toThrow("already on the machine");
    expect(() => parseCommand({ ...create, commandId: "bad", sessionId: "../x" })).toThrow("Invalid session ID");
  });

  it("tells an agent the instructions a chat was made with, each time it starts", async () => {
    const { engine, store, turns, project } = setup();
    const make = (commandId: string, preamble: unknown) =>
      engine.command({ type: "create", commandId, projectId: project.id, harness: "codex", model: "codex:test", runtimeMode: "supervised", preamble }).sessionId;
    const native = make("native", { file: "Run the tests.", developer: "Run the tests." });
    engine.command({ type: "send", commandId: "one", sessionId: native, text: "Go" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const { input } = turns[0];
    expect(input).toMatchObject({ text: "Go", developerInstructions: "Run the tests." });
    expect(readFileSync(input.preambleFile!, "utf8")).toBe("Run the tests.");
    turns[0].finish();
    // The app needs none of it back.
    expect(JSON.stringify(store.sync(native))).not.toContain("Run the tests.");

    const told = make("message", { message: "<note>Run the tests.</note>" });
    engine.command({ type: "send", commandId: "two", sessionId: told, text: "Go" });
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1].input.text).toBe("<note>Run the tests.</note>\n\nGo");
    expect(store.session(told).session.blocks[0].text).toBe("Go");
    turns[1].input.onEvent({ type: "session.providerBound", providerSessionId: "thread" });
    turns[1].finish();
    await vi.waitFor(() => expect(store.session(told).status).toBe("idle"));
    engine.command({ type: "send", commandId: "three", sessionId: told, text: "And now" });
    await vi.waitFor(() => expect(turns).toHaveLength(3));
    expect(turns[2].input.text).toBe("And now");
    turns[2].finish();
    expect(() => make("odd", { system: "x" })).toThrow("Invalid instructions");
  });

  it("gives an agent the files and skills a message names, and keeps what was written", async () => {
    const { engine, store, turns, project } = setup();
    mkdirSync(join(project.cwd, "docs"), { recursive: true });
    mkdirSync(join(project.cwd, ".agents/skills/tidy"), { recursive: true });
    writeFileSync(join(project.cwd, "docs/plan.md"), "# Plan\n");
    writeFileSync(join(project.cwd, ".agents/skills/tidy/SKILL.md"), "---\nname: tidy\n---\nSort the lines.\n");
    configureChildBackend(new HostChildBackend());
    const { sessionId } = engine.command({ type: "create", commandId: "make", projectId: project.id, harness: "codex", model: "codex:test", runtimeMode: "supervised" });
    engine.command({ type: "send", commandId: "one", sessionId, text: "/tidy @plan.md" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const { text } = turns[0].input;
    expect(text).toContain("## /tidy");
    expect(text).toContain("Sort the lines.");
    expect(text).toContain("- @plan.md → docs/plan.md");
    expect(store.session(sessionId).session.blocks[0].text).toBe("/tidy @plan.md");
    turns[0].finish();
  });

  it("keeps what a chat may do, and tells a running turn at once", async () => {
    const { engine, store, turns, provider, id } = setup("claude");
    provider.setToolAccess = vi.fn();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Go" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0].input.toolAccess).toBeUndefined();
    engine.command({ type: "rules", commandId: "rules", sessionId: id, toolAccess: { Edit: "always", Write: "never", odd: "maybe" } });
    expect(provider.setToolAccess).toHaveBeenCalledWith(id, { always: ["Edit"], never: ["Write"] });
    expect(store.session(id).session.toolAccess).toEqual({ Edit: "always", Write: "never" });
    turns[0].finish();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    engine.command({ type: "send", commandId: "two", sessionId: id, text: "Again" });
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1].input.toolAccess).toEqual({ always: ["Edit"], never: ["Write"] });
    turns[1].finish();
    engine.command({ type: "rules", commandId: "none", sessionId: id, toolAccess: {} });
    expect(store.session(id).session.toolAccess).toBeUndefined();
  });

  describe("messages that wait for the turn", () => {
    const wait = (engine: HostEngine, id: string, commandId: string, text: string, more = {}) =>
      engine.command({ type: "queue", commandId, sessionId: id, text, ...more });

    it("sends them one by one as turns end, with nobody connected", async () => {
      const { engine, store, turns, id } = setup();
      engine.command({ type: "send", commandId: "first", sessionId: id, text: "First" });
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      wait(engine, id, "second", "Second");
      wait(engine, id, "third", "Third");
      expect(store.session(id).session.queuedMessages?.map((entry) => entry.text)).toEqual(["Second", "Third"]);
      expect(turns).toHaveLength(1);
      turns[0].finish();
      await vi.waitFor(() => expect(turns).toHaveLength(2));
      expect(turns[1].input.text).toBe("Second");
      expect(store.session(id).session.queuedMessages?.map((entry) => entry.id)).toEqual(["third"]);
      turns[1].finish();
      await vi.waitFor(() => expect(turns).toHaveLength(3));
      turns[2].finish();
      await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
      const { session } = store.session(id);
      expect(session.blocks.filter((block) => block.role === "user").map((block) => [block.id, block.text])).toEqual([["first", "First"], ["second", "Second"], ["third", "Third"]]);
      expect(session.queuedMessages).toBeUndefined();
    });

    it("goes out at once when nothing runs any more", async () => {
      const { engine, turns, id } = setup();
      wait(engine, id, "late", "Late");
      await vi.waitFor(() => expect(turns[0]?.input.text).toBe("Late"));
      turns[0].finish();
    });

    it("holds them after a stop and after a failure, until the person goes on", async () => {
      const { engine, store, turns, provider, id } = setup();
      engine.command({ type: "send", commandId: "first", sessionId: id, text: "First" });
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      wait(engine, id, "second", "Second");
      wait(engine, id, "third", "Third");
      engine.command({ type: "cancel", commandId: "stop", sessionId: id, runId: store.session(id).runId! });
      await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
      expect(store.session(id).session).toMatchObject({ queueStatus: "paused", queuedMessages: [{ id: "second" }, { id: "third" }] });
      expect(turns).toHaveLength(1);

      vi.mocked(provider.send).mockRejectedValueOnce(new Error("No such model"));
      engine.command({ type: "queueResume", commandId: "go", sessionId: id });
      await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
      expect(store.session(id).session).toMatchObject({ queueStatus: "paused", queuedMessages: [{ id: "third" }] });
      expect(turns).toHaveLength(1);

      engine.command({ type: "queueResume", commandId: "go on", sessionId: id });
      await vi.waitFor(() => expect(turns[1]?.input.text).toBe("Third"));
      turns[1].finish();
    });

    it("can be changed and taken out", async () => {
      const { engine, store, turns, id } = setup();
      engine.command({ type: "send", commandId: "first", sessionId: id, text: "First" });
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      wait(engine, id, "second", "Second");
      wait(engine, id, "third", "Third");
      engine.command({ type: "queueEdit", commandId: "edit", sessionId: id, messageId: "third", text: "Third, better" });
      engine.command({ type: "queueEdit", commandId: "out", sessionId: id, messageId: "second" });
      expect(() => engine.command({ type: "queueEdit", commandId: "gone", sessionId: id, messageId: "second" })).toThrow("no longer waiting");
      turns[0].finish();
      await vi.waitFor(() => expect(turns[1]?.input.text).toBe("Third, better"));
      turns[1].finish();
      expect(store.session(id).session.blocks.some((block) => block.text === "Second")).toBe(false);
    });

    it("gives one to the running turn, and keeps it in line when the agent does not take it", async () => {
      const { engine, store, turns, provider, id } = setup();
      const steer = vi.fn(async () => {});
      provider.steer = steer;
      engine.command({ type: "send", commandId: "first", sessionId: id, text: "First" });
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      wait(engine, id, "now", "Look at this too", { steer: true });
      const stepEnds = () => turns[0].input.onEvent({ type: "tool.updated", callId: "1", status: "completed" });
      expect(steer).not.toHaveBeenCalled();
      stepEnds();
      await vi.waitFor(() => expect(store.session(id).session.queuedMessages).toBeUndefined());
      expect(steer).toHaveBeenCalledWith(expect.objectContaining({ sessionId: id, text: "Look at this too" }));
      expect(store.session(id).session.blocks.at(-1)).toMatchObject({ id: "now", role: "user", text: "Look at this too" });

      steer.mockRejectedValueOnce(new Error("not now"));
      wait(engine, id, "later", "And this", { steer: true });
      stepEnds();
      await vi.waitFor(() => expect(steer).toHaveBeenCalledTimes(2));
      expect(store.session(id).session.queuedMessages?.map((entry) => entry.id)).toEqual(["later"]);
      turns[0].finish();
      await vi.waitFor(() => expect(turns[1]?.input.text).toBe("And this"));
      turns[1].finish();
    });

    it("leaves one with the agent until it is read, and takes it back for an edit", async () => {
      const { engine, store, turns, provider, id } = setup("claude");
      const steer = vi.fn(async () => {});
      Object.assign(provider, { steer, withdraw: vi.fn(async () => true), hurry: vi.fn(async () => {}) });
      const queue = () => store.session(id).session.queuedMessages;
      engine.command({ type: "send", commandId: "first", sessionId: id, text: "First" });
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      wait(engine, id, "a", "Look", { steer: true });
      await vi.waitFor(() => expect(steer).toHaveBeenCalledTimes(1));
      expect(queue()).toMatchObject([{ id: "a", handed: true }]);

      engine.command({ type: "queueEdit", commandId: "hold", sessionId: id, messageId: "a", text: "Look", hold: true });
      await vi.waitFor(() => expect(queue()![0].handed).toBeUndefined());
      expect(provider.withdraw).toHaveBeenCalledWith(id, "a");
      engine.command({ type: "queueEdit", commandId: "edit", sessionId: id, messageId: "a", text: "Look here" });
      await vi.waitFor(() => expect(steer).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Look here", messageId: "a" })));

      engine.command({ type: "queueSteer", commandId: "now", sessionId: id, messageId: "a" });
      await vi.waitFor(() => expect(provider.hurry).toHaveBeenCalledWith(id, "a"));
      turns[0].input.onEvent({ type: "message.read", messageId: "a" });
      expect(queue()).toBeUndefined();
      expect(store.session(id).session.blocks.at(-1)).toMatchObject({ id: "a", text: "Look here" });
      turns[0].finish();
    });

    it("stops an agent that cannot put its work aside, and goes on with the message and the queue", async () => {
      const { engine, store, turns, provider, id } = setup();
      provider.steer = vi.fn(async () => {});
      engine.command({ type: "send", commandId: "first", sessionId: id, text: "First" });
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      wait(engine, id, "a", "One");
      wait(engine, id, "b", "Two");
      engine.command({ type: "queueSteer", commandId: "now", sessionId: id, messageId: "b" });
      await vi.waitFor(() => expect(turns).toHaveLength(2));
      expect(provider.cancel).toHaveBeenCalledTimes(1);
      expect(turns[1].input.text).toMatch(/Two[^]*go on with the task/);
      expect(store.session(id).session.blocks.at(-1)).toMatchObject({ id: "b", text: "Two" });
      turns[1].finish();
      await vi.waitFor(() => expect(turns[2]?.input.text).toBe("One"));
      turns[2].finish();
    });
  });

  it("contains a persistence failure while requesting approval", async () => {
    const { engine, store, turns, provider, id } = setup();
    engine.command({ type: "send", commandId: "approval-failure", sessionId: id, text: "Work" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(store, "save").mockImplementationOnce(() => { throw new Error("disk full"); });
    try {
      expect(() => turns[0].input.onEvent({ type: "approval.requested", requestId: 1, title: "Run?" })).not.toThrow();
      await vi.waitFor(() => expect(provider.stop).toHaveBeenCalled());
      await vi.waitFor(() => expect(store.session(id).status).toBe("interrupted"));
    } finally { log.mockRestore(); }
  });

  it("tells that a turn has ended, also when its end could not be saved at first", async () => {
    const { engine, store, turns, id } = setup();
    const told = vi.fn();
    engine.onSettled = told;
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.spyOn(store, "save").mockImplementationOnce(() => { throw new Error("disk full"); });
      turns[0].finish();
      await vi.waitFor(() => expect(store.session(id).status).toBe("interrupted"), 3_000);
      expect(told.mock.calls).toEqual([[id, { error: expect.stringContaining("could not save this chat"), cancelled: false }]]);

      // Whoever listens cannot keep the chat from going on.
      told.mockImplementation(() => { throw new Error("disk full"); });
      engine.command({ type: "send", commandId: "two", sessionId: id, text: "More" });
      await vi.waitFor(() => expect(turns).toHaveLength(2));
      engine.command({ type: "queue", commandId: "three", sessionId: id, messageId: "m3", text: "And more" });
      turns[1].finish();
      await vi.waitFor(() => expect(turns).toHaveLength(3));
      turns[2].finish();
    } finally { log.mockRestore(); }
  });

  it("stores a remote draft with an uploaded file, then sends it in plan mode", async () => {
    const { engine, store, turns, id } = setup();
    const fileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    expect(
      writeAttachmentChunk(store, {
        id: fileId,
        offset: 0,
        size: 5,
        data: Buffer.from("hello").toString("base64"),
      }),
    ).toEqual({ offset: 5 });
    const attachment = {
      id: fileId,
      name: "notes.txt",
      mimeType: "text/plain",
      kind: "file" as const,
      size: 5,
    };
    engine.command({
      type: "draft",
      commandId: "draft-1",
      sessionId: id,
      text: "Plan this",
      attachments: [attachment],
    });
    expect(store.session(id).session.blocks[0]).toMatchObject({
      draft: true,
      attachments: [{ name: "notes.txt" }],
    });
    expect(store.summaries(store.session(id).projectId)[0].draft).toBe(true);
    engine.command({
      type: "send",
      commandId: "send-draft",
      sessionId: id,
      text: "Plan this",
      intent: "plan",
      draftBlockId: "draft-1",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0].input).toMatchObject({
      intent: "plan",
      attachments: [{ name: "notes.txt", size: 5 }],
    });
    expect(turns[0].input.attachments?.[0].path).toContain(fileId);
    expect(store.summaries(store.session(id).projectId)[0].draft).toBe(false);
    turns[0].finish();
  });

  it("passes an uploaded image to the host provider on an attachment-only turn", async () => {
    const { engine, store, turns, id } = setup("claude");
    const fileId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const image = Buffer.from("image-bytes");
    writeAttachmentChunk(store, {
      id: fileId,
      offset: 0,
      size: image.length,
      data: image.toString("base64"),
    });
    engine.command({
      type: "send",
      commandId: "image-turn",
      sessionId: id,
      text: "",
      attachments: [
        {
          id: fileId,
          name: "shot.png",
          mimeType: "image/png",
          kind: "image",
          size: image.length,
        },
      ],
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0].input.attachments?.[0]).toMatchObject({
      name: "shot.png",
      data: image.toString("base64"),
    });
    expect(readAttachmentChunk(store, { sessionId: id, id: fileId, offset: 0 })).toEqual({
      offset: image.length, size: image.length, data: image.toString("base64"),
    });
    const other = engine.command({ type: "create", commandId: "other-session", projectId: store.session(id).projectId,
      harness: "claude", model: "claude:test", runtimeMode: "supervised" });
    expect(() => readAttachmentChunk(store, { sessionId: other.sessionId, id: fileId, offset: 0 })).toThrow();
    turns[0].finish();
  });

  it("removes a remote draft without starting the provider", () => {
    const { engine, store, provider, id } = setup();
    engine.command({
      type: "draft",
      commandId: "draft-2",
      sessionId: id,
      text: "Later",
    });
    engine.command({
      type: "removeDraft",
      commandId: "remove-2",
      sessionId: id,
      draftBlockId: "draft-2",
    });
    expect(store.session(id).session.blocks).toEqual([]);
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("marks a reviewed host plan as built after its build turn", async () => {
    const { engine, store, turns, id } = setup();
    engine.command({
      type: "send",
      commandId: "plan-turn",
      sessionId: id,
      text: "Plan this",
      intent: "plan",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    turns[0].input.onEvent({ type: "plan", text: "# Steps\n\n1. Change code" });
    turns[0].finish();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    const plan = store
      .session(id)
      .session.blocks.find((block) => block.role === "plan")!;
    engine.command({
      type: "send",
      commandId: "build-turn",
      sessionId: id,
      text: `Build the approved plan:\n\n${plan.text}`,
      intent: "build",
      planBlockId: plan.id,
    });
    expect(
      store.session(id).session.blocks.find((block) => block.id === plan.id)
        ?.plan?.status,
    ).toBe("building");
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    turns[1].finish();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    expect(
      store.session(id).session.blocks.find((block) => block.id === plan.id)
        ?.plan?.status,
    ).toBe("built");
  });

  it("keeps a manually renamed title when first-turn generation finishes later", async () => {
    const { engine, store, provider, turns, id } = setup();
    let finishTitle: (title: {
      title: string;
      workItem: null;
    }) => void = () => {};
    provider.generateTitle = vi.fn(
      () =>
        new Promise((resolve) => {
          finishTitle = resolve;
        }),
    );
    engine.command({
      type: "send",
      commandId: "name-first-turn",
      sessionId: id,
      text: "Fix remote project titles",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    engine.updateSession(id, { title: "codex · My own title" });
    finishTitle({ title: "Generated title", workItem: null });
    await vi.waitFor(() =>
      expect(provider.generateTitle).toHaveBeenCalledTimes(1),
    );
    turns[0].finish();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    expect(store.session(id).session.title).toBe("codex · My own title");
  });

  it("uses one creation timestamp and advances only updatedAt on later commands", () => {
    let now = 1_700_000_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now++);
    try {
      const { engine, store, project, id } = setup();
      const initial = store.session(id);
      const timestamps = {
        createdAt: initial.createdAt,
        updatedAt: initial.createdAt,
        revision: 1,
      };
      expect(initial).toMatchObject(timestamps);
      expect(store.sessions(project.id)[0]).toMatchObject(timestamps);
      expect(store.summaries(project.id)[0]).toMatchObject(timestamps);

      now = initial.updatedAt + 1_000;
      engine.command({
        type: "configure",
        commandId: "configure-timestamps",
        sessionId: id,
        model: "codex:updated",
        modelSettings: {},
        runtimeMode: "supervised",
      });
      const updatedTimestamps = {
        createdAt: initial.createdAt,
        updatedAt: initial.updatedAt + 1_000,
        revision: 2,
      };
      expect(store.session(id)).toMatchObject(updatedTimestamps);
      expect(store.sessions(project.id)[0]).toMatchObject(updatedTimestamps);
      expect(store.summaries(project.id)[0]).toMatchObject(updatedTimestamps);
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps remote card changes in host history and removes deleted sessions", () => {
    const { store, project, id } = setup();
    const initial = store.summaries(project.id)[0];
    expect(initial.model).toBe("codex:test");
    expect(initial.createdAt).toBe(initial.updatedAt);

    store.save(
      {
        ...store.session(id),
        revision: initial.revision + 1,
        updatedAt: initial.updatedAt + 1_000,
      },
      { type: "session.test" },
    );
    expect(store.summaries(project.id)[0]).toMatchObject({
      createdAt: initial.createdAt,
      updatedAt: initial.updatedAt + 1_000,
    });

    const updated = store.updateSession(id, {
      title: "Codex · Renamed",
      pinned: true,
      archived: true,
      linkedWorkItem: {
        kind: "issue",
        repo: "example/repo",
        number: 42,
        url: "https://github.com/example/repo/issues/42",
      },
    });
    expect(updated).toMatchObject({
      title: "Codex · Renamed",
      pinned: true,
      archived: true,
      model: "codex:test",
      linkedWorkItem: { number: 42 },
    });
    expect(store.summaries(project.id)[0]).toMatchObject({
      title: updated.title,
      pinned: true,
      archived: true,
      revision: updated.revision,
    });
    expect(store.sync(id, initial.revision)).toMatchObject({ kind: "delta" });
    store.updateSession(id, { linkedWorkItem: null });
    expect(store.summaries(project.id)[0].linkedWorkItem).toBeUndefined();

    store.deleteSession(id);
    expect(store.summaries(project.id)).toEqual([]);
    expect(() => store.session(id)).toThrow("Session not found");
  });

  it("takes a chat out of the archive when work goes on in it", () => {
    const { engine, store, id } = setup();
    store.updateSession(id, { archived: true });
    engine.command({ type: "send", commandId: "again", sessionId: id, text: "Go on" });
    expect(store.session(id).archived).toBeFalsy();
  });

  it("includes the harness ID in remote summaries, including older cached rows", () => {
    const { store, project, id } = setup();
    const current = store.session(id);
    store.save(
      {
        ...current,
        revision: current.revision + 1,
        session: { ...current.session, providerSessionId: "harness-session" },
      },
      { type: "session.test" },
    );
    expect(store.summaries(project.id)[0].providerSessionId).toBe(
      "harness-session",
    );

    const legacySummary = { ...store.summaries(project.id)[0] };
    delete legacySummary.providerSessionId;
    store.db.prepare("UPDATE sessions SET summary=? WHERE id=?").run(
      JSON.stringify(legacySummary),
      id,
    );
    expect(store.summaries(project.id)[0].providerSessionId).toBe(
      "harness-session",
    );
    const repaired = store.db
      .prepare("SELECT summary FROM sessions WHERE id=?")
      .get(id)!;
    expect(JSON.parse(String(repaired.summary)).providerSessionId).toBe(
      "harness-session",
    );
  });

  it("keeps a legacy session's last known timestamp when adding creation time", () => {
    const { directory, store, project, id } = setup();
    const legacy = { ...store.session(id) };
    delete legacy.createdAt;
    store.db.prepare("UPDATE sessions SET snapshot=? WHERE id=?").run(
      JSON.stringify(legacy),
      id,
    );

    const reopened = new HostStore(join(directory, "host.db"));
    cleanups.push(() => reopened.close());
    const original = reopened.session(id);
    reopened.save(
      {
        ...original,
        revision: original.revision + 1,
        updatedAt: original.updatedAt + 1_000,
      },
      { type: "session.test" },
    );
    expect(reopened.summaries(project.id)[0]).toMatchObject({
      createdAt: original.updatedAt,
      updatedAt: original.updatedAt + 1_000,
    });
  });

  it("preserves the transaction error and invalidates cached state if rollback fails", () => {
    const { store, id } = setup();
    const cached = store.session(id);
    store.db.prepare("UPDATE sessions SET snapshot=? WHERE id=?").run(
      JSON.stringify({
        ...cached,
        session: { ...cached.session, title: "Updated" },
      }),
      id,
    );
    const exec = store.db.exec.bind(store.db);
    const rollback = vi.spyOn(store.db, "exec").mockImplementation((sql) => {
      if (sql === "ROLLBACK") throw new Error("rollback failed");
      return exec(sql);
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const original = new Error("transaction failed");
    try {
      expect(() =>
        store.transaction(() => {
          throw original;
        }),
      ).toThrow(original);
      expect(store.session(id).session.title).toBe("Updated");
    } finally {
      rollback.mockRestore();
      log.mockRestore();
      store.db.exec("ROLLBACK");
    }
  });
  it("keeps the checkout idle while a branch switch is in progress", async () => {
    const { engine, project, id, turns } = setup();
    let finishSwitch = () => {};
    const switching = engine.withIdleProject(
      project.id,
      () =>
        new Promise<void>((resolve) => {
          finishSwitch = resolve;
        }),
    );
    expect(() =>
      engine.command({
        type: "send",
        commandId: "during-switch",
        sessionId: id,
        text: "Work",
      }),
    ).toThrow("branch switch");
    expect(() =>
      engine.command({
        type: "create",
        commandId: "new-during-switch",
        projectId: project.id,
        harness: "codex",
        model: "codex:test",
        runtimeMode: "supervised",
      }),
    ).toThrow("branch switch");
    finishSwitch();
    await switching;
    engine.command({
      type: "send",
      commandId: "after-switch",
      sessionId: id,
      text: "Work",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    turns[0].finish();
  });

  it("runs provider context compaction once and persists its transcript marker", async () => {
    const { engine, store, provider, id } = setup();
    let finishCompact = () => {};
    provider.compact = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishCompact = resolve;
        }),
    );
    const command = { type: "compact", commandId: "compact", sessionId: id };
    const receipt = engine.command(command);
    expect(engine.command(command)).toEqual(receipt);
    await vi.waitFor(() => expect(provider.compact).toHaveBeenCalledTimes(1));
    expect(store.session(id).session.blocks).toContainEqual(
      expect.objectContaining({ text: "/compact" }),
    );
    finishCompact();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
  });

  it("persists model and permission changes for the next turn and rejects changes mid-turn", async () => {
    const { engine, store, turns, id } = setup();
    const change = {
      type: "configure",
      commandId: "settings",
      sessionId: id,
      model: "codex:new",
      modelSettings: { reasoningEffort: "high" },
      runtimeMode: "full-access",
    };
    const receipt = engine.command(change);
    expect(engine.command(change)).toEqual(receipt);
    expect(store.session(id).session).toMatchObject({
      model: "codex:new",
      modelSettings: { reasoningEffort: "high" },
      runtimeMode: "full-access",
    });
    engine.command({
      type: "send",
      commandId: "turn",
      sessionId: id,
      text: "Continue",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0].input).toMatchObject({
      model: "codex:new",
      modelSettings: { reasoningEffort: "high" },
      runtimeMode: "full-access",
    });
    expect(() => engine.command({ ...change, commandId: "later" })).toThrow(
      "current turn",
    );
    turns[0].finish();
  });
  it("keeps working with no client, persists output, and deduplicates a lost acknowledgement", async () => {
    const { engine, store, turns, provider, id } = setup();
    const command = {
      type: "send",
      commandId: "send-once",
      sessionId: id,
      text: "Do the work",
    };
    const receipt = engine.command(command);
    expect(engine.command(command)).toEqual(receipt);
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(provider.send).toHaveBeenCalledTimes(1);
    const before = store.session(id).revision;
    turns[0].input.onEvent({
      type: "session.providerBound",
      providerSessionId: "provider-thread",
    });
    turns[0].input.onEvent({
      type: "message.delta",
      text: "still working while disconnected",
    });
    turns[0].finish();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    expect(
      store
        .session(id)
        .session.blocks.some((block) => block.text.includes("still working")),
    ).toBe(true);
    expect(store.events(id, before).events?.length).toBeGreaterThan(1);
    expect(engine.command(command)).toEqual(receipt);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(provider.bind).toHaveBeenCalledWith(
      id,
      "provider-thread",
      expect.any(String),
    );
    expect(() =>
      engine.command({ ...command, text: "Changed payload" }),
    ).toThrow("different payload");
  });

  it.each(["codex", "claude"] as const)(
    "keeps %s turn timing and model provenance after settlement and reconnect",
    async (harness) => {
      const { engine, store, turns, id } = setup(harness);
      engine.command({
        type: "send",
        commandId: "first-turn",
        sessionId: id,
        text: "Inspect the project",
      });
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      const running = store.session(id);
      expect(running.session.blocks[0]).toMatchObject({
        id: "first-turn",
        startedAt: expect.any(Number),
        turnModel: { harness, id: `${harness}:test` },
      });
      turns[0].input.onEvent({ type: "message.delta", text: "Found it" });
      turns[0].finish();
      await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));

      const reconnected = store.sync(id);
      expect(reconnected.kind).toBe("snapshot");
      if (reconnected.kind !== "snapshot") return;
      expect(reconnected.value.session.blocks[0]).toMatchObject({
        id: "first-turn",
        startedAt: expect.any(Number),
        durationMs: expect.any(Number),
        turnModel: { harness, id: `${harness}:test` },
      });
      expect(
        reconnected.value.session.blocks[0].durationMs,
      ).toBeGreaterThanOrEqual(0);
      expect(reconnected.value.session.blocks[1].text).toBe("Found it");

      const delta = store.sync(id, running.revision);
      expect(delta.kind).toBe("delta");
      if (delta.kind === "delta")
        expect(
          delta.blocks.some(
            (block) => block.id === "first-turn" && block.durationMs != null,
          ),
        ).toBe(true);
    },
  );

  it("serializes concurrent sends and accepts only one approval decision for a run", async () => {
    const { engine, store, turns, provider, id } = setup();
    engine.command({
      type: "send",
      commandId: "send",
      sessionId: id,
      text: "Work",
    });
    expect(() =>
      engine.command({
        type: "send",
        commandId: "other-send",
        sessionId: id,
        text: "More work",
      }),
    ).toThrow("already running");
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    turns[0].input.onEvent({
      type: "approval.requested",
      requestId: 7,
      title: "Run a command?",
    });
    const runId = store.session(id).runId!;
    const approval = {
      type: "approve",
      commandId: "approval-1",
      sessionId: id,
      runId,
      requestId: 7,
      decision: "allow",
    };
    expect(() => engine.command({ ...approval, runId: "stale" })).toThrow(
      "finished or replaced",
    );
    engine.command(approval);
    engine.command(approval);
    expect(() =>
      engine.command({
        ...approval,
        commandId: "approval-2",
        decision: "deny",
      }),
    ).toThrow("already resolved");
    expect(provider.approve).toHaveBeenCalledTimes(1);
    expect(provider.approve).toHaveBeenCalledWith(id, 7, "allow");
  });

  it("stores pending questions and rejects a second device's stale answer", async () => {
    const { engine, store, turns, provider, id } = setup();
    engine.command({
      type: "send",
      commandId: "send",
      sessionId: id,
      text: "Work",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    turns[0].input.onEvent({
      type: "question.asked",
      requestId: 3,
      questions: [
        {
          id: "q1",
          prompt: "Choose",
          multiSelect: false,
          allowCustom: false,
          options: [{ id: "yes", label: "Yes" }],
        },
      ],
    });
    const reply = {
      type: "answer",
      commandId: "answer",
      sessionId: id,
      runId: store.session(id).runId,
      requestId: 3,
      reply: { kind: "answered", answers: { q1: ["yes"] } },
    };
    engine.command(reply);
    expect(store.session(id).session.pendingQuestion).toBeUndefined();
    expect(() =>
      engine.command({ ...reply, commandId: "other-answer" }),
    ).toThrow("already resolved");
    expect(provider.answer).toHaveBeenCalledTimes(1);
  });

  it("recovers interrupted durable state without replaying an uncertain provider send", async () => {
    const { store, provider, id } = setup();
    const value = store.session(id);
    store.transaction(() =>
      store.save(
        {
          ...value,
          revision: value.revision + 1,
          status: "running",
          runId: "old-run",
          session: {
            ...value.session,
            busy: true,
            providerSessionId: "retained",
            blocks: [
              {
                id: "interrupted-turn",
                role: "user",
                text: "Work",
                startedAt: value.updatedAt - 2_000,
              },
            ],
          },
        },
        { type: "accepted" },
      ),
    );
    const recovered = new HostEngine(store, { codex: provider });
    expect(store.session(id).status).toBe("interrupted");
    expect(store.session(id).session.busy).toBe(false);
    expect(store.session(id).session.blocks[0].durationMs).toBe(2_000);
    expect(provider.send).not.toHaveBeenCalled();
    expect(provider.bind).toHaveBeenCalledWith(
      id,
      "retained",
      value.session.cwd,
    );
    await recovered.close();
  });

  it("retries a failed event write and settles the stopped turn", async () => {
    const { engine, store, turns, id } = setup();
    engine.command({
      type: "send",
      commandId: "send",
      sessionId: id,
      text: "Work",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const original = store.save.bind(store);
    let failed = false;
    vi.spyOn(store, "save").mockImplementation((value, event) => {
      if (!failed && (event as { type?: string }).type === "events") {
        failed = true;
        throw new Error("temporary storage error");
      }
      return original(value, event);
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      turns[0].input.onEvent({
        type: "message.delta",
        text: "Retained output",
      });
      turns[0].finish();
      await vi.waitFor(
        () => expect(store.session(id).status).toBe("interrupted"),
        {
          timeout: 4_000,
        },
      );
      expect(
        store
          .session(id)
          .session.blocks.some((block) => block.text === "Retained output"),
      ).toBe(true);
      expect(store.session(id).session.busy).toBe(false);
    } finally {
      log.mockRestore();
    }
  });

  it("retries a failed final settlement", async () => {
    const { engine, store, turns, id } = setup();
    engine.command({
      type: "send",
      commandId: "send",
      sessionId: id,
      text: "Work",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const original = store.save.bind(store);
    let failed = false;
    vi.spyOn(store, "save").mockImplementation((value, event) => {
      if (!failed && (event as { type?: string }).type === "settled") {
        failed = true;
        throw new Error("temporary storage error");
      }
      return original(value, event);
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      turns[0].finish();
      await vi.waitFor(
        () => expect(store.session(id).status).toBe("interrupted"),
        {
          timeout: 4_000,
        },
      );
      expect(store.session(id).session.busy).toBe(false);
    } finally {
      log.mockRestore();
    }
  });

  it("batches streamed output and syncs only changed blocks", async () => {
    const { engine, store, turns, id, project } = setup();
    engine.command({
      type: "send",
      commandId: "send",
      sessionId: id,
      text: "Work",
    });
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    const started = store.session(id).revision;
    for (let index = 0; index < 50; index++)
      turns[0].input.onEvent({
        type: "message.delta",
        text: `chunk ${index} `,
      });
    expect(store.session(id).revision).toBe(started);
    await vi.waitFor(() =>
      expect(store.session(id).revision).toBe(started + 1),
    );
    const sync = store.sync(id, started);
    expect(sync.kind).toBe("delta");
    if (sync.kind !== "delta") return;
    expect(sync.blocks.map((block) => block.role)).toEqual(["assistant"]);
    expect(sync.blockIds).toHaveLength(2);

    turns[0].input.onEvent({
      type: "approval.requested",
      requestId: 1,
      title: "Run a command?",
    });
    expect(store.session(id).revision).toBe(started + 2);

    const streamed = store.session(id).revision;
    turns[0].finish();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    const settled = store.sync(id, streamed);
    if (settled.kind !== "delta") throw new Error("Expected a delta");
    expect(
      settled.blocks.some(
        (block) => block.role === "user" && block.durationMs != null,
      ),
    ).toBe(true);
    expect(store.sync(id, store.session(id).revision).kind).toBe("unchanged");
    expect(store.sync(id).kind).toBe("snapshot");
    expect(store.summaries(project.id)[0]).toMatchObject({
      id,
      status: "idle",
      title: "codex · Work",
    });
  });

  it("requires snapshot recovery when the client's event cursor is invalid", () => {
    const { store, id } = setup();
    expect(store.events(id, 100_000).snapshot?.session.id).toBe(id);
  });

  it("validates untrusted commands before execution", () => {
    expect(() =>
      parseCommand({ type: "send", commandId: "x", sessionId: "y", text: "" }),
    ).toThrow();
    expect(() =>
      parseCommand({
        type: "create",
        commandId: "x",
        projectId: "y",
        harness: "shell",
        model: "x",
        runtimeMode: "auto",
      }),
    ).toThrow();
    expect(() =>
      parseCommand({
        type: "answer",
        commandId: "x",
        sessionId: "y",
        runId: "z",
        requestId: 1,
        reply: { kind: "answered", answers: { a: [42] } },
      }),
    ).toThrow();
  });
});
