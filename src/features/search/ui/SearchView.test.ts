// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({ here: vi.fn(), there: vi.fn(), files: vi.fn(), content: vi.fn() }));
vi.mock("../../sessions/data/sessionStore", async (original) => ({
  ...(await original<typeof import("../../sessions/data/sessionStore")>()),
  searchSessions: probe.here,
  cancelSessionSearch: async () => undefined,
}));
vi.mock("../../connections/model/machineSearch", () => ({ searchMachineChats: probe.there }));
vi.mock("../../files/model/fileIndex", async (original) => ({
  ...(await original<typeof import("../../files/model/fileIndex")>()),
  peekProjectFiles: () => undefined,
  loadProjectFiles: probe.files,
}));
vi.mock("../model/search", async (original) => ({
  ...(await original<typeof import("../model/search")>()),
  searchProject: probe.content,
  cancelProjectSearch: async () => undefined,
}));

import { SearchView } from "./SearchView";

let host: HTMLDivElement;
let root: Root;
const open = vi.fn();
const none = { hits: [], truncated: false };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  probe.here.mockReset().mockResolvedValue(none);
  probe.there.mockReset().mockResolvedValue(none);
  probe.files.mockReset().mockResolvedValue([]);
  probe.content.mockReset().mockResolvedValue({ matches: [], truncated: false });
  open.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const show = (more: Partial<ComponentProps<typeof SearchView>> = {}) => act(async () => root.render(createElement(SearchView, {
  tabbed: true, open: true, cwd: "~", recents: [], history: [], sessions: [], onClose: () => undefined, onOpenFile: () => undefined, onOpenSession: open, onOpenProject: () => undefined,
  includeArchived: true, placeOf: (cwd) => (cwd.startsWith("remote://") ? "kit, on rig" : "home"), ...more,
})));
const type = async (text: string) => {
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(400));
};
const rows = () => [...host.querySelectorAll<HTMLElement>("[role=option]")].map((row) => row.textContent);

it("shows what was found in chats here and on machines, and where each one is", async () => {
  probe.here.mockResolvedValue({ hits: [{ kind: "conversation", sessionId: "a", cwd: "/home/me/a", harness: "codex", title: "Needle work", updatedAt: 1, preview: "" }], truncated: false });
  probe.there.mockResolvedValue({
    hits: [
      { kind: "conversation", sessionId: "b", cwd: "remote://rig/kit", harness: "pi", title: "The needle", updatedAt: 2, preview: "", archived: true },
      { kind: "message", sessionId: "b", cwd: "remote://rig/kit", harness: "pi", title: "The needle", updatedAt: 2, blockId: "7", role: "assistant", preview: "a needle in it" },
    ],
    truncated: false,
  });
  await show();
  await type("needle");
  expect(probe.here).toHaveBeenCalledWith(expect.objectContaining({ query: "needle", includeArchived: true }));
  expect(probe.there).toHaveBeenCalledWith("needle");
  expect(rows()).toEqual(["The needlekit, on rigarchived", "Needle workhome", "a needle in itThe needle"]);
  await act(async () => [...host.querySelectorAll<HTMLElement>("[role=option]")][2].click());
  expect(open).toHaveBeenCalledWith("b", "7", "needle");
  // A place is words, and only a file's path is set like code.
  expect(host.querySelector("[role=option] .font-mono")).toBeNull();
});

it("goes on without a machine's answer", async () => {
  probe.there.mockRejectedValue(new Error("away"));
  probe.here.mockResolvedValue({ hits: [{ kind: "conversation", sessionId: "a", cwd: "/home/me/a", harness: "codex", title: "Needle work", updatedAt: 1, preview: "" }], truncated: false });
  await show();
  await type("needle");
  expect(rows()).toEqual(["Needle workhome"]);
});

it("finds files of a project on a machine too", async () => {
  probe.content.mockResolvedValue({ matches: [{ path: "remote://rig/kit/a.py", relative: "a.py", line: 3, column: 1, preview: "needle = 1" }], truncated: false });
  await show({ cwd: "remote://rig/home/me/kit" });
  await type("needle");
  expect(probe.files).toHaveBeenCalledWith("remote://rig/home/me/kit");
  expect(probe.content).toHaveBeenCalledWith(expect.objectContaining({ cwd: "remote://rig/home/me/kit", query: "needle" }));
  expect(rows()).toEqual(["needle = 1a.py:3"]);
  expect(host.querySelector("[role=option] .font-mono")?.textContent).toBe("a.py:3");
});

