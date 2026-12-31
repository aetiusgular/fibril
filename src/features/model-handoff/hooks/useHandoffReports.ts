import { useEffect, useRef, useState } from "react";
import type { Session } from "../../sessions/model/session";
import { worksElsewhere } from "../../sessions/data/sessionNews";
import { HandoffReports, MOST_TRIES } from "../model/handoffReports";
import { appsWork, handedWork } from "../model/reports";

/** An answer may still be on its way when a session stops being busy. */
const SETTLE_MS = 1_200;
const AGAIN_MS = 60_000;

/**
 * Tells a chat's agent when a session it handed work to has ended a turn.
 * `load` finds a session that is not open: at the start, and when it has just
 * left `sessions`, as one does that ends in the background. `tell` gives
 * whether the chat took the message, else it is tried again after a while.
 */
export function useHandoffReports({ sessions, load, tell }: {
  sessions: readonly Session[];
  load: (id: string) => Promise<Session | null | undefined>;
  tell: (chat: string, text: string, requestId: string) => Promise<boolean>;
}) {
  const now = useRef({ sessions, load, tell });
  now.current = { sessions, load, tell };
  const here = useRef<readonly string[]>([]);
  /** Sessions that left `sessions` and were not read since. */
  const left = useRef(new Set<string>());
  /** A change in this list is a turn that began or ended somewhere. */
  const state = sessions.map(({ id, busy }) => `${id}${busy ? "+" : ""}`).join(" ");
  const first = useRef(true);
  const [reports] = useState(() => new HandoffReports(appsWork, {
    open: (id) => now.current.sessions.find((session) => session.id === id),
    load: (id) => now.current.load(id),
    tell: (chat, text, requestId) => now.current.tell(chat, text, requestId),
    elsewhere: worksElsewhere,
  }));
  useEffect(() => {
    const ids = now.current.sessions.map(({ id }) => id);
    for (const id of here.current) if (!ids.includes(id)) left.current.add(id);
    here.current = ids;
    const timer = window.setTimeout(() => {
      const starting = first.current;
      first.current = false;
      const gone = left.current;
      left.current = new Set();
      for (const one of handedWork()) void reports.report(one, starting || gone.has(one.to) || reports.again.get(one.to) === MOST_TRIES, starting);
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [state, reports]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      for (const one of handedWork()) if ((reports.again.get(one.to) ?? MOST_TRIES) < MOST_TRIES) void reports.report(one, true);
    }, AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [reports]);
}
