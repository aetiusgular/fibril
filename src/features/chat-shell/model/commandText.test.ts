import { describe, expect, it } from "vitest";
import { coloredText, commandName } from "./commandText";

describe("commandName", () => {
  it.each([
    ["cargo test -p derm-gate", "cargo test"],
    ["cd gate && RUST_LOG=debug cargo test", "cargo test"],
    ["ls -la", "ls"],
    ["/usr/bin/python3 script.py", "python3"],
    ["npm run test:unit", "npm run"],
    ["", "command"],
  ])("%s", (command, name) => expect(commandName(command)).toBe(name));
});

describe("coloredText", () => {
  it("keeps colors and drops cursor moves", () => {
    expect(coloredText("a \x1b[32mok\x1b[0m\x1b[2K b")).toEqual([{ text: "a " }, { text: "ok", color: "#8fd3a8" }, { text: " b" }]);
  });
  it("shows a progress line once", () => {
    expect(coloredText("10%\r50%\r100%\ndone")).toEqual([{ text: "100%\ndone" }]);
  });
  it("skips a 256 color code without eating the text", () => {
    expect(coloredText("\x1b[38;5;208mx").map((part) => part.text)).toEqual(["x"]);
  });
});
