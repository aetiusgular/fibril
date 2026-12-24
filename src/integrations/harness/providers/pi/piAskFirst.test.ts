import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { answerToolCall, approvalTool, toolCallFromConfirm } from "./piAskFirst";
import { connectionTool, toolTitle } from "./piProtocol";

describe("a connection's tool", () => {
  it("is named the way a person says it, with what it is sent", () => {
    expect(connectionTool("mcp__clock__get_weather")).toBe("get weather from Clock");
    expect(connectionTool("bash")).toBeNull();
    expect(toolTitle("mcp__clock__weather", { city: "Oslo" })).toBe("weather from Clock, city: Oslo");
    expect(approvalTool({ tool: "mcp__clock__weather", input: {}, kind: "other" })).toEqual({ key: "mcp__clock__weather", label: "weather from Clock" });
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
});