it("shows a found message without its Markdown marks, unless they were asked for", async () => {
  probe.here.mockResolvedValue({ hits: [{ kind: "message", sessionId: "a", cwd: "/home/me/a", harness: "codex", title: "Notes", updatedAt: 1, blockId: "7", role: "assistant", preview: "Wrote `needle.md` with **two** lines" }], truncated: false });
  await show();
  await type("needle");
  expect(rows()).toEqual(["Wrote needle.md with two linesNotes"]);
  await type("`needle");
  expect(rows()).toEqual(["Wrote `needle.md` with **two** linesNotes"]);
});

it("finds files in every project, the one in front first, and says which project each is in", async () => {
  const file = (path: string, relative: string) => ({ path, relative, name: relative.split("/").pop()! });
  const lists: Record<string, unknown[]> = {
    "/work/shop": [file("/work/shop/gate.md", "gate.md")],
    "/work/kit": [file("/work/kit/src/gate.py", "src/gate.py")],
    "remote://rig/work/far": [file("remote://rig/work/far/gate.txt", "gate.txt")],
  };
  probe.files.mockImplementation(async (cwd: string) => lists[cwd]);
  probe.content.mockImplementation(async ({ cwd }: { cwd: string }) => {
    if (cwd.startsWith("remote:")) throw new Error("away");
    return { matches: [{ path: `${cwd}/notes.md`, relative: "notes.md", line: 2, column: 1, preview: `gate of ${cwd}` }], truncated: false };
  });
  const opened = vi.fn();
  await show({
    cwd: "/work/shop", elsewhere: ["/work/kit", "remote://rig/work/far"], onOpenFile: opened,
    placeOf: (cwd) => ({ "/work/shop": "Shop", "/work/kit": "Kit" })[cwd] ?? "Far, on rig",
  });
  // Nothing is read of the others before something is asked for.
  expect(probe.files.mock.calls.map(([cwd]) => cwd)).toEqual(["/work/shop"]);
  await type("gate");
  expect(rows()).toEqual([
    "gate.mdShopgate.md", "gate.pyKitsrc/gate.py", "gate.txtFar, on riggate.txt",
    "gate of /work/shopShopnotes.md:2", "gate of /work/kitKitnotes.md:2",
  ]);
  await act(async () => [...host.querySelectorAll<HTMLElement>("[role=option]")][4].click());
  expect(opened).toHaveBeenCalledWith("/work/kit/notes.md", { line: 2, column: 1 }, { exact: true });
});

it("looks in everything again each time it is opened", async () => {
  const pressed = () => host.querySelector('[aria-pressed="true"]')?.textContent;
  await show({ focusToken: 1 });
  await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Files")!.click());
  expect(pressed()).toBe("Files");
  await show({ focusToken: 2 });
  expect(pressed()).toBe("All");
});

it("keeps the keys in the field when an empty place is pressed", async () => {
  await show({});
  const press = (target: Element) => {
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await type("nothing like this");
  expect(press([...host.querySelectorAll("p")].at(-1)!.parentElement!)).toBe(true);
  expect(press(host.querySelector("input")!)).toBe(false);
});

it("puts the file with just that name before what was said about it", async () => {
  probe.files.mockResolvedValue([
    { path: "/work/kit/docs/todo.md", relative: "docs/todo.md", name: "todo.md" },
    { path: "/work/kit/docs/todo.md.bak", relative: "docs/todo.md.bak", name: "todo.md.bak" },
  ]);
  const session = { id: "s", cwd: "/work/kit", harness: "pi", title: "Notes", blocks: [{ id: "b", role: "user", text: "Read todo.md and say ok" }] };
  await show({ cwd: "/work/kit", sessions: [session] as never });
  await type("todo.md");
  expect(rows()[0]).toContain("docs/todo.md");
  expect(rows()[0]).not.toContain(".bak");
  expect(rows()[1]).toContain("Read todo.md and say ok");
  // Part of a name is no reason to put files first.
  await type("todo");
  expect(rows()[0]).toContain("Read todo.md and say ok");
});

it("starts and ends a piece of a message with whole words", async () => {
  const text = `${"Some words before. ".repeat(20)}The statement --short docs/chart.png is what matters here ${"and more after it ".repeat(20)}`;
  await show({ sessions: [{ id: "s", cwd: "/work/kit", harness: "pi", title: "Notes", blocks: [{ id: "b", role: "user", text }] }] as never });
  await type("chart.png");
  const shown = rows()[0].replace(/Notes$/, "");
  const words = new Set(text.split(" "));
  expect(shown).toMatch(/^… .* …$/);
  expect(shown.slice(2, -2).split(" ").filter((word) => !words.has(word))).toEqual([]);
});
