// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ModelSourceContext, type ModelSource } from "../../sessions/ui/modelSource";
import { HarnessMenu } from "./HarnessMenu";

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

const names = ["Qwen4 35B", "Mistral 5 Nano", "Mystery"];
const source: ModelSource = {
  modelsFor: (harness) => names.map((name) => ({ id: `${harness}:${name}`, harness, nativeId: name, name })) as ReturnType<ModelSource["modelsFor"]>,
  resolve: (harness, id) => ({ id: id ?? "", harness, nativeId: "q", name: "Qwen4 35B" }) as ReturnType<ModelSource["resolve"]>,
  find: () => undefined, available: () => true, probed: () => true, refresh: () => undefined,
};
const open = () => {
  act(() => root.render(createElement(ModelSourceContext.Provider, { value: source }, createElement(HarnessMenu, {
    harness: "pi", model: "pi:Qwen4 35B", onChange: () => undefined, onSettings: () => undefined, onClose: () => undefined,
  }))));
  act(() => box.querySelector<HTMLButtonElement>("[data-harness-menu]")!.click());
};
const type = (key: string) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

it("goes to the harness that starts with what is typed", () => {
  open();
  const first = document.querySelector<HTMLElement>('[data-menu-column="harnesses"] button')!;
  act(() => first.focus());
  type("o"); type("p");
  expect(document.activeElement?.textContent).toContain("OpenCode");
});

it("goes to a model the same way, by more than its first letter", () => {
  open();
  const first = document.querySelector<HTMLElement>('[data-menu-column="models"] button')!;
  act(() => first.focus());
  type("m"); type("y");
  expect(document.activeElement?.textContent).toContain("Mystery");
});

it("keeps the harness's mark where its name does not fit", () => {
  open();
  expect(box.querySelector("[data-harness-menu]")!.querySelectorAll("svg, img").length).toBeGreaterThan(2);
});
