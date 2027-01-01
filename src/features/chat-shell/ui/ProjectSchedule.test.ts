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
const far = vi.hoisted(() => ({
  tasks: undefined as unknown, open: vi.fn(), page: vi.fn(),
  save: vi.fn(async (_task: unknown) => undefined), change: vi.fn(async (_id: string, _change: (task: object) => object) => undefined), enable: vi.fn(async (_id: string, _on: boolean) => undefined),
}));
vi.mock("../../connections/model/machineTasks", async (original) => ({
  ...(await original<typeof import("../../connections/model/machineTasks")>()),
  useMachineTasks: () => far.tasks,
  saveMachineTask: far.save,
  changeMachineTask: far.change,
  enableMachineTask: far.enable,
  machineTaskLine: () => "every day at 3:40, look around",
}));
vi.mock("../../connections/model/machineModels", () => {
  const model = { id: "pi:there", harness: "pi", name: "Qwen there", nativeId: "there", settings: [] };
  const source = { id: "remote:rig", machine: "rig", modelsFor: (id: string) => (id === "pi" ? [model] : []), resolve: () => model, find: () => model, available: () => true, probed: () => true, refresh: () => undefined };
  return { useMachineModels: (machine: unknown) => (machine ? { source, harnesses: ["pi"] } : { harnesses: [] }) };
});
vi.mock("../../connections/model/connections", async (original) => ({
  ...(await original<typeof import("../../connections/model/connections")>()),
  knownRemoteMachine: (environmentId: string) => ({ id: "m", environmentId, name: environmentId }),
}));
vi.mock("../model/chatHome", () => ({ isChatHome: (path: string) => path.startsWith("/app/chats/"), newChatHome: async () => "/app/chats/new", keepChatHome: async () => undefined }));
const { ProjectSchedule } = await import("./ProjectSchedule");

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  store.save.mockClear();
  far.tasks = { tasks: [], runs: [], old: new Set(), away: new Set() };
  for (const spy of [far.open, far.page, far.save, far.change, far.enable]) spy.mockClear();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

