// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { ChatSidebar } from "./ChatSidebar";

let host: HTMLDivElement;
let root: Root;
const acts = {
  onGoBack: vi.fn(), onGoForward: vi.fn(), onToggle: vi.fn(), onNewChat: vi.fn(), onSearch: vi.fn(), onAgents: vi.fn(), onProjects: vi.fn(), onArtifacts: vi.fn(),
  onScheduled: vi.fn(), onOpenProject: vi.fn(), onNewChatIn: vi.fn(), onAddProject: vi.fn(), onRemoveProject: vi.fn(), onOpenChat: vi.fn(),
  onRenameChat: vi.fn(), onPinChat: vi.fn(), onArchiveChat: vi.fn(), onDeleteChat: vi.fn(), onSettings: vi.fn(), onArchived: vi.fn(),
  onSaveChat: vi.fn(), onRemindChat: vi.fn(),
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
const menuOf = (id: string) => act(async () => host.querySelector(`[data-chat-row="${id}"]`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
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

it("saves a chat as Markdown from its menu", async () => {
  await show([chat("a"), chat("b", { cwd: "remote://oslo/home/ada/kit" })]);
  for (const id of ["a", "b"]) {
    await menuOf(id);
    await act(async () => item("Save as Markdown…")!.click());
    expect(acts.onSaveChat).toHaveBeenLastCalledWith(id);
    expect(item("Save as Markdown…")).toBeUndefined();
  }
});

it("sets a reminder for a chat, and takes it away again", async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 11, 0), toFake: ["Date"] });
  try {
    await show([chat("a"), chat("b", { cwd: "remote://oslo/home/ada/kit" })]);
    await menuOf("a");
    await act(async () => item("Remind me")!.click());
    const tomorrow = [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((entry) => entry.textContent!.startsWith("Tomorrow"))!;
    await act(async () => tomorrow.click());
    expect(acts.onRemindChat).toHaveBeenLastCalledWith("a", new Date(2026, 11, 24, 9, 0).getTime());

    await show([chat("a"), chat("b", { cwd: "remote://oslo/home/ada/kit" })], { remindAt: (id) => (id === "a" ? new Date(2026, 11, 24, 9, 0).getTime() : undefined) });
    expect(host.querySelector('[data-chat-row="a"] [aria-label^="Reminder on "]')).not.toBeNull();
    expect(host.querySelector('[data-chat-row="b"] [aria-label^="Reminder"]')).toBeNull();
    await menuOf("a");
    const cancel = [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((entry) => entry.textContent!.startsWith("Cancel reminder"))!;
    expect(cancel.textContent).toMatch(/Dec 24/);
    await act(async () => cancel.click());
    expect(acts.onRemindChat).toHaveBeenLastCalledWith("a", null);

    // Reminders are kept on this computer and know only the chats that are here.
    await menuOf("b");
    expect(item("Remind me")).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it("brings the open chat into view, also one far down the list", async () => {
  const seen: string[] = [];
  Element.prototype.scrollIntoView = function (this: HTMLElement) { seen.push(this.dataset.chatRow!); };
  const many = Array.from({ length: 200 }, (_, at) => chat(`c${at}`, { updatedAt: Date.now() - at * 1000 }));
  await show(many, { activeChatId: "c3" });
  expect(seen).toEqual(["c3"]);
  expect(rows()).toHaveLength(60);
  await show(many, { activeChatId: "c150" });
  expect(rows()).toContain("c150");
  expect(seen).toEqual(["c3", "c150"]);
  // A new answer somewhere must not pull the list back while you scroll.
  await show([...many.slice(1), chat("c0")], { activeChatId: "c150" });
  expect(seen).toEqual(["c3", "c150"]);
});

const kit = { path: "/kit", key: "kit", name: "Kit", color: "#0aa", repo: true };
const pen = { path: "/pen", key: "pen", name: "Pen", color: "#a0a", repo: false };
const inProjects: Partial<ComponentProps<typeof ChatSidebar>> = {
  projects: [kit, pen], projectOf: (cwd) => (cwd.startsWith("/kit") ? kit : cwd === "/pen" ? pen : null),
};
const under = (key: string) =>
  [...host.querySelectorAll<HTMLElement>(`[data-project-chats="${key}"] [data-project-chat]`)].map((row) => row.dataset.projectChat);
const fold = (name: string) => host.querySelector<HTMLElement>(`[aria-label="Chats in ${name}"][aria-expanded]`);

it("lists a project's chats under it, newest first, and keeps them in the chat list", async () => {
  await show([
    chat("old", { updatedAt: 10 }), chat("new", { updatedAt: 20, cwd: "/kit/worktree" }), chat("other", { cwd: "/pen" }),
    chat("loose", { cwd: "/else" }), chat("gone", { archived: true }), chat("hidden", { sidebarHidden: true }),
  ], inProjects);
  expect(under("kit")).toEqual(["new", "old"]);
  expect(under("pen")).toEqual(["other"]);
  expect(rows().sort()).toEqual(["loose", "new", "old", "other"]);
  await act(async () => host.querySelector<HTMLElement>('[data-project-chat="old"]')!.click());
  expect(acts.onOpenChat).toHaveBeenLastCalledWith("old");
  expect(acts.onOpenProject).not.toHaveBeenCalled();
});

it("folds a project's chats and remembers it", async () => {
  await show([chat("a")], inProjects);
  expect(fold("Pen")).toBeNull();
  expect(fold("Kit")!.getAttribute("aria-expanded")).toBe("true");
  await act(async () => fold("Kit")!.click());
  expect(under("kit")).toEqual([]);
  expect(acts.onOpenProject).not.toHaveBeenCalled();
  act(() => root.unmount());
  root = createRoot(host);
  await show([chat("a")], inProjects);
  expect(fold("Kit")!.getAttribute("aria-expanded")).toBe("false");
  expect(under("kit")).toEqual([]);
});

it("shows ten of a project's chats, and the project page for the rest", async () => {
  await show(Array.from({ length: 12 }, (_, at) => chat(`c${at}`, { updatedAt: 100 - at })), inProjects);
  expect(under("kit")).toHaveLength(10);
  await act(async () => [...host.querySelectorAll<HTMLElement>("[data-project-chats] button")].find((entry) => entry.textContent === "View all")!.click());
  expect(acts.onOpenProject).toHaveBeenLastCalledWith("/kit");
  await show([chat("a")], inProjects);
  expect(host.textContent).not.toContain("View all");
});

it("marks a chat a schedule started, and renames a chat where it was clicked", async () => {
  await show([chat("run", { automationId: "daily" }), chat("a")], inProjects);
  expect(host.querySelector('[data-project-chat="run"] [aria-label="Started by a scheduled task"]')).not.toBeNull();
  expect(host.querySelector('[data-project-chat="a"] [aria-label="Started by a scheduled task"]')).toBeNull();
  await act(async () => host.querySelector('[data-project-chat="a"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await act(async () => item("Rename")!.click());
  expect(host.querySelectorAll('[aria-label="Chat name"]')).toHaveLength(1);
  expect(host.querySelector('[data-project-chats="kit"] [aria-label="Chat name"]')).not.toBeNull();
});
