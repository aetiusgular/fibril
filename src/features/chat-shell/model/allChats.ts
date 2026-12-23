import { historyWithLiveSessions } from "../../sessions/data/sessionHistory";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import type { Session } from "../../sessions/model/session";
import { pathKey } from "../../../shared/lib/paths";

/** Every project's chats with the live ones folded in, for the one list. */
export function chatsAcrossProjects(
  history: SessionSummary[],
  sessions: Session[],
  runs: Parameters<typeof historyWithLiveSessions>[4],
): SessionSummary[] {
  const folders = new Map<string, string>();
  for (const { cwd } of [...history, ...sessions])
    if (cwd && cwd !== "~" && !folders.has(pathKey(cwd))) folders.set(pathKey(cwd), cwd);
  const byFolder = new Map<string, { rows: SessionSummary[]; live: Session[] }>();
  for (const key of folders.keys()) byFolder.set(key, { rows: [], live: [] });
  for (const row of history) byFolder.get(pathKey(row.cwd))?.rows.push(row);
  for (const session of sessions) byFolder.get(pathKey(session.cwd))?.live.push(session);
  return [...folders].flatMap(([key, cwd]) => {
    const { rows, live } = byFolder.get(key)!;
    return live.length === 0 && !runs?.length && rows.every((row) => !row.orchestration)
      ? rows
      : historyWithLiveSessions(rows, live, cwd, undefined, runs);
  });
}

/** Adds stored rows, keeping any row already loaded for its open project. */
export function mergeRecent(history: SessionSummary[], recent: SessionSummary[]): SessionSummary[] {
  const known = new Set(history.map((row) => row.id));
  const fresh = recent.filter((row) => !known.has(row.id));
  return fresh.length > 0 ? [...history, ...fresh] : history;
}