const project = (name: string): ShellProject => ({ path: `/code/${name}`, key: `/code/${name}`, name, color: "#e06", repo: true });
const projects = [project("gate-kit"), project("search-kit")];
const task = (id: string, cwd: string) => ({ id, name: `Task ${id}`, prompt: "p", cwd, enabled: true, nextRunAt: 5, updatedAt: 1, harness: "pi", model: "pi:default", triggers: [{ kind: "time", scheduleKind: "daily", time: "03:40", timezone: "UTC", weekdays: [] }] }) as unknown as Automation;
const show = (path?: string) => act(async () => root.render(createElement(ProjectSchedule, {
  path, projects, projectOf: (cwd: string) => projects.find((entry) => entry.path === cwd) ?? null,
  sayOf: () => "", needsYou: () => false, onLaunch: () => undefined, onOpenChat: () => undefined, onEdit: () => undefined,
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

it("needs no project: a task typed there gets a folder of its own", async () => {
  store.tasks = [];
  for (const some of [[], projects]) {
    await act(async () => root.render(createElement(ProjectSchedule, {
      projects: some, projectOf: () => null, sayOf: () => "", needsYou: () => false, onLaunch: () => undefined, onOpenChat: () => undefined, onEdit: () => undefined,
    })));
    type("every day at 9:05, say hello");
    await submit();
    expect(store.save).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: "/app/chats/new", workspaceMode: "current" }));
  }
  expect(store.save).toHaveBeenCalledTimes(2);
});

it("says nothing of a folder for a task without a project, and changes it in the form", async () => {
  store.tasks = [task("a", "/app/chats/m1-abcd")];
  await draw();
  expect(rows()[0]).toContain("Every day at");
  expect(rows()[0]).not.toContain("m1-abcd");
  await act(async () => box.querySelector<HTMLElement>('[data-scheduled-task="a"] button')!.click());
  expect(far.page).not.toHaveBeenCalled();
  const form = document.querySelector("[data-task-dialog]")!;
  const words = form.querySelector<HTMLTextAreaElement>('[aria-label="Instructions"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(words, "Something else"); words.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => void form.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ id: "a", cwd: "/app/chats/m1-abcd", prompt: "Something else" }));
});

const there: ShellProject = { ...project("build-kit"), path: "remote://rig/home/node/build-kit", key: "remote://rig/home/node/build-kit", machine: "rig" };
const draw = (path?: string) => act(async () => root.render(createElement(ProjectSchedule, {
  path, projects: [there, ...projects], projectOf: (cwd: string) => [there, ...projects].find((entry) => entry.path === cwd) ?? null,
  sayOf: () => "All green", needsYou: (id: string) => id === "chat-9", onLaunch: () => undefined, onOpenChat: far.open, onEdit: far.page,
})));
const button = (name: string) => [...document.querySelectorAll("button")].find((entry) => entry.textContent === name)!;
const field = () => box.querySelector<HTMLInputElement>('input[aria-label="Schedule a task"]')!;

it("schedules on the machine a project is on, with a model that machine has", async () => {
  store.tasks = [];
  await draw(there.path);
  expect(box.textContent).toContain("starts it, also while this computer is off");
  await type("every day at 9:05, say hello");
  expect(box.textContent).toContain("also while this computer is off, in its own worktree. It asks first");
  expect(box.querySelector("[data-model-name]")!.textContent).toBe("Qwen there");
  await submit();
  expect(far.save).toHaveBeenCalledWith(expect.objectContaining({
    cwd: there.path, line: "every day at 9:05, say hello", prompt: expect.stringMatching(/^say hello/i), harness: "pi", model: "pi:there", ownWorktree: true, runtimeMode: "supervised",
    triggers: [expect.objectContaining({ scheduleKind: "daily", time: "09:05" })],
  }));
  expect(store.save).not.toHaveBeenCalled();
  expect(field().value).toBe("");
});

it("saves nothing of a line that it cannot read to the end, and says which part", async () => {
  store.tasks = [];
  await draw(there.path);
  await type("every tuesday at 13:42 until march, scan");
  expect(box.textContent).toContain("I could not read “until march”");
  await submit();
  expect(far.save).not.toHaveBeenCalled();
  await type("every tuesday and friday at 13:42, scan");
  expect(box.textContent).toContain("Tuesdays and Fridays at 1:42 PM, started by");
  await submit();
  expect(far.save).toHaveBeenCalledWith(expect.objectContaining({ prompt: "Scan", triggers: [expect.objectContaining({ dayOfWeek: 2 }), expect.objectContaining({ dayOfWeek: 5 })] }));
});

it("lists a machine's tasks and runs beside this computer's, and changes them where they are", async () => {
  store.tasks = [task("a", "/code/gate-kit")];
  far.tasks = { tasks: [{ ...task("m", there.path), id: "rig:m", name: "Task m" }], runs: [{ id: "rig:r", automationId: "rig:m", trigger: "scheduled", scheduledFor: 1, createdAt: 1, status: "succeeded", sessionId: "chat-9" }], old: new Set(), away: new Set() };
  await draw();
  expect(rows()).toHaveLength(2);
  expect(rows().find((row) => row.includes("Task m"))).toContain("build-kit on ");
  await act(async () => box.querySelector<HTMLElement>("[data-scheduled-run]")!.click());
  expect(far.open).toHaveBeenCalledWith("chat-9");
  await act(async () => box.querySelector<HTMLElement>('[data-scheduled-task="rig:m"] [role="switch"]')!.click());
  expect(far.enable).toHaveBeenCalledWith("rig:m", false);

  // It is changed in the words it was made with; one on this computer has its page.
  await act(async () => box.querySelector<HTMLElement>('[data-scheduled-task="a"] button')!.click());
  expect(far.page).toHaveBeenCalledWith("a");
  await act(async () => box.querySelector<HTMLElement>('[data-scheduled-task="rig:m"] button')!.click());
  expect(field().value).toBe("every day at 3:40, look around");
  expect(box.querySelector('select[aria-label="Project"]')).toBeNull();
  await type("every day at 4:40, look around");
  expect(button("Save")).toBeDefined();
  await submit();
  expect(far.save).not.toHaveBeenCalled();
  expect(far.change).toHaveBeenLastCalledWith("rig:m", expect.any(Function));
  expect(far.change.mock.calls[0][1]({ line: "every day at 3:40, look around", name: "Task m", prompt: "p", triggers: task("m", there.path).triggers! })).toMatchObject({ line: "every day at 4:40, look around", triggers: [expect.objectContaining({ time: "04:40" })] });
  expect(button("New task")).toBeDefined();
});

it("ends a change when its task is gone", async () => {
  store.tasks = [];
  const known = { runs: [], old: new Set(), away: new Set() };
  far.tasks = { ...known, tasks: [{ ...task("m", there.path), id: "rig:m", name: "Task m" }] };
  await draw(there.path);
  await act(async () => box.querySelector<HTMLElement>('[data-scheduled-task="rig:m"] button')!.click());
  expect(button("Save")).toBeDefined();
  // Deleted here or on another computer: saving would make it anew.
  far.tasks = { ...known, tasks: [] };
  await draw(there.path);
  expect(button("Save")).toBeUndefined();
  expect(field().value).toBe("");
});

it("says that a run waits for you", async () => {
  store.tasks = [];
  const run = { id: "rig:r", automationId: "rig:m", trigger: "scheduled", scheduledFor: 1, createdAt: 2, status: "running", sessionId: "chat-9" };
  far.tasks = { tasks: [{ ...task("m", there.path), id: "rig:m", name: "Task m" }], runs: [run, { ...run, id: "rig:q", createdAt: 1, sessionId: "chat-8" }], old: new Set(), away: new Set() };
  await draw(there.path);
  expect([...box.querySelectorAll("[data-scheduled-run]")].map((row) => row.textContent)).toEqual([expect.stringContaining("Needs you"), expect.stringContaining("Running now")]);
  expect(box.querySelector("[data-scheduled-run] .text-cs-wait")?.textContent).toBe("Needs you");
});

it("says that a machine does not answer until it does", async () => {
  store.tasks = [];
  const known = { tasks: [{ ...task("m", there.path), id: "rig:m", name: "Task m" }], runs: [], old: new Set() };
  far.tasks = { ...known, away: new Set(["rig"]) };
  far.enable.mockRejectedValueOnce(new Error("The program on rig is not running."));
  await draw(there.path);
  await act(async () => box.querySelector<HTMLElement>('[role="switch"]')!.click());
  expect(box.querySelector('[role="alert"]')?.textContent).toBe("The program on rig is not running.");
  await draw(there.path);
  expect(box.querySelector('[role="alert"]')).not.toBeNull();
  far.tasks = { ...known, away: new Set() };
  await draw(there.path);
  expect(box.querySelector('[role="alert"]')).toBeNull();
});

it("says when the program on a machine is too old to start tasks", async () => {
  store.tasks = [];
  far.tasks = { tasks: [], runs: [], old: new Set(["rig"]), away: new Set() };
  await draw(there.path);
  expect(box.querySelector("form")).toBeNull();
  expect(box.textContent).toContain("Update it under Settings, Machines");
  // On the page of all projects it cannot be picked either.
  await draw();
  expect([...box.querySelectorAll('select[aria-label="Project"] option')].map((option) => option.textContent)).toEqual(["No project", "gate-kit", "search-kit"]);
});

it("says of a run that it came late, and why", async () => {
  store.tasks = [];
  const run = { id: "rig:r", automationId: "rig:m", trigger: "scheduled", scheduledFor: 1, createdAt: 1 + 134 * 60_000, status: "succeeded", sessionId: "chat-9" };
  far.tasks = { tasks: [{ ...task("m", there.path), id: "rig:m", name: "Task m" }], runs: [run], old: new Set(), away: new Set() };
  await draw(there.path);
  expect(box.querySelector("[data-scheduled-run]")?.textContent).toContain("All green");
  expect(box.querySelector("[data-scheduled-run]")?.textContent).toContain("Ran 2 h 14 min late, because");
});
