import { useEffect, useRef, useState } from "react";
import { lastTurnError } from "../../sessions/model/sessionDone";
import type { Session } from "../../sessions/model/session";
import { lookAgainDue, lookAgainPrompt, takeLookAgain } from "../model/lookAgain";

/** Later looks of the chats on this computer. A machine does this for its own, also while Fibril is closed. */
export function useLookAgain({ sessions, update, send }: {
  sessions: readonly Session[];
  update: (id: string, change: (session: Session) => Session) => void;
  send: (id: string, text: string) => unknown;
}) {
  const working = useRef(new Set<string>());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const before = working.current;
    working.current = new Set(sessions.filter(({ busy }) => busy).map(({ id }) => id));
    for (const session of sessions) {
      if (session.busy || !before.has(session.id) || session.usageLimit || lastTurnError(session.blocks)) continue;
      if (takeLookAgain(session) !== session) update(session.id, (latest) => (latest.busy ? latest : takeLookAgain(latest)));
    }
  }, [sessions, update]);
  useEffect(() => {
    const now = Date.now();
    let next = Infinity;
    for (const session of sessions) {
      const { lookAgain, id } = session;
      if (!lookAgain) continue;
      if (lookAgainDue(session, now)) {
        update(id, (latest) => ({ ...latest, lookAgain: undefined }));
        void Promise.resolve(send(id, lookAgainPrompt(lookAgain))).catch(() => undefined);
      } else if (lookAgain.at > now) next = Math.min(next, lookAgain.at - now);
    }
    if (next === Infinity) return;
    // Timers drift while the computer sleeps.
    const timer = window.setTimeout(() => setTick((value) => value + 1), Math.max(1_000, Math.min(next, 60_000)));
    return () => window.clearTimeout(timer);
  }, [sessions, update, send, tick]);
}
