import { useEffect, useSyncExternalStore } from "react";
import type { Automation, AutomationRun, AutomationTrigger, IfBusy } from "../../automations/model/automations";
import { machinePreamble } from "../../session-preamble/model/sessionPreamble";
import type { ByItself, HarnessId, RuntimeMode } from "../../sessions/model/session";
import { knownRemoteMachine, knownRemoteMachines, remoteRequest } from "./connections";
import type { HostDescriptor, HostTask, HostTaskList, HostTaskRun } from "./protocol";
import { remotePath, remoteProjectFor } from "./remoteProjects";

/**
 * Scheduled tasks that another machine starts by itself, also while this
 * computer is off. Lists show them beside the ones that this app starts.
 */
export type MachineTasks = {
  tasks: Automation[];
  runs: AutomationRun[];
  /** Machines whose program is too old to keep tasks. */
  old: ReadonlySet<string>;
  /** Machines that gave no answer when they were asked last. */
  away: ReadonlySet<string>;
};

const KEPT = "fibril.machineTasks.v1:";
const ASK_AGAIN_MS = 5_000;
const kept = new Map<string, HostTaskList>();
const old = new Set<string>();
const away = new Set<string>();
const listeners = new Set<() => void>();
let now: MachineTasks = { tasks: [], runs: [], old, away };
let signature = "";

/** The ID of a machine's task among those of all machines. */
const idOf = (environmentId: string, id: string) => `${environmentId}:${id}`;
/** The machine that keeps a task, and what it calls it there. */
export function machineTask(id: string): { environmentId: string; id: string } | undefined {
  const at = id.indexOf(":");
  return at < 0 ? undefined : { environmentId: id.slice(0, at), id: id.slice(at + 1) };
}

function asAutomation(environmentId: string, task: HostTaskList["tasks"][number], last?: HostTaskRun): Automation {
  const { trigger } = task;
  return {
    id: idOf(environmentId, task.id),
    name: task.name,
    prompt: task.prompt,
    harness: task.harness,
    model: task.model,
    modelSettings: task.modelSettings,
    cwd: remotePath(environmentId, task.cwd),
    workspaceMode: task.ownWorktree ? "worktree" : "current",
    reuseSession: false,
    ...(task.ifBusy ? { ifBusy: task.ifBusy } : {}),
    ...(task.onlyIf ? { onlyIf: task.onlyIf } : {}),
    ...(task.byItself ? { byItself: task.byItself } : {}),
    runtimeMode: task.runtimeMode,
    triggerKind: "time",
    triggerEvent: "",
    scheduleKind: trigger.scheduleKind,
    minute: trigger.minute,
    time: trigger.time,
    dayOfWeek: trigger.dayOfWeek,
    triggers: task.triggers ?? [trigger],
    missedRunGraceMinutes: 720,
    enabled: task.enabled,
    nextRunAt: task.nextRunAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    ...(last ? { lastRunAt: last.startedAt ?? last.createdAt, lastRunStatus: last.status, lastRunError: last.error, lastSessionId: last.sessionId } : {}),
  };
}

function rebuild() {
  const tasks: Automation[] = [];
  const runs: AutomationRun[] = [];
  for (const [environmentId, list] of kept) {
    for (const task of list.tasks) tasks.push(asAutomation(environmentId, task, list.runs.find((run) => run.taskId === task.id)));
    for (const { taskId, ...run } of list.runs) runs.push({ ...run, id: idOf(environmentId, run.id), automationId: idOf(environmentId, taskId) });
  }
  const text = JSON.stringify([tasks, runs, [...old], [...away]]);
  if (text === signature) return;
  signature = text;
  now = { tasks, runs, old: new Set(old), away: new Set(away) };
  for (const listener of listeners) listener();
}

function take(environmentId: string, list: HostTaskList) {
  kept.set(environmentId, list);
  old.delete(environmentId);
  try {
    localStorage.setItem(KEPT + environmentId, JSON.stringify(list));
  } catch {
    /* kept for this window only */
  }
}

/** What was known last, for a machine that does not answer. */
function recall(environmentId: string) {
  if (kept.has(environmentId)) return;
  try {
    const list = JSON.parse(localStorage.getItem(KEPT + environmentId) ?? "null") as HostTaskList | null;
    if (list && Array.isArray(list.tasks) && Array.isArray(list.runs)) kept.set(environmentId, list);
  } catch {
    /* nothing was kept */
  }
}

