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
