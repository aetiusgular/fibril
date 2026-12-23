import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { isBlankSession } from "../../features/projects/model/projectReturn";
import { sameProjectPath } from "../../features/projects/model/recents";
import type { Session } from "../../features/sessions/model/session";

/**
 * The chat behind the box on a project's page. It is a real chat that has no
 * tab yet; sending from it gives it one. Chats without a tab are let go of
 * after a moment, so this one is held in `held` for as long as it is the
 * page's. Without that the page made a new one again and again, and what was
 * typed was gone.
 */
export function useProjectDraft({
  path,
  sessions,
  setSessions,
  held,
  create,
}: {
  /** The project whose page is open. */
  path: string | undefined;
  sessions: readonly Session[];
  setSessions: Dispatch<SetStateAction<Session[]>>;
  held: RefObject<Set<string>>;
  create: (path: string) => Session;
}): { draft: Session | undefined; onSent: (id: string) => void } {
  const [id, setId] = useState<string | null>(null);
  const draft = path
    ? sessions.find(
        (session) =>
          session.id === id &&
          isBlankSession(session) &&
          sameProjectPath(session.cwd, path),
      )
    : undefined;
  const missing = !!path && !draft;
  useEffect(() => {
    if (!missing || !path) return;
    const session = create(path);
    if (id) held.current.delete(id);
    held.current.add(session.id);
    setSessions((prev) => [
      ...prev.filter((entry) => entry.id !== id || !isBlankSession(entry)),
      session,
    ]);
    setId(session.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, path]);
  const onSent = useCallback(
    (sent: string) => {
      held.current.delete(sent);
      setId((current) => (current === sent ? null : current));
    },
    [held],
  );
  return { draft, onSent };
}
