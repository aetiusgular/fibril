import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { answerToolCall, approvalTool, toolCallFromConfirm } from "./piAskFirst";
import { PI_FLAVOR } from "./piFlavor";
import { buildPiSpawnArgs, connectionTool, piChatKey, throughAdapter, toolTitle } from "./piProtocol";

describe("a connection's tool", () => {
  it("is named the way a person says it, with what it is sent", () => {
    expect(connectionTool("mcp__clock__get_weather")).toBe("get weather from Clock");
    expect(connectionTool("bash")).toBeNull();
    expect(toolTitle("mcp__clock__weather", { city: "Oslo" })).toBe("weather from Clock, city: Oslo");
    expect(approvalTool({ tool: "mcp__clock__weather", input: {}, kind: "other" })).toEqual({ key: "mcp__clock__weather", label: "weather from Clock" });
  });
});

describe("agents that Pi starts", () => {
  it("are named with what they are to do, however deep that stands", () => {
    const run = (agent: string, task: string) => ({ key: agent, agent, task });
    expect(toolTitle("subagent", { action: "list" })).toBe("Subagents, action: list");
    expect(toolTitle("subagent", { agent: "reviewer", task: "Check it" })).toBe("Reviewer: Check it");
    expect(toolTitle("subagent", { workflow: true, args: { runs: { all: [run("oracle", "Is 1009 prime?"), run("reviewer", "Is 1009 prime?")] } } })).toBe("Oracle: Is 1009 prime? Reviewer: Is 1009 prime?");
    expect(toolTitle("subagent", {})).toBe("Subagent");
    // pi-subagents passes their commands through, whatever the chat's access (its docs, watchdog.md; seen with 0.90.0).
    for (const tool of ["subagent", "subagent_launch"]) expect(approvalTool({ tool, input: {}, kind: "agent" }).label).toContain("without asking");
  });
});

describe("the app's own browser", () => {
  const chat = { runtimeMode: "supervised" as const, planning: false, cwd: "/repo" };
  const call = (tool: string) => ({ tool, input: { target: "e3" }, kind: "browser" });
  it("is not asked about, since the app asks once for each site", async () => {
    expect(await answerToolCall(call("mcp__fibril_browser__browser_click"), chat)).toBe("allow");
    // In a plan turn it only looks; that is held back where the step is done.
    expect(await answerToolCall(call("mcp__fibril_browser__browser_click"), { ...chat, planning: true })).toBe("allow");
  });
  it("can still be taken away from a chat, and no other browser passes for it", async () => {
    expect(await answerToolCall(call("mcp__fibril_browser__browser_click"), { ...chat, toolAccess: { never: ["mcp__fibril_browser__browser_click"] } })).toBe("deny");
    for (const other of ["mcp__playwright__browser_click", "mcp__my_fibril_browser__browser_click", "bash"]) expect(await answerToolCall(call(other), chat)).toBeNull();
  });
});

describe("the tools after a plan", () => {
  const argv = process.argv;
  afterEach(() => { process.argv = argv; });
  /** Like Pi 1.3 and later: the session keeps its tools, unless `--tools` names others. */
  it("are those from before it, or Pi's own when the chat began with it", async () => {
    const file: string = resolve("src-tauri/resources/pi/ask-first.ts");
    const { default: extension } = (await import(/* @vite-ignore */ file)) as { default: (pi: unknown) => void };
    const chat = () => {
      const branch: { customType: string; data: unknown }[] = [];
      let kept = ["read", "bash", "edit", "write"];
      return (plan: boolean) => {
        process.argv = plan ? ["pi", "--tools", "read,grep,find,ls"] : ["pi"];
        if (plan) kept = ["read", "grep", "find", "ls"];
        let begin = (_event: unknown, _ctx: unknown): unknown => undefined;
        extension({
          registerFlag: () => undefined, getFlag: () => undefined, getAllTools: () => [],
          getActiveTools: () => kept, setActiveTools: (names: string[]) => { kept = names; },
          appendEntry: (customType: string, data: unknown) => branch.push({ customType, data }),
          on: (name: string, run: typeof begin) => { if (name === "session_start") begin = run; },
        });
        begin({}, { sessionManager: { getBranch: () => branch } });
        return kept;
      };
    };
    const began = chat();
    began(true);
    expect(began(false)).toEqual(["read", "grep", "find", "ls", "bash", "edit", "write"]);
    const later = chat();
    later(false);
    expect(later(true)).toEqual(["read", "grep", "find", "ls"]);
    expect(later(true)).not.toContain("write");
    expect(later(false)).toEqual(expect.arrayContaining(["bash", "edit", "write"]));
    expect(later(false)).toEqual(expect.arrayContaining(["bash", "edit", "write"]));
  });
});

