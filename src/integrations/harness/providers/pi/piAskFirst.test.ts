import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { answerToolCall, approvalTool } from "./piAskFirst";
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
