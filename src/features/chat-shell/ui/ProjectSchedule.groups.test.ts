// @vitest-environment happy-dom
// What needs the person comes first on the Scheduled page.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Automation, AutomationRun } from "../../automations/model/automations";
import type { ShellProject } from "./ChatSidebar";

const local = vi.hoisted(() => ({
  tasks: [] as unknown[], runs: {} as Record<string, unknown[]>, changed: () => {}, list: vi.fn(),
  enable: vi.fn(async (_task: unknown, _on: boolean) => undefined),
}));
vi.mock("../../automations/model/automations", async (original) => ({
  ...(await original<typeof import("../../automations/model/automations")>()),
  peekAutomations: () => null,
  listAutomations: async () => [...local.tasks],
  listAutomationRuns: local.list,
  subscribeAutomations: (changed: () => void) => { local.changed = changed; return () => undefined; },
  setAutomationEnabled: local.enable,
}));
const rig = vi.hoisted(() => ({ tasks: [] as unknown[], runs: [] as unknown[], down: false }));
vi.mock("../../connections/model/connections", async (original) => {
  const machine = { id: "m", environmentId: "rig", name: "rig" };
  return {
    ...(await original<typeof import("../../connections/model/connections")>()),
    knownRemoteMachines: () => [machine], knownRemoteMachine: () => machine,
    remoteRequest: async () => { if (rig.down) throw new Error("Machine is unreachable."); return { tasks: rig.tasks, runs: rig.runs }; },
  };
});
vi.mock("../../connections/model/machineModels", () => ({ useMachineModels: () => ({ harnesses: [] }) }));
const { ProjectSchedule } = await import("./ProjectSchedule");
const { refreshMachineTasks } = await import("../../connections/model/machineTasks");

const project = (name: string): ShellProject => ({ path: `/code/${name}`, key: `/code/${name}`, name, color: "#e06", repo: true });
const there: ShellProject = { ...project("build-kit"), path: "remote://rig/home/ada/build-kit", key: "remote://rig/home/ada/build-kit", machine: "rig" };
const projects = [project("gate-kit"), project("search-kit"), there];
const trigger = { id: "t", kind: "time", event: "", scheduleKind: "daily", time: "03:40", minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "" };
const task = (id: string, more: object = {}) => ({ id, name: `Task ${id}`, prompt: "p", cwd: "/code/gate-kit", enabled: true, nextRunAt: 5, updatedAt: 1, harness: "pi", model: "pi:default", triggers: [trigger], ...more }) as unknown as Automation;
const run = (automationId: string, at: number, status: AutomationRun["status"], more: object = {}) => ({ id: `${automationId}-${at}`, automationId, trigger: "scheduled", scheduledFor: at, createdAt: at, status, ...more }) as AutomationRun;
/** Tasks on this computer, with their runs. */
const have = (tasks: Automation[], ...runs: AutomationRun[]) => {
  local.tasks = tasks;
  local.runs = Object.fromEntries(tasks.map(({ id }) => [id, runs.filter((one) => one.automationId === id)]));
};

let box: HTMLDivElement;
let root: Root;
let waiting: string[];
const openChat = vi.fn();
const edit = vi.fn();
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  waiting = ["asks"];
  for (const spy of [openChat, edit, local.enable]) spy.mockClear();
  local.list.mockReset().mockImplementation(async (id: string) => local.runs[id] ?? []);
  Object.assign(rig, { tasks: [], runs: [], down: false });
  await refreshMachineTasks();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

const draw = (path?: string) => act(async () => root.render(createElement(ProjectSchedule, {
  path, projects, projectOf: (cwd: string) => projects.find((entry) => entry.path === cwd) ?? null,
  sayOf: () => "", needsYou: (id: string) => waiting.includes(id), onLaunch: () => undefined, onOpenChat: openChat, onEdit: edit, onAddProject: () => undefined,
})));
const change = () => act(async () => local.changed());
const list = () => box.querySelector('[aria-label="Scheduled tasks"]')!;
/** Headings and tasks, from top to bottom. */
const page = () => [...list().querySelectorAll("h2, [data-scheduled-task]")].map((one) => one.getAttribute("data-scheduled-task") ?? `# ${one.textContent}`);
const row = (id: string) => list().querySelector<HTMLElement>(`[data-scheduled-task="${id}"]`)!;
const line = (id: string) => row(id).querySelector<HTMLElement>("[title^='Waits'], [title^='Failed']");

