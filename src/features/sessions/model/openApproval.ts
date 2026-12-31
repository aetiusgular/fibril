import type { Block } from "./session";

/** The step the agent asks about right now, by its request, or null. */
export function openApproval(blocks: readonly Block[]): number | null {
  const turn = blocks.map((block) => block.role === "user" && !block.draft).lastIndexOf(true);
  const open = blocks.slice(turn + 1).filter((block) => block.approval && !block.approval.decided);
  // With several at once there is no telling which one the words are about.
  return open.length === 1 ? open[0].approval!.requestId : null;
}
