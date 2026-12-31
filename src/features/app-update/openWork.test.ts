// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newSession, type Session } from "../sessions/model/session";
import { holdUnsaved } from "../files/model/unsavedText";
import { newTab, type WorkspaceTab } from "../workspace/model/layout";

const mocks = vi.hoisted(() => ({
  labels: ["main"],
  listeners: new Map<string, Set<(event: { payload: unknown }) => void>>(),
  status: vi.fn(),
  save: vi.fn(),
  abort: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: async (name: string, payload: unknown) => { for (const listener of [...(mocks.listeners.get(name) ?? [])]) listener({ payload }); },
  listen: async (name: string, listener: (event: { payload: unknown }) => void) => {
    const all = mocks.listeners.get(name) ?? new Set();
    mocks.listeners.set(name, all.add(listener));
    return () => void all.delete(listener);
  },
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getAllWebviewWindows: async () => mocks.labels.map((label) => ({ label })),
  getCurrentWebviewWindow: () => ({ label: "main" }),
}));
vi.mock("../../platform/tauri/pty", () => ({ getPtyStatus: mocks.status }));
vi.mock("../../app/model/appLifecycle", () => ({ handleQuitRequested: mocks.save, abortQuit: mocks.abort }));

import { getComposerDraft, setComposerDraft, setComposerFiles } from "../sessions/model/draftCache";
import { ANSWER, useQuickWork } from "./quickWork";
import { findWork, letWindowsGoOn, saveWindows, useRestartHost, type OpenWorkspace } from "./openWork";

let root: Root;
let shown: OpenWorkspace;
const broughtBack = vi.fn();
const chat = (title: string, more: Partial<Session> = {}): Session => ({
  ...newSession("claude", "/kit", "opus", "supervised", {}), title, blocks: [{ id: "1", role: "user", text: "hi" }], ...more,
});
function Host() {
  useRestartHost(() => shown, broughtBack);
  return null;
}
const mount = () => act(async () => root.render(createElement(Host)));
const show = (sessions: Session[], more: Partial<OpenWorkspace> = {}) => {
  shown = { sessions, tabs: sessions.map((one) => newTab(one.id)), docks: [], cwd: "/kit", reopens: () => true, ...more };
};
const terminal = (id: string, path: string) => ({ projectPath: "/kit", side: "bottom" as const, size: 200, open: true, pane: { id: `pane-${id}`, activeFileId: id, files: [{ id, path, cwd: "/kit", terminal: true }] } });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  mocks.labels = ["main"];
  mocks.listeners.clear();
  broughtBack.mockReset();
  mocks.status.mockReset().mockResolvedValue({ foreground: null });
  mocks.save.mockReset().mockResolvedValue(true);
  mocks.abort.mockReset();
  root = createRoot(document.createElement("div"));
  show([]);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("finds nothing in a window where nothing runs", async () => {
  show([chat("Done")], { docks: [terminal("t", "kit")] });
  await mount();
  expect(await findWork()).toEqual([]);
});

it("names chats that work, wait for an answer, or send their next message", async () => {
  show([
    chat("Works", { busy: true }),
    chat("Asks", { pendingQuestion: { id: "q", questions: [] } as unknown as Session["pendingQuestion"] }),
    chat("Next", { queuedMessages: [{ id: "m", text: "and then" }] as Session["queuedMessages"] }),
    chat("Paused", { queuedMessages: [{ id: "m", text: "later" }] as Session["queuedMessages"], queueStatus: "paused" }),
  ]);
  await mount();
  const work = await findWork();
  expect(work).toHaveLength(3);
  expect(work.join()).toMatch(/Works.*Asks.*Next/);
});

it("does not wait for a chat on another machine", async () => {
  const there = chat("There", { cwd: "remote://oslo/home/ada/kit", busy: true });
  show([there]);
  await mount();
  expect(await findWork()).toEqual([]);
});

it("names what a terminal runs, and skips one that is gone", async () => {
  mocks.status.mockImplementation(async (id: string) => {
    if (id === "gone") throw new Error("Terminal is not running");
    return { foreground: id === "busy" ? "vite" : null };
  });
  show([], { docks: [terminal("busy", "kit"), terminal("idle", "notes"), terminal("gone", "old")] });
  await mount();
  const work = await findWork();
  expect(work).toHaveLength(1);
  expect(work[0]).toMatch(/vite.*kit/);
});

it("names a message only when a pasted picture in it would be lost, since text and files come back", async () => {
  const [typed, blank, files] = [chat("Typed"), chat("Blank"), chat("Files")];
  setComposerDraft(typed.id, "text");
  setComposerDraft(blank.id, "  \n");
  setComposerFiles(files.id, [{ id: "p", name: "p.png", mimeType: "image/png", kind: "image", size: 1, data: "YWJj" }]);
  show([typed, blank, files]);
  await mount();
  const work = await findWork();
  expect(work).toHaveLength(1);
  expect(work[0]).toMatch(/Files/);
});

