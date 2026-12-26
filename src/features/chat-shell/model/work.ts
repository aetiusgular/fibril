import { isReadTool } from "../../../integrations/harness/core/preview";
import { HARNESS_TITLE, type Block, type HarnessId } from "../../sessions/model/session";
import {
  isHiddenTool,
  isProseBlock,
  isSubagentBlock,
  isThinkingBlock,
  isToolBlock,
  needsApproval,
  toolCallLabel,
  toolCallState,
  toolCategory,
  workSummaryLine,
} from "../../sessions/model/transcriptActivity";

/** One thing on screen in a turn's work: a card, a line of prose, or a folded group. */
export type WorkPart =
  | { type: "group"; id: string; steps: Block[] }
  | { type: "waiting"; id: string; cards: HeldCard[] }
  | { type: "command" | "edit" | "ask" | "text"; id: string; block: Block };
/** A step that has not begun, since an earlier one asks first. */
export type HeldCard = { type: "command" | "edit"; id: string; block: Block };

/** Cards a running turn keeps open before the oldest fold into one line. */
export const OPEN_CARDS = 4;
/** Steps behind a question that keep a row of their own. More become one line. */
const WAITING_ROWS = 2;

/** The browser and the computer return pictures; their steps read as one job. */
export function isScreenTool(block: Block): boolean {
  const name = `${block.tool?.kind ?? ""} ${block.tool?.title ?? ""} ${block.text}`.toLowerCase();
  // Looking at a picture file is reading, though it brings the picture along.
  if (block.toolImages?.length && !isReadTool(block.tool?.kind, block.tool?.title, block.tool?.preview)) return true;
  return /\b(browser|playwright|chrome|computer[ _-]use|screenshot|emulator)/.test(name);
}

function partOf(block: Block): Exclude<WorkPart["type"], "waiting"> | null {
  if (needsApproval(block)) return "ask";
  if (isThinkingBlock(block)) return "group";
  if (isProseBlock(block)) return "text";
  // An answered question that was about no call has nothing left to show.
  if (block.role === "approval" && block.approval?.decided === "allow") return null;
  if (!isToolBlock(block)) return "group";
  if (isHiddenTool(block)) return null;
  if (isScreenTool(block)) return "group";
  const category = toolCategory(block);
  // `ls > out.txt` counts as writing a file elsewhere. It is still a command, unless it brought a diff to show.
  if (category === "edit") return block.tool?.command && block.tool.preview?.kind !== "write" ? "command" : "edit";
  return category === "run" ? "command" : "group";
}

/**
 * Splits a stretch of work the way the chat shows it. Looking around folds
 * into one line, a command and an edit each get a card, and a question gets
 * its own. `keep` is how many cards stay out while the turn runs. `asksAbove`
 * says that the question comes before all of these.
 */
export function workParts(blocks: readonly Block[], keep = Infinity, asksAbove = false): WorkPart[] {
  const parts: WorkPart[] = [];
  for (const block of blocks) {
    const type = partOf(block);
    if (!type) continue;
    const last = parts[parts.length - 1];
    if (type !== "group") parts.push({ type, id: block.id, block });
    else if (last?.type === "group" && sameJob(last.steps, block)) last.steps.push(block);
    else parts.push({ type, id: block.id, steps: [block] });
  }
  // A thought on its own between two cards says nothing while it is folded.
  const all = parts.filter(
    (part, index) => part.type !== "group" || index === parts.length - 1 || !part.steps.every(isThinkingBlock),
  );
  const asks = all.findIndex((part) => part.type === "ask");
  const held = asks < 0 && !asksAbove ? [] : all.slice(asksAbove ? 0 : asks + 1).filter(
    (part): part is HeldCard => (part.type === "command" || part.type === "edit") && toolCallState(part.block) === "pending",
  );
  if (held.length > WAITING_ROWS) {
    const waiting = new Set<WorkPart>(held);
    return [...foldOlder(all.filter((part) => !waiting.has(part)), keep), { type: "waiting", id: `waiting-${held[0].id}`, cards: held }];
  }
  return foldOlder(all, keep);
}

