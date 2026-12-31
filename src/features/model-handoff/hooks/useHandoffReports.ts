import { useEffect, useRef } from "react";
import type { Session } from "../../sessions/model/session";
import { worksElsewhere } from "../../sessions/data/sessionNews";
import { countTold, endedTurn, forgetHanded, type Handed, handedWork, heardOf, lastWord, MOST_REPORTS, reportText, stillOpen, toldSince, uncountTold } from "../model/reports";

/** An answer may still be on its way when a session stops being busy. */
const SETTLE_MS = 1_200;
const AGAIN_MS = 60_000;
/** One that was refused or did not end is tried this often, and then with the next change or start. */
const MOST_TRIES = 10;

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
  const telling = useRef(new Set<string>());
  const here = useRef<readonly string[]>([]);
  /** Sessions that left `sessions` and were not read since. */
  const left = useRef(new Set<string>());
  /** Sessions to look at again, with how often they were tried in vain. */
  const again = useRef(new Map<string, number>());
  /** A change in this list is a turn that began or ended somewhere. */
  const state = sessions.map(({ id, busy }) => `${id}${busy ? "+" : ""}`).join(" ");
  const first = useRef(true);
  const report = useRef(async (one: Handed, fromStore: boolean, starting = false) => {
    const open = now.current.sessions.find((session) => session.id === one.to);
    if (telling.current.has(one.to) || (!open && !fromStore)) return;
    telling.current.add(one.to);
    const tries = again.current.get(one.to) ?? 0;
    again.current.delete(one.to);
    const later = (tried = 1) => again.current.set(one.to, Math.min(tries + tried, MOST_TRIES));
    try {
      const lead = now.current.sessions.find((session) => session.id === one.from);
      const word = lead && lastWord(lead);
      const told = toldSince(one.from, word);
      // Neither the limit nor another window's turn is worth a read.
      if (!open && (told.length >= MOST_REPORTS || worksElsewhere(one.to))) return later(0);
      const session = open ?? (await now.current.load(one.to));
      if (!open && session === null) {
        // Deleted: there is nothing left to tell. One that just left may not be saved yet.
        if (starting || tries) forgetHanded((other) => other.to === one.to);
        else later();
        return;
      }
      if (!session || (!open && stillOpen(session, one))) return later();
      const ended = endedTurn(session, { ...one, times: told.length });
      if (!ended) return;
      const id = `report-${one.to}-${ended.turn}`;
      countTold(one.from, id, word);
      const text = reportText({ title: session.title, id: session.id, ...ended, last: toldSince(one.from).length >= MOST_REPORTS });
      const took = await now.current.tell(one.from, text, id).catch((error) => { console.debug("[fibril] handed work", error); return false; });
      if (took) return heardOf(one.to, ended.turn);
      uncountTold(one.from, id);
      // Its chat is deleted, so nobody will take it.
      if (!lead && (await now.current.load(one.from)) === null) forgetHanded((other) => other.from === one.from);
      else later();
    } catch (error) {
      console.debug("[fibril] handed work", error);
      later();
    } finally {
      telling.current.delete(one.to);
    }
  });
  useEffect(() => {
    const ids = now.current.sessions.map(({ id }) => id);
    for (const id of here.current) if (!ids.includes(id)) left.current.add(id);
    here.current = ids;
    const timer = window.setTimeout(() => {
      const starting = first.current;
      first.current = false;
      const gone = left.current;
      left.current = new Set();
      for (const one of handedWork()) void report.current(one, starting || gone.has(one.to) || again.current.get(one.to) === MOST_TRIES, starting);
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [state]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      for (const one of handedWork()) if ((again.current.get(one.to) ?? MOST_TRIES) < MOST_TRIES) void report.current(one, true);
    }, AGAIN_MS);
    return () => window.clearInterval(timer);
  }, []);
}
