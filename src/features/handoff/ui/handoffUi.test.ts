// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false }));

import { HandoffCard, HandoffNoticeBar } from "../../chat-shell/ui/Handoff";
import type { Block, HandoffMeta } from "../../sessions/model/session";
import { handoffEngines } from "../model/engines";
import { HandoffEngines } from "./HandoffEngines";

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });
const show = (element: Parameters<Root["render"]>[0]) => act(async () => root.render(element));
const press = (name: string) => act(async () => { [...box.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") ?? button.textContent) === name)!.click(); });
const type = (value: string) => act(async () => {
  const input = box.querySelector<HTMLInputElement>("input[aria-label='Command of a handoff engine']")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("shows what an engine starts before it is added, and goes back to Fibril when it is removed", async () => {
  invoke.mockResolvedValue(JSON.stringify({ protocol: 1, name: "derm", tools: [{ name: "kit", command: "/bin/kit", args: ["serve"] }] }));
  await show(createElement(HandoffEngines));
  const chosen = () => box.querySelector("input:checked")!.closest("li")!.dataset.handoffEngine;
  expect(chosen()).toBe("Fibril");
  await type("node /x/derm.mjs");
  await press("Look at it");
  expect(box.textContent).toContain("kit: /bin/kit serve");
  expect(handoffEngines().engines).toEqual([]);
  await press("Add and use it");
  expect(chosen()).toBe("derm");
  expect(box.textContent).toContain("Brings kit to every chat");
  await press("Remove derm");
  expect(chosen()).toBe("Fibril");
});

it("says why an engine was not added", async () => {
  invoke.mockRejectedValue("nope was not found on this computer.");
  await show(createElement(HandoffEngines));
  await type("nope");
  await press("Look at it");
  expect(box.querySelector("[role=alert]")!.textContent).toContain("was not found");
});

it("lets the person send only a recap, or the chat after all", async () => {
  const chosen = vi.fn();
  const notice = { title: "t", detail: "d", recap: "#1 Person: hi", leaves: true, back: { harness: "pi" as const } };
  await show(createElement(HandoffNoticeBar, { notice: { ...notice, goes: "history" }, onUndo: () => undefined, onRecapOnly: chosen }));
  await press("See what goes");
  expect(box.textContent).toContain("#1 Person: hi");
  await press("Send only a recap");
  await show(createElement(HandoffNoticeBar, { notice: { ...notice, goes: "recap" }, onUndo: () => undefined, onRecapOnly: chosen }));
  await press("Send the chat");
  expect(chosen.mock.calls).toEqual([[true], [false]]);
});

it("names who wrote the handoff, and says when an engine did not", async () => {
  const card = (meta: Partial<HandoffMeta>) => {
    const block: Block = { id: "h", role: "handoff", text: "#1 Person: ![x](http://a/b.png)", handoff: { from: "pi", to: "claude", status: "ready", mode: "history", shown: 3, total: 9, lookup: true, ...meta } };
    return createElement(HandoffCard, { block, blocks: [block], onSendHistory: () => undefined });
  };
  await show(card({}));
  expect(box.textContent).toContain("3 of 9 entries, the rest can be looked up");
  expect(box.textContent).not.toContain("#1 Person");
  await act(async () => box.querySelector<HTMLButtonElement>("section button")!.click());
  // Shown as it was sent. A picture in it is not loaded.
  expect(box.textContent).toContain("![x](http://a/b.png)");
  expect(box.querySelector("img")).toBeNull();
  expect(box.textContent).not.toContain("Send the chat too");
  await show(card({ engine: "derm" }));
  expect(box.textContent).toContain("Written by derm");
  await show(card({ engine: "derm", trouble: "derm was not found." }));
  expect(box.querySelector("[role=alert]")!.textContent).toContain("derm did not write it, so Fibril sent its own. derm was not found.");
});
