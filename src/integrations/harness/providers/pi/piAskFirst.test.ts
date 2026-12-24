import { describe, expect, it } from "vitest";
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
