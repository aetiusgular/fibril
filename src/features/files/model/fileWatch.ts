import { statFiles } from "../../../platform/tauri/fs";
import { parseRemotePath } from "../../connections/model/remoteProjects";
import { editorPathsEqual } from "../../search/model/search";

const MAX_PATHS = 64;
/**
 * A terminal, a build or another program can write an open file while the
 * window stays in front, so open files are asked about while it is.
 */
const EVERY_MS = 2_000;
/** Files on another machine only every so many rounds: each one is a trip. */
const FAR_ROUNDS = 5;

type Listener = () => void;

const listeners = new Map<string, Set<Listener>>();
const mtimes = new Map<string, number | null | undefined>();
const unobserved = new Set<string>();
/** Each machine is asked on its own, so one without an answer holds up no other. */
const lanes = new Map<string, { busy: boolean; queued: Set<string> }>();
let timer: ReturnType<typeof setInterval> | undefined;
let rounds = 0;

const hidden = () => typeof document !== "undefined" && document.hidden;
/** The machine a file is on, or "" for this computer. */
const machineOf = (path: string) => parseRemotePath(path)?.environmentId ?? "";

function keepAsking() {
  if (listeners.size === 0) {
    clearInterval(timer);
    timer = undefined;
    return;
  }
  timer ??= setInterval(() => {
    if (hidden()) return;
    const far = ++rounds % FAR_ROUNDS === 0;
    poll([...listeners.keys()].filter((path) => far || !machineOf(path)));
  }, EVERY_MS);
}

/** Watch a currently open file and reconcile it after the first mtime sample. */
export function watchFile(path: string, onChange: Listener): () => void {
  let set = listeners.get(path);
  if (!set) {
    set = new Set();
    listeners.set(path, set);
    mtimes.set(path, undefined);
    unobserved.add(path);
  }
  set.add(onChange);
  keepAsking();
  if (!hidden()) poll([path]);
  return () => {
    set.delete(onChange);
    if (set.size > 0 || listeners.get(path) !== set) return;
    listeners.delete(path);
    mtimes.delete(path);
    unobserved.delete(path);
    keepAsking();
  };
}

/** Re-stat watched paths now (agent edit / shell / window focus). */
export function nudgeWatchedFiles(paths?: string[]) {
  if (listeners.size === 0 || hidden()) return;
  poll(watchedPaths(paths));
}

/**
 * Reload open editors even when mtime looks unchanged (git restore can
 * rewrite a file in the same second as the last save).
 */
export function invalidateWatchedFiles(paths?: string[]) {
  if (listeners.size === 0) return;
  const watched = watchedPaths(paths);
  for (const path of watched) {
    mtimes.set(path, undefined);
    // The direct notification below already reconciles the editor. The poll
    // only needs to establish its new baseline, not notify a second time.
    unobserved.delete(path);
    listeners.get(path)?.forEach((listener) => listener());
  }
  if (!hidden()) poll(watched);
}

function watchedPaths(paths?: string[]): string[] {
  if (!paths) return [...listeners.keys()];
  const watched: string[] = [];
  for (const path of paths) {
    for (const key of listeners.keys()) {
      if (editorPathsEqual(key, path) && !watched.includes(key)) {
        watched.push(key);
      }
    }
  }
  return watched;
}

/** Update the mtime baseline after our own save so we do not reload it. */
export async function syncWatchedMtime(path: string): Promise<void> {
  if (!listeners.has(path)) return;
  try {
    const [stat] = await statFiles([path]);
    if (stat && listeners.has(path)) {
      mtimes.set(path, stat.mtimeMs);
      unobserved.delete(path);
    }
  } catch {
    /* next nudge will retry */
  }
}

function poll(paths: Iterable<string>) {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    if (!listeners.has(path)) continue;
    const machine = machineOf(path);
    const group = groups.get(machine);
    if (group) group.push(path);
    else groups.set(machine, [path]);
  }
  for (const [machine, group] of groups) void ask(machine, group);
}

async function ask(machine: string, list: string[]) {
  const lane = lanes.get(machine) ?? { busy: false, queued: new Set<string>() };
  lanes.set(machine, lane);
  if (lane.busy) {
    for (const path of list) lane.queued.add(path);
    return;
  }
  lane.busy = true;
  try {
    for (let i = 0; i < list.length; i += MAX_PATHS) {
      const batch = list.slice(i, i + MAX_PATHS);
      const stats = await statFiles(batch);
      for (const stat of stats) {
        if (!listeners.has(stat.path)) continue;
        const previous = mtimes.get(stat.path);
        const firstObservation = unobserved.delete(stat.path);
        mtimes.set(stat.path, stat.mtimeMs);
        // The file may have changed after its initial read but before the
        // watcher established this baseline. Reconcile on the first sample so
        // that race cannot leave an open editor permanently stale.
        if (
          !firstObservation &&
          (previous === undefined || previous === stat.mtimeMs)
        )
          continue;
        listeners.get(stat.path)?.forEach((listener) => listener());
      }
    }
  } catch {
    /* next nudge will retry */
  } finally {
    lane.busy = false;
    const next = [...lane.queued];
    lane.queued.clear();
    poll(next);
  }
}

if (typeof document !== "undefined") {
  window.addEventListener("focus", () => {
    if (!document.hidden) nudgeWatchedFiles();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) nudgeWatchedFiles();
  });
}
