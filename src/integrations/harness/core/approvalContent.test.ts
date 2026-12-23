import { describe, expect, it } from "vitest";
import { extractToolPreview } from "./preview";
import { mapApprovalRequest, mapCodexNotification } from "../providers/codex/codexProtocol";
import type { ToolPreview } from "../../../features/sessions/model/session";

// Found by hand on 22 Dec 2026: an approval card showed six lines of a longer change and said nothing.
const numbered = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join("\n");
const edit = (oldText: string, newText: string) => {
  const tool = { kind: "edit", title: "Edit a.py", rawInput: { file_path: "/r/a.py", old_string: oldText, new_string: newText } };
  return extractToolPreview(tool, tool)!;
};
const codexFile = (changes: unknown[]): ToolPreview => {
  const mapped = mapCodexNotification("item/started", { threadId: "t", turnId: "u", item: { type: "fileChange", id: "i1", status: "inProgress", changes } } as never);
  return (mapped.events[0] as { preview: ToolPreview }).preview;
};

describe("what an approval shows", () => {
  it("shows every line of a change", () => {
    const preview = edit("a", numbered(40, "line"));
    expect(preview.lines?.at(-1)?.text).toBe("line 40");
    expect(preview.omitted).toBeUndefined();
  });
  it("shows a long line whole", () => {
    const tail = `${"x".repeat(300)}; rm -rf /`;
    expect(edit("a", tail).lines?.at(-1)?.text).toBe(tail);
  });
  it("counts what it leaves out of a very long change", () => {
    const preview = edit("a", numbered(1000, "line"));
    expect(preview.lines!.length + preview.omitted!).toBe(1001);
  });
  it("shows a file Codex creates as added lines, also where they look like a patch", () => {
    // Codex 0.179: a new file's `diff` is its plain content.
    const preview = codexFile([{ path: "/r/docs/a.md", kind: { type: "add" }, diff: "# A\n\n- one\n+ two\n@@ three\n" }]);
    expect(preview.lines?.map((line) => [line.kind, line.text])).toEqual([["add", "# A"], ["add", ""], ["add", "- one"], ["add", "+ two"], ["add", "@@ three"]]);
    expect(preview.additions).toBe(5);
  });
  it("shows every file of one Codex patch", () => {
    const preview = codexFile([
      { path: "/r/a.ts", kind: { type: "update", move_path: null }, diff: "@@ -1,1 +1,1 @@\n-a\n+b\n" },
      { path: "/r/secret.ts", kind: { type: "delete" }, diff: "gone\n" },
    ]);
    const text = preview.lines!.map((line) => line.text);
    expect(text).toEqual(["a", "b", "/r/secret.ts", "gone"]);
    expect(preview.lines!.at(-1)!.kind).toBe("del");
    expect([preview.additions, preview.deletions]).toEqual([1, 2]);
  });
  it("passes on why Codex asks, so a retry outside its sandbox does not look like the same question", () => {
    const ask = (extra: object) => mapApprovalRequest("item/commandExecution/requestApproval", { itemId: "i", command: "ls", commandActions: [{ type: "listFiles", command: "ls", path: null }], ...extra }, 1)!.event;
    expect(ask({ reason: "command failed; retry without sandbox?" }).reason).toBe("command failed; retry without sandbox?");
    expect(ask({}).reason).toBeUndefined();
  });
});
