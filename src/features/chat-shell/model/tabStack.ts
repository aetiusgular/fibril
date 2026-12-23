import type { ChatState } from "./chatGroups";

/** One project's tabs side by side in a pane, or one tab that has no project. */
export type StripRun<T> = { key: string | null; path?: string; tabs: T[] };

/** Groups a pane's tabs by project, in the order each project first appears. */
export function stripRuns<T extends { id: string; projectKey?: string; projectPath?: string }>(
  tabs: readonly T[],
): StripRun<T>[] {
  const runs: StripRun<T>[] = [];
  const byKey = new Map<string, StripRun<T>>();
  for (const tab of tabs) {
    const run = tab.projectKey ? byKey.get(tab.projectKey) : undefined;
    if (run) {
      run.tabs.push(tab);
      continue;
    }
    const next: StripRun<T> = { key: tab.projectKey ?? null, path: tab.projectPath, tabs: [tab] };
    if (tab.projectKey) byKey.set(tab.projectKey, next);
    runs.push(next);
  }
  return runs;
}

const RANK: Record<ChatState, number> = { needs: 0, failed: 1, working: 2, done: 3, idle: 4 };

/**
 * The tab on top of a folded project: one that needs you, then one that
 * stopped, then one that is working, then one just finished, then the last
 * one you looked at.
 */
export function stackTop<T extends { id: string; state: ChatState }>(
  tabs: readonly T[],
  lastSeen: (id: string) => number,
): T {
  return [...tabs].sort((a, b) => RANK[a.state] - RANK[b.state] || lastSeen(b.id) - lastSeen(a.id))[0];
}

/**
 * How a pane's strip gives up room: open tabs shrink first, then folded
 * projects lose their title and keep a dot and a count.
 */
export function stripDensity(
  width: number,
  counts: { openTabs: number; stacks: number },
): "full" | "short" {
  const open = counts.openTabs * 132;
  return open + counts.stacks * 194 + 48 <= width ? "full" : "short";
}
