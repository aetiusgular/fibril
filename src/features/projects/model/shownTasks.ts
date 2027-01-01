import { useSyncExternalStore } from "react";
import { projectKey } from "../../../shared/lib/paths";

/**
 * Tasks of another machine that stand under a project of this computer. Only
 * where they are listed changes: the folder they work in and the machine that
 * starts them stay. Kept on this computer, by the task's ID.
 */
type Shown = Readonly<Record<string, string>>;
const KEY = "fibril.tasksShownIn";
const listeners = new Set<() => void>();
let raw: string | null | undefined;
let now: Shown = {};

function load(): Shown {
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    return now;
  }
  if (text === raw) return now;
  raw = text;
  try {
    const saved: unknown = JSON.parse(text ?? "{}");
    now = saved && typeof saved === "object" && !Array.isArray(saved) ? Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === "string" && !!entry[1])) : {};
  } catch {
    now = {};
  }
  return now;
}

function save(next: Shown) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    return; // Not kept, so not shown as if it were.
  }
  for (const listener of listeners) listener();
}

/** Lists a task under a project, or with no project under the folder it works in again. */
export function showTaskIn(taskId: string, project?: string): void {
  const { [taskId]: _was, ...rest } = load();
  save(project ? { ...rest, [taskId]: project } : rest);
}

/** A project's folder was renamed: what is listed under it goes along. */
export function moveShownTasks(from: string, to: string): void {
  const was = load();
  const key = projectKey(from);
  if (Object.values(was).some((path) => projectKey(path) === key)) save(Object.fromEntries(Object.entries(was).map(([id, path]) => [id, projectKey(path) === key ? to : path])));
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};
/** The project that each of these tasks is listed under, by the task's ID. */
export const useShownTasks = (): Shown => useSyncExternalStore(subscribe, load);

/**
 * The folders whose chats count to another project, by key: the runs of a task
 * that is listed under a project are chats of that project too.
 */
export function shownFolders(tasks: readonly { id: string; cwd: string }[], shown: Shown): ReadonlyMap<string, string> {
  return new Map(tasks.flatMap(({ id, cwd }) => (shown[id] ? [[projectKey(cwd), shown[id]] as const] : [])));
}
