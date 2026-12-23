import { expect, it } from "vitest";
import { extractToolPreview, MAX_EDIT_LINES } from "../../../integrations/harness/core/preview";
import type { ToolPreview } from "../../sessions/model/session";
import { changeFrom } from "./rewrite";

/** What a harness tells of a file it wants to write: only the new text. */
const written = (content: string) =>
  extractToolPreview({}, { title: "Write a.py", kind: "write", rawInput: { path: "/r/a.py", content } }, "Write a.py", "edit") as ToolPreview;
const marks = (preview: ToolPreview | null) => preview?.lines?.map((line) => `${{ add: "+", del: "-", context: " " }[line.kind]}${line.text}`);

it("tells what a new text changes in the file that is there", () => {
  const change = changeFrom("one\ntwo\nthree\n", written("one\n2\nthree\nfour\n"));
  expect(marks(change)).toEqual([" one", "-two", "+2", " three", "+four"]);
  expect(change).toMatchObject({ kind: "write", path: "/r/a.py", additions: 2, deletions: 1 });
  expect(change?.contentOnly).toBeUndefined();
});

it("keeps only what is near a change", () => {
  const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);
  const change = changeFrom(lines.join("\n"), written(lines.map((line, index) => (index === 19 ? "new" : line)).join("\n")));
  expect(marks(change)).toEqual([" line 17", " line 18", " line 19", "-line 20", "+new", " line 21", " line 22", " line 23"]);
});

it("does not take a different line ending for a change", () => {
  expect(marks(changeFrom("one\r\ntwo\r\n", written("one\n2\n")))).toEqual([" one", "-two", "+2"]);
});

it("says nothing where it cannot know", () => {
  // The same text, a text the harness cut, and a preview that is a change already.
  expect(changeFrom("one\n", written("one\n"))).toBeNull();
  const long = written(Array.from({ length: MAX_EDIT_LINES + 5 }, (_, index) => `${index}`).join("\n"));
  expect(long.omitted).toBe(5);
  expect(changeFrom("one\n", long)).toBeNull();
  expect(changeFrom("one\n", written("x".repeat(9000)))).toBeNull();
  expect(changeFrom("one\n", { kind: "write", path: "/r/a.py", lines: [{ kind: "add", text: "two" }] })).toBeNull();
});