it("asks every window that holds chats, and takes silence for work", async () => {
  await mount();
  mocks.labels = ["main", "quick-composer", "quick-composer-git", "page-1"];
  expect(await findWork()).toEqual([]);
  mocks.labels = ["main", "moved-2"];
  vi.useFakeTimers();
  const asked = findWork();
  await vi.advanceTimersByTimeAsync(5_000);
  expect((await asked).join()).toContain("window");
});

it("names a window that did not say it saved, but not one that closed meanwhile", async () => {
  show([chat("Runs")]);
  await mount();
  mocks.labels = ["main", "moved-2", "moved-3"];
  const { emit, listen } = await import("@tauri-apps/api/event");
  const off = await listen<{ id: string; what: string }>("app-update-ask", ({ payload }) => {
    if (payload.what === "work") void emit(ANSWER, { id: payload.id, from: "moved-2", project: "/work/shop", work: [] });
  });
  vi.useFakeTimers();
  const asked = findWork();
  await vi.advanceTimersByTimeAsync(5_000);
  await asked;
  const tell = vi.fn();
  const saved = saveWindows(tell);
  await vi.advanceTimersByTimeAsync(5_000);
  mocks.labels = ["main", "moved-2"];
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await saved).toBe(false);
  expect(tell).toHaveBeenCalledExactlyOnceWith(["The window with “shop”"]);
  mocks.labels = ["main"];
  expect(await saveWindows(tell)).toBe(true);
  off();
});

it("tells of no silent window when another one could not save", async () => {
  await mount();
  mocks.labels = ["main", "moved-2"];
  mocks.save.mockResolvedValue(false);
  vi.useFakeTimers();
  const tell = vi.fn();
  const saved = saveWindows(tell);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await saved).toBe(false);
  expect(tell).not.toHaveBeenCalled();
});

it("names what is typed in the quick composer, and saves without it", async () => {
  function Quick({ holds }: { holds: boolean }) {
    useQuickWork(holds);
    return null;
  }
  await mount();
  mocks.labels = ["main", "quick-composer"];
  const quick = createRoot(document.createElement("div"));
  await act(async () => quick.render(createElement(Quick, { holds: true })));
  expect(await findWork()).toEqual([expect.stringContaining("quick composer")]);
  expect(await saveWindows()).toBe(true);
  await act(async () => quick.render(createElement(Quick, { holds: false })));
  const before = performance.now();
  expect(await findWork()).toEqual([]);
  expect(performance.now() - before).toBeLessThan(1_000);
  act(() => quick.unmount());
});

it("names files with unsaved text that does not come back", async () => {
  const file = (name: string) => ({ id: name, path: `/kit/${name}`, cwd: "/kit" });
  const tab = (...files: ReturnType<typeof file>[]): WorkspaceTab => ({ ...newTab(files[0]!.id), editorPanes: [{ id: files[0]!.id, activeFileId: files[0]!.id, files }] });
  const [back, gone] = [tab(file("back.ts"), file("both.ts"), file("huge.ts")), tab(file("gone.ts"), file("both.ts"), file("saved.ts"))];
  const holds = ["back.ts", "both.ts", "gone.ts"].map((name) => holdUnsaved(`/kit/${name}`, { text: () => "typed", save: async () => true }));
  holds.push(holdUnsaved("/kit/huge.ts", { text: () => "x".repeat(2_000_001), save: async () => true }));
  show([], { tabs: [back, gone], reopens: (one) => one === back, dirty: new Set(["back.ts", "huge.ts"]) });
  await mount();
  const work = await findWork();
  holds.forEach((letGo) => letGo());
  expect(work).toHaveLength(2);
  expect(work[0]).toContain("huge.ts");
  expect(work[1]).toContain("gone.ts");
});

it("names a box by its label when the person typed in it, not when the app filled it", async () => {
  await mount();
  let fill!: (text: string) => void;
  function Box({ start }: { start: string }) {
    const [text, setText] = useState(start);
    fill = setText;
    return createElement("textarea", { "aria-label": "Edit waiting message", value: text, onChange: (event: { target: { value: string } }) => setText(event.target.value) });
  }
  const place = document.body.appendChild(document.createElement("div"));
  const boxes = createRoot(place);
  await act(async () => boxes.render(createElement(Box, { start: "from the queue" })));
  expect(await findWork()).toEqual([]);
  const box = place.querySelector("textarea")!;
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await type("changed by hand");
  expect(await findWork()).toEqual([expect.stringContaining("“Edit waiting message”")]);
  await act(async () => fill("written by a model"));
  expect(await findWork()).toEqual([]);
  await type("  ");
  expect(await findWork()).toEqual([]);
  act(() => boxes.unmount());
});

