// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ listeners: new Map<string, Set<(event: { payload: unknown }) => void>>() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: async (name: string, payload: unknown) => { for (const listener of [...(mocks.listeners.get(name) ?? [])]) listener({ payload }); },
  listen: async (name: string, listener: (event: { payload: unknown }) => void) => {
    const all = mocks.listeners.get(name) ?? new Set();
    mocks.listeners.set(name, all.add(listener));
    return () => void all.delete(listener);
  },
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getAllWebviewWindows: async () => [{ label: "quick-composer" }],
  getCurrentWebviewWindow: () => ({ label: "quick-composer" }),
}));
vi.mock("./useQuickPickerMotion", () => ({ useQuickPickerMotion: () => {} }));
vi.mock("./QuickWorkspaceControls", () => ({ QuickWorkspaceControls: () => null }));
vi.mock("./QuickProjectIcon", () => ({ QuickProjectIcon: () => null, loadQuickProjectAppearance: () => ({}) }));
vi.mock("./QuickModelSelector", () => ({ QuickModelSelector: () => null }));
vi.mock("./useQuickAttachments", () => ({ useQuickAttachments: () => ({ files: [], clear: () => {} }) }));
vi.mock("../model/quickComposer", async (actual) => ({
  ...(await actual<object>()),
  loadQuickProjects: () => ["/tmp/project"],
  initialQuickChoice: () => ({ harness: "codex", model: "test" }),
  resolveQuickModel: () => ({ harness: "codex", id: "test", name: "Test model" }),
}));

import { findWork, saveWindows } from "../../app-update/openWork";
import { QuickComposer } from "./QuickComposer";

let root: Root;
const box = () => document.querySelector("textarea")!;
const open = () => act(async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(createElement(QuickComposer, { onShown: () => {} }));
});
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("names or keeps what was typed in the quick composer when an update restarts the app", async () => {
  await open();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "half a thought");
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(box().value).toBe("half a thought");
  const work = await findWork();
  await saveWindows();
  act(() => root.unmount());
  document.body.replaceChildren();
  await open();
  expect(work.length > 0 || box().value === "half a thought").toBe(true);
});
