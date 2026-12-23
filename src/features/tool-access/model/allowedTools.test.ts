import { expect, it } from "vitest";
import { allowedTools, toolAccessRows } from "./toolAccessRows";

it("says what a chat allows without asking in words", () => {
  expect(allowedTools("pi", { bash: "always", write: "always", edit: "never" })).toEqual(["every command", "write"]);
  expect(allowedTools("claude", { Bash: "always", WebFetch: "always" })).toEqual(["every command", "WebFetch"]);
  expect(allowedTools("claude", undefined)).toEqual([]);
  // A rule of another provider does nothing here.
  expect(allowedTools("codex", { Bash: "always" })).toEqual([]);
});

it("offers Pi's own tools before the chat met them", () => {
  const rows = toolAccessRows("pi", undefined, []);
  expect(rows.map((row) => [row.key, row.detail])).toEqual([["bash", "Every shell command"], ["edit", "Changes to files"], ["write", "New and rewritten files"]]);
});
