import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ChatState } from "../../chat-shell/model/chatGroups";
import { botAt } from "../../bots/model/bots";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import type { Session } from "../../sessions/model/session";
import {
  knownRemoteMachine,
  REMOTE_HISTORY_CHANGE,
  refreshRemoteProjectSessions,
  remoteRequest,
  reportRemoteMachineStatus,
  useRemoteMachines,
} from "./connections";
import { forgetKeptChat, forgetKeptChats } from "./keptChats";
import { tellMachineAboutPhone } from "./machinePhone";
import { tellMachineAboutTidy } from "../../source-control/model/machineWorktrees";
import type {
  HostOverview,
  HostProject,
  HostSessionSummary,
  RemoteMachine,
} from "./protocol";
import {
  rememberRemoteProjects,
  remotePath,
  remoteProjectKey,
} from "./remoteProjects";

/**
 * Every chat on the connected machines, for the app's one list.
 *
 * A machine goes on without this computer, so its own word counts: what runs
 * there, what waits for the person, and what finished while Fibril was closed.
 * The last answer is kept, so the list is whole while a machine is away.
 */
export type MachineChat = {
  environmentId: string;
  projectId: string;
  row: SessionSummary;
  state: ChatState;
  runId?: string;
  lastLine: string;
  /** A bot said that there is nothing to report. */
  quiet?: boolean;
  error?: string;
  /** The machine has told the phone of its latest change. */
  phoned?: boolean;
  /** Enough of the chat for a card or a notification while it is not open here. */
  session: Session;
};
export type MachineChats = {
  rows: SessionSummary[];
  byId: ReadonlyMap<string, MachineChat>;
};
/** What just happened on a machine. */
export type MachineNews = { kind: "finished" | "needs"; chat: MachineChat };

type Kept = { projects: HostProject[]; sessions: HostSessionSummary[]; tag?: string };
const KEPT = "fibril.machineChats.v1:";
const SEEN = "fibril.machineSeen.v1";
const TOLD = "fibril.machineTold.v1";

function load<T>(key: string, empty: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? empty;
  } catch {
    return empty;
  }
}
function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* read from the machine again next time */
  }
}

const kept = new Map<string, Kept>();
/** When each chat last changed while it was on screen here. */
let seen: Record<string, number> | undefined;
let shown: ReadonlySet<string> = new Set();
let now: MachineChats = { rows: [], byId: new Map() };
let signature = "";
const listeners = new Set<() => void>();
const newsListeners = new Set<(news: MachineNews) => void>();

function stateOf(chat: HostSessionSummary): ChatState {
  if (chat.workerAsks) return "needs";
  if (chat.status === "running") return chat.needsInput ? "needs" : "working";
  if (chat.error) return "failed";
  if (chat.updatedAt <= (seen?.[chat.id] ?? chat.updatedAt)) return "idle";
  return chat.status === "interrupted" ? "failed" : "done";
}

function rowOf(environmentId: string, project: HostProject, chat: HostSessionSummary): SessionSummary {
  const cwd = remoteProjectKey(environmentId, project.cwd);
  return {
    id: chat.id,
    cwd,
    ...(chat.cwd && chat.cwd !== project.cwd
      ? { worktreeCwd: remotePath(environmentId, chat.cwd) }
      : {}),
    harness: chat.harness,
    model: chat.model ?? "",
    runtimeMode: chat.runtimeMode ?? "supervised",
    title: chat.title,
    createdAt: chat.createdAt ?? chat.updatedAt,
    updatedAt: chat.updatedAt,
    ...(chat.branch ? { branch: chat.branch } : {}),
    ...(chat.archived ? { archived: true } : {}),
    ...(chat.pinned ? { pinned: true } : {}),
    ...(chat.draft ? { draft: true } : {}),
  };
}

function standIn(row: SessionSummary, chat: HostSessionSummary): Session {
  return {
    id: row.id,
    cwd: row.cwd,
    ...(row.worktreeCwd ? { worktreeCwd: row.worktreeCwd } : {}),
    harness: row.harness,
    model: row.model,
    modelSettings: {},
    runtimeMode: row.runtimeMode,
    title: row.title,
    busy: chat.status === "running",
    ...(chat.question ? { pendingQuestion: chat.question } : {}),
    blocks: [
      ...(chat.brief ?? []),
      ...(chat.lastLine && chat.status !== "running" ? [{ id: `${row.id}:reply`, role: "assistant" as const, text: chat.lastLine }] : []),
      ...(chat.error && chat.status !== "running" ? [{ id: `${row.id}:error`, role: "system" as const, text: chat.error, notice: "error" as const }] : []),
    ],
  };
}

