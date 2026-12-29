import { lookAgainPrompt } from "../src/features/by-itself/model/lookAgain";
import { CONTINUE_PROMPT } from "../src/features/sessions/model/inFlight";
import { USAGE_LIMIT_RESUME_GRACE_MS } from "../src/features/sessions/model/usageLimit";
import type { HostSession } from "../src/features/connections/model/protocol";
import type { HostEngine } from "./engine";
import type { HostStore } from "./store";

/** Looks at the clock at least this often: a machine can sleep, and clocks get set. */
const LOOK_AGAIN_MS = 30_000;
/** Without a finished turn in between, a chat goes on by itself this often. Then a person has to look. */
export const MOST_IN_A_ROW = 3;
const HOUR = 3_600_000;

export const RESTARTED =
  "The machine or its host program started again and cut your last turn off. This line was sent by itself, not by the person. Look first at what was already done, and at what still runs, then go on with the task.";
const GAVE_UP = `This chat went on by itself ${MOST_IN_A_ROW} times without finishing a turn, so it stopped. Write to it to go on.`;

/**
 * Chats that go on with nobody there: once a usage limit has reset, after the
 * machine started again, and when the agent asked for a later look. Each only
 * where the person switched it on.
 */
export class HostGoOn {
  private due = new Map<string, number>();
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;

  constructor(
    private readonly store: HostStore,
    private readonly engine: HostEngine,
  ) {
    engine.onAtRest = (value) => {
      this.note(value);
      this.plan();
    };
  }

  /** Only once this is the one program here: what it starts must not start twice. */
  start(): void {
    for (const value of this.store.sessions()) this.note(value);
    this.look();
  }

  private note(value: HostSession): void {
    const at = this.when(value);
    if (at === undefined) this.due.delete(value.session.id);
    else this.due.set(value.session.id, at);
  }

  private when({ status, session, cutOff, unattended = 0, updatedAt }: HostSession): number | undefined {
    if (status === "running") return;
    if (cutOff && session.byItself?.restart) return 0;
    const limit = session.usageLimit;
    // A later look waits for the person, too, where the chat stands at a limit.
    if (!limit) return session.lookAgain?.at;
    if (!limit.resumeAtReset) return;
    // Nobody said when it resets: after one hour, then two, then three.
    return limit.resetsAt !== undefined ? limit.resetsAt + USAGE_LIMIT_RESUME_GRACE_MS : updatedAt + (unattended + 1) * HOUR;
  }

  look(now = Date.now()): void {
    if (this.closed) return;
    for (const [id, at] of [...this.due]) {
      if (at > now) continue;
      this.due.delete(id);
      try {
        // It may be deleted or at work by now.
        if (this.store.has(id)) this.go(this.store.session(id), now);
      } catch (error) {
        console.error("Going on with a chat failed:", error instanceof Error ? error.message : "unknown error");
      }
    }
    this.plan(now);
  }

  private go(value: HostSession, now: number): void {
    const at = this.when(value);
    if (at === undefined || at > now) return this.note(value);
    const { id } = value.session;
    if ((value.unattended ?? 0) >= MOST_IN_A_ROW) this.engine.giveUp(id, GAVE_UP);
    else if (value.cutOff && value.session.byItself?.restart) this.engine.goOn(id, RESTARTED);
    else if (value.session.usageLimit) this.engine.goOn(id, CONTINUE_PROMPT);
    else if (value.session.lookAgain) this.engine.goOn(id, lookAgainPrompt(value.session.lookAgain), "lookAgain");
  }

  private plan(now = Date.now()): void {
    clearTimeout(this.timer);
    if (this.closed || !this.due.size) return;
    const next = Math.min(...this.due.values());
    this.timer = setTimeout(() => this.look(), Math.max(0, Math.min(next - now, LOOK_AGAIN_MS)));
    // The program is kept alive by its server, not by this.
    this.timer.unref?.();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }
}
