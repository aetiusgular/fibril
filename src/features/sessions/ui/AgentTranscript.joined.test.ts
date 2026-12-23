// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetHarnessModelOverlays, setHarnessModels } from "../model/models";
import type { Block } from "../model/session";
import { ShellContext, type ShellContextValue } from "../../chat-shell/ui/ShellContext";
import { AgentTranscript } from "./AgentTranscript";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); resetHarnessModelOverlays(); });

const START = Date.UTC(2026, 11, 22, 12, 0);
const model = { harness: "pi" as const, id: "qwen4", name: "Qwen4 35B" };
const turn = (done: boolean): Block[] => [
  { id: "u1", role: "user", text: "Run make", startedAt: START, turnModel: model, ...(done ? { durationMs: 42_000 } : {}) },
  { id: "c", role: "tool", text: "make", tool: { callId: "c", title: "make", kind: "execute", command: "make", status: done ? "completed" : "in_progress", startedAt: START } },
  { id: "s1", role: "user", text: "Then say mango", sentAt: START + 9_000, turnModel: model },
  ...(done ? [{ id: "a", role: "assistant" as const, text: "mango" }] : []),
];
const show = (blocks: Block[], busy = false) => act(() => root.render(createElement(AgentTranscript, { blocks, busy, harness: "pi", visible: true })));
const rows = () => [...container.querySelectorAll<HTMLElement>("[data-turn-actions]")];

it("closes a turn that took in a message under its last reply", () => {
  show(turn(true));
  expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual(["Qwen4 35B worked for 42s"]);
  const reply = [...container.querySelectorAll(".agent-markdown")].find((entry) => entry.textContent?.includes("mango"))!;
  expect(reply.compareDocumentPosition(rows()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("names the model of the turn a message joined, where the message does not", () => {
  show(turn(true).map(({ turnModel, ...block }) => (block.id === "s1" ? block : { ...block, ...(turnModel ? { turnModel } : {}) }) as Block));
  expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual(["Qwen4 35B worked for 42s"]);
});

it("still lets you copy what was said before the message came in", () => {
  const blocks = turn(true);
  blocks.splice(1, 0, { id: "p", role: "assistant", text: "On it." });
  show(blocks);
  expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual(["Qwen4 35B", "Qwen4 35B worked for 42s"]);
});

it("does not call the work stopped while the turn it belongs to runs on", () => {
  act(() => root.render(createElement(ShellContext.Provider, { value: {} as ShellContextValue }, createElement(AgentTranscript, { blocks: turn(false), busy: true, harness: "pi", visible: true }))));
  const card = container.querySelector("[data-command-card]")!;
  expect(card.getAttribute("data-command-card")).toBe("running");
  expect(card.textContent).not.toContain("stopped");
  // One clock for the whole turn, under its newest message.
  expect(container.textContent!.match(/working for/g)).toHaveLength(1);
});

it("names a turn's model as the list does now, where it was written down before the list was there", () => {
  setHarnessModels("pi", [{ id: "pi:rig/qwen4-35b", harness: "pi", nativeId: "rig/qwen4-35b", name: "Qwen4 35B" }]);
  const early = { harness: "pi" as const, id: "pi:rig/qwen4-35b", name: "rig/qwen4-35b" };
  show([{ id: "u", role: "user", text: "go", startedAt: START, durationMs: 5_000, turnModel: early }, { id: "a", role: "assistant", text: "ok" }]);
  expect(rows()[0].getAttribute("aria-label")).toBe("Qwen4 35B worked for 5s");
});

it("opens a turn's folded work on its steps, and does not say the same line twice", () => {
  const read = (id: string, file: string): Block => ({ id, role: "tool", text: `Read ${file}`, tool: { callId: id, title: `Read ${file}`, kind: "read", status: "completed" } });
  const inShell = (blocks: Block[]) =>
    act(() => root.render(createElement(ShellContext.Provider, { value: {} as ShellContextValue }, createElement(AgentTranscript, { blocks, harness: "pi", visible: true }))));
  const user: Block = { id: "u", role: "user", text: "look", startedAt: START, durationMs: 5_000, turnModel: model };
  const folds = () => [...container.querySelectorAll<HTMLElement>("button[aria-expanded]")].filter((button) => /^Read/.test(button.textContent ?? ""));

  inShell([user, read("a", "one.md"), read("b", "two.md"), { id: "t", role: "assistant", text: "done" }]);
  act(() => folds()[0].click());
  expect(folds().filter((button) => button.textContent!.includes("Read 2 files"))).toHaveLength(1);
  expect(container.textContent).toContain("one.md");
  expect(container.textContent).toContain("two.md");
});

it("does not say it is thinking while it waits for your answer", () => {
  const ask: Block = { id: "w", role: "tool", text: "Write a.html", approval: { requestId: 1 }, tool: { callId: "w", title: "Write a.html", kind: "edit", status: "pending", preview: { kind: "write", path: "/repo/a.html" } } };
  const blocks: Block[] = [{ id: "u", role: "user", text: "write it", startedAt: START, turnModel: model }, { id: "r", role: "reasoning", text: "I will write the file." }];
  const inShell = (more: Block[]) =>
    act(() => root.render(createElement(ShellContext.Provider, { value: {} as ShellContextValue }, createElement(AgentTranscript, { blocks: [...blocks, ...more], busy: true, harness: "pi", visible: true }))));
  inShell([]);
  expect(container.textContent).toMatch(/Thinking/);
  inShell([ask]);
  expect(container.textContent).toContain("Pi wants to change a file");
  expect(container.textContent).not.toMatch(/Thinking/);
});
