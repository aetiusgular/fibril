import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type {
  HostPreamble,
  HostTask,
  HostTaskRun,
} from "../src/features/connections/model/protocol";
import type { AutomationTrigger } from "../src/features/automations/model/automations";
import { nextTriggersRunAt } from "../src/features/automations/model/automationSchedule";
import { firstSentence } from "../src/features/chat-shell/model/firstSentence";
import { isEqualOrInside } from "../src/shared/lib/paths";
import { checkPasses } from "./check";
import { createHostWorktree, dropUnusedWorktree } from "./git-worktrees";
import { parseCommand, type HostEngine } from "./engine";
import type { HostStore } from "./store";

const MOST_TASKS = 200;
const RUNS_KEPT = 30;
/** Looks at the clock at least this often: a machine can sleep, and clocks get set. */
const LOOK_AGAIN_MS = 30_000;
/** After a night with the machine off, last night's run is still wanted. One from longer ago is not. */
const STILL_WANTED_MS = 12 * 3_600_000;
const KINDS = ["hourly", "daily", "weekdays", "weekly", "once", "interval"];

const text = (value: unknown, name: string, most: number): string => {
  if (typeof value !== "string" || !value.trim() || value.length > most || value.includes("\0"))
    throw new Error(`Invalid ${name}`);
  return value;
};

/**
 * Times such as "at 8:40" are meant on the clock of the person who wrote them,
 * and a server often runs on another one. `Date` follows `TZ`, and nothing else
 * runs before it is put back.
 */
export function onTheirClock<T>(zone: string, work: () => T): T {
  const own = process.env.TZ;
  process.env.TZ = zone;
  try {
    return work();
  } finally {
    if (own === undefined) delete process.env.TZ;
    else process.env.TZ = own;
  }
}

export const zoneExists = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const nextRun = (task: Pick<HostTask, "trigger" | "triggers" | "timeZone">, after: number) =>
  onTheirClock(task.timeZone, () => nextTriggersRunAt(task.triggers ?? [task.trigger], after));

const MOST_TIMES = 20;
/** One time or several. "Once" is over after its run, so it stands alone. */
function parseTriggers(input: Record<string, unknown>): Pick<HostTask, "trigger" | "triggers"> {
  if (input.triggers === undefined) return { trigger: parseTrigger(input.trigger) };
  if (!Array.isArray(input.triggers) || !input.triggers.length || input.triggers.length > MOST_TIMES) throw new Error("Invalid schedule");
  const triggers = input.triggers.map(parseTrigger);
  if (triggers.length === 1) return { trigger: triggers[0] };
  if (triggers.some(({ scheduleKind }) => scheduleKind === "once")) throw new Error("Invalid schedule");
  return { trigger: triggers[0], triggers };
}

function parseTrigger(value: unknown): AutomationTrigger {
  const v = (value ?? {}) as Record<string, unknown>;
  if (v.kind !== "time" || !KINDS.includes(String(v.scheduleKind)))
    throw new Error("Invalid schedule");
  if (v.time !== undefined && !/^\d{1,2}:\d{2}$/.test(String(v.time)))
    throw new Error("Invalid time of day");
  const number = (key: string) => {
    const at = v[key];
    if (at === undefined) return undefined;
    if (typeof at !== "number" || !Number.isFinite(at)) throw new Error("Invalid schedule");
    return at;
  };
  return {
    id: text(v.id ?? "time", "schedule ID", 200),
    kind: "time",
    event: "",
    scheduleKind: v.scheduleKind as AutomationTrigger["scheduleKind"],
    minute: number("minute") ?? 0,
    time: String(v.time ?? "09:00"),
    dayOfWeek: number("dayOfWeek") ?? 1,
    repos: [],
    repo: "",
    branch: "",
    actor: "",
    ...(v.at !== undefined ? { at: number("at") } : {}),
    ...(v.intervalMinutes !== undefined ? { intervalMinutes: number("intervalMinutes") } : {}),
  };
}