/** Notes what is on screen as seen, and chats met for the first time. */
function noteSeen() {
  seen ??= load<Record<string, number>>(SEEN, {});
  let changed = false;
  const all = new Set<string>();
  for (const { sessions } of kept.values())
    for (const chat of sessions) {
      all.add(chat.id);
      const known = seen[chat.id];
      // One that is at work now is news when it ends. One that was done before
      // this computer knew of it is not.
      const next = shown.has(chat.id) ? chat.updatedAt : (known ?? (chat.status === "running" ? 0 : chat.updatedAt));
      if (known === next) continue;
      seen[chat.id] = next;
      changed = true;
    }
  if (!changed) return;
  const ids = Object.keys(seen);
  if (ids.length > 2_000) for (const id of ids) if (!all.has(id)) delete seen[id];
  store(SEEN, seen);
}

/** Each piece of news is told by one window. */
function claim(key: string): boolean {
  const told = load<string[]>(TOLD, []);
  if (told.includes(key)) return false;
  store(TOLD, [...told, key].slice(-100));
  return true;
}

function rebuild(tell = false) {
  noteSeen();
  const byId = new Map<string, MachineChat>();
  for (const [environmentId, { projects, sessions }] of kept) {
    const folders = new Map(projects.map((project) => [project.id, project]));
    for (const chat of sessions) {
      const project = folders.get(chat.projectId);
      if (!project) continue;
      const row = rowOf(environmentId, project, chat);
      byId.set(chat.id, {
        environmentId,
        projectId: chat.projectId,
        row,
        session: standIn(row, chat),
        state: stateOf(botAt(row.cwd) && chat.quiet ? { ...chat, updatedAt: chat.quiet.newsAt } : chat),
        ...(chat.quiet && botAt(row.cwd) ? { quiet: true } : {}),
        runId: chat.runId,
        lastLine: chat.lastLine ?? "",
        ...(chat.error ? { error: chat.error } : {}),
        ...((chat.phonedAt ?? 0) >= chat.updatedAt ? { phoned: true } : {}),
      });
    }
  }
  const text = JSON.stringify([...byId.values()]);
  if (text === signature) return;
  signature = text;
  const before = now.byId;
  now = { rows: [...byId.values()].map((chat) => chat.row), byId };
  for (const listener of listeners) listener();
  if (!tell) return;
  for (const [id, chat] of byId) {
    const was = before.get(id)?.state;
    if (!was || was === chat.state) continue;
    const busy = (state: ChatState) => state === "working" || state === "needs";
    const kind = chat.state === "needs" ? "needs" : busy(was) && !busy(chat.state) ? "finished" : undefined;
    if (kind === "finished" && chat.quiet) continue;
    if (kind && claim(`${kind}:${id}:${chat.runId ?? chat.row.updatedAt}`))
      for (const listener of newsListeners) listener({ kind, chat });
  }
}

/** A machine's answer. Its tag spares sending the same list again. */
export function takeOverview(environmentId: string, overview: HostOverview) {
  if (overview.same) return;
  const { projects, sessions, tag } = overview;
  const first = !kept.has(environmentId);
  kept.set(environmentId, { projects, sessions, tag });
  store(KEPT + environmentId, { projects, sessions });
  rememberRemoteProjects(environmentId, projects);
  rebuild(!first);
}

/** The list as it was last time, until the machine answers. */
function recall(environmentId: string) {
  if (kept.has(environmentId)) return;
  const last = load<Kept | null>(KEPT + environmentId, null);
  if (!last || !Array.isArray(last.projects) || !Array.isArray(last.sessions)) return;
  kept.set(environmentId, { projects: last.projects, sessions: last.sessions });
}

export function forgetMachineChats(environmentId: string) {
  kept.delete(environmentId);
  forgetKeptChats(environmentId);
  try {
    localStorage.removeItem(KEPT + environmentId);
  } catch {
    /* nothing to remove */
  }
  rebuild();
}

/** Machines whose program is too old to list its chats. */
const outdated = new Set<string>();
export const machineIsOutdated = (environmentId: string) => outdated.has(environmentId);

