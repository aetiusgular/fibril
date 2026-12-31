import { canRunHelper, type HelperRoute, runHelperPrompt } from "../src/integrations/harness/core/helperPrompt";
import { mayGuessNext, NEXT_TIMEOUT_MS, nextMessagePrompt, readNextMessage } from "../src/features/suggested-prompts/model/nextMessage";
import type { HostStore } from "./store";

/** Shorter than a request from the app may take. Then it asks once more. */
const WAIT_MS = 15_000;
const MOST = 100;
type Guess = { runId?: string; stop: AbortController; text: Promise<string | null> };

/** What the person may write next in a chat here, from that chat's own agent and account. */
export class HostNextMessage {
  /** By chat, so that several computers share one guess. */
  private readonly guesses = new Map<string, Guess>();

  constructor(private readonly store: HostStore, private readonly ask: typeof runHelperPrompt = runHelperPrompt, private readonly wait = WAIT_MS) {}

  async guess(id: unknown): Promise<{ text: string | null } | { waits: true }> {
    const { status, runId, session } = this.store.session(String(id));
    const written = session.blocks.findLast((block) => block.role === "user" && !block.draft);
    const { harness, model, modelSettings, cwd, blocks } = session;
    const route: HelperRoute = { kind: "route", harness, modelId: model, modelSettings, sessionId: session.id };
    // What a program or a schedule sent leaves nobody there to write.
    if (status === "running" || session.worktreeRemoved || !mayGuessNext(session) || written?.automatic || written?.unasked || !canRunHelper(route)) return { text: null };
    let one = this.guesses.get(session.id);
    if (!one || one.runId !== runId) {
      one?.stop.abort();
      const stop = new AbortController();
      const stopped = new Promise<null>((done) => stop.signal.addEventListener("abort", () => done(null), { once: true }));
      const answer = this.ask(route, { cwd, prompt: nextMessagePrompt(blocks), baseTimeoutMs: NEXT_TIMEOUT_MS, short: true, signal: stop.signal }).then(
        (raw) => readNextMessage(raw, blocks),
        (reason) => { console.debug("[fibril] next message", reason instanceof Error ? reason.message : "unknown error"); return null; },
      );
      one = { runId, stop, text: Promise.race([answer, stopped]) };
      this.guesses.delete(session.id);
      this.guesses.set(session.id, one);
      if (this.guesses.size > MOST) this.stop(this.guesses.keys().next().value!);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = new Promise<{ waits: true }>((done) => { timer = setTimeout(() => done({ waits: true }), this.wait); });
    return Promise.race([one.text.then((text) => ({ text })), later]).finally(() => clearTimeout(timer));
  }

  /** The next turn begins, or the chat is gone. */
  stop(id: string): void {
    this.guesses.get(id)?.stop.abort();
    this.guesses.delete(id);
  }

  close(): void {
    for (const id of [...this.guesses.keys()]) this.stop(id);
  }
}