/** Keeps the newest `keep` cards out and puts the rest in one line. */
function foldOlder(said: WorkPart[], keep: number): WorkPart[] {
  let cards = 0;
  let from = said.length;
  while (from > 0 && cards < keep) {
    from -= 1;
    if (said[from].type !== "group" && said[from].type !== "text") cards += 1;
  }
  // A question stays out however old it is.
  const older = said.slice(0, from).filter((part) => part.type !== "ask");
  if (older.length < 2) return said;
  return [
    { type: "group", id: `older-${older[0].id}`, steps: older.flatMap((part) => (part.type === "group" ? part.steps : part.type === "waiting" ? [] : [part.block])) },
    ...said.slice(0, from).filter((part) => part.type === "ask"),
    ...said.slice(from),
  ];
}

/** Screen work and looking around are told apart, so pictures stay with the steps they came from. */
function sameJob(steps: readonly Block[], block: Block): boolean {
  if (isThinkingBlock(block)) return true;
  const tool = steps.find((step) => isToolBlock(step));
  return !tool || (isScreenTool(tool) === isScreenTool(block) && isSubagentBlock(tool) === isSubagentBlock(block));
}

/** Claude Code and Codex look up a tool's instructions before they first use it. */
const looksForTool = (block: Block) => isToolBlock(block) && /^(?:ToolSearch|tool_search)\b/.test(block.tool?.title || block.text);

/** "Used the browser, 9 steps", or what the calls add up to. */
export function groupTitle(all: readonly Block[], live: boolean): string {
  // An agent that looks up how one of its tools is called has done nothing yet.
  const steps = all.filter((step) => !looksForTool(step));
  if (steps.length < all.length && !steps.some(isToolBlock)) return live ? "Looking for a tool" : "Looked for a tool";
  const tools = steps.filter(isToolBlock);
  const onScreen = tools.filter((step) => isScreenTool(step) && !step.approval?.decided);
  if (onScreen.length > 0) {
    const computer = onScreen.every((block) => /computer/i.test(`${block.tool?.kind} ${block.tool?.title} ${block.text}`));
    const what = computer ? "the computer" : "the browser";
    if (onScreen.length === tools.length) return live ? `Using ${what}` : `Used ${what}, ${tools.length} ${tools.length === 1 ? "step" : "steps"}`;
    if (!live) return `${groupTitle(steps.filter((step) => !onScreen.includes(step)), false)}, used ${what}`;
  }
  // Reads as a sentence: "Edited 3 files, ran 2 commands". What you declined did not happen.
  const declined = steps.filter((step) => step.approval?.decided === "deny").length;
  const never = steps.filter((step) => step.approval?.decided === "cancelled").length;
  const did = declined || never ? steps.filter((step) => step.approval?.decided !== "deny" && step.approval?.decided !== "cancelled") : [...steps];
  return [
    ...(did.some(isToolBlock) || !(declined || never) ? workSummaryLine(did, live).split(" · ") : []),
    ...(declined ? [`${declined} ${declined === 1 ? "step" : "steps"} declined`] : []),
    ...(never ? [`${never} ${never === 1 ? "step" : "steps"} not run`] : []),
  ]
    .map((clause, index) => (index === 0 ? clause : clause.charAt(0).toLowerCase() + clause.slice(1)))
    .join(", ");
}

/** Time the calls themselves took, or null when none was measured. */
export function workTime(steps: readonly Block[]): number | null {
  let total: number | null = null;
  for (const block of steps) if (block.tool?.durationMs != null) total = (total ?? 0) + block.tool.durationMs;
  return total;
}

/** "0.4s", "12.4s", "41s", "6m 40s", "1h 5m". One decimal only under 20 seconds. */
export function shortTime(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 20) return `${seconds.toFixed(1)}s`;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${Math.floor(seconds % 60)}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

const COMMANDS: [RegExp, string][] = [
  [/^git\s+push\b.*(\s--force\b|\s-f\b|\s--force-with-lease\b)/, "force push a branch"],
  [/^git\s+push\b/, "push a branch"],
  [/^git\s+commit\b/, "make a commit"],
  [/^(git\s+(reset\s+--hard|clean)\b)/, "throw away changes"],
  [/^gh\s+pr\s+create\b/, "open a pull request"],
  [/^(sudo\s+)?rm\b/, "delete files"],
  [/^((npm|pnpm|bun)\s+(i|install|add|ci)|yarn(\s+add)?|pip3?\s+install|uv\s+(add|pip)|cargo\s+(add|install)|(sudo\s+)?apt(-get)?\s+install|brew\s+install)\b/, "install a package"],
  [/^(curl|wget)\b/, "use the network"],
];

