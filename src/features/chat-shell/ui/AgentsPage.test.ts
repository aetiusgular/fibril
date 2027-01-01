// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import type { ChatState } from "../model/chatGroups";
import { AgentsPage } from "./AgentsPage";

let root: Root;
const chat = (id: string, more: Partial<Session> = {}): Session => ({ ...newSession("claude", "/kit"), id, title: `Chat ${id}`, blocks: [{ id: "u", role: "user", text: "go", startedAt: Date.now() }], ...more });
const show = (states: Record<string, ChatState>, sessions: Session[], more: Partial<Parameters<typeof AgentsPage>[0]> = {}) =>
  act(async () => root.render(createElement(AgentsPage, {
    sessions, stateOf: (id) => states[id] ?? "idle", projectOf: () => null, projects: [], lineOf: (id) => (id === "said" ? "The length filter runs twice" : ""),
    full: false, onFill: vi.fn(), onOpen: vi.fn(), onApproval: vi.fn(), ...more,
  })));
const card = (id: string) => document.querySelector(`[data-agent-card="${id}"]`)!.textContent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("says on a finished agent's card what its reply said", async () => {
  await show({ said: "done", quiet: "done", broke: "failed" }, [chat("said"), chat("quiet"), chat("broke")]);
  expect(card("said")).toContain("The length filter runs twice");
  expect(card("quiet")).toContain("Done");
  expect(card("broke")).toContain("Stopped with an error");
});

it("can have the whole window, and gives the sidebar back", async () => {
  const onFill = vi.fn();
  await show({}, [], { onFill });
  const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  act(() => button("Fill the window")!.click());
  expect(onFill).toHaveBeenCalledTimes(1);
  await show({}, [], { onFill, full: true });
  expect(button("Show the sidebar")).not.toBeNull();
});

it("puts a chat under Needs you when its state says so, and nowhere else", async () => {
  await show({ lead: "needs", asks: "needs", works: "working" }, [chat("lead"), chat("asks", { busy: true, blocks: [{ id: "a", role: "approval", text: "git clone", approval: { requestId: 1 } } as never] }), chat("works", { busy: true })]);
  const cards = (column: string) => [...document.querySelectorAll<HTMLElement>(`[data-agents-column="${column}"] [data-agent-card]`)].map((one) => one.dataset.agentCard).sort();
  expect(cards("needs")).toEqual(["asks", "lead"]);
  expect(cards("working")).toEqual(["works"]);
  expect(cards("done")).toEqual([]);
  expect(card("lead")).toContain("Waits for your answer");
  expect(card("asks")).toContain("Allow once");
});
