import { emit, listen } from "@tauri-apps/api/event";
import type { SessionWrite } from "./sessionStore";

/**
 * What one window tells the others about a chat it saved or removed. Every
 * window lists every chat, and each keeps its own copies in memory: without
 * this, one that was answered in a second window opened in the first as it had
 * been, and sending from there saved the old copy over the new one.
 */
export type SessionNews =
  | SessionWrite
  /** What a turn changed was recorded, or changed since. That comes after its answer is saved. */
  | { kind: "reviewed"; id: string };
/** Said again while a turn runs, since a running chat is not saved until it is done. */
type Pulse = { kind: "working"; id: string; asks: boolean };

/** Asked by a window that just loaded: which chats do you work on? */
type Question = { kind: "who" };

const EVENT = "chat-changed";
export const PULSE_MS = 30_000;
/** A window closed mid-turn never says its chat is done, so silence counts as done. */
const QUIET_MS = 3 * PULSE_MS;
/** How long the others get to answer a window that just loaded. */
const ANSWER_MS = 300;
/** One per window and page load, to tell its own news from the others'. */
const here = crypto.randomUUID();
const working = new Map<string, { since: number; asks: boolean }>();
let elsewhere: ReadonlyMap<string, boolean> = new Map();
const watchers = new Set<() => void>();

/** The chats that work in another window, and whether they wait for you there. For `useSyncExternalStore`. */
export const chatsElsewhere = () => elsewhere;
export function subscribeElsewhere(changed: () => void): () => void {
  watchers.add(changed);
  return () => void watchers.delete(changed);
}
function heardFrom(id: string, asks = working.get(id)?.asks ?? false) {
  working.set(id, { since: Date.now(), asks });
  setTimeout(recount, QUIET_MS + 1000);
  recount();
}
function recount() {
  const next = new Map([...working].filter(([id]) => worksElsewhere(id)).map(([id, { asks }]) => [id, asks]));
  if (next.size === elsewhere.size && [...next].every(([id, asks]) => elsewhere.get(id) === asks)) return;
  elsewhere = next;
  for (const changed of watchers) changed();
}

export function tellOtherWindows(news: SessionNews | Pulse): void {
  void emit(EVENT, { ...news, from: here }).catch(() => undefined);
}

let answered: Promise<void> = Promise.resolve();
/** Done once the other windows had the time to say which chats they work on. */
export const othersHeard = () => answered;

export function onOtherWindows(handle: (news: SessionNews) => void, sayWorking: () => void): () => void {
  let on = true;
  const listening = listen<(SessionNews | Pulse | Question) & { from: string }>(EVENT, ({ payload }) => {
    if (!on || payload.from === here) return;
    if (payload.kind === "who") return sayWorking();
    if (payload.kind === "working") return heardFrom(payload.id, payload.asks);
    if (payload.kind === "saved" && payload.busy) heardFrom(payload.id);
    else if (payload.kind === "saved" || payload.kind === "gone") {
      working.delete(payload.id);
      recount();
    }
    handle(payload);
  });
  answered = listening
    .then(() => {
      void emit(EVENT, { kind: "who", from: here } satisfies Question & { from: string }).catch(() => undefined);
      return new Promise<void>((resolve) => setTimeout(resolve, ANSWER_MS));
    })
    .catch(() => undefined);
  return () => {
    on = false;
    void listening.then((stop) => stop()).catch(() => undefined);
  };
}

/** Whether a turn of this chat runs in another window right now. */
export function worksElsewhere(id: string, now = Date.now()): boolean {
  const heard = working.get(id);
  return heard != null && now - heard.since < QUIET_MS;
}
