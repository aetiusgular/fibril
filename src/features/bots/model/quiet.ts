/** The whole answer of a bot that found nothing to tell. Read here and on a machine. */
export const QUIET = "Nothing to report.";

type Said = { role: string; text?: string; startedAt?: number; durationMs?: number };
/** Whether the newest words are a bot's, and say nothing. A word more is news. */
export function saidNothing(blocks: readonly Said[]): boolean {
  const last = [...blocks].reverse().find((block) => (block.role === "assistant" || block.role === "user") && !!block.text?.trim());
  return last?.role === "assistant" && !!last.text && last.text.trim().replace(/[*_.\s]+$/g, "").replace(/^[*_\s]+/, "").toLowerCase() === "nothing to report";
}

/** When the last turn ended that did say something, or 0. */
export function lastNewsAt(blocks: readonly Said[]): number {
  let end = blocks.length;
  for (let at = end - 1; at >= 0; at--) {
    if (blocks[at].role !== "user") continue;
    const turn = blocks.slice(at, end);
    if (turn.some((block) => block.role === "assistant" && !!block.text?.trim()) && !saidNothing(turn))
      return (blocks[at].startedAt ?? 0) + (blocks[at].durationMs ?? 0);
    end = at;
  }
  return 0;
}
