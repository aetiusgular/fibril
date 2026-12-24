import { describe, expect, it } from "vitest";
import { isScreenTool, groupTitle } from "../../../features/chat-shell/model/work";
import type { Block } from "../../../features/sessions/model/session";
import * as claude from "../providers/claude/claudeProtocol";
import { mapCodexNotification } from "../providers/codex/codexProtocol";
import { eventsFromAcpUpdate, permissionRequestFromAcp } from "../providers/grok/grokProtocol";
import * as opencode from "../providers/opencode/opencodeProtocol";
import * as pi from "../providers/pi/piProtocol";
import { browserStep, isBrowserStep } from "./browserStep";

describe("a step in a browser", () => {
  it("is told as what was done", () => {
    const say = (tool: string, input: unknown = {}) => browserStep(`mcp__fibril_browser__browser_${tool}`, input);
    expect(say("navigate", { url: "http://localhost:4321/work/unit/" })).toBe("Opened localhost:4321/work/unit");
    expect(say("snapshot")).toBe("Read the page");
    expect(say("click", { target: "e3", element: "Work" })).toBe("Clicked Work");
    expect(say("click", { target: "e3", button: "right", element: "the row" })).toBe("Right-clicked the row");
    expect(say("type", { target: "e4", text: "Ada", element: "Name field" })).toBe("Typed “Ada” in Name field");
    expect(say("select_option", { target: "e4", values: ["Large"], element: "Size" })).toBe("Chose Large in Size");
    expect(say("resize", { width: 390, height: 844 })).toBe("Made the page 390 wide");
    expect(say("resize")).toBe("Made the page fill the tab");
    expect(say("take_screenshot")).toBe("Took a picture");
    expect(say("wait_for", { text: "Saved" })).toBe("Waited for “Saved”");
    expect(say("press_key", { key: "Enter" })).toBe("Pressed Enter");
  });

  it("keeps a password out of the chat", () => {
    expect(browserStep("browser_type", { text: "hunter2", element: "Password" })).toBe("Typed something in Password");
  });

  it("is known by the tool's own name, whatever a harness puts before it", () => {
    for (const name of ["browser_click", "mcp__playwright__browser_click", "fibril_browser_browser_click", "playwright:browser_click"]) expect(isBrowserStep(name)).toBe(true);
    for (const name of ["browser_click; ls", "open_browser", "mybrowser_click", "bash"]) expect(isBrowserStep(name)).toBe(false);
    expect(browserStep("bash", { command: "ls" })).toBeNull();
  });
});

describe("each harness", () => {
  const input = { target: "e3", element: "Work" };
  const block = (title: string, kind?: string) => ({ id: "1", role: "tool", text: title, tool: { title, kind, callId: "c", status: "completed" } }) as unknown as Block;
  it("tells it the same way, as work on the screen", () => {
    const name = "mcp__fibril_browser__browser_click";
    for (const [title, kind] of [
      [claude.toolTitle(name, input), claude.toolKindFromName(name)],
      [pi.toolTitle(name, input), pi.toolKindFromName(name)],
      [opencode.titleFromToolPart({ tool: "fibril_browser_browser_click", state: { input } } as never), opencode.toolKindFromName("fibril_browser_browser_click")],
    ]) {
      expect(title).toBe("Clicked Work");
      expect(isScreenTool(block(title, kind))).toBe(true);
    }
    expect(groupTitle([block("Clicked Work", "browser"), block("Read the page", "browser")], false)).toBe("Used the browser, 2 steps");
  });

  it("Codex too, which names server and tool apart", () => {
    const item = { type: "mcpToolCall", id: "c", server: "fibril_browser", tool: "browser_click", arguments: input, status: "inProgress" };
    expect(mapCodexNotification("item/started", { item }).events).toContainEqual(expect.objectContaining({ title: "Clicked Work", kind: "browser" }));
  });

  it("and an agent that was added by its own command", () => {
    const call = { sessionUpdate: "tool_call", toolCallId: "c", title: "browser_click (fibril_browser MCP Server)", kind: "other", rawInput: input, status: "pending" };
    expect(eventsFromAcpUpdate({ update: call })[0]).toMatchObject({ title: "Clicked Work", kind: "browser" });
    // An update without the name leaves the first one as it is.
    expect(eventsFromAcpUpdate({ update: { sessionUpdate: "tool_call_update", toolCallId: "c", status: "completed" } })[0]).toMatchObject({ callId: "c", status: "completed" });
    expect(permissionRequestFromAcp({ toolCall: call, options: [] }).label).toBe("browser_click (fibril_browser MCP Server)");
  });
});
