import { fuzzyMatch } from "../../../shared/lib/fuzzy";
import type { ProjectFile } from "../../../platform/tauri/fs";
import type { RankedFile } from "../../files/model/fileIndex";
import { withoutCode } from "../../files/model/inlineFileMentions";
import { HARNESS_TITLE, HARNESSES, type HarnessId } from "../../sessions/model/session";
import { modelsFor } from "../../sessions/model/models";
import { isHarnessAvailable } from "../../../integrations/harness/core/availability";

/** A model as a message names it: `@Haiku-4.5`. */
export type NamedModel = { handle: string; harness: HarnessId; id: string; name: string };
const PREFIX = "model:";

const slug = (name: string) => name.normalize("NFKD").replace(/[^\p{L}\p{N}.]+/gu, "-").replace(/^[-.]+|[-.]+$/g, "");

/** Every model of an installed agent, each under a name of its own. */
export function namedModels(harnesses: readonly HarnessId[] = HARNESSES.filter(isHarnessAvailable), of = modelsFor): NamedModel[] {
  const all = harnesses.flatMap((harness) => of(harness).flatMap(({ id, name }) => (slug(name) ? [{ harness, id, name, handle: slug(name) }] : [])));
  const count = new Map<string, number>();
  for (const { handle } of all) count.set(handle.toLowerCase(), (count.get(handle.toLowerCase()) ?? 0) + 1);
  const used = new Set<string>();
  return all.flatMap((model) => {
    // The same model in two agents is told apart by the agent.
    let handle = count.get(model.handle.toLowerCase()) === 1 ? model.handle : `${model.handle}-${model.harness}`;
    for (let n = 2; used.has(handle.toLowerCase()); n += 1) handle = `${model.handle}-${model.harness}-${n}`;
    used.add(handle.toLowerCase());
    return [{ ...model, handle }];
  });
}

