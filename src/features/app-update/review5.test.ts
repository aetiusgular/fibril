// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newSession } from "../sessions/model/session";
import { setComposerFiles } from "../sessions/model/draftCache";
import { holdUnsaved } from "../files/model/unsavedText";
import { newTab, type WorkspaceTab } from "../workspace/model/layout";

const mocks = vi.hoisted(() => ({
  labels: ["main"],
  listeners: new Map<string, Set<(event: { payload: unknown }) => void>>(),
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
vi.mock("../../platform/tauri/pty", () => ({ getPtyStatus: async () => ({ foreground: null }) }));
vi.mock("../../app/model/appLifecycle", () => ({ handleQuitRequested: async () => true, abortQuit: vi.fn() }));

import { findWork, saveWindows, useRestartHost, type OpenWorkspace } from "./openWork";

let root: Root;
let shown: OpenWorkspace;
const broughtBack = vi.fn();
function Host() {
  useRestartHost(() => shown, broughtBack);
  return null;
}
const mount = () => act(async () => {
  root = createRoot(document.createElement("div"));
  root.render(createElement(Host));
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  mocks.labels = ["main"];
  mocks.listeners.clear();
  broughtBack.mockReset();
  shown = { sessions: [], tabs: [], docks: [], cwd: "/kit", reopens: () => true };
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("does not call it saved when a window never said so", async () => {
  await mount();
  mocks.labels = ["main", "moved-2"];
  vi.useFakeTimers();
  const saved = saveWindows();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await saved).toBe(false);
});

it("names unsaved text in a file whose tab does not open again", async () => {
  const file = { id: "f", path: "/kit/a.ts", cwd: "/kit" };
  const tab: WorkspaceTab = { ...newTab("p"), editorPanes: [{ id: "p", activeFileId: "f", files: [file] }] };
  const release = holdUnsaved(file.path, { text: () => "typed, not saved", save: async () => true });
  shown = { ...shown, tabs: [tab], reopens: () => false };
  await mount();
  const work = await findWork();
  release();
  expect(work).toHaveLength(1);
});

it("names text in a box that is not a chat's, such as a commit message", async () => {
  await mount();
  const box = document.body.appendChild(document.createElement("textarea"));
  box.placeholder = "Commit message";
  box.value = "Fix the login";
  expect(await findWork()).toHaveLength(1);
});

it("brings back files attached to a new chat that does not open again", async () => {
  const chat = newSession("claude", "/kit", "opus", "supervised", {});
  setComposerFiles(chat.id, [{ id: "a", name: "a.txt", path: "/kit/a.txt", mimeType: "text/plain", kind: "file", size: 1 }]);
  shown = { ...shown, sessions: [chat], tabs: [newTab(chat.id)], reopens: () => false };
  await mount();
  expect(await findWork()).toHaveLength(1);
  expect(await saveWindows()).toBe(true);
  act(() => root.unmount());
  await mount();
  expect(broughtBack).toHaveBeenCalledWith(chat.id, "/kit");
});