/** What runs at set times on this machine, whether or not an app is connected. */
export class HostTasks {
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private readonly closing = new AbortController();
  /** Told the name of a task whose run could not even begin. */
  onTrouble?: (name: string) => void;

  constructor(
    private readonly store: HostStore,
    private readonly engine: HostEngine,
    private readonly checkTimeout?: number,
  ) {
    engine.onSettled = (sessionId, end) => this.settled(sessionId, end);
    // A turn that was running when the program ended has been closed by the engine.
    for (const run of this.runs())
      if (run.status === "running" || run.status === "pending")
        this.keepRun({
          ...run,
          status: "failed",
          completedAt: Date.now(),
          error: "The machine or its host program started again during this run.",
        });
  }

  list(): HostTask[] {
    return this.store.db
      .prepare("SELECT value FROM tasks")
      .all()
      .map((row) => JSON.parse(String(row.value)) as HostTask)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  private has(id: string): boolean {
    return !!this.store.db.prepare("SELECT id FROM tasks WHERE id=?").get(id);
  }

  private find(id: unknown): HostTask {
    const row = this.store.db.prepare("SELECT value FROM tasks WHERE id=?").get(String(id));
    if (!row) throw new Error("This task is not on the machine any more");
    return JSON.parse(String(row.value)) as HostTask;
  }

  private keep(task: HostTask): HostTask {
    this.store.db
      .prepare(
        "INSERT INTO tasks (id, project_id, value) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id, value=excluded.value",
      )
      .run(task.id, task.projectId, JSON.stringify(task));
    return task;
  }

  /** The task can be deleted while its run goes on. Its runs go with it. */
  private keepRun(run: HostTaskRun): HostTaskRun {
    if (!this.has(run.taskId)) return run;
    this.store.db
      .prepare(
        "INSERT INTO task_runs (id, task_id, at, value) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
      )
      .run(run.id, run.taskId, run.createdAt, JSON.stringify(run));
    this.store.db
      .prepare(
        "DELETE FROM task_runs WHERE task_id=? AND id NOT IN (SELECT id FROM task_runs WHERE task_id=? ORDER BY at DESC LIMIT ?)",
      )
      .run(run.taskId, run.taskId, RUNS_KEPT);
    return run;
  }

  /** Newest first. */
  runs(taskId?: string): HostTaskRun[] {
    const rows = taskId
      ? this.store.db.prepare("SELECT value FROM task_runs WHERE task_id=? ORDER BY at DESC").all(taskId)
      : this.store.db.prepare("SELECT value FROM task_runs ORDER BY at DESC").all();
    return rows.map((row) => JSON.parse(String(row.value)) as HostTaskRun);
  }

  /** The tasks with the agent that does them: one that goes on in a chat has that chat's. */
  shown(): HostTask[] {
    return this.list().map((task) => this.withItsAgent(task));
  }

  private withItsAgent(task: HostTask): HostTask {
    if (!task.sessionId || !this.store.has(task.sessionId)) return task;
    const { harness, model, modelSettings } = this.store.session(task.sessionId).session;
    return { ...task, harness: harness as HostTask["harness"], model, modelSettings: modelSettings ?? {} };
  }

  /**
   * The chat that a changed task goes on in. Another agent cannot go on in the
   * chat of this one, so the task gets a new chat, which its next run begins.
   * Another model is told to the chat.
   */
  private chatFor(before: HostTask | undefined, chat: Pick<HostTask, "harness" | "model" | "modelSettings">, sessionId?: string): Pick<HostTask, "sessionId" | "ownChat"> {
    if (!sessionId) return {};
    // A bot that began a new chat gives its tasks that one, as it is.
    if (before?.sessionId !== sessionId) return { sessionId };
    if (!this.store.has(sessionId)) return { sessionId, ...(before.ownChat ? { ownChat: true } : {}) };
    const now = this.withItsAgent(before);
    if (chat.harness !== now.harness) return { sessionId: randomUUID(), ownChat: true };
    if (chat.model !== now.model || JSON.stringify(chat.modelSettings) !== JSON.stringify(now.modelSettings))
      this.engine.command({
        type: "configure", commandId: randomUUID(), sessionId, model: chat.model, modelSettings: chat.modelSettings,
        runtimeMode: this.store.session(sessionId).session.runtimeMode,
      });
    return { sessionId, ...(before.ownChat ? { ownChat: true } : {}) };
  }

  /** Makes a task, or changes the one with this ID. */
  save(input: Record<string, unknown>): HostTask {
    const id = input.id === undefined ? randomUUID() : text(input.id, "task ID", 200);
    const before = input.id === undefined ? undefined : this.find(id);
    if (!before && this.list().length >= MOST_TASKS)
      throw new Error("This machine has as many scheduled tasks as it can keep");
    if (before && input.madeFrom !== undefined && input.madeFrom !== before.updatedAt)
      throw new Error("This task was changed meanwhile. Nothing was saved. Open it again.");
    const now = Date.now();
    const timeZone = text(input.timeZone, "time zone", 100);
    if (!zoneExists(timeZone)) throw new Error("This machine does not know your time zone");
    const { trigger, triggers } = parseTriggers(input);
    const enabled = input.enabled !== false;
    // The rest is what a chat is started with, so the engine looks at it as one.
    const chat = parseCommand({ ...input, type: "create", commandId: id, sessionId: undefined });
    if (chat.type !== "create") throw new Error("Invalid task");
    // A bot's task goes on in the bot's chat.
    const sessionId = input.sessionId === undefined ? undefined : text(input.sessionId, "session ID", 200);
    if (sessionId && this.store.has(sessionId) && this.store.session(sessionId).projectId !== chat.projectId)
      throw new Error("That chat belongs to another project");
    const nextRunAt = nextRun({ trigger, triggers, timeZone }, now);
    if (enabled && trigger.scheduleKind === "once" && (trigger.at ?? 0) <= now)
      throw new Error("That time has passed");
    const task: HostTask = {
      id,
      projectId: this.store.project(chat.projectId).id,
      name: text(input.name, "name", 200),
      prompt: text(input.prompt, "prompt", 100_000),
      line: typeof input.line === "string" ? input.line.slice(0, 4_000) : "",
      harness: chat.harness,
      model: chat.model,
      modelSettings: chat.modelSettings ?? {},
      runtimeMode: chat.runtimeMode,
      // A computer that has no instructions for this project takes none away.
      ...((chat.preamble ?? before?.preamble) ? { preamble: chat.preamble ?? before?.preamble } : {}),
      ownWorktree: input.ownWorktree === true,
      ...this.chatFor(before, { harness: chat.harness, model: chat.model, modelSettings: chat.modelSettings ?? {} }, sessionId),
      ...(chat.byItself ? { byItself: chat.byItself } : {}),
      ...(input.ifBusy === "skip" ? { ifBusy: "skip" as const } : {}),
      ...(typeof input.onlyIf === "string" && input.onlyIf.trim() ? { onlyIf: text(input.onlyIf.trim(), "check before a run", 4_000) } : {}),
      trigger,
      ...(triggers ? { triggers } : {}),
      timeZone,
      enabled,
      nextRunAt,
      createdAt: before?.createdAt ?? now,
      updatedAt: now,
    };
    this.keep(task);
    this.look();
    return task;
  }

  /** Turns one on or off. Turned on, it goes on from now: what was missed stays missed. */
  setEnabled(id: unknown, enabled: unknown): HostTask {
    const task = this.find(id);
    const now = Date.now();
    if (enabled === true && task.trigger.scheduleKind === "once" && (task.trigger.at ?? 0) <= now)
      throw new Error("That time has passed");
    const next = this.keep({
      ...task,
      enabled: enabled === true,
      nextRunAt: nextRun(task, now),
      updatedAt: now,
    });
    this.look();
    return next;
  }

  /** The chats its runs made stay. */
  remove(id: unknown): void {
    this.store.db.prepare("DELETE FROM tasks WHERE id=?").run(String(id));
  }

  runNow(id: unknown): HostTaskRun {
    return this.start(this.find(id), Date.now(), "manual");
  }

  /** For a program on this machine: starts a task as it is, by its whole name or its ID. */
  runNamed(ref: string): HostTaskRun {
    const name = ref.trim().toLowerCase();
    const all = this.list();
    const found = all.filter((task) => task.id === ref.trim());
    const named = found.length ? found : all.filter((task) => task.name.trim().toLowerCase() === name);
    if (!named.length) throw new Error(`There is no task "${ref.trim()}" on this machine`);
    if (named.length > 1) throw new Error("More than one task has that name. Use its ID, from: task list");
    // Paused means that nothing starts it but the person.
    if (!named[0].enabled) throw new Error("This task is paused");
    return this.runNow(named[0].id);
  }

  /** Starts what is due, and waits for the next. */
  look(now = Date.now()): void {
    clearTimeout(this.timer);
    if (this.closed) return;
    let next = Infinity;
    for (let task of this.list()) {
      if (task.enabled && task.nextRunAt <= now) task = this.due(task, now);
      if (task.enabled) next = Math.min(next, task.nextRunAt);
    }
    this.timer = setTimeout(() => this.look(), Math.max(0, Math.min(next - now, LOOK_AGAIN_MS)));
    // The program is kept alive by its server, not by this.
    this.timer.unref?.();
  }

  private due(task: HostTask, now: number): HostTask {
    const scheduledFor = task.nextRunAt;
    // First on to the next time, so nothing that goes wrong below starts it twice.
    const next = this.keep({
      ...task,
      enabled: task.trigger.scheduleKind !== "once",
      nextRunAt: nextRun(task, now),
    });
    if (now - scheduledFor > STILL_WANTED_MS)
      this.keepRun({
        ...this.blank(task, scheduledFor, "scheduled"),
        status: "skipped",
        completedAt: now,
        error: "Skipped. The machine was asleep or off, and it was too late to run it.",
      });
    else this.start(task, scheduledFor, "scheduled");
    return next;
  }

  private blank(task: HostTask, scheduledFor: number, trigger: HostTaskRun["trigger"]): HostTaskRun {
    return { id: randomUUID(), taskId: task.id, trigger, scheduledFor, createdAt: Date.now(), status: "pending" };
  }

  private start(task: HostTask, scheduledFor: number, trigger: HostTaskRun["trigger"]): HostTaskRun {
    const run = this.blank(task, scheduledFor, trigger);
    if (this.runs(task.id).some((other) => other.status === "running" || other.status === "pending")) {
      if (trigger === "manual") throw new Error("This task is running already");
      return this.keepRun({ ...run, status: "skipped", completedAt: Date.now(), error: "The run before it had not ended." });
    }
    // The chat counts, not only this task: another task or the person can be at work in it.
    if (this.chatBusy(task)) {
      if (trigger === "manual") throw new Error("Its chat is busy");
      return this.keepRun({ ...run, status: "skipped", completedAt: Date.now(), error: "Its chat was busy." });
    }
    this.keepRun(run);
    void this.begin(task, run).catch((reason) => {
      this.keepRun({
        ...run,
        status: "failed",
        completedAt: Date.now(),
        error: reason instanceof Error ? reason.message : String(reason),
      });
      this.onTrouble?.(task.name);
    });
    return run;
  }

  private chatBusy({ ifBusy, sessionId }: HostTask): boolean {
    return ifBusy === "skip" && !!sessionId && this.store.has(sessionId) && this.store.session(sessionId).status === "running";
  }

  /**
   * The folder of a task without a project is cleared away while it is empty, as
   * that of a chat. At once, not awaited: a wait here would let a second run
   * for the same chat begin.
   */
  private keepFolder(cwd: string): void {
    const chats = join(realpathSync(this.store.directory), "chats");
    if (isEqualOrInside(cwd, chats)) mkdirSync(cwd, { recursive: true });
  }

  private async begin(task: HostTask, run: HostTaskRun): Promise<void> {
    this.keepFolder(this.store.project(task.projectId).cwd);
    // A cheap command first, so an agent is not paid to find out that nothing happened.
    if (task.onlyIf && run.trigger !== "manual") {
      const yes = await checkPasses(task.onlyIf, this.store.project(task.projectId).cwd, this.checkTimeout, this.closing.signal);
      if (this.closed || !this.has(task.id)) return;
      // A minute can have passed. One that runs once is off already, which is no change by the person.
      const now = this.find(task.id);
      const paused = !now.enabled && now.updatedAt !== task.updatedAt;
      const error = !yes ? "Its check found nothing to do." : paused ? "It was paused before it started." : this.chatBusy(now) ? "Its chat was busy." : null;
      if (error) {
        this.keepRun({ ...run, status: "skipped", completedAt: Date.now(), error });
        return;
      }
      task = now;
    }
    const lasting = task.sessionId;
    if (lasting && this.store.has(lasting) && this.store.session(lasting).status !== "running") {
      this.keepRun({ ...run, status: "running", startedAt: Date.now(), sessionId: lasting });
      this.engine.command({ type: "send", commandId: `task-send-${run.id}`, sessionId: lasting, text: task.prompt }, "scheduled");
      return;
    }
    const project = this.store.project(task.projectId);
    const branch = `fibril/${run.id.replace(/-/g, "").slice(0, 8)}`;
    const own = task.ownWorktree
      ? await createHostWorktree(project.cwd, branch, "HEAD", false)
      : undefined;
    if (this.closed) return;
    if (!this.has(task.id)) {
      if (own) await dropUnusedWorktree(project.cwd, own.path, branch);
      return;
    }
    if (own) this.engine.onWorktree?.(project, own.path);
    const { sessionId } = this.engine.command({
      type: "create",
      commandId: `task-${run.id}`,
      projectId: project.id,
      // One that may never have a second lead gets its own chat back.
      ...((task.ifBusy === "skip" || task.ownChat) && lasting && !this.store.has(lasting) ? { sessionId: lasting } : {}),
      harness: task.harness,
      model: task.model,
      modelSettings: task.modelSettings,
      runtimeMode: task.runtimeMode,
      ...(task.preamble ? { preamble: task.preamble as HostPreamble } : {}),
      ...(task.byItself ? { byItself: task.byItself } : {}),
      ...(own ? { worktreeCwd: own.path, autoWorktreeBranch: branch } : {}),
    });
    // Named after its task, not anew by a model from the same words each time.
    this.engine.updateSession(sessionId, { title: task.name });
    this.keepRun({ ...run, status: "running", startedAt: Date.now(), sessionId });
    this.engine.command({ type: "send", commandId: `task-send-${run.id}`, sessionId, text: task.prompt }, "scheduled");
  }

  private settled(sessionId: string, end: { error?: string; cancelled: boolean }): void {
    const run = this.runs().find((entry) => entry.sessionId === sessionId && entry.status === "running");
    if (!run) return;
    this.keepRun({
      ...run,
      completedAt: Date.now(),
      status: end.cancelled ? "cancelled" : end.error ? "failed" : "succeeded",
      ...(end.error && !end.cancelled ? { error: firstSentence(end.error) || end.error.slice(0, 300) } : {}),
    });
  }

  close(): void {
    this.closed = true;
    this.closing.abort();
    clearTimeout(this.timer);
  }
}
