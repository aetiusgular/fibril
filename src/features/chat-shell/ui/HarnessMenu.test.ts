// @vitest-environment happy-dom
import { act, createElement, useMemo, useState } from "react";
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
const show = (more: { hotkeys?: boolean; onClose?: () => void } = {}) =>
  act(() => root.render(createElement(ModelSourceContext.Provider, { value: source }, createElement(HarnessMenu, {
    harness: "pi", model: "pi:Qwen4 35B", onChange: () => undefined, onSettings: () => undefined, onClose: () => undefined, ...more,
  }))));
const open = () => {
  show();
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

it("opens a long list at the model in use", () => {
  const seen: (string | null)[] = [];
  const own = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element) { seen.push(this.getAttribute("data-model-row")); };
  open();
  expect(seen).toEqual(["pi:Qwen4 35B"]);
  // Another harness has none in use, and the list stays where it is.
  act(() => [...document.querySelectorAll<HTMLButtonElement>('[data-menu-column="harnesses"] button')].find((one) => one.textContent?.includes("Codex"))!.click());
  expect(seen).toHaveLength(1);
  Element.prototype.scrollIntoView = own;
});

it("keeps the harness's mark where its name does not fit", () => {
  open();
  expect(box.querySelector("[data-harness-menu]")!.querySelectorAll("svg, img").length).toBeGreaterThan(2);
});

const menu = () => document.querySelector("[data-harness-popover]");
const press = (from: EventTarget = document.body) =>
  act(() => void from.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "Period", ctrlKey: true, bubbles: true, cancelable: true })));

it("opens and closes with its shortcut, and gives the cursor back", () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  const onClose = vi.fn();
  show({ hotkeys: true, onClose });
  press();
  expect(menu()).not.toBeNull();
  vi.advanceTimersByTime(200);
  press();
  expect(menu()).toBeNull();
  expect(onClose).toHaveBeenCalledOnce();
  vi.useRealTimers();
});

it("opens from the menu bar, once, when the page sees the keys too", () => {
  show({ hotkeys: true });
  act(() => void window.dispatchEvent(new Event("open_model_picker")));
  press();
  expect(menu()).not.toBeNull();
});

it("leaves the shortcut to the pane in front and to a program in the terminal", () => {
  show();
  press();
  act(() => void window.dispatchEvent(new Event("open_model_picker")));
  expect(menu()).toBeNull();
  show({ hotkeys: true });
  const terminal = document.body.appendChild(document.createElement("div"));
  terminal.className = "fibril-terminal";
  press(terminal);
  expect(menu()).toBeNull();
  terminal.remove();
});

it("stays shut in a chat that lies behind a page", () => {
  show({ hotkeys: true });
  box.setAttribute("aria-hidden", "true");
  press();
  act(() => void window.dispatchEvent(new Event("open_model_picker")));
  expect(menu()).toBeNull();
  box.removeAttribute("aria-hidden");
  press();
  expect(menu()).not.toBeNull();
});

it("names the machine a chat is on, and offers nothing that only works here", () => {
  const there: ModelSource = { ...source, machine: "buildbox", modelsFor: (harness) => [{ id: "pi:q", harness, nativeId: "q", name: "Qwen4 35B", place: "local" }] };
  act(() => root.render(createElement(ModelSourceContext.Provider, { value: there }, createElement(HarnessMenu, {
    harness: "pi", model: "pi:q", onChange: () => undefined, onSettings: () => undefined, onClose: () => undefined,
  }))));
  act(() => box.querySelector<HTMLButtonElement>("[data-harness-menu]")!.click());
  expect(document.querySelector('[data-model-row="pi:q"]')?.textContent).toBe("Qwen4 35BOn buildbox");
  expect(menu()?.textContent).not.toContain("Add through ACP");
});

it("stays at the harness that was picked when a machine answers with its models", async () => {
  vi.useFakeTimers();
  const asked: string[] = [];
  // A machine's answer makes a new source, as RemoteSession does.
  function OnMachine() {
    const [answers, setAnswers] = useState(0);
    const there = useMemo<ModelSource>(() => ({
      ...source, machine: "oslo",
      refresh: (harnesses) => { asked.push(...harnesses); setTimeout(() => setAnswers((n) => n + 1), 5); },
    }), [answers]);
    return createElement(ModelSourceContext.Provider, { value: there }, createElement(HarnessMenu, {
      harness: "pi", model: "pi:Qwen4 35B", onChange: () => undefined, onSettings: () => undefined, onClose: () => undefined,
    }));
  }
  act(() => root.render(createElement(OnMachine)));
  act(() => box.querySelector<HTMLButtonElement>("[data-harness-menu]")!.click());
  await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
  const harness = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-menu-column="harnesses"] button')].find((one) => one.textContent?.includes(name))!;
  act(() => harness("Codex").click());
  await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
  expect(harness("Codex").getAttribute("aria-current")).toBe("true");
  expect(asked).toEqual(["pi", "codex"]);
  vi.useRealTimers();
});

it("says when no one is signed in to a program on the machine, and what to run there", () => {
  const there = (signedIn?: boolean): ModelSource => ({ ...source, id: "remote:rig", machine: "rig", signedIn: (id) => (id === "claude" ? signedIn : undefined) });
  const showOn = (value: ModelSource) => act(() => root.render(createElement(ModelSourceContext.Provider, { value }, createElement(HarnessMenu, {
    harness: "claude", model: "claude:Mystery", onChange: () => undefined, onSettings: () => undefined, onClose: () => undefined,
  }))));
  showOn(there(false));
  act(() => box.querySelector<HTMLButtonElement>("[data-harness-menu]")!.click());
  const note = () => document.querySelector('[data-signed-out="claude"]')?.textContent;
  expect(note()).toContain("Claude Code is not signed in on rig.");
  expect(note()).toContain("claude auth login");
  expect([...document.querySelectorAll('[data-menu-column="harnesses"] button')].map((one) => one.textContent).filter((text) => text?.endsWith("sign in"))).toEqual(["Claude Codesign in"]);
  for (const said of [true, undefined]) {
    showOn(there(said));
    expect(note()).toBeUndefined();
  }
});