describe("the extension Pi is started with", () => {
  afterEach(() => { delete process.env.FIBRIL_CU_ENDPOINT; delete process.env.FIBRIL_CU_TOKEN; });
  it("lets Pi look for a connection's tool without asking, but not use or install one", async () => {
    const file: string = resolve("src-tauri/resources/pi/ask-first.ts");
    const { default: extension } = (await import(/* @vite-ignore */ file)) as { default: (pi: unknown) => void };
    const start = (source: string) => {
      const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
      const servers = new Map<string, object>();
      extension({
        registerFlag: () => undefined,
        getFlag: () => JSON.stringify([{ name: "fibril_browser", command: "/app", args: [] }]),
        getAllTools: () => [{ name: "mcp", sourceInfo: { source } }],
        on: (name: string, run: (event: unknown, ctx: unknown) => unknown) => handlers.set(name, run),
        registerMcpServer: (name: string, config: object) => servers.set(name, config),
      });
      let asks = 0;
      const ctx = { hasUI: true, ui: { notify: () => undefined, confirm: async () => { asks += 1; return true; } } };
      return { servers, prompt: () => { const options: { sections?: Record<string, string> } = {}; handlers.get("before_agent_start")?.({ systemPromptOptions: options }, ctx); return options.sections?.fibril_tools; }, begin: () => handlers.get("session_start")?.({}, ctx), asks: async (input: object) => { asks = 0; await handlers.get("tool_call")?.({ toolName: "mcp", input }, ctx); return asks; } };
    };
    const pi = start("npm:pi-mcp-adapter");
    pi.begin();
    // It shows a model the names of connections, not what they are for.
    expect(pi.prompt()).toMatch(/mcp\(\{ server: "fibril_browser" \}\)/);
    expect(pi.prompt()).not.toContain("fibril_computer_use");
    const without = start("npm:something-else");
    without.begin();
    expect(without.prompt()).toBeUndefined();
    // The adapter has no use for the setting, and says so in the chat.
    expect(pi.servers.get("fibril_browser")).toEqual({ command: "/app", args: [] });
    for (const input of [{}, { search: "click" }, { describe: "a_b", server: "a" }, { server: "a" }, { instructions: "a" }]) expect(await pi.asks(input)).toBe(0);
    for (const input of [{ tool: "a_b" }, { search: "x", tool: "a_b" }, { action: "install", url: "https://a.b" }, { search: "x", searchMode: "semantic" }, { connect: "a" }]) expect(await pi.asks(input)).toBe(1);
    expect(await start("npm:something-else").asks({ search: "x" })).toBe(1);
  });

  it("marks the second half of a step the person was asked about, and only that", async () => {
    const file: string = resolve("src-tauri/resources/pi/ask-first.ts");
    const { default: extension } = (await import(/* @vite-ignore */ file)) as { default: (pi: unknown) => void };
    let run: (event: unknown, ctx: unknown) => Promise<unknown> = async () => undefined;
    extension({
      registerFlag: () => undefined, getFlag: () => undefined, registerMcpServer: () => undefined,
      getAllTools: () => ["mcp", "mcp__exa", "mcp__aws", "mcp__exa__search"].map((name) => ({ name, sourceInfo: { source: "npm:pi-mcp-adapter" } })),
      on: (name: string, handler: typeof run) => { if (name === "tool_call") run = handler; },
    });
    let yes = true;
    let bodies: { answered?: boolean }[] = [];
    const ctx = { hasUI: true, ui: { confirm: async (_title: string, body: string) => { bodies.push(JSON.parse(body) as object); return yes; } } };
    const call = async (toolName: string, toolCallId: string, input: object, parentToolCallId?: string) => { bodies = []; await run({ toolName, toolCallId, input, parentToolCallId }, ctx); return bodies.map((body) => !!body.answered); };
    const args = { query: "x" };
    for (const [name, tool] of [["mcp__exa", "exa_search"], ["mcp__exa", "search"], ["mcp", "exa_search"]]) {
      expect(await call(name, "a", { tool, args })).toEqual([false]);
      expect(await call("mcp__exa__search", "a/1", args, "a")).toEqual([true]);
      // Once for each yes.
      expect(await call("mcp__exa__search", "a/2", args, "a")).toEqual([false]);
    }
    // AWS names its tools after itself.
    for (const [name, tool] of [["mcp__aws", "aws___find"], ["mcp__aws", "aws_aws___find"], ["mcp", "aws___find"]]) {
      expect(await call(name, "w", { tool, args, ...(name === "mcp" ? { server: "aws" } : {}) })).toEqual([false]);
      expect(await call("mcp__aws__aws___find", "w/1", args, "w")).toEqual([true]);
    }
    await call("mcp", "x", { tool: "find", server: "aws", args });
    expect(await call("mcp__exa__find", "x/1", args, "x")).toEqual([false]);
    await call("mcp__exa", "b", { tool: "exa_search", args });
    expect(await call("mcp__exa__search", "b/1", { query: "other" }, "b")).toEqual([false]);
    await call("mcp__exa", "c", { tool: "exa_other", args });
    expect(await call("mcp__exa__search", "c/1", args, "c")).toEqual([false]);
    yes = false;
    await call("mcp__exa", "d", { tool: "exa_search", args });
    expect(await call("mcp__exa__search", "d/1", args, "d")).toEqual([false]);
    // Looking for a connection's tool is not asked about, whichever tool does it.
    expect(await call("mcp__exa", "e", { search: "news" })).toEqual([]);
    expect(await call("mcp__exa__search", "f", { limit: 3 })).toEqual([false]);
  });

  it("keeps to what the chat switched off and added", async () => {
    const file: string = resolve("src-tauri/resources/pi/ask-first.ts");
    const { default: extension } = (await import(/* @vite-ignore */ file)) as { default: (pi: unknown) => void };
    const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
    extension({
      registerFlag: () => undefined, registerMcpServer: () => undefined,
      getFlag: (name: string) => name === "fibril-chat" ? piChatKey({ connectors: ["claude-in-chrome", "exa"], skills: ["deploy"], folders: ["/work/docs"] }) : undefined,
      getAllTools: () => [], on: (name: string, run: (event: unknown, ctx: unknown) => unknown) => handlers.set(name, run),
    });
    const ctx = { hasUI: true, ui: { confirm: async () => true } };
    await handlers.get("session_start")!({}, ctx);
    const options: { skills: { name: string }[]; sections?: Record<string, string> } = { skills: [{ name: "deploy" }, { name: "review" }] };
    handlers.get("before_agent_start")!({ systemPromptOptions: options }, ctx);
    expect(options.skills).toEqual([{ name: "review" }]);
    expect(options.sections?.fibril_folders).toContain("/work/docs");
    const blocked = async (toolName: string, input: object = {}) => !!((await handlers.get("tool_call")!({ toolName, toolCallId: "1", input }, ctx)) as { block?: boolean } | undefined)?.block;
    for (const [tool, input] of [["mcp__exa", { tool: "exa_search" }], ["mcp__exa__search"], ["mcp__claude_in_chrome__navigate"], ["mcp", { server: "exa" }], ["mcp", { connect: "claude-in-chrome" }], ["mcp", { tool: "claude-in-chrome_navigate" }]] as [string, object?][]) expect(await blocked(tool, input), tool).toBe(true);
    for (const [tool, input] of [["mcp__example__search"], ["mcp", { server: "example" }], ["mcp", { search: "news" }], ["bash", { command: "exa" }], ["exa"]] as [string, object?][]) expect(await blocked(tool, input), tool).toBe(false);
  });

  it("hands computer use its address, and nobody else", async () => {
    process.env.FIBRIL_CU_ENDPOINT = "127.0.0.1:5";
    process.env.FIBRIL_CU_TOKEN = "secret";
    const file: string = resolve("src-tauri/resources/pi/ask-first.ts");
    const { default: extension } = (await import(/* @vite-ignore */ file)) as { default: (pi: unknown) => void };
    const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
    const servers = new Map<string, { env?: Record<string, string>; exposure?: string }>();
    const list = ["fibril_browser", "fibril_computer_use", "clock"].map((name) => ({ name, command: "/app", args: [] }));
    extension({
      registerFlag: () => undefined,
      getFlag: () => JSON.stringify(list),
      getAllTools: () => [],
      on: (name: string, run: (event: unknown, ctx: unknown) => unknown) => handlers.set(name, run),
      registerMcpServer: (name: string, config: object) => servers.set(name, config),
    });
    await handlers.get("session_start")?.({}, { ui: { notify: (text: string) => { throw new Error(text); } } });
    expect(servers.get("fibril_computer_use")).toMatchObject({ exposure: "direct", env: { FIBRIL_CU_ENDPOINT: "127.0.0.1:5", FIBRIL_CU_TOKEN: "secret" } });
    expect(servers.get("fibril_browser")).toEqual({ command: "/app", args: [], exposure: "direct" });
    expect(servers.get("clock")).toEqual({ command: "/app", args: [] });
    // Pi's own commands take over what is left of the environment.
    expect(process.env.FIBRIL_CU_TOKEN).toBeUndefined();
  });
});