const NAMED = /(^|[\s([{"'“‘])@([\p{L}\p{N}][\p{L}\p{N}.-]*)/gu;
/** Every place where a text names a model, in its order. Not those inside code. */
function mentions(text: string, models: readonly NamedModel[]): NamedModel[] {
  if (!text.includes("@")) return [];
  const byHandle = new Map(models.map((model) => [model.handle.toLowerCase(), model]));
  return [...withoutCode(text).matchAll(NAMED)].flatMap(([, , word]) => byHandle.get(word.toLowerCase()) ?? byHandle.get(word.replace(/[.-]+$/, "").toLowerCase()) ?? []);
}
/** The models a message names, each once. */
export const modelsIn = (text: string, models: readonly NamedModel[]): NamedModel[] => [...new Set(mentions(text, models))];

/** The names of models in what the person typed. They go along with the message: later its text may hold somebody else's words too. */
export const typedNames = (text: string, models: readonly NamedModel[] = namedModels()): string[] => modelsIn(text, models).map(({ handle }) => handle);
/** The same for a message the person changed. A name that stood there before counts only if it was theirs then. */
export const editedNames = (text: string, was: NamedText, models: readonly NamedModel[] = namedModels()): string[] => {
  const [now, before] = [text, was.text].map((where) => mentions(where, models).map(({ handle }) => handle));
  const count = (where: string[], name: string) => where.filter((one) => one === name).length;
  // Where both name the same model, fewer than before means the person took theirs out.
  return typedNames(text, models).filter((name) => {
    const more = count(now, name) - count(before, name);
    return was.names?.includes(name) ? more >= 0 : more > 0;
  });
};
/** A text, and which of the names in it are the person's. */
export type NamedText = { text: string; names?: readonly string[] };
/** The models a plan is for: those of its request, or of the one before it when that asked only for a change. */
export function planNames(blocks: readonly { id: string; role: string; intent?: string; names?: string[] }[], planBlockId?: string): string[] | undefined {
  const at = blocks.findIndex(({ id }) => id === planBlockId);
  for (const block of blocks.slice(0, at < 0 ? undefined : at).reverse()) {
    if (block.role !== "user") continue;
    if (block.intent !== "plan") return undefined;
    if (block.names?.length) return block.names;
  }
  return undefined;
}
export const modelsOf = (names: readonly string[] | undefined, models?: readonly NamedModel[]): NamedModel[] => (names?.length ? (models ?? namedModels()).filter(({ handle }) => names.includes(handle)) : []);

/** The text without the names of these models, for what is sent to each of them. */
export const withoutModels = (text: string, models: readonly NamedModel[]): string =>
  text.replace(NAMED, (whole, before: string, word: string, at: number) => {
    if (!models.some(({ handle }) => [word, word.replace(/[.-]+$/, "")].some((one) => one.toLowerCase() === handle.toLowerCase()))) return whole;
    // One of the two spaces around it goes with it. All others may be code.
    return /[ \t]/.test(before) && /^(\s|$)/.test(text.slice(at + whole.length)) ? "" : before;
  }).replace(/^\s*\n|^[ \t]+/, "").trimEnd();

export const isModelMention = (path: string) => path.startsWith(PREFIX);
/** As rows of the list that opens at `@`, where files and notes stand too. */
export const modelsAsFiles = (models: readonly NamedModel[]): ProjectFile[] =>
  models.map(({ handle, harness, id, name }) => ({ name: `${name} · ${HARNESS_TITLE[harness]}`, path: `${PREFIX}${harness}/${id}`, relative: handle }));

/** Models match on their own words only, and few of them, so files stay in reach. */
export function rankModels(models: readonly NamedModel[], query: string, most = 6): RankedFile[] {
  const text = query.trim();
  if (!text) return [];
  return modelsAsFiles(models)
    .flatMap((file) => {
      const hit = fuzzyMatch(text.replace(/-/g, " "), file.name) ?? fuzzyMatch(text, file.relative);
      return hit ? [{ ...file, score: hit.score, positions: [] }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, most);
}

/** What the chat's agent is told about the models its message names. */
export function handoffNote(models: readonly NamedModel[], cli: string): string {
  const lines = models.map(({ handle, harness, id }) => `- @${handle}: ${JSON.stringify({ harness, model: id })}`);
  return `<fibril_handoff>
The user names other models with @. Each can do a part of the work in a session of its own:
${lines.join("\n")}
Do your own part first, such as the plan. Then hand over with \`${cli} sessions.start\` and this JSON: {"prompt":"...","harness":"...","model":"...","report":true}, with the harness and model from the list. The other model sees nothing of this conversation, so its prompt has to hold the plan, the files, what not to touch, and how to check the result. Give two of them work at the same time only when they touch different files, or with "workspaceMode":"worktree".
Then end your turn. Do not wait or poll: with "report":true its answer comes to you as a new message when it is done. Check the files and run the checks yourself then. Send what is still wrong with sessions.send to the same session, or finish it, and tell the user how it ended.
If the user only talks about a model and gives it nothing to do, just answer.
</fibril_handoff>`;
}

/** For a turn that only plans: nothing is handed over before the plan is approved. */
export const planNote = (models: readonly NamedModel[]): string =>
  `<fibril_handoff>\n${models.map(({ handle, name }) => `@${handle} (${name})`).join(", ")} will carry out the plan once it is approved, in a session that sees nothing of this one. Write the plan so that it stands alone.\n</fibril_handoff>`;

const COMPARE = /^\s*\/compare(?=\s|$)\s*/i;
export const COMPARE_COMMAND = {
  kind: "builtin" as const,
  name: "compare",
  invocation: "compare",
  description: "Send one message to several models, each in its own chat. Name them with @.",
  scope: "builtin" as const,
  source: "fibril" as const,
};
export function consumeCompareCommand(text: string): { matched: boolean; text: string } {
  const match = COMPARE.exec(text);
  return match ? { matched: true, text: text.slice(match[0].length) } : { matched: false, text };
}
/** More at once would hardly be read, and each costs. */
export const MOST_COMPARED = 5;
export const COMPARE_NEEDS_GIT = "Comparing needs git: each model works in a copy of the folder, and this folder is no repository, or has no commit yet. Nothing was started.";
/** Why a comparison cannot be sent as it is, or null. */
export function compareProblem(models: readonly NamedModel[], prompt: string): string | null {
  if (models.length < 2) return "Name two or more models with @ after /compare, such as @Haiku-4.5.";
  if (models.length > MOST_COMPARED) return `Compare up to ${MOST_COMPARED} models at once.`;
  return prompt ? null : "Write what the models should do.";
}