const watching = new Map<string, { count: number; stop: () => void }>();
function watch(machine: RemoteMachine): () => void {
  const { id, environmentId } = machine;
  const running = watching.get(id);
  if (running) running.count++;
  else {
    let stopped = false;
    let asking = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      clearTimeout(timer);
      if (asking || stopped) return;
      asking = true;
      try {
        const overview = await remoteRequest<HostOverview>(id, "sessions.overview", { tag: kept.get(environmentId)?.tag });
        failures = 0;
        outdated.delete(environmentId);
        reportRemoteMachineStatus(id, true);
        if (!stopped) takeOverview(environmentId, overview);
        void tellMachineAboutPhone(machine);
        void tellMachineAboutTidy(machine);
      } catch (reason) {
        const old = /Unsupported host method/.test(String(reason));
        if (old) outdated.add(environmentId);
        reportRemoteMachineStatus(id, old, reason);
        failures = Math.min(4, failures + 1);
      }
      asking = false;
      if (stopped) return;
      const busy = kept.get(environmentId)?.sessions.some((chat) => chat.status === "running");
      timer = setTimeout(() => void ask(), failures ? Math.min(30_000, 2_000 * 2 ** failures) : document.hidden ? 10_000 : busy ? 2_000 : 5_000);
    };
    const soon = () => void ask();
    window.addEventListener(REMOTE_HISTORY_CHANGE, soon);
    window.addEventListener("focus", soon);
    soon();
    watching.set(id, {
      count: 1,
      stop: () => {
        stopped = true;
        clearTimeout(timer);
        window.removeEventListener(REMOTE_HISTORY_CHANGE, soon);
        window.removeEventListener("focus", soon);
      },
    });
  }
  return () => {
    const entry = watching.get(id);
    if (!entry || --entry.count > 0) return;
    entry.stop();
    watching.delete(id);
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const machineChat = (id: string): MachineChat | undefined => now.byId.get(id);

/** Keeps the list up to date while something uses it. */
export function useMachineChats(on: boolean): MachineChats {
  const { machines, loaded } = useRemoteMachines(on);
  const list = useSyncExternalStore(subscribe, () => now);
  useEffect(() => {
    if (!on || !loaded) return;
    for (const environmentId of [...kept.keys()])
      if (!machines.some((machine) => machine.environmentId === environmentId)) forgetMachineChats(environmentId);
    for (const machine of machines) recall(machine.environmentId);
    rebuild();
    const stops = machines.map(watch);
    return () => stops.forEach((stop) => stop());
  }, [on, loaded, machines]);
  const none = useMemo<MachineChats>(() => ({ rows: [], byId: new Map() }), []);
  return on ? list : none;
}

/** What is on screen counts as seen. */
export function showMachineChats(ids: ReadonlySet<string>) {
  shown = ids;
  rebuild();
}

export function onMachineNews(listener: (news: MachineNews) => void): () => void {
  newsListeners.add(listener);
  return () => void newsListeners.delete(listener);
}

async function onMachine<T>(id: string, work: (chat: MachineChat, machine: RemoteMachine) => Promise<T>): Promise<T> {
  const chat = now.byId.get(id);
  const machine = chat && knownRemoteMachine(chat.environmentId);
  if (!chat || !machine) throw new Error("The machine of this chat is not connected.");
  try {
    return await work(chat, machine);
  } catch (reason) {
    throw new Error(String(reason).replace(/^(Error: )?(Host rejected request: )?/, ""));
  } finally {
    refreshRemoteProjectSessions();
  }
}

/** Answers a request from a card, for a chat that is not open here. */
export const answerMachineChat = (id: string, requestId: number, decision: "allow" | "deny") =>
  onMachine(id, ({ runId }, machine) => remoteRequest(machine.id, "commands.dispatch", { type: "approve", commandId: crypto.randomUUID(), sessionId: id, runId, requestId, decision }));

/** Stops the turn that runs in a chat there. */
export const stopMachineChat = (id: string) =>
  onMachine(id, ({ runId }, machine) => remoteRequest(machine.id, "commands.dispatch", { type: "cancel", commandId: crypto.randomUUID(), sessionId: id, runId }));

/** Renames, pins or archives a chat where it lives. */
export const changeMachineChat = (id: string, change: { title?: string; pinned?: boolean; archived?: boolean }) =>
  onMachine(id, ({ projectId }, machine) => remoteRequest(machine.id, "sessions.update", { projectId, sessionId: id, ...change }));

/** Stops what runs in a chat, then deletes it from its machine. */
export async function deleteChatOn(
  { id: machine, environmentId }: RemoteMachine,
  { id, projectId, runId, busy }: { id: string; projectId: string; runId?: string; busy: boolean },
): Promise<void> {
  if (runId && busy)
    await remoteRequest(machine, "commands.dispatch", { type: "cancel", commandId: crypto.randomUUID(), sessionId: id, runId }).catch(() => undefined);
  for (let tries = 0; ; tries++) {
    try {
      await remoteRequest(machine, "sessions.delete", { projectId, sessionId: id });
      forgetKeptChat(environmentId, id);
      return;
    } catch (reason) {
      // An agent takes a moment to stop.
      if (tries >= 20 || !/Stop this session/.test(String(reason))) throw reason;
      await new Promise((done) => setTimeout(done, 250));
    }
  }
}
export const deleteMachineChat = (id: string) =>
  onMachine(id, ({ projectId, runId, state }, machine) => deleteChatOn(machine, { id, projectId, runId, busy: state === "working" || state === "needs" }));
