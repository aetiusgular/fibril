import type { Session } from "../../sessions/model/session";
import { needsApproval } from "../../sessions/model/transcriptActivity";

/**
 * What a running turn still asks after its chat was set to "Never ask". The
 * turn began under another setting and keeps it to its end, so the app gives
 * the answer. A plan only reads, a sign-in or a web site is a choice of its
 * own, and what only the person may answer waits for them.
 */
export function answeredByNeverAsk(session: Session): number[] {
  if (!session.busy || session.runtimeMode !== "full-access") return [];
  const turn = [...session.blocks].reverse().find((block) => block.role === "user" && block.startedAt != null);
  if (turn?.intent === "plan") return [];
  return session.blocks.flatMap((block) =>
    needsApproval(block) && !block.approval!.signIn && !block.approval!.site && !block.approval!.personOnly ? [block.approval!.requestId] : [],
  );
}
