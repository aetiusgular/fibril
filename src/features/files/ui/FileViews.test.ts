// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileEditor } from "./FileEditor";

const disk = vi.hoisted(() => ({ text: "", written: [] as string[] }));
const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: { content?: string }) => {
    if (command === "read_text_file") return disk.text;
    if (command === "write_text_file") { disk.text = args!.content!; disk.written.push(args!.content!); return; }
    if (command === "git_diff_files") return { files: [] };
    if (command === "git_file_diff") return { original: "old", current: disk.text, binary: false, tooLarge: false };
    if (command === "stat_files") return [];
    return null;
  }),
);
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));

const SOURCE = "# Plan\nThis stays\nas it is.\n\n* [ ] one\n* [x] two\n\nLast words\n";

describe("the views of a file in the chat layout", () => {
  let root: Root;
  let box: HTMLDivElement;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value), removeItem: (key: string) => void storage.delete(key) });
    disk.text = SOURCE;
    disk.written = [];
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });
  const settle = (ready: () => void) => vi.waitFor(async () => { await act(async () => { await vi.dynamicImportSettled(); }); ready(); }, { timeout: 8_000 });
  const tabs = () => [...box.querySelectorAll<HTMLButtonElement>('[aria-label="View"] [role=tab]')];
  const press = (label: string) => act(async () => tabs().find((tab) => tab.textContent === label)!.click());
  const open = async (path: string) => {
    await act(async () => root.render(createElement(FileEditor, { path, cwd: "/repo", active: true, onDirtyChange: () => {} })));
    await settle(() => expect(box.querySelector("[data-file-head]")).not.toBeNull());
  };

  it("opens Markdown as a page, and ticking a box changes one line of the file", async () => {
    await open("/repo/docs/plan-a.md");
    await settle(() => expect(box.querySelector(".cs-rich h1")?.textContent).toBe("Plan"));
    expect(tabs().map((tab) => tab.textContent)).toEqual(["Rich", "Source", "Preview"]);
    await act(async () => box.querySelector<HTMLInputElement>(".cs-rich input[type=checkbox]")!.click());
    await press("Source");
    await settle(() => expect(box.querySelector(".cm-content")?.textContent).toContain("[x] one"));
    // Saving from the page itself, without leaving it.
    await press("Rich");
    await settle(() => expect(box.querySelector(".cs-rich h1")).not.toBeNull());
    await act(async () => void box.querySelector(".cs-rich")!.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })));
    await settle(() => expect(disk.written).toHaveLength(1));
    expect(disk.text).toBe(SOURCE.replace("* [ ] one", "- [x] one").replace("* [x] two", "- [x] two"));
  }, 20_000);
  it("gives code Edit and Changes", async () => {
    await open("/repo/src/policy.rs");
    expect(tabs().map((tab) => tab.textContent)).toEqual(["Edit", "Changes"]);
    await press("Changes");
    await settle(() => expect(invoke).toHaveBeenCalledWith("git_file_diff", expect.anything()));
    expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
    expect(disk.written).toEqual([]);
  });
});