/**
 * What an agent is asking for, in words, and the exact thing under it. The
 * words are a hint from how the command starts; the command itself is always
 * shown whole, because that is what will run.
 */
export function askFor(block: Block, harness?: HarnessId, cwd?: string): { title: string; detail: string } {
  const who = harness ? HARNESS_TITLE[harness] : "The agent";
  // Words of an extension of the person's: shown as they are, whatever they sound like.
  if (block.approval?.personOnly && !block.tool?.callId) return { title: `${who} is asking`, detail: block.text };
  const path = block.tool?.preview?.path ?? block.tool?.preview?.fileName;
  const category = isToolBlock(block) ? toolCategory(block) : "other";
  if (block.tool?.kind === "external_directory") {
    // The label calls every use of a folder "Read"; it may as well be a write.
    const folder = (path ?? (block.text || block.tool.title || "")).replace(/^Read\s+/, "");
    return { title: `${who} wants to use files outside the project`, detail: block.tool.command ? `${folder}\nto run: ${block.tool.command}` : folder };
  }
  // A command that only looks around is labelled "Find …" elsewhere. Here it
  // is still a command, shown as it will run.
  if (category === "run" || block.tool?.command) {
    const command = (block.tool?.command ?? toolCallLabel(block, cwd)).trim();
    // Only a single plain command is named; `a && rm b` must not read as `a`.
    const plain = !/[;&|\n`]|\$\(/.test(command);
    const named = plain ? COMMANDS.find(([match]) => match.test(command))?.[1] : undefined;
    return { title: `${who} wants to ${named ?? "run a command"}`, detail: command };
  }
  if (category === "edit") {
    const files = 1 + (block.tool?.preview?.lines?.filter((line) => line.file).length ?? 0);
    if (files > 1) return { title: `${who} wants to change ${files} files`, detail: shortPath(path ?? "", cwd) };
    return {
      title: `${who} wants to ${block.tool?.preview?.contentOnly ? "write" : "change"} a file${leavesProject(path, cwd) ? " outside the project" : ""}`,
      detail: shortPath(path ?? toolCallLabel(block, cwd).replace(/^(Edit|Write)\s+/i, ""), cwd),
    };
  }
  const site = block.approval?.site;
  if (site && !site.fetch && !site.code) {
    const said = block.text || block.tool?.title || "";
    return { title: `${who} wants to open ${site.host}`, detail: said === `Open ${site.host}` ? "" : said };
  }
  const name = block.approval?.tool?.label;
  return { title: name ? `${who} wants to use ${name}` : `${who} is asking`, detail: block.text || block.tool?.title || "" };
}

/** Whether a step's result is only its command again, as a request that was not granted leaves it. */
export function onlyRepeats(block: Block): boolean {
  const command = block.tool?.command?.trim();
  const said = block.tool?.detail?.trim();
  return !!command && !!said && (said === command || said.replace(/^\w+: /, "") === command);
}

/** How a command ended that did not succeed. One nobody answered never ran, and one you stopped did not fail. */
export function endedAs(block: Block): "declined" | "not run" | "stopped" | "failed" {
  if (block.approval?.decided === "deny") return "declined";
  if (block.approval?.decided === "cancelled") return "not run";
  return /^cancell?ed$/i.test(block.tool?.status ?? "") ? "stopped" : "failed";
}

/** Whether a path leads out of the project, also by way of "..". Unsure is no. */
function leavesProject(path: string | undefined, cwd: string | undefined): boolean {
  const full = /^(\/|[A-Za-z]:[\\/])/;
  if (!path || !cwd || !full.test(cwd) || path.startsWith("~")) return false;
  const parts = (text: string) =>
    text.split(/[\\/]+/).reduce<string[]>((kept, part) => (part === ".." ? kept.slice(0, -1) : part && part !== "." ? [...kept, part] : kept), []);
  const at = parts(full.test(path) ? path : `${cwd}/${path}`);
  return parts(cwd).some((part, index) => at[index] !== part);
}

export function shortPath(path: string, cwd?: string): string {
  const root = cwd?.replace(/\/+$/, "");
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path.replace(/^(\.\/+)+(?=.)/, "");
}
