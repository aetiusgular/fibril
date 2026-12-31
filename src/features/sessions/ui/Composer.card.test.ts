// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block } from "../model/session";
import { Composer } from "./Composer";

vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const onSubmit = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async () => undefined });
  onSubmit.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const said = { id: "u", role: "user", text: "Plan it" } as Block;
const card = (status: string) => ({ id: "c", role: "assistant", text: "", orchestration: { status } }) as unknown as Block;
const show = (transcript: Block[]) => act(async () => root.render(createElement(Composer, {
  focused: false, harness: "claude", model: "", runtimeMode: "supervised", executionCwd: "~", transcript,
  onFocus: vi.fn(), onCwdChange: vi.fn(), onModelChange: vi.fn(), onRuntimeModeChange: vi.fn(), onSubmit,
} as never)));
const pill = () => host.querySelector<HTMLButtonElement>('[aria-label="Turn off Orchestrator mode"]');
const send = (text: string) => act(async () => {
  const box = host.querySelector("textarea")!;
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true }));
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
});

it("makes a new card of what is written under one that waits", async () => {
  await show([said, card("planning")]);
  expect(pill()).toBeNull();
  await show([said, card("ready")]);
  expect(pill()).not.toBeNull();
  await send("With Qwen, not Haiku");
  expect(onSubmit.mock.lastCall![0]).toBe("With Qwen, not Haiku");
  expect(JSON.stringify(onSubmit.mock.lastCall)).toContain('"intent":"orchestrate"');
});

it("asks a plain question when the pill is turned off, and is a plain box once the run began", async () => {
  await show([said, card("ready")]);
  await act(async () => pill()!.click());
  expect(pill()).toBeNull();
  await send("Why Haiku?");
  expect(JSON.stringify(onSubmit.mock.lastCall)).not.toContain('"orchestrate"');
  await show([said, card("ready"), { ...said, id: "u2" }]);
  expect(pill()).toBeNull();
  await show([said, card("ready")]);
  expect(pill()).not.toBeNull();
  await show([said, card("approved")]);
  expect(pill()).toBeNull();
});