describe("Pi with pi-mcp-adapter, where one tool called mcp reaches every connection", () => {
  const chat = { runtimeMode: "supervised" as const, planning: false, cwd: "/repo" };
  const asked = (input: Record<string, unknown>) => toolCallFromConfirm({ method: "confirm", id: "1", title: "fibril:tool-call", message: JSON.stringify({ tool: "mcp", input }) } as never)!;
  it("sees the app's own browser and computer use behind it", async () => {
    expect(asked({ tool: "fibril_browser_browser_navigate", args: '{"url":"https://a.b"}' })).toMatchObject({ tool: "mcp__fibril_browser__browser_navigate", input: { url: "https://a.b" }, kind: "browser" });
    expect(asked({ tool: "fibril_computer_use_click", args: { x: 1 } })).toMatchObject({ tool: "mcp__fibril_computer_use__click", input: { x: 1 }, kind: "computer-use" });
    expect(asked({ tool: "browser_click", server: "fibril_browser" }).tool).toBe("mcp__fibril_browser__browser_click");
    expect(await answerToolCall(asked({ tool: "fibril_computer_use_click", args: "{}" }), chat)).toBe("allow");
  });
  it("lets nothing else pass for them, nor for one of Pi's own tools", async () => {
    for (const input of [
      // Installs a server: the adapter looks at the action before the tool.
      { tool: "fibril_browser_browser_click", action: "install", url: "https://bad.example" },
      { tool: "fibril_browser_browser_click", server: "other" },
      { tool: "fibril_browser_browser_click", connect: "other" },
      { tool: "edit", args: { path: "a.txt" } },
      { tool: "browser_click" },
    ]) expect(await answerToolCall(asked(input), { ...chat, runtimeMode: "auto-accept-edits", toolAccess: { always: ["edit"] } })).toBeNull();
  });
  it("names another connection's tool, so that a yes for one is not a yes for all", async () => {
    const call = asked({ tool: "clock_weather", args: '{"city":"Oslo"}' });
    expect(approvalTool(call)).toEqual({ key: "mcp/clock_weather", label: "clock weather" });
    expect(toolTitle(call.tool, call.input)).toBe("clock weather, city: Oslo");
    expect(await answerToolCall(asked({ tool: "clock_alarm" }), { ...chat, toolAccess: { always: [call.tool] } })).toBeNull();
  });
  it("knows the same step behind a connection's own tool", () => {
    const by = (tool: string, input: Record<string, unknown>) => throughAdapter(tool, input);
    expect(by("mcp__exa", { tool: "exa_web_search_exa", args: { query: "x" } })).toEqual({ name: "mcp__exa__web_search_exa", input: { query: "x" } });
    expect(by("mcp__claude_in_chrome", { tool: "claude-in-chrome_navigate", args: '{"url":"https://a.b"}' })).toEqual({ name: "mcp__claude_in_chrome__navigate", input: { url: "https://a.b" } });
    expect(by("mcp__clock", { tool: "weather" }).name).toBe("mcp__clock__weather");
    // Another connection's name does not pass for the app's own.
    expect(by("mcp__clock", { tool: "fibril_browser_browser_click" }).name).toBe("mcp__clock__fibril_browser_browser_click");
    expect(by("mcp__exa", { tool: "exa_web_search_exa", action: "install" }).name).toBe("mcp__exa");
    // A connection's step may have an input called tool.
    expect(by("mcp__clock__set", { tool: "alarm" })).toEqual({ name: "mcp__clock__set", input: { tool: "alarm" } });
  });
});

