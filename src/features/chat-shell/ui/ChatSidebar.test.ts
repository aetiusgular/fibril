// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { ChatSidebar } from "./ChatSidebar";

let host: HTMLDivElement;
let root: Root;
const acts = {
  onGoBack: vi.fn(), onGoForward: vi.fn(), onToggle: vi.fn(), onNewChat: vi.fn(), onSearch: vi.fn(), onAgents: vi.fn(), onArtifacts: vi.fn(),
  onScheduled: vi.fn(), onOpenProject: vi.fn(), onNewChatIn: vi.fn(), onAddProject: vi.fn(), onRemoveProject: vi.fn(), onOpenChat: vi.fn(),
  onRenameChat: vi.fn(), onPinChat: vi.fn(), onArchiveChat: vi.fn(), onDeleteChat: vi.fn(), onSettings: vi.fn(), onArchived: vi.fn(),
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  Object.values(acts).forEach((fn) => fn.mockReset());
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.replaceChildren(); vi.unstubAllGlobals(); });

const chat = (id: string, more: Partial<SessionSummary> = {}): SessionSummary =>
  ({ id, cwd: "/kit", harness: "pi", model: "", runtimeMode: "supervised", title: `Chat ${id}`, createdAt: 1, updatedAt: Date.now(), ...more });
const show = (chats: SessionSummary[], more: Partial<ComponentProps<typeof ChatSidebar>> = {}) => act(async () => root.render(createElement(ChatSidebar, {
  page: "chat", chats, stateOf: () => "idle", projectOf: () => null, projects: [], needsCount: 0, trafficLights: false, canGoBack: false, canGoForward: false, usage: null, ...acts, ...more,
})));
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-chat-row]")].map((row) => row.dataset.chatRow);
const item = (name: string) => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((entry) => entry.textContent === name);
const openMenu = () => act(async () => host.querySelector<HTMLElement>('[aria-label^="Group chats"]')!.click());

it("leaves archived chats out, and says where they are", async () => {
  await show([chat("a"), chat("b", { archived: true })]);
  expect(rows()).toEqual(["a"]);
  await openMenu();
  await act(async () => item("Archived chats…")!.click());
  expect(acts.onArchived).toHaveBeenCalledOnce();
  expect(item("Archived chats…")).toBeUndefined();
  // It opens a page and does not change how the list is put together.
  expect(host.querySelector('[aria-label="Group chats, now by date"]')).not.toBeNull();
});

it("says so when all chats are archived", async () => {
  await show([chat("b", { archived: true })]);
  expect(rows()).toEqual([]);
  expect(host.textContent).toContain("Chats you start show up here.");
});

it("groups the list the way it is told to and remembers it", async () => {
  await show([chat("a")]);
  await openMenu();
  await act(async () => item("By state")!.click());
  expect(host.querySelector('[aria-label="Group chats, now by state"]')).not.toBeNull();
  expect(localStorage.getItem("fibril.chatGroupBy")).toBe("state");
});