it("finds a label wherever it is, and skips terminals and boxes that save themselves", async () => {
  await mount();
  document.body.innerHTML = `
    <h2 id="title">Instructions here</h2><textarea aria-labelledby="title"></textarea>
    <label>JSON configuration<textarea></textarea></label>
    <textarea placeholder="Leave a comment (⌘↩)"></textarea>
    <textarea></textarea>
    <textarea class="markdown-source-field"></textarea>
    <textarea aria-label="Plan markdown"></textarea>
    <textarea class="xterm-helper-textarea" aria-label="Terminal input"></textarea>`;
  for (const box of document.querySelectorAll("textarea")) box.value = "typed";
  const work = await findWork();
  expect(work.map((line) => /“(.*)”/.exec(line)?.[1])).toEqual(["Instructions here", "JSON configuration", "Leave a comment", undefined]);
});

it("brings back files by their path without text, and says when they could not be kept", async () => {
  const page = chat("", { blocks: [] });
  setComposerFiles(page.id, [{ id: "a", name: "a.txt", path: "/kit/a.txt", mimeType: "text/plain", kind: "file", size: 1 }]);
  show([page], { reopens: () => false });
  await mount();
  // They come back, so a restart cuts nothing off.
  expect(await findWork()).toEqual([]);
  const real = localStorage;
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => undefined });
  expect(await saveWindows()).toBe(false);
  vi.stubGlobal("localStorage", real);
  expect(await saveWindows()).toBe(true);
  act(() => root.unmount());
  // The app starts again: only the page's storage is left.
  vi.resetModules();
  const again = await import("./openWork");
  const drafts = await import("../sessions/model/draftCache");
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(function Next() {
    again.useRestartHost(() => shown, broughtBack);
    return null;
  })));
  expect(broughtBack).toHaveBeenCalledExactlyOnceWith(page.id, "/kit");
  expect(drafts.getComposerPaths(page.id)).toEqual(["/kit/a.txt"]);
});

it("saves in every window, and says when one could not", async () => {
  await mount();
  expect(await saveWindows()).toBe(true);
  expect(mocks.save).toHaveBeenCalledOnce();
  mocks.save.mockResolvedValueOnce(false);
  expect(await saveWindows()).toBe(false);
  await letWindowsGoOn();
  expect(mocks.abort).toHaveBeenCalledOnce();
});

it("does not call it saved when typed text could not be kept", async () => {
  const typed = chat("Typed");
  show([typed]);
  await mount();
  const real = localStorage;
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => undefined });
  setComposerDraft(typed.id, "text");
  expect(await saveWindows()).toBe(false);
  vi.stubGlobal("localStorage", real);
  expect(await saveWindows()).toBe(true);
});

it("brings back text whose chat would not open again", async () => {
  // The box on a project's page, a new chat in a second window, a side question.
  const page = chat("", { blocks: [] });
  const second = chat("", { blocks: [], cwd: "/other" });
  const open = chat("", { blocks: [] });
  const old = chat("Old");
  for (const one of [page, second, open, old]) setComposerDraft(one.id, `text of ${one.id}`);
  const box = document.body.appendChild(document.createElement("textarea"));
  box.className = "composer-field";
  box.value = "a side question";
  show([page, second, open, old], { tabs: [newTab(second.id), newTab(open.id)], reopens: (tab) => tab.focusedId === open.id });
  await mount();
  expect(await findWork()).toEqual([]);
  expect(await saveWindows()).toBe(true);
  // Saved twice, brought back once.
  expect(await saveWindows()).toBe(true);
  act(() => root.unmount());

  box.remove();
  show([]);
  root = createRoot(document.createElement("div"));
  await mount();
  const back = broughtBack.mock.calls as [string, string][];
  expect(back).toHaveLength(3);
  expect(back).toContainEqual([page.id, "/kit"]);
  expect(back).toContainEqual([second.id, "/other"]);
  const side = back.find(([id]) => id !== page.id && id !== second.id)!;
  expect(getComposerDraft(side[0])).toBe("a side question");
  // The next update's side question must not land in this chat.
  expect(side[0]).not.toContain("side-");
  broughtBack.mockReset();
  act(() => root.unmount());
  root = createRoot(document.createElement("div"));
  await mount();
  expect(broughtBack).not.toHaveBeenCalled();
});

it("brings nothing back when the restart did not happen", async () => {
  const page = chat("", { blocks: [] });
  setComposerDraft(page.id, "text");
  show([page], { tabs: [] });
  await mount();
  await saveWindows();
  await letWindowsGoOn();
  act(() => root.unmount());
  root = createRoot(document.createElement("div"));
  await mount();
  expect(broughtBack).not.toHaveBeenCalled();
});
