import type { LookAgain, Session } from "../../sessions/model/session";

const CALLED = "It is time to look again, as you asked in this chat.";
const MINUTE = 60_000;
const SOONEST = 5;
const LATEST = 24 * 60;

/** The agent asks in its answer, so it works with every agent, and only for the chat it is in. */
export const LOOK_AGAIN_HINT =
  "(You may check back once by yourself. To be called again in this chat, end your answer with a line like LOOK AGAIN IN 90 MINUTES: what to look at. It can be 5 minutes to 24 hours. Leave the line out when nothing needs a later look.)";

const HOURS = String.raw`(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?`;
const MINUTES = String.raw`(\d+)\s*m(?:in(?:ute)?s?)?`;
const ASKED = new RegExp(String.raw`^[\s>*_\x60[(-]*look again in (?:${HOURS}(?:\s*(?:and\s+)?${MINUTES})?|${MINUTES})\b[\s*_\x60]*[:.,-]?\s*(.*?)[\s*_\x60\])]*$`, "i");

export const withLookAgainHint = (session: Pick<Session, "byItself">, text: string): string =>
  session.byItself?.later && !text.trimStart().startsWith("/") ? `${text}\n\n${LOOK_AGAIN_HINT}` : text;

/**
 * The session after a finished turn: when its answer ends with the line, the
 * later look waits, and the line is taken out. It takes the place of one that
 * waited before.
 */
export function takeLookAgain<T extends Pick<Session, "blocks" | "byItself" | "lookAgain">>(session: T, now = Date.now()): T {
  if (!session.byItself?.later) return session;
  const { blocks } = session;
  let at = blocks.length - 1;
  while (at >= 0 && blocks[at].role !== "user" && !(blocks[at].role === "assistant" && blocks[at].text.trim())) at--;
  if (at < 0 || blocks[at].role !== "assistant") return session;
  const text = blocks[at].text.trimEnd();
  const line = text.lastIndexOf("\n") + 1;
  const found = ASKED.exec(text.slice(line));
  if (!found) return session;
  const asked = Number(found[1] ?? 0) * 60 + Number(found[2] ?? found[3] ?? 0);
  const minutes = Math.min(LATEST, Math.max(SOONEST, asked));
  const lookAgain: LookAgain = { at: now + minutes * MINUTE, what: (found[4] || "what you were waiting for").slice(0, 500) };
  return { ...session, lookAgain, blocks: blocks.map((block, index) => (index === at ? { ...block, text: text.slice(0, line).trimEnd() } : block)) };
}

export const lookAgainPrompt = ({ what }: LookAgain): string =>
  `${CALLED} This line was sent by itself, not by the person. Look at: ${what}`;

/** Not at work, and past its time. */
export const lookAgainDue = (session: Pick<Session, "lookAgain" | "busy" | "usageLimit">, now: number): boolean =>
  !!session.lookAgain && !session.busy && !session.usageLimit && session.lookAgain.at <= now;

/** A later look that only led to another one: nothing to tell yet. */
export function stillLooking(session: Pick<Session, "blocks" | "byItself" | "lookAgain">): boolean {
  const last = [...session.blocks].reverse().find(({ role }) => role === "user");
  return !!last?.text.startsWith(CALLED) && !!takeLookAgain(session).lookAgain;
}
