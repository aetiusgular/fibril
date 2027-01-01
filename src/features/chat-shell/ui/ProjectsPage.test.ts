// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { loadRecents, rememberProject } from "../../projects/model/recents";
import type { ShellProject } from "./ChatSidebar";
import { ProjectsPage } from "./ProjectsPage";

let host: HTMLDivElement;
let root: Root;
const acts = { onOpen: vi.fn(), onPin: vi.fn(), onMenu: vi.fn(), onPutBack: vi.fn(), onNew: vi.fn() };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  Object.values(acts).forEach((fn) => fn.mockReset());
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const project = (name: string): ShellProject => ({ path: `/work/${name}`, key: `/work/${name}`, name, color: "#888", repo: false });
const [agora, kit, poc, old] = ["agora", "kit", "poc", "old"].map(project);
const chat = (id: string, cwd: string, updatedAt: number, more: Partial<SessionSummary> = {}): SessionSummary =>
  ({ id, cwd, harness: "pi", model: "", runtimeMode: "supervised", title: id, createdAt: 1, updatedAt, ...more });
const show = (more: Partial<ComponentProps<typeof ProjectsPage>> = {}) => act(async () => root.render(createElement(ProjectsPage, {
  projects: [agora, kit, poc], removed: [], pinned: new Set([agora.key]), openedAt: new Map(), chats: [],
  projectOf: (cwd: string) => [agora, kit, poc, old].find((entry) => entry.path === cwd) ?? null, ...acts, ...more,
})));
const names = (section: string) => [...host.querySelectorAll<HTMLElement>(`[aria-label="${section}"] [data-projects-row]`)].map((row) => row.dataset.projectsRow!.split("/").pop());
const press = (label: string) => act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
const find = (text: string) => act(async () => {
  const box = host.querySelector<HTMLInputElement>('[aria-label="Find a project"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

it("lists the pinned ones and, under them, all the others, last used first", async () => {
  await show({ chats: [chat("a", poc.path, 50), chat("b", poc.path, 40), chat("c", poc.path, 99, { archived: true })], openedAt: new Map([[kit.key, 20]]) });
  expect(names("Pinned")).toEqual(["agora"]);
  expect(names("Not pinned")).toEqual(["poc", "kit"]);
  // An archived chat does not count.
  expect(host.querySelector(`[data-projects-row="${poc.key}"]`)!.textContent).toContain("2 chats");
});

it("has one list while nothing is pinned", async () => {
  await show({ pinned: new Set() });
  expect(names("All projects")).toHaveLength(3);
  expect(names("Pinned")).toEqual([]);
});

it("opens a project, pins it and brings up its menu, each on its own", async () => {
  await show();
  await act(async () => host.querySelector<HTMLElement>(`[data-projects-row="${kit.key}"] button`)!.click());
  expect(acts.onOpen).toHaveBeenCalledExactlyOnceWith(kit.path);
  await press("Pin kit");
  await press("Unpin agora");
  expect(acts.onPin.mock.calls).toEqual([[kit.path], [agora.path]]);
  await press("Actions for poc");
  expect(acts.onMenu).toHaveBeenCalledExactlyOnceWith(poc.path, expect.any(Number), expect.any(Number));
  expect(acts.onOpen).toHaveBeenCalledOnce();
});

it("finds by name and by folder, also among the removed ones", async () => {
  await show({ removed: [old] });
  await find("OLD");
  expect([names("Pinned"), names("Not pinned"), names("Removed from the sidebar")]).toEqual([[], [], ["old"]]);
  await find("/work/k");
  expect(names("All projects")).toEqual(["kit"]);
  await find("zzz");
  expect(host.textContent).toContain("Nothing matches.");
});

it("puts a removed project back", async () => {
  await show({ removed: [old] });
  expect(host.querySelector('[aria-label="Pin old"]')).toBeNull();
  await press("Put old back");
  expect(acts.onPutBack).toHaveBeenCalledExactlyOnceWith(old.path);
});

it("says so when there are none", async () => {
  await show({ projects: [], pinned: new Set() });
  expect(host.textContent).toContain("No projects yet.");
});

it("does not lose a project when many are opened after it", () => {
  for (let i = 0; i < 30; i += 1) rememberProject(`/work/p${i}`);
  expect(loadRecents()).toHaveLength(30);
});
