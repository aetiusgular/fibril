// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("../../source-control/hooks/useProjectBranches", () => ({ useProjectBranchesState: () => ({ branches: undefined, settled: true }) }));
import { HARNESSES } from "../model/session";
import { Composer } from "./Composer";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

// A chat that keeps only tool rules has one row for tools, which stands in the menu itself, beside groups such as More.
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

it("has the same rows in the same order for every agent", async () => {
  const noop = () => {};
  const names = async (harness: string) => {
    await act(async () => root.render(createElement(Composer, {
      key: harness, focused: true, harness, model: "m", runtimeMode: "supervised", cwd: "/repo", executionCwd: "/repo", sessionId: "s1",
      hideProjectPicker: true, hideBranchPicker: true, canSaveDraft: true, onSaveDraft: noop, skillRecording: true,
      pickUp: { harness, cwd: "/repo", bound: new Map(), onPick: async () => {} },
      onToolAccessChange: noop, onExtraDirsChange: noop, onDisabledMcpServersChange: noop, onDisabledSkillsChange: noop, onDisabledPluginsChange: noop,
      onFocus: noop, onCwdChange: noop, onModelChange: noop, onRuntimeModeChange: noop, onSubmit: noop,
    } as never)));
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Add files or choose a mode"]')!.click());
    const inside = (place: string) => [...document.querySelectorAll(`${place} button`)].map((button) => button.querySelector(".truncate")?.textContent);
    const menu = inside("[data-plus-menu]");
    await act(async () => document.querySelector<HTMLElement>("[data-plus-group=tools]")!.click());
    const tools = inside('[role="group"][aria-label="Tools"]');
    const opened: (string | null | undefined)[] = [];
    for (const name of tools) {
      await act(async () => [...document.querySelectorAll<HTMLElement>('[role="group"][aria-label="Tools"] button')].find((button) => button.textContent?.startsWith(name!))!.click());
      opened.push(document.querySelector('[role="dialog"]')?.getAttribute("aria-label"));
    }
    expect(opened, harness).toEqual(tools);
    return [...menu, ...tools];
  };
  const expected = ["Upload file", "Add folder", "Record a skill", "Pick up a session", "Tools", "Use my Chrome", "Plan mode", "Research", "More", "Connectors", "Skills", "Plugins", "Tool access"];
  for (const harness of HARNESSES) expect(await names(harness), harness).toEqual(expected);
});
