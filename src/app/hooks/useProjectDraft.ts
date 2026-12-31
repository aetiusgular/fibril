import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { isBlankSession } from "../../features/projects/model/projectReturn";
import { sameProjectPath } from "../../features/projects/model/recents";
import { getComposerDraft, getComposerFiles } from "../../features/sessions/model/draftCache";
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
}): {
  draft: Session | undefined;
  onSent: (id: string) => void;
  /** Its message is on its way. The answer goes to what this gives, which says whether the chat needs a tab. */
  onSending: (id: string) => (accepted: boolean) => boolean;
} {
  const [id, setId] = useState<string | null>(null);
  const shown = useRef(id);
  shown.current = id;
  const sending = useRef(new Set<string>());
  const written = useRef(new Set<string>());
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
    // What was typed on a project's page waits there for the person.
    const back = sessions.find(
      (one) => written.current.has(one.id) && !sending.current.has(one.id) && isBlankSession(one) && sameProjectPath(one.cwd, path),
    );
    const session = back ?? create(path);
    const keeps = !!id && (!!getComposerDraft(id)?.trim() || getComposerFiles(id).length > 0);
    if (id && keeps) written.current.add(id);
    written.current.delete(session.id);
    const old = id && !keeps && !sending.current.has(id) ? id : null;
    if (old) held.current.delete(old);
    held.current.add(session.id);
    setSessions((prev) => [
      ...prev.filter((entry) => entry.id !== old || !isBlankSession(entry)),
      ...(prev.some((entry) => entry.id === session.id) ? [] : [session]),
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
  const onSending = useCallback((sent: string) => {
    sending.current.add(sent);
    return (accepted: boolean) => {
      sending.current.delete(sent);
      // Refused after another page opened, its words are in a chat that no page shows.
      return accepted || shown.current !== sent;
    };
  }, []);
  return { draft, onSent, onSending };
}
