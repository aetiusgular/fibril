// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("../../source-control/hooks/useProjectBranches", () => ({ useProjectBranchesState: () => ({ branches: undefined, settled: true }) }));
import { Composer } from "./Composer";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

// Pi has one row for tools, which stands in the menu itself, beside groups such as More.
it("has one side menu open at a time when a row stands outside its group", async () => {
  const noop = () => {};
  await act(async () => root.render(createElement(Composer, {
    focused: true, harness: "pi", model: "pi:a/b", runtimeMode: "supervised", cwd: "/repo", executionCwd: "/repo", sessionId: "s1",
    hideProjectPicker: true, hideBranchPicker: true, onToolAccessChange: noop, canSaveDraft: true, onSaveDraft: noop,
    onFocus: noop, onCwdChange: noop, onModelChange: noop, onRuntimeModeChange: noop, onSubmit: noop,
  } as never)));
  const press = (find: () => HTMLElement | null | undefined) => act(async () => find()!.click());
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>("[data-plus-menu] button")].find((button) => button.textContent?.startsWith(name));
  const more = () => document.querySelector('[role="group"][aria-label="More"]');
  const access = () => document.querySelector('[role="dialog"][aria-label="Tool access"]');
  await press(() => host.querySelector<HTMLElement>('[aria-label="Add files or choose a mode"]'));
  await press(() => row("More"));
  expect(more()).not.toBeNull();
  await press(() => row("Tool access"));
  expect(access()).not.toBeNull();
  expect(more()).toBeNull();
  await press(() => row("More"));
  expect(more()).not.toBeNull();
  expect(access()).toBeNull();
});
