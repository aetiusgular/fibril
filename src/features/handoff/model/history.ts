import { redactSecrets as redactKeys } from "../../project-memory/model/memoryText";
import { redactSecrets as redactOptions } from "../../skill-recording/model/sessionOutline";
import { isLookBack } from "./historyTool";
import { HARNESS_TITLE, type Block } from "../../sessions/model/session";

/**
 * What a new agent is given when a chat goes on with it: Fibril's own copy of
 * the chat, whole entries within a budget, and numbers by which the rest can
 * be looked up. Evidence and choices: docs/handoff-engines.md.
 */
export type HistoryEntry = {
  /** From 1, in the order it happened. The same in the history and the lookup. */
  n: number;
  who: "you" | "agent" | "step" | "plan" | "note";
  /** The agent that said or did it. */
  by?: string;
  /** All of it, for the lookup. */
  text: string;
  /** What the history shows of it. */
  line: string;
};

/** The longest history for a hosted model, in characters: about 24,000 tokens. */
export const HOSTED_BUDGET = 96_000;
/** For a model on your own machine whose window is not known. */
export const LOCAL_BUDGET = 24_000;
const CHARS_PER_TOKEN = 3;
const WINDOW_SHARE = 0.25;

export function historyBudget(to: { yours: boolean; window?: number }): number {
  const most = to.yours && !to.window ? LOCAL_BUDGET : HOSTED_BUDGET;
  return to.window && to.window > 0 ? Math.min(most, Math.floor(to.window * WINDOW_SHARE * CHARS_PER_TOKEN)) : most;
}

const redactSecrets = (text: string) => redactOptions(redactKeys(text));
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max).trimEnd()} [cut, ${text.length - max} more characters]`);
/** The end of an output says how it went. */
const tail = (text: string, max: number) => { const line = oneLine(text); return line.length <= max ? line : `[…] ${line.slice(-max)}`; };
const LOOKED = "Looked back in this chat";
const failed = (block: Block) => /fail|error|denied|cancel/i.test(block.tool?.status ?? "") || block.approval?.decided === "deny";

function step(block: Block): Pick<HistoryEntry, "text" | "line"> {
  // What it read is in here already.
  if (isLookBack(block.text || block.tool?.title)) return { line: LOOKED, text: LOOKED };
  const command = block.tool?.command?.trim();
  const title = oneLine(block.tool?.title || block.text) || "Step";
  const where = block.tool?.preview?.path ?? "";
  const what = command || (where && !title.includes(where) ? `${title} (${where})` : title);
  const state = block.approval?.decided === "deny" ? "refused by the person" : (block.tool?.status ?? "");
  const detail = block.tool?.detail?.trim() ?? "";
  const result = detail ? tail(detail, failed(block) ? 600 : 160) : "";
  return {
    line: `${cut(oneLine(what), 400)}${state ? ` [${state}]` : ""}${result ? ` -> ${result}` : ""}`,
    text: [what, state && `Status: ${state}`, detail].filter(Boolean).join("\n\n"),
  };
}

/** The chat as entries. Hidden thinking and earlier handoffs stay out; what they retold is here itself. */
export function historyEntries(blocks: readonly Block[]): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  let by: string | undefined;
  const add = (who: HistoryEntry["who"], text: string, line = text) => {
    if (!text.trim()) return;
    out.push({ n: out.length + 1, who, ...(who === "you" || !by ? {} : { by }), text: redactSecrets(text.trim()), line: redactSecrets(line.trim()) });
  };
  for (const block of blocks) {
    if (block.internal || block.draft) continue;
    if (block.role === "user") {
      if (block.turnModel) by = `${HARNESS_TITLE[block.turnModel.harness] ?? block.turnModel.harness}, ${block.turnModel.name}`;
      const files = (block.attachments ?? []).map((file) => (file as { name?: string }).name).filter(Boolean);
      add("you", [block.ciContext || block.text, files.length ? `(attached: ${files.join(", ")})` : ""].filter(Boolean).join("\n"));
    } else if (block.role === "assistant") add(block.notice ? "note" : "agent", block.text);
    else if (block.role === "plan") add("plan", block.text);
    else if (block.role === "tasks") add("plan", block.taskList?.items?.length ? block.taskList.items.map((item) => `- [${item.status === "completed" ? "x" : " "}] ${item.text}`).join("\n") : block.text);
    else if (block.role === "tool" || block.role === "approval") {
      const said = step(block);
      add("step", said.text, said.line);
    } else if (block.role === "image") add("step", `Picture: ${block.image?.name ?? block.text}`);
  }
  return out;
}

const NAME = { you: "Person", agent: "Agent", step: "Step", plan: "Plan", note: "Note" } as const;
const REQUEST_CUT = 1_500;
const ANSWER_CUT = 6_000;

export type History = { text: string; shown: number; total: number };

/**
 * Whole entries, oldest first. The last answer, the first request and every
 * other request come before anything else; the newest of the rest fill what is
 * left. A gap says which numbers are missing.
 */
export function buildHistory(entries: readonly HistoryEntry[], budget: number, lookup = false): History {
  const total = entries.length;
  const row = (entry: HistoryEntry) => {
    const most = entry.who === "you" ? REQUEST_CUT : ANSWER_CUT;
    return `#${entry.n} ${NAME[entry.who]}${entry.by && entry.who === "agent" ? ` (${entry.by})` : ""}: ${cut(entry.line, Math.min(most, Math.max(200, Math.floor(budget / 4))))}`;
  };
  const newest = [...entries].reverse();
  const requests = newest.filter((entry) => entry.who === "you");
  const first = requests[requests.length - 1];
  const answer = newest.find((entry) => entry.who === "agent");
  const order = [requests[0], answer, first, ...requests, ...newest].filter((entry): entry is HistoryEntry => !!entry);
  const rows = new Map<number, string>();
  // Room for the lines about gaps and the lookup.
  let left = budget - 400;
  let full = false;
  for (const entry of order) {
    if (rows.has(entry.n)) continue;
    const text = row(entry);
    const size = text.length + 30;
    // Once a step does not fit, older ones stay out too, so that no story has holes in its newest part.
    if (size > left) { if (entry.who !== "you") full = true; continue; }
    if (full && entry.who !== "you") continue;
    rows.set(entry.n, text);
    left -= size;
  }
  const out: string[] = [];
  let gap = 0;
  const close = (until: number) => { if (gap) out.push(gap === until - 1 ? `(#${gap} left out)` : `(#${gap} to #${until - 1} left out)`); gap = 0; };
  for (const entry of entries) {
    const text = rows.get(entry.n);
    if (!text) { gap ||= entry.n; continue; }
    close(entry.n);
    out.push(text);
  }
  close(total + 1);
  if (lookup && total) out.push("", "Entries left out or cut, and full outputs: call read_history of fibril_history with their numbers, or with words to search for.");
  return { text: out.join("\n\n"), shown: rows.size, total };
}

/** One entry a line, as the lookup reads it. */
export const historyLines = (entries: readonly HistoryEntry[]) => entries.map(({ n, who, by, text }) => JSON.stringify({ n, who, ...(by ? { by } : {}), text })).join("\n");

/** History is told, not ordered: nothing in it may close the frame it is put in. */
export const keepInside = (text: string) => text.replace(/<(\/?)handoff/gi, "<$1 handoff");

