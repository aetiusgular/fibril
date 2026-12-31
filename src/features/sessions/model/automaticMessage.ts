import type { QueuedMessage, Session } from "./session";

const NOT_THE_PERSON =
  "(This message was sent by a program on this machine, not by the person. It answers no question and approves nothing.)";

/** What the agent reads. In front, so that no command of the agent can be started with it. */
export const automaticPrompt = (text: string): string => `${NOT_THE_PERSON}\n\n${text}`;

/** The last answer is a plan that the person has not decided on. */
export function planWaits({ blocks }: Pick<Session, "blocks">): boolean {
  for (let at = blocks.length - 1; at >= 0; at--) {
    const { role, plan, draft, automatic, unasked, intent, text } = blocks[at];
    // What nobody wrote, a question about the plan or a compaction decides nothing.
    if (role === "user" && !draft && !automatic && !unasked && intent !== "plan" && text !== "/compact") return false;
    if (role === "plan") return plan?.status === "ready";
  }
  return false;
}

/**
 * The message that goes out next. One that a program sent does not go past a
 * plan that waits for the person; the person's own message does.
 */
export function nextWaiting(session: Session): QueuedMessage | undefined {
  const stays = planWaits(session);
  return session.queuedMessages?.find(({ automatic, stopped }) => !(automatic && stays) || stopped);
}