it("puts what needs the person first, then active, then paused, each by next run", async () => {
  have(
    [task("p", { enabled: false }), task("late", { nextRunAt: 9 }), task("soon", { nextRunAt: 2 }), task("bad", { nextRunAt: 8 }), task("asks", { nextRunAt: 7 })],
    run("bad", 1, "failed", { error: "No network" }), run("asks", 1, "running", { sessionId: "asks" }), run("soon", 3, "succeeded"),
  );
  await draw();
  expect(page()).toEqual(["# Needs you", "asks", "bad", "# Active", "soon", "late", "# Paused", "p"]);
  expect(line("asks")!.textContent).toBe("Waits for your answer");
  expect(line("asks")!.className).toContain("text-cs-wait");
  expect(line("bad")!.textContent).toBe("Failed: No network");
  expect(line("bad")!.className).toContain("text-cs-bad");
  expect(row("bad").textContent).not.toContain("3:40");
  // Whose task it is stays to be seen on the page of all projects.
  expect(row("bad").textContent).toContain("gate-kit");
  await draw("/code/gate-kit");
  expect(page()).toEqual(["# Needs you", "asks", "bad", "# Active", "soon", "late", "# Paused", "p"]);
  expect(row("bad").textContent).not.toContain("gate-kit");
  await draw("/code/search-kit");
  expect(page()).toEqual([]);
});

it("has no heading over a single group, unless that one needs the person", async () => {
  have([task("a"), task("b")]);
  await draw();
  expect(page()).toEqual(["a", "b"]);
  have([task("a", { enabled: false })]);
  await change();
  expect(page()).toEqual(["a"]);
  have([task("a")], run("a", 1, "failed"));
  await change();
  expect(page()).toEqual(["# Needs you", "a"]);
  expect(line("a")!.textContent).toBe("Failed: no reason given");
  have([]);
  await change();
  expect(page()).toEqual([]);
});

it("lets a failed one go with its next run or when it is paused", async () => {
  for (const next of ["pending", "running", "succeeded", "skipped", "cancelled"] as const) {
    have([task("a", { lastRunAt: next.length })], run("a", 2, next, { sessionId: "quiet" }), run("a", 1, "failed"));
    await draw();
    await change();
    expect(page(), next).toEqual(["a"]);
  }
  have([task("a", { enabled: false })], run("a", 1, "failed"));
  await change();
  expect(page()).toEqual(["a"]);
  expect(row("a").textContent).toContain("3:40");
});

it("keeps a paused task whose chat still waits, once, and leaves one that is done in Paused", async () => {
  const once = { enabled: false, lastRunAt: 1, triggers: [{ ...trigger, scheduleKind: "once" }] };
  have([task("a", { enabled: false }), task("done", once), task("b")], run("a", 1, "running", { sessionId: "asks" }), run("done", 1, "succeeded"));
  await draw();
  expect(page()).toEqual(["# Needs you", "a", "# Active", "b", "# Paused", "done"]);
  expect(row("done").textContent).toContain("Done");
  // Answered: only the chat's state changes.
  waiting = [];
  await draw();
  expect(page()).toEqual(["# Active", "b", "# Paused", "a", "done"]);
});

it("does not take a run that ended for one that waits", async () => {
  have([task("a")], run("a", 1, "succeeded", { sessionId: "asks" }));
  await draw();
  expect(page()).toEqual(["a"]);
});

it("finds a task's runs behind more than twelve of another, and an older run that waits", async () => {
  const many = Array.from({ length: 40 }, (_, at) => run("busy", 100 + at, "succeeded"));
  have([task("busy"), task("bad"), task("asks")], ...many, run("bad", 2, "succeeded", { startedAt: 3 }), run("bad", 4, "failed", { error: "Late" }), run("asks", 9, "failed"), run("asks", 1, "running", { sessionId: "asks" }));
  await draw();
  expect(page()).toEqual(["# Needs you", "bad", "asks", "# Active", "busy"]);
  expect(line("asks")!.textContent).toBe("Waits for your answer");
  expect(box.querySelectorAll("[data-scheduled-run]")).toHaveLength(12);
  expect(local.list).toHaveBeenCalledTimes(3);
});

