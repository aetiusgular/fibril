import { useCallback, useEffect, useRef, useState } from "react";
import { statFiles } from "../../../platform/tauri/fs";
import {
  getSession,
  listSessionsByProject,
  type SessionSummary,
} from "../../sessions/data/sessionStore";
import {
  sessionDisplayTitle,
  sessionWorkCwd,
} from "../../sessions/model/session";
import {
  ARTIFACTS_CHANGED_EVENT,
  listArtifacts,
} from "../artifacts";
import { inProjectScope } from "../../projects/model/projectScope";
import {
  libraryItems,
  withFileTimes,
  type LibraryItem,
  type LibrarySession,
} from "./library";

/** Reading a transcript is the costly part, so only recent chats are searched. */
export const LIBRARY_CHATS = 60;

/** What the project's chats made. Reads again when the page is shown. */
export function useLibrary(
  cwd: string | undefined,
  active: boolean,
  /** Every project's chats, for a page that is not about one. */
  everyone?: readonly SessionSummary[],
) {
  const all = useRef(everyone);
  all.current = everyone;
  const stamp = everyone
    ?.reduce((latest, chat) => Math.max(latest, chat.updatedAt), 0)
    .toString();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const cache = useRef(new Map<string, LibrarySession>());
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const token = ++request.current;
    try {
      const [artifacts, summaries] = await Promise.all([
        listArtifacts(),
        all.current ?? (cwd ? listSessionsByProject(cwd) : []),
      ]);
      const recent = [...summaries]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, LIBRARY_CHATS);
      const sessions: LibrarySession[] = [];
      for (const summary of recent) {
        const known = cache.current.get(summary.id);
        if (known?.updatedAt === summary.updatedAt) {
          sessions.push(known);
          continue;
        }
        const session = await getSession(summary.id).catch(() => null);
        if (token !== request.current) return;
        if (!session) continue;
        const entry: LibrarySession = {
          id: summary.id,
          title: sessionDisplayTitle(summary.title, summary.harness),
          updatedAt: summary.updatedAt,
          cwd: sessionWorkCwd(session),
          blocks: session.blocks,
        };
        cache.current.set(summary.id, entry);
        sessions.push(entry);
      }
      const found = libraryItems(
        all.current
          ? artifacts
          : artifacts.filter((item) => inProjectScope(item.sourceCwd, cwd)),
        sessions,
      );
      const stats = await statFiles(
        found.flatMap((item) => (item.path ? [item.path] : [])),
      ).catch(() => []);
      if (token !== request.current) return;
      setItems(
        withFileTimes(
          found,
          new Map(stats.map((stat) => [stat.path, stat.mtimeMs ?? null])),
        ),
      );
      setError(null);
    } catch {
      if (token === request.current)
        setError("Could not read what your chats made. Try again.");
    } finally {
      if (token === request.current) setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    setItems([]);
    setLoading(true);
  }, [cwd]);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const events = [ARTIFACTS_CHANGED_EVENT, "focus"];
    for (const name of events) window.addEventListener(name, refresh);
    return () => {
      for (const name of events) window.removeEventListener(name, refresh);
    };
  }, [active, refresh, stamp]);

  return { items, loading, error, refresh };
}
