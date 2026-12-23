// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block } from "../../sessions/model/session";
import { AgentTranscript } from "../../sessions/ui/AgentTranscript";
import { ShellContext, type ShellContextValue } from "./ShellContext";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const ask = (id: string): Block => ({ id, role: "user", text: "Run ls", startedAt: Date.now() - 20_000, durationMs: 900 });
const failed = (id: string): Block => ({ id, role: "system", text: "The 'gpt-6.2-sol' model is not supported.", notice: "error" });
const show = (blocks: Block[], more: Partial<Parameters<typeof AgentTranscript>[0]> = {}) =>
  act(() => root.render(createElement(ShellContext.Provider, { value: {} as ShellContextValue }, createElement(AgentTranscript, { blocks, cwd: "/r", busy: false, harness: "pi", visible: true, ...more }))));
const notes = () => [...container.querySelectorAll<HTMLElement>("[data-failure]")];
const button = (note: HTMLElement, name: string) => [...note.querySelectorAll("button")].find((one) => one.textContent === name);

it("shows why a reply stopped as an error, with ways on", () => {
  const onRetryLastTurn = vi.fn();
  const menu = vi.fn();
  window.addEventListener("open_model_picker", menu);
  show([ask("u"), failed("e")], { onRetryLastTurn });
  expect(notes().map((note) => note.getAttribute("role"))).toEqual(["alert"]);
  expect(notes()[0].textContent).toContain("not supported");
  act(() => button(notes()[0], "Switch model")!.click());
  expect(menu).toHaveBeenCalledTimes(1);
  act(() => button(notes()[0], "Try again")!.click());
  expect(onRetryLastTurn).toHaveBeenCalledTimes(1);
  window.removeEventListener("open_model_picker", menu);
});

it("offers to try again only for the last message, and not while the agent works", () => {
  show([ask("u"), failed("e"), ask("u2"), failed("e2")], { onRetryLastTurn: vi.fn() });
  expect(notes().map((note) => !!button(note, "Try again"))).toEqual([false, true]);
  show([ask("u"), failed("e")], { onRetryLastTurn: vi.fn(), busy: true });
  expect(notes().some((note) => !!button(note, "Try again"))).toBe(false);
});

it("says in plain words that nothing answers at a model's address, above the error itself", () => {
  show([ask("u"), { ...failed("e"), text: "Connection error.: connect ECONNREFUSED 127.0.0.1:8899" }]);
  expect([...notes()[0].querySelectorAll("p")].map((line) => line.textContent)).toEqual(["Nothing answers at 127.0.0.1:8899.", "Connection error.: connect ECONNREFUSED 127.0.0.1:8899"]);
});
