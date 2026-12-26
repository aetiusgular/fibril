import { buildDeterministicHandoff, pendingComposerSwitch } from "../../sessions/model/handoff";
import { handoffEngines } from "../../handoff/model/engines";
import { takesTools } from "../../handoff/model/lookup";
import { historyPreview } from "../../handoff/model/prepare";
import { findModel, sessionModelLabel } from "../../sessions/model/models";
import { HARNESS_TITLE, type Block, type HarnessId, type Session, type TurnModel } from "../../sessions/model/session";
import { isYours, modelPlace, type ModelPlace } from "./modelPlace";

/** The company that receives what a hosted harness sends. */
const COMPANY: Partial<Record<HarnessId, string>> = { claude: "Anthropic", codex: "OpenAI", cursor: "Cursor", grok: "xAI", antigravity: "Google", devin: "Cognition" };

const placeOf = (harness: HarnessId, id?: string): ModelPlace => modelPlace((id ? findModel(id) : undefined) ?? { harness });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export type HandoffNotice = {
  title: string;
  detail: string;
  /** The recap as it would be sent now. The old agent may still improve it. */
  recap?: string;
  /** Leaves your own machines for a company's, so it reads as a warning. */
  leaves: boolean;
  /** What goes along, where the person can choose. */
  goes?: "history" | "recap";
  back: { harness: HarnessId; model?: string };
};

/** Turns that really ran, with the model each one used. */
function turnModels(blocks: readonly Block[]): TurnModel[] {
  return blocks.flatMap((block) => (block.role === "user" && !block.draft && block.turnModel ? [block.turnModel] : []));
}

/** What the chat box says before a message goes to somebody new, or null. */
export function handoffNotice(session: Session): HandoffNotice | null {
  const turns = turnModels(session.blocks);
  const last = turns[turns.length - 1];
  if (!last) return null;
  const to = placeOf(session.harness, session.model);
  const local = turns.every((turn) => isYours(placeOf(turn.harness, turn.id)));
  const leaves = local && to === "hosted";
  const pending = pendingComposerSwitch(session);
  if (pending && pending.from !== session.harness) {
    const title = `Your next message goes to ${HARNESS_TITLE[session.harness]}`;
    const back = { harness: pending.from, model: pending.fromModel };
    const company = COMPANY[session.harness] ?? "its provider";
    if (!pending.recapOnly) {
      const history = historyPreview(session);
      const engine = handoffEngines().chosen?.name;
      const older = history.total - history.shown;
      const lookup = takesTools(session.harness, session.cwd);
      const what = engine
        ? `${engine} gets this chat and writes what goes along${leaves ? ` to ${company}` : ""}.`
        : leaves
          ? `Its messages and steps go to ${company}.`
          : older
            ? `The chat goes with it: the newest part and all your requests.`
            : "The chat goes with it.";
      const rest = lookup && (older || leaves) ? (leaves ? " It can read all of the chat." : " It can look up the rest.") : "";
      return { title, detail: `${leaves ? "This chat has been local so far. " : ""}${what}${rest}`, recap: history.text, leaves, goes: "history", back };
    }
    const recap = buildDeterministicHandoff(session, "", session.cwd);
    const files = recapFiles(recap).length;
    const what = files ? `A recap and ${plural(files, "file name")}` : "A recap";
    return {
      title,
      detail: leaves
        ? `This chat has been local so far. ${what} ${files ? "go" : "goes"} to ${company}.`
        : `${what} of this chat ${files ? "go" : "goes"} with it, not the whole chat.`,
      recap,
      leaves,
      goes: "recap",
      back,
    };
  }
  // Within one harness the new model gets everything, not a recap.
  if (leaves && last.harness === session.harness) {
    return {
      title: `Your next message goes to ${sessionModelLabel(session.harness, session.model)}`,
      detail: "This chat has been local so far. All of it goes to the new model's provider.",
      leaves,
      back: { harness: last.harness, model: last.id },
    };
  }
  return null;
}

function recapFiles(recap: string): string[] {
  const section = recapRows(recap).find((row) => row.label === "Files");
  return section ? section.text.split("\n").map((line) => line.replace(/^-\s*/, "").trim()).filter(Boolean) : [];
}

export type RecapRow = { label: string; text: string };
const LABELS: [RegExp, string][] = [
  [/session so far/i, "So far"],
  [/files? (edited|changed)/i, "Files"],
  [/next step/i, "Next"],
  [/current tasks|tasks/i, "Tasks"],
  [/ci context/i, "Checks"],
];

/** The recap's headed sections as rows, its own headings shortened. */
export function recapRows(recap: string): RecapRow[] {
  const rows: RecapRow[] = [];
  let label = "Recap";
  let text: string[] = [];
  const close = () => {
    const body = text.join("\n").trim();
    if (body) rows.push({ label, text: body });
    text = [];
  };
  for (const line of recap.split("\n")) {
    const heading = /^(?:#{1,6}\s+(.+?)|\*\*(.+?)\*\*):?\s*$/.exec(line);
    if (!heading) {
      text.push(line);
      continue;
    }
    close();
    const title = (heading[1] ?? heading[2]).replace(/:$/, "");
    label = LABELS.find(([match]) => match.test(title))?.[1] ?? title;
  }
  close();
  return rows;
}

export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

export type HandoffSides = {
  from: string; to: string; fromPlace: ModelPlace; toPlace: ModelPlace;
  /** The same agent starting over from a recap: a fork, or a new working copy. */
  same: boolean;
};

/** Who the chat came from and went to at a divider, with the models that really ran. */
export function handoffSides(blocks: readonly Block[], at: Block): HandoffSides | null {
  const meta = at.handoff;
  const index = blocks.findIndex((block) => block.id === at.id);
  if (!meta || index < 0) return null;
  const before = turnModels(blocks.slice(0, index)).filter((turn) => turn.harness === meta.from);
  // The message that caused it can sit on either side of the divider.
  const from = before[before.length - 1];
  const same = meta.from === meta.to;
  // A fork nobody has written to yet keeps the model it came with.
  const to = turnModels(blocks.slice(same ? index : Math.max(0, index - 1))).find((turn) => turn.harness === meta.to) ?? (same ? from : undefined);
  const say = (harness: HarnessId, turn?: TurnModel) => (turn ? `${HARNESS_TITLE[harness]}, ${turn.name}` : HARNESS_TITLE[harness]);
  return { from: say(meta.from, from), to: say(meta.to, to), fromPlace: placeOf(meta.from, from?.id), toPlace: placeOf(meta.to, to?.id), same };
}
