// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HostTaskList } from "./protocol";

const probe = vi.hoisted(() => ({
  machines: [] as Array<{ id: string; environmentId: string; name: string }>,
  ask: vi.fn(),
  told: vi.fn(async () => ({ message: "Be kind." })),
}));
vi.mock("./connections", () => ({
  knownRemoteMachines: () => probe.machines,
  knownRemoteMachine: (environmentId: string) => probe.machines.find((machine) => machine.environmentId === environmentId),
  remoteRequest: probe.ask,
}));
vi.mock("../../session-preamble/model/sessionPreamble", () => ({ machinePreamble: probe.told }));

import { deleteMachineTask, enableMachineTask, machineTaskLine, refreshMachineTasks, runMachineTask, saveMachineTask, useMachineTasks, type MachineTasks } from "./machineTasks";
import { rememberRemoteProjects } from "./remoteProjects";

const trigger = { id: "t", kind: "time" as const, event: "", scheduleKind: "daily" as const, time: "08:40", minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "" };
const list = (id: string, cwd: string): HostTaskList => ({
  tasks: [{ id, projectId: "p", cwd, name: `Task ${id}`, prompt: "Check main.", line: "every day at 8:40, check main", harness: "pi", model: "pi:q", modelSettings: {}, runtimeMode: "supervised", ownWorktree: true, trigger, timeZone: "UTC", enabled: true, nextRunAt: 50, createdAt: 1, updatedAt: 2 }],
  runs: [{ id: "r1", taskId: id, trigger: "scheduled", scheduledFor: 40, createdAt: 40, startedAt: 41, completedAt: 44, status: "succeeded", sessionId: "chat-1" }],
});

let root: Root;
let shown: MachineTasks;
const Show = () => { shown = useMachineTasks(); return null; };
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  probe.machines = [{ id: "m1", environmentId: "oslo", name: "oslo" }, { id: "m2", environmentId: "lima", name: "lima" }];
  probe.ask.mockReset().mockImplementation(async (machine: string) => list("a", machine === "m1" ? "/home/ada/kit" : "/srv/site"));
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Show)));
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

it("lists the tasks of every machine, each with its own ID, project and last run", () => {
  expect(shown.tasks.map(({ id, cwd, name, workspaceMode, lastRunStatus, lastSessionId }) => [id, cwd, name, workspaceMode, lastRunStatus, lastSessionId])).toEqual([
    ["oslo:a", "remote://oslo/home/ada/kit", "Task a", "worktree", "succeeded", "chat-1"],
    ["lima:a", "remote://lima/srv/site", "Task a", "worktree", "succeeded", "chat-1"],
  ]);
  expect(shown.runs.map(({ id, automationId }) => [id, automationId])).toEqual([["oslo:r1", "oslo:a"], ["lima:r1", "lima:a"]]);
  expect(machineTaskLine("lima:a")).toBe("every day at 8:40, check main");
});

it("keeps what it knew of a machine that is away, and says which ones are too old", async () => {
  probe.ask.mockImplementation(async (machine: string) => {
    throw new Error(machine === "m1" ? "Machine is unreachable." : "Host rejected request: Unsupported host method");
  });
  await act(async () => refreshMachineTasks());
  expect(shown.tasks.map(({ id }) => id)).toContain("oslo:a");
  expect([...shown.old]).toEqual(["lima"]);
  expect([...shown.away]).toEqual(["oslo"]);
  // A machine that was taken out takes its tasks along.
  probe.machines = [];
  await act(async () => refreshMachineTasks());
  expect(shown.tasks).toEqual([]);
});

it("asks the machine that keeps a task to change it", async () => {
  const asked = () => probe.ask.mock.calls.filter(([, method]) => method !== "tasks.list");
  await act(async () => void (await enableMachineTask("lima:a", false)));
  await act(async () => void (await runMachineTask("oslo:a")));
  await act(async () => void (await deleteMachineTask("oslo:a")));
  expect(asked()).toEqual([
    ["m2", "tasks.enable", { id: "a", enabled: false }], ["m1", "tasks.run", { id: "a" }], ["m1", "tasks.delete", { id: "a" }],
  ]);
  probe.ask.mockRejectedValueOnce(new Error("Host rejected request: This task is running already"));
  await expect(act(async () => void (await runMachineTask("oslo:a")))).rejects.toThrow(/^This task is running already$/);
  expect([...shown.away]).toEqual([]);
  // It is known to be away right then, not only when it is asked the next time.
  probe.ask.mockRejectedValue(new Error("Machine is unreachable."));
  await act(async () => void (await runMachineTask("oslo:a").catch(() => undefined)));
  expect([...shown.away]).toEqual(["oslo"]);
  probe.ask.mockResolvedValue(list("a", "/home/ada/kit"));
  await act(async () => refreshMachineTasks());
  expect([...shown.away]).toEqual([]);
});

it("saves a task with the project's instructions and this computer's clock", async () => {
  rememberRemoteProjects("oslo", [{ id: "p7", cwd: "/home/ada/kit", name: "kit" }]);
  const task = { cwd: "remote://oslo/home/ada/kit", name: "Check main", prompt: "Check main.", line: "every day at 8:40, check main", harness: "pi" as const, model: "pi:q", modelSettings: {}, runtimeMode: "supervised" as const, ownWorktree: true, triggers: [trigger] };
  await act(async () => saveMachineTask(task));
  const [machine, method, params] = probe.ask.mock.calls.find(([, name]) => name === "tasks.save")!;
  expect([machine, method]).toEqual(["m1", "tasks.save"]);
  expect(params).toMatchObject({ projectId: "p7", name: "Check main", enabled: true, preamble: { message: "Be kind." }, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  expect(params).not.toHaveProperty("cwd");
  expect(params).not.toHaveProperty("id");
  await act(async () => saveMachineTask({ ...task, id: "oslo:a" }));
  expect(probe.ask.mock.calls.filter(([, name]) => name === "tasks.save")[1][2]).toMatchObject({ id: "a" });
});

it("saves all times of a task, and refuses where a program from before would keep the first only", async () => {
  rememberRemoteProjects("oslo", [{ id: "p7", cwd: "/home/ada/kit", name: "kit" }]);
  const triggers = [trigger, { ...trigger, id: "u", time: "17:40" }];
  const task = { cwd: "remote://oslo/home/ada/kit", name: "Drive", prompt: "Drive.", line: "", harness: "pi" as const, model: "pi:q", modelSettings: {}, runtimeMode: "supervised" as const, ownWorktree: false, triggers };
  let capabilities = ["tasks", "tasks.chat"];
  probe.ask.mockImplementation(async (_machine: string, method: string) => (method === "environment.describe" ? { capabilities } : list("a", "/home/ada/kit")));
  const saved = () => probe.ask.mock.calls.filter(([, name]) => name === "tasks.save").map(([, , params]) => params);
  await act(async () => {
    await expect(saveMachineTask(task)).rejects.toThrow("would keep only a part of this task");
    await expect(saveMachineTask({ ...task, triggers: [trigger], ifBusy: "skip" })).rejects.toThrow("would keep only a part of this task");
  });
  expect(saved()).toEqual([]);
  capabilities = ["tasks.times"];
  await act(async () => saveMachineTask(task));
  expect(saved()[0]).toMatchObject({ trigger: { time: "08:40" }, triggers: [{ time: "08:40" }, { time: "17:40" }] });
});