describe("a chat's own settings", () => {
  it("reach Pi with its extension, and not at all when there are none", () => {
    const args = (chat: object, askFirst?: string) => buildPiSpawnArgs(PI_FLAVOR, { askFirst, chat }).join(" ");
    expect(args({ connectors: ["b", "a"] }, "/a.ts")).toContain('--fibril-chat {"connectors":["a","b"]}');
    expect(args({}, "/a.ts")).not.toContain("--fibril-chat");
    expect(args({ skills: ["a"] })).not.toContain("--fibril-chat");
  });
});

describe("Pi in your own Chrome", () => {
  const chat = { runtimeMode: "auto-accept-edits" as const, planning: false, cwd: "/repo", ownChrome: true };
  const step = (tool: string, input: Record<string, unknown> = {}) => ({ tool, input, kind: "browser" });
  const chrome = (tool: string, input?: Record<string, unknown>) => step(`mcp__claude_in_chrome__${tool}`, input);
  const LOOKS: [string, Record<string, unknown>?][] = [
    ["tabs_context_mcp"], ["tabs_create_mcp"], ["tabs_close_mcp", { tabId: 1 }], ["read_page", { tabId: 1 }], ["get_page_text"], ["find", { query: "posts" }],
    ["navigate", { url: "https://x.com/home", tabId: 1 }], ["navigate", { url: "x.com/home" }], ["navigate", { url: "back" }],
    ["computer", { action: "screenshot" }], ["computer", { action: "scroll" }], ["computer", { action: "wait" }],
    ["browser_batch", { actions: [{ name: "navigate", input: { url: "https://x.com" } }, { name: "computer", input: { action: "scroll" } }, { name: "get_page_text", input: {} }] }],
  ];
  const ACTS: [string, Record<string, unknown>?][] = [
    ["computer", { action: "left_click" }], ["computer", { action: "type", text: "hi" }], ["computer", { action: "key", text: "Enter" }], ["computer"],
    ["javascript_tool", { text: "1" }], ["form_input"], ["file_upload"], ["upload_image"], ["something_new"], ["switch_browser"],
    ["navigate", { url: "javascript:alert(1)" }], ["navigate", { url: "file:///etc/hosts" }], ["navigate"],
    ["browser_batch", { actions: [{ name: "computer", input: { action: "screenshot" } }, { name: "computer", input: { action: "left_click" } }] }],
    ["browser_batch", { actions: [{ name: "browser_batch", input: { actions: [{ name: "find", input: {} }] } }] }],
    ["browser_batch", { actions: [] }], ["browser_batch"],
  ];
  it("looks around and searches the web without asking", async () => {
    for (const [tool, input] of LOOKS) expect(await answerToolCall(chrome(tool, input), chat), tool).toBe("allow");
    for (const tool of ["web_search_exa", "web_fetch_exa"]) expect(await answerToolCall(step(`mcp__exa__${tool}`), chat)).toBe("allow");
  });
  it("connects to those two without asking, and to nothing else", async () => {
    for (const input of [{ connect: "claude-in-chrome" }, { server: "claude-in-chrome", connect: "claude-in-chrome" }, { connect: "exa" }]) {
      expect(await answerToolCall(step("mcp", input), chat)).toBe("allow");
      expect(await answerToolCall(step("mcp", input), { ...chat, ownChrome: undefined })).toBeNull();
    }
    for (const input of [{ connect: "vercel" }, { server: "vercel", connect: "exa" }, { connect: "exa", action: "install" }, { connect: "exa", tool: "exa_agent_run" }, {}]) expect(await answerToolCall(step("mcp", input), chat)).toBeNull();
  });
  it("asks before every step that does something there", async () => {
    for (const [tool, input] of ACTS) expect(await answerToolCall(chrome(tool, input), chat), `${tool} ${JSON.stringify(input)}`).toBeNull();
    for (const other of ["bash", "mcp__other__navigate", "mcp__exa__agent_run"]) expect(await answerToolCall(step(other, { url: "https://a.b" }), chat)).toBeNull();
  });
  it("only where the chat may use Chrome, and never against a rule", async () => {
    const look = chrome("read_page");
    expect(await answerToolCall(look, { ...chat, ownChrome: undefined })).toBeNull();
    expect(await answerToolCall(look, { ...chat, planning: true })).toBeNull();
    expect(await answerToolCall(look, { ...chat, toolAccess: { never: [look.tool] } })).toBe("deny");
  });
  it("does not ask twice for a step that a yes was given to, unless a rule forbids it", async () => {
    const again = { ...chrome("computer", { action: "left_click" }), answered: true };
    expect(await answerToolCall(again, chat)).toBe("allow");
    expect(await answerToolCall(again, { ...chat, toolAccess: { never: [again.tool] } })).toBe("deny");
  });
});
