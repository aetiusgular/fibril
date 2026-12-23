import type { SendTurnInput } from "./types";

/**
 * Programs drop conversations of their own accord: Claude Code deletes one
 * that rested for 30 days (`cleanupPeriodDays`), and any can lose its file.
 * The chat still has every word, so the program begins anew and is told what
 * was said, instead of failing for good or answering as if it were new.
 */
export const lostConversationNote = (program: string) =>
  `${program} no longer has this conversation, so it goes on from what is written here.`;

/** The message together with what was said before it, from the app's own record. */
export function withRecap<T extends { text: string; recap?: () => string }>(input: T, program: string): T {
  const recap = input.recap?.().trim();
  if (!recap) return input;
  const earlier = `<earlier_conversation>\n${program} no longer has the earlier part of this conversation. This is the app's record of it; the user's next message goes on from here.\n\n${recap}\n</earlier_conversation>`;
  // A command counts only at the very start.
  const text = input.text.startsWith("/") ? `${input.text}\n\n${earlier}` : `${earlier}\n\n${input.text}`;
  return { ...input, text };
}

/** The first message to a conversation begun anew, and a word on it in the chat. */
export function beginAnew(input: SendTurnInput, program: string): SendTurnInput {
  const told = withRecap(input, program);
  // Nothing was said before: there was nothing to lose.
  if (told !== input)
    input.onEvent({ type: "status", text: lostConversationNote(program) });
  return told;
}
