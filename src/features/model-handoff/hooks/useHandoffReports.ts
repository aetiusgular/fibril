import { useEffect, useRef } from "react";
import type { Session } from "../../sessions/model/session";
import { endedTurn, forgetHanded, type Handed, handedWork, heardOf, MOST_REPORTS, reportText } from "../model/reports";

/** An answer may still be on its way when a session stops being busy. */
const SETTLE_MS = 1_200;

/**
 * Tells a chat's agent when a session it handed work to has ended a turn.
 * `load` finds a session that is not open; `tell` gives whether the chat took
 * the message, else it is tried again with the next change.
 */
export function useHandoffReports({ sessions, load, tell }: {
  sessions: readonly Session[];
  load: (id: string) => Promise<Session | null | undefined>;
  tell: (chat: string, text: string, requestId: string) => Promise<boolean>;
}) {
  const now = useRef({ sessions, load, tell });
  now.current = { sessions, load, tell };
  const telling = useRef(new Set<string>());
  /** A change in this list is a turn that began or ended somewhere. */
  const state = sessions.map(({ id, busy }) => `${id}${busy ? "+" : ""}`).join(" ");
  const first = useRef(true);
  useEffect(() => {
    const report = async (one: Handed, fromStore: boolean) => {
      if (telling.current.has(one.to)) return;
      telling.current.add(one.to);
      try {
        const open = now.current.sessions.find((session) => session.id === one.to);
        const session = open ?? (fromStore ? await now.current.load(one.to) : null);
        // Deleted: there is nothing left to tell.
        if (!open && fromStore && session === null) return forgetHanded((other) => other.to === one.to);
        const ended = session && endedTurn(session, one);
        if (!ended) return;
        const text = reportText({ title: session.title, id: session.id, ...ended, last: one.times + 1 >= MOST_REPORTS });
        if (await now.current.tell(one.from, text, `report-${one.to}-${ended.turn}`)) heardOf(one.to, ended.turn);
      } catch (error) {
        console.debug("[fibril] handed work", error);
      } finally {
        telling.current.delete(one.to);
      }
    };
    const fromStore = first.current;
    const timer = window.setTimeout(() => {
      first.current = false;
      for (const one of handedWork()) void report(one, fromStore);
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [state]);
}
