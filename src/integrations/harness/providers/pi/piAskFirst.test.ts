import { describe, expect, it } from "vitest";
import { approvalTool } from "./piAskFirst";
import { connectionTool, toolTitle } from "./piProtocol";

describe("a connection's tool", () => {
  it("is named the way a person says it, with what it is sent", () => {
    expect(connectionTool("mcp__clock__get_weather")).toBe("get weather from Clock");
    expect(connectionTool("bash")).toBeNull();
    expect(toolTitle("mcp__clock__weather", { city: "Oslo" })).toBe("weather from Clock, city: Oslo");
    expect(approvalTool({ tool: "mcp__clock__weather", input: {}, kind: "other" })).toEqual({ key: "mcp__clock__weather", label: "weather from Clock" });
  });
});
