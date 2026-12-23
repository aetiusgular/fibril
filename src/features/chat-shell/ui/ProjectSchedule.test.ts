// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Automation } from "../../automations/model/automations";
import type { ShellProject } from "./ChatSidebar";

const store = vi.hoisted(() => ({ tasks: [] as unknown[], save: vi.fn(async (draft: unknown) => draft) }));
vi.mock("../../automations/model/automations", async (original) => ({
  ...(await original<typeof import("../../automations/model/automations")>()),
  peekAutomations: () => null,
  listAutomations: async () => store.tasks,
  listAutomationRuns: async () => [],
  subscribeAutomations: () => () => undefined,
  saveAutomation: store.save,
}));
const { ProjectSchedule } = await import("./ProjectSchedule");

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  store.save.mockClear();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

const project = (name: string): ShellProject => ({ path: `/code/${name}`, key: `/code/${name}`, name, color: "#e06", repo: true });
const projects = [project("gate-kit"), project("search-kit")];
const task = (id: string, cwd: string) => ({ id, name: `Task ${id}`, prompt: "p", cwd, enabled: true, nextRunAt: 5, updatedAt: 1, harness: "pi", model: "pi:default", triggers: [{ kind: "time", scheduleKind: "daily", time: "03:40", timezone: "UTC", weekdays: [] }] }) as unknown as Automation;
const show = (path?: string) => act(async () => root.render(createElement(ProjectSchedule, {
  path, projects, projectOf: (cwd: string) => projects.find((entry) => entry.path === cwd) ?? null,
  sayOf: () => "", onLaunch: () => undefined, onOpenChat: () => undefined, onEdit: () => undefined, onAddProject: () => undefined,
})));
const rows = () => [...box.querySelectorAll("[data-scheduled-task]")].map((row) => row.textContent ?? "");
const type = (text: string) => act(() => {
  const input = box.querySelector<HTMLInputElement>('input[aria-label="Schedule a task"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

it("lists one project's tasks on its page", async () => {
  store.tasks = [task("a", "/code/gate-kit"), task("b", "/code/search-kit")];
  await show("/code/gate-kit");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toContain("Task a");
});

it("lists every project's tasks on the sidebar's page, each with its project", async () => {
  store.tasks = [task("a", "/code/gate-kit"), task("b", "/code/search-kit"), task("c", "/gone")];
  await show();
  expect(rows()).toHaveLength(3);
  expect(rows().find((row) => row.includes("Task a"))).toContain("gate-kit");
  expect(rows().find((row) => row.includes("Task b"))).toContain("search-kit");
});

it("schedules in the project picked there", async () => {
  store.tasks = [];
  await show();
  const pick = box.querySelector<HTMLSelectElement>('select[aria-label="Project"]')!;
  act(() => { pick.value = "/code/search-kit"; pick.dispatchEvent(new Event("change", { bubbles: true })); });
  type("every day at 9:05, say hello");
  await submit();
  expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/code/search-kit", workspaceMode: "worktree" }));
});

it("asks for a folder where there is no project to run in", async () => {
  await act(async () => root.render(createElement(ProjectSchedule, {
    projects: [], projectOf: () => null, sayOf: () => "", onLaunch: () => undefined, onOpenChat: () => undefined, onEdit: () => undefined, onAddProject: () => undefined,
  })));
  expect(box.textContent).toContain("Open a folder");
  expect(box.querySelector('input[aria-label="Schedule a task"]')).toBeNull();
});

it("takes no task for a project on another machine, and says why", async () => {
  store.tasks = [];
  const there: ShellProject = { ...project("build-kit"), path: "remote://rig/home/node/build-kit", key: "remote://rig/home/node/build-kit", machine: "rig" };
  const draw = (path?: string) => act(async () => root.render(createElement(ProjectSchedule, {
    path, projects: [there, ...projects], projectOf: () => there, sayOf: () => "", onLaunch: () => undefined, onOpenChat: () => undefined, onEdit: () => undefined, onAddProject: () => undefined,
  })));
  await draw(there.path);
  expect(box.querySelector("form")).toBeNull();
  expect(box.textContent).toContain("started by this computer");

  // On the page of all projects it cannot be picked either.
  await draw();
  expect([...box.querySelectorAll('select[aria-label="Project"] option')].map((option) => option.textContent)).toEqual(["gate-kit", "search-kit"]);
});