export async function refreshMachineTasks(only?: string): Promise<void> {
  const machines = knownRemoteMachines();
  for (const environmentId of [...kept.keys()])
    if (!machines.some((machine) => machine.environmentId === environmentId)) kept.delete(environmentId);
  // What was known last shows at once, also while a machine takes its time.
  for (const { environmentId } of machines) recall(environmentId);
  if (!now.tasks.length) rebuild();
  await Promise.all(
    machines.map(async ({ id, environmentId }) => {
      if (only && only !== environmentId) return;
      try {
        take(environmentId, await remoteRequest<HostTaskList>(id, "tasks.list", {}));
        away.delete(environmentId);
      } catch (reason) {
        const tooOld = /Unsupported host method/.test(String(reason));
        if (tooOld) old.add(environmentId);
        // What was known of a machine that is away stays.
        away[tooOld ? "delete" : "add"](environmentId);
      }
    }),
  );
  rebuild();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The tasks of all machines, asked for again and again while a page shows them. */
export function useMachineTasks(every = ASK_AGAIN_MS): MachineTasks {
  useEffect(() => {
    void refreshMachineTasks();
    const timer = setInterval(() => {
      if (!document.hidden) void refreshMachineTasks();
    }, every);
    return () => clearInterval(timer);
  }, [every]);
  return useSyncExternalStore(subscribe, () => now);
}

async function tell<T>(environmentId: string, method: string, params: object): Promise<T> {
  const machine = knownRemoteMachine(environmentId);
  if (!machine) throw new Error("This machine is not connected any more.");
  try {
    return await remoteRequest<T>(machine.id, method, params);
  } catch (reason) {
    throw new Error(String(reason).replace(/^(Error: )?(Host rejected request: )?/, ""));
  } finally {
    await refreshMachineTasks(environmentId);
  }
}
const onItsMachine = <T>(id: string, method: string, more: object = {}): Promise<T> => {
  const task = machineTask(id);
  if (!task) throw new Error("This task is not on a machine.");
  return tell<T>(task.environmentId, method, { id: task.id, ...more });
};

/** What is known of the tasks in a folder on a machine. Throws when the machine gave no answer. */
export function machineTasksIn(cwd: string): Automation[] {
  const project = remoteProjectFor(cwd);
  if (!project || away.has(project.environmentId)) throw new Error("Its machine does not answer.");
  return now.tasks.filter((task) => task.cwd === project.key);
}

/** After a bot began a new chat: its tasks go on in that one. */
export async function moveMachineTasks(cwd: string, sessionId: string): Promise<void> {
  const project = remoteProjectFor(cwd);
  if (!project) return;
  await refreshMachineTasks(project.environmentId);
  for (const { id, projectId, cwd: _cwd, nextRunAt: _next, createdAt: _made, updatedAt: _changed, trigger, ...task } of kept.get(project.environmentId)?.tasks ?? [])
    if (projectId === project.projectId) await saveMachineTask({ ...task, triggers: task.triggers ?? [trigger], id: idOf(project.environmentId, id), cwd, sessionId });
}

/** What was typed to make a task, so that it can be changed the same way. */
export const machineTaskLine = (id: string): string | undefined => {
  const task = machineTask(id);
  return task && kept.get(task.environmentId)?.tasks.find((entry) => entry.id === task.id)?.line;
};

/** The agent of a task's lasting chat can't change. With another one the task goes on in a new chat. */
export const machineTaskHasChat = (id: string): boolean => {
  const task = machineTask(id);
  return !!task && !!kept.get(task.environmentId)?.tasks.find((entry) => entry.id === task.id)?.sessionId;
};

/** An older program there would keep only the first time, and drop the rest without a word. */
async function knowsAllOf(environmentId: string, onlyIf?: string, chat?: boolean) {
  const { capabilities } = await tell<HostDescriptor>(environmentId, "environment.describe", {});
  if (chat && !capabilities.includes("tasks.noProject")) throw new Error("The program on this machine is from an earlier Fibril and can't keep a task without a project. Update it under Settings, Machines.");
  if (!capabilities.includes("tasks.times") || (onlyIf && !capabilities.includes("tasks.check")))
    throw new Error("The program on this machine is from an earlier Fibril and would keep only a part of this task. Update it under Settings, Machines.");
}

/** Makes a task in a project on a machine, or changes the one with this ID. Gives its ID. */
export async function saveMachineTask(task: {
  id?: string;
  cwd: string;
  name: string;
  prompt: string;
  line: string;
  harness: HarnessId;
  model: string;
  modelSettings: Record<string, string>;
  runtimeMode: RuntimeMode;
  ownWorktree: boolean;
  triggers: AutomationTrigger[];
  /** A bot's chat, for its runs to go on in. */
  sessionId?: string;
  ifBusy?: IfBusy;
  onlyIf?: string;
  byItself?: ByItself;
  /** On, unless it was paused. */
  enabled?: boolean;
  /** The clock its times are meant on. This computer's, unless they stay as they were. */
  timeZone?: string;
  /** The state it was changed from. The machine refuses it when there is a newer one. */
  madeFrom?: number;
}): Promise<string> {
  const project = remoteProjectFor(task.cwd);
  if (!project) throw new Error("This project’s machine details are missing.");
  const { id, cwd: _cwd, triggers, ...rest } = task;
  const chat = !id && !!project.chat;
  if (chat || triggers.length > 1 || task.ifBusy === "skip" || task.byItself || task.onlyIf) await knowsAllOf(project.environmentId, task.onlyIf, chat);
  // The machine cannot ask this app for the project's instructions later.
  const preamble = await machinePreamble(
    { id: crypto.randomUUID(), cwd: task.cwd, harness: task.harness, model: task.model, blocks: [] },
    project.key,
    // A change must not take its instructions away.
    !!id,
  ).catch((reason) => {
    if (id) throw new Error(`The instructions for this task can't be read now, so nothing was saved: ${reason instanceof Error ? reason.message : String(reason)}`);
    return undefined;
  });
  const saved = await tell<HostTask>(project.environmentId, "tasks.save", {
    ...rest,
    trigger: triggers[0],
    ...(triggers.length > 1 ? { triggers } : {}),
    ...(id ? { id: machineTask(id)?.id } : {}),
    projectId: project.projectId,
    timeZone: task.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    enabled: task.enabled ?? true,
    ...(preamble ? { preamble } : {}),
  });
  return idOf(project.environmentId, saved.id);
}

/**
 * Changes a task and leaves the rest of it as its machine has it now: folder,
 * chat, agent, access, what it does when its chat is busy, and whether it is
 * on. Times that stay the same stay on the clock they were meant on. `change` gets the task as it is there and gives what is to be different.
 * Nothing is saved when the machine does not answer or has the task no more.
 */
export async function changeMachineTask(id: string, change: (task: HostTask) => Partial<Pick<HostTask, "name" | "prompt" | "line" | "model" | "modelSettings" | "ifBusy" | "onlyIf" | "byItself">> & { harness?: HarnessId; triggers?: AutomationTrigger[] }): Promise<void> {
  const at = machineTask(id);
  if (!at) throw new Error("This task is not on a machine.");
  const { tasks } = await tell<HostTaskList>(at.environmentId, "tasks.list", {});
  const task = tasks.find((entry) => entry.id === at.id);
  if (!task) throw new Error("This task is not on the machine any more.");
  const { projectId: _project, cwd, trigger, nextRunAt: _next, createdAt: _made, updatedAt, timeZone, ...rest } = task;
  const triggers = task.triggers ?? [trigger];
  const changes = change(task);
  const otherAgent = (changes.harness ?? task.harness) !== task.harness || (changes.model ?? task.model) !== task.model || (!!changes.modelSettings && JSON.stringify(changes.modelSettings) !== JSON.stringify(task.modelSettings));
  if (otherAgent && task.sessionId) {
    const { capabilities } = await tell<HostDescriptor>(at.environmentId, "environment.describe", {});
    // It would save the choice and go on in the chat as that is.
    if (!capabilities.includes("tasks.agent")) throw new Error("The program on this machine is from an earlier Fibril and can't change the agent or model of this task. Nothing was saved. Update it under Settings, Machines.");
  }
  const sameTimes = !changes.triggers || JSON.stringify(changes.triggers) === JSON.stringify(triggers);
  await saveMachineTask({ ...rest, triggers, ...changes, ...(sameTimes ? { timeZone } : {}), madeFrom: updatedAt, id, cwd: remotePath(at.environmentId, cwd) });
}

export const enableMachineTask = (id: string, enabled: boolean) => onItsMachine<HostTask>(id, "tasks.enable", { enabled });
export const runMachineTask = (id: string) => onItsMachine<HostTaskRun>(id, "tasks.run");
export const deleteMachineTask = (id: string) => onItsMachine<{ deleted: true }>(id, "tasks.delete");