it("sees the chat that a run gets after it began", async () => {
  // A bot's tasks go on in one chat, so nothing of the task itself changes.
  const same = task("a", { lastRunAt: 1, lastRunStatus: "running", lastSessionId: "asks" });
  have([same], run("a", 1, "running"));
  await draw();
  expect(page()).toEqual(["a"]);
  have([same], run("a", 1, "running", { sessionId: "asks" }));
  await change();
  expect(page()).toEqual(["# Needs you", "a"]);
});

it("opens the chat from the line and the task from its name", async () => {
  const error = `The agent stopped. ${"Long words. ".repeat(60)}`.trim();
  have([task("a"), task("b"), task("c")], run("a", 1, "running", { sessionId: "asks" }), run("b", 1, "failed", { sessionId: "chat-b", error }), run("c", 1, "failed", { error: "" }));
  await draw();
  for (const [id, chat] of [["a", "asks"], ["b", "chat-b"]]) {
    const [name, says] = row(id).querySelectorAll("button");
    expect(says).toBe(line(id));
    expect(name.contains(says)).toBe(false);
    expect(name.tabIndex).toBe(0);
    expect(says.tabIndex).toBe(0);
    expect(says.getAttribute("aria-label")).toContain(`Task ${id}`);
    expect(says.getAttribute("aria-label")).toContain(says.textContent);
    act(() => says.click());
    expect(openChat).toHaveBeenLastCalledWith(chat);
    expect(edit).not.toHaveBeenCalled();
    act(() => name.click());
    expect(edit).toHaveBeenLastCalledWith(id);
    edit.mockClear();
  }
  expect(openChat).toHaveBeenCalledTimes(2);
  expect(line("b")!.title).toBe(`Failed: ${error}`);
  expect(line("b")!.className).toContain("truncate");
  // It has no chat to open.
  expect(line("c")!.closest("button")).toBeNull();
  expect(line("c")!.textContent).toBe("Failed: no reason given");
});

it("keeps the row, and with it the focus, when a task goes to another group", async () => {
  have([task("a"), task("b")], run("a", 1, "failed"));
  await draw();
  const knob = row("a").querySelector<HTMLElement>('[role="switch"]')!;
  knob.focus();
  await act(async () => knob.click());
  expect(local.enable).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), false);
  have([task("a", { enabled: false }), task("b")], run("a", 1, "failed"));
  await change();
  expect(page()).toEqual(["# Active", "b", "# Paused", "a"]);
  expect(row("a").querySelector('[role="switch"]')).toBe(knob);
  expect(document.activeElement).toBe(knob);
});

it("does the same for a machine's tasks, also while it is away", async () => {
  have([task("a")]);
  const far = (id: string) => ({ ...task(id), projectId: "p", cwd: "/home/ada/build-kit", trigger, line: "", modelSettings: {}, createdAt: 1 });
  const farRun = (taskId: string, at: number, status: string, more: object = {}) => ({ ...run(taskId, at, status as never, more), automationId: undefined, taskId });
  Object.assign(rig, { tasks: [far("m"), far("n"), far("o")], runs: [farRun("o", 3, "succeeded"), farRun("n", 2, "failed", { error: "Out of space" }), farRun("m", 1, "running", { sessionId: "asks" }), farRun("o", 1, "failed")] });
  await act(async () => refreshMachineTasks());
  await draw();
  const all = ["# Needs you", "rig:m", "rig:n", "# Active", "a", "rig:o"];
  expect(page()).toEqual(all);
  rig.down = true;
  await act(async () => refreshMachineTasks());
  expect(page()).toEqual(all);
  await draw(there.path);
  expect(page()).toEqual(all.filter((one) => one !== "a"));
  expect(line("rig:n")!.textContent).toBe("Failed: Out of space");
  act(() => line("rig:m")!.click());
  expect(openChat).toHaveBeenCalledWith("asks");
});
