import { describe, expect, it } from "vitest";
import * as antigravity from "../providers/antigravity/antigravityProtocol";
import * as fx from "../providers/fx/fxProtocol";
import * as grok from "../providers/grok/grokProtocol";

// The title of a request is one line and may be reworded ("List docs"). The
// card that asks for a yes shows `command`, so it has to be the whole of it.
const LINES = "ls docs\nrm -rf build";
describe.each([
  ["grok, hermes and added agents", grok.permissionRequestFromAcp],
  ["antigravity and devin", antigravity.permissionRequestFromAcp],
  ["fx", fx.permissionRequestFromAcp],
])("the request of %s", (_, parse) => {
  const ask = (toolCall: object) => parse({ toolCall: { toolCallId: "t", ...toolCall }, options: [] });

  it("carries the whole command", () => {
    expect(ask({ kind: "execute", title: "List docs", rawInput: { command: LINES } }).command).toBe(LINES);
    expect(ask({ kind: "execute", title: "ls", rawInput: { command: ["ls", "docs"] } }).command).toBe("ls docs");
  });
  it("carries a title of several lines where it is all there is", () => {
    expect(ask({ kind: "execute", title: LINES }).command).toBe(LINES);
  });
  it("makes up no command for anything else", () => {
    expect(ask({ kind: "edit", title: "Write a.md", rawInput: { path: "a.md" } }).command).toBeUndefined();
    expect(ask({ kind: "execute", title: "Run the tests" }).command).toBeUndefined();
  });
});
