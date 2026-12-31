import type { Session } from "../../sessions/model/session";
import { endedTurn, type Handed, type HandedWork, lastWord, MOST_REPORTS, reportText, stillOpen } from "./reports";

/** One that was refused or did not end is tried this often, and then with the next change or start. */
export const MOST_TRIES = 10;

export type HandoffPorts = {
  /** A session that is at hand, as it is now. */
  open(id: string): Session | undefined;
  /** One that is not open. Null when it is deleted. */
  load(id: string): Promise<Session | null | undefined>;
  /** Gives whether the chat took the message, else it is tried again after a while. */
  tell(chat: string, text: string, requestId: string): Promise<boolean>;
  /** Another window has its turn. */
  elsewhere?(id: string): boolean;
};

/** Tells a chat's agent when a session it handed work to has ended a turn, in the app and on a machine. */
export class HandoffReports {
  private telling = new Set<string>();
  /** Sessions to look at again, with how often they were tried in vain. */
  readonly again = new Map<string, number>();

  constructor(readonly work: HandedWork, private readonly ports: HandoffPorts) {}

  async report(one: Handed, fromStore: boolean, starting = false): Promise<void> {
    const { work, ports, again } = this;
    const open = ports.open(one.to);
    if (this.telling.has(one.to) || (!open && !fromStore)) return;
    this.telling.add(one.to);
    const tries = again.get(one.to) ?? 0;
    again.delete(one.to);
    const later = (tried = 1) => void again.set(one.to, Math.min(tries + tried, MOST_TRIES));
    try {
      const lead = ports.open(one.from);
      const word = lead && lastWord(lead);
      const told = work.toldSince(one.from, word);
      // Neither the limit nor another window's turn is worth a read.
      if (!open && (told.length >= MOST_REPORTS || ports.elsewhere?.(one.to))) return later(0);
      const session = open ?? (await ports.load(one.to));
      if (!open && session === null) {
        // Deleted: there is nothing left to tell. One that just left may not be saved yet.
        if (starting || tries) work.forget((other) => other.to === one.to);
        else later();
        return;
      }
      if (!session || (!open && stillOpen(session, one))) return later();
      const ended = endedTurn(session, { ...one, times: told.length });
      if (!ended) return;
      const id = `report-${one.to}-${ended.turn}`;
      work.countTold(one.from, id, word);
      const text = reportText({ title: session.title, id: session.id, ...ended, last: work.toldSince(one.from).length >= MOST_REPORTS });
      const took = await ports.tell(one.from, text, id).catch((error) => { console.debug("[fibril] handed work", error); return false; });
      if (took) return work.heard(one.to, ended.turn);
      work.uncountTold(one.from, id);
      // Its chat is deleted, so nobody will take it.
      if (!lead && (await ports.load(one.from)) === null) work.forget((other) => other.from === one.from);
      else later();
    } catch (error) {
      console.debug("[fibril] handed work", error);
      later();
    } finally {
      this.telling.delete(one.to);
    }
  }
}
