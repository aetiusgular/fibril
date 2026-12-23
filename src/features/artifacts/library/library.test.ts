import { describe, expect, it } from "vitest";
import type { Block } from "../../sessions/model/session";
import { filterLibrary, libraryItems, withFileTimes } from "./library";

const write = (path: string, status = "completed"): Block => ({
  id: path,
  role: "tool",
  text: `Write ${path}`,
  tool: { title: `Write ${path}`, kind: "edit", status, preview: { path } as never },
});
const chat = (id: string, updatedAt: number, blocks: Block[]) => ({
  id,
  title: `Chat ${id}`,
  updatedAt,
  cwd: "/w/app",
  blocks,
});

describe("libraryItems", () => {
  it("lists results once, under the chat that wrote them last, newest first", () => {
    const items = libraryItems(
      [
        {
          id: "n1",
          kind: "html",
          title: "Burndown",
          body: "",
          sourceSessionId: "a",
          createdAt: 1,
          updatedAt: 15,
        },
      ],
      [
        chat("a", 10, [write("/w/app/report.md"), write("/w/app/data.csv")]),
        chat("b", 20, [write("/w/app/report.md")]),
      ],
    );
    expect(items.map((i) => [i.title, i.kind, i.sessionTitle])).toEqual([
      ["report.md", "note", "Chat b"],
      ["Burndown", "page", "Chat a"],
      ["data.csv", "spreadsheet", "Chat a"],
    ]);
  });

  it("leaves out source code, build output and writes that did not land", () => {
    const items = libraryItems(
      [],
      [
        chat("a", 1, [
          write("/w/app/src/index.ts"),
          write("/w/app/dist/index.html"),
          write("/w/app/denied.md", "failed"),
        ]),
      ],
    );
    expect(items).toEqual([]);
  });
});

it("drops files that were deleted and uses the file's own time", () => {
  const items = libraryItems(
    [],
    [chat("a", 5, [write("/w/app/kept.md"), write("/w/app/gone.md")])],
  );
  const times = new Map([
    ["/w/app/kept.md", 99],
    ["/w/app/gone.md", null],
  ]);
  expect(withFileTimes(items, times).map((i) => [i.title, i.updatedAt])).toEqual(
    [["kept.md", 99]],
  );
});

it("finds by title, chat or type, within one kind", () => {
  const items = libraryItems(
    [],
    [chat("a", 5, [write("/w/app/plan.md"), write("/w/app/plan.pdf")])],
  );
  expect(filterLibrary(items, "PLAN", "pdf").map((i) => i.title)).toEqual([
    "plan.pdf",
  ]);
  expect(filterLibrary(items, "chat a", null)).toHaveLength(2);
  expect(filterLibrary(items, "slides", null)).toEqual([]);
});
