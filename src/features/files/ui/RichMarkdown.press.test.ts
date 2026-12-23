// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RichMarkdown } from "./RichMarkdown";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), convertFileSrc: (path: string) => path }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let done = () => {};
afterEach(() => done());

/** A press goes to the button it began on, so the button must still be there when it ends. */
it("keeps its buttons while a press makes its pane the active one", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  done = () => { act(() => root.unmount()); host.remove(); };
  const show = (active: boolean, text = "Words\n") => act(async () => root.render(createElement(RichMarkdown, {
    text, path: "/p/a.md", cwd: "/p", active, onText: () => {}, onSave: () => {}, onRefuse: () => {}, host: { current: null }, flushRef: { current: () => {} },
  })));
  await show(false);
  const names = ["Bold", "Checklist", "Add a block"];
  const buttons = () => names.map((name) => host.querySelector(`[aria-label="${name}"]`));
  const before = buttons();
  expect(before.every(Boolean)).toBe(true);
  await show(true);
  await show(true, "**Words**\n");
  buttons().forEach((button, at) => expect(button === before[at], names[at]).toBe(true));
});
