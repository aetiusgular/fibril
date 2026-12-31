import type { Session } from "../src/features/sessions/model/session";
import type { HostEngine } from "./engine";
import { HostNextMessage } from "./next-message";
import { HostOldWorktrees } from "./old-worktrees";
import { HostPrWatches } from "./pr-watch";
import { HostKeys } from "./private-keys";
import { HostSetup } from "./project-setup";
import type { HostStore } from "./store";
import { usageTurns } from "./usage";

const LOOK_MS = 3_600_000;
const FIRST_MS = 60_000;

/** The smaller features of the chats here, so that the server and the program need few lines for them. */
export class HostFeatures {
  readonly capabilities = ["keys", "prs.watch", "worktrees.setup", "worktrees.care", "sessions.guess", "usage.turns"];
  readonly keys: HostKeys;
  readonly prs: HostPrWatches;
  readonly setup: HostSetup;
  readonly worktrees: HostOldWorktrees;
  readonly next: HostNextMessage;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly store: HostStore, engine: HostEngine) {
    this.keys = new HostKeys(store);
    this.prs = new HostPrWatches(store, engine);
    this.setup = new HostSetup(store);
    this.worktrees = new HostOldWorktrees(store, (chat) => this.prs.list().some((one) => one.chat === chat), (path) => this.setup.stop(path), (chat) => !!engine.leads?.(chat));
    this.next = new HostNextMessage(store);
  }

  /** What the app asks for. */
  async answer(method: unknown, p: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case "keys.save":
        return this.keys.save(p.value);
      case "keys.list":
        return this.keys.list(p.sessionId);
      case "keys.answered":
        this.keys.answered(p.id);
        return {};
      case "prs.list":
        return this.prs.list();
      case "prs.watch":
        return this.prs.set(p);
      case "commands.allow":
        this.setup.allow(p);
        return {};
      case "worktrees.unused":
        return this.worktrees.unused(p.cwd, p.days);
      case "worktrees.check":
        await this.worktrees.check(p.cwd, p.path, p.force);
        return {};
      case "worktrees.remove":
        return this.worktrees.remove(p.cwd, p.path, p.force, p.keepSessions);
      case "worktrees.tidy":
        this.worktrees.setTidy(p.days);
        return {};
      case "sessions.guess":
        return this.next.guess(p.sessionId);
      case "usage.turns":
        return usageTurns(this.store, p.since);
    }
    throw new Error("Unsupported host method");
  }

  /** Before each turn, also one that nobody asked for. */
  readonly beforeTurn = ({ id, cwd }: Pick<Session, "id" | "cwd">, say: (text: string) => void, stopped: AbortSignal): Promise<void> => {
    this.next.stop(id);
    return this.setup.ready(cwd, say, stopped);
  };

  start(after = FIRST_MS): void {
    this.prs.start();
    this.keys.dropOld();
    const look = (wait: number) => {
      this.timer = setTimeout(() => {
        this.keys.dropOld();
        void this.worktrees.tidy().catch((reason) => console.error("Tidying the worktrees failed:", reason instanceof Error ? reason.message : "unknown error"));
        look(LOOK_MS);
      }, wait);
      this.timer.unref?.();
    };
    look(after);
  }

  close(): void {
    clearTimeout(this.timer);
    this.prs.close();
    this.setup.close();
    this.next.close();
  }
}
