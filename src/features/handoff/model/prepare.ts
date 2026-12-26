import { isYours, modelPlace } from "../../chat-shell/model/modelPlace";
import { loadToolDetail } from "../../sessions/data/sessionStore";
import { findModel, modelContextWindow } from "../../sessions/model/models";
import type { Block, HandoffMeta, HarnessId, Session } from "../../sessions/model/session";
import { engineText, handoffEngines } from "./engines";
import { buildHistory, historyBudget, historyEntries, historyLines } from "./history";
import { keepHistory, takesTools } from "./lookup";

/** Long outputs stay in the store until somebody opens them. The newest ones are read back. */
const MOST_OUTPUTS = 300;
async function withOutputs(sessionId: string, blocks: readonly Block[]): Promise<Block[]> {
  const missing = blocks.filter((block) => block.tool?.detailOmitted).slice(-MOST_OUTPUTS);
  const read = new Map<string, string>();
  for (let at = 0; at < missing.length; at += 20)
    await Promise.all(missing.slice(at, at + 20).map(async ({ id }) => { const text = await loadToolDetail(sessionId, id).catch(() => null); if (text) read.set(id, text); }));
  return blocks.map((block) => (block.tool && read.has(block.id) ? { ...block, tool: { ...block.tool, detail: read.get(block.id) } } : block));
}

const budgetFor = (harness: HarnessId, model: string) => {
  const place = modelPlace(findModel(model) ?? { harness });
  return { yours: isYours(place), budget: historyBudget({ yours: isYours(place), window: modelContextWindow(model) }) };
};

/** What would go now, for the notice above the chat box. */
export function historyPreview(session: Pick<Session, "blocks" | "harness" | "model" | "cwd">) {
  const { budget } = budgetFor(session.harness, session.model);
  return buildHistory(historyEntries(session.blocks), budget, takesTools(session.harness, session.cwd));
}

export type PreparedHistory = { text: string; meta: Pick<HandoffMeta, "mode" | "shown" | "total" | "lookup" | "engine" | "trouble"> };

/**
 * The history for the agent a chat goes on with. An engine the person chose
 * writes it; when that fails, Fibril's own goes, and the card says so.
 */
export async function prepareHistory(input: { session: Session; cwd: string; from: HarnessId; fromModel: string; fromSessionId?: string; request: string }): Promise<PreparedHistory> {
  const { session } = input;
  const { yours, budget } = budgetFor(session.harness, session.model);
  const entries = historyEntries(await withOutputs(session.id, session.blocks));
  const lookup = takesTools(session.harness, input.cwd) && entries.length > 0 && (await keepHistory(session.id, historyLines(entries)));
  const own = buildHistory(entries, budget, lookup);
  const meta: PreparedHistory["meta"] = { mode: "history", shown: own.shown, total: own.total, ...(lookup ? { lookup } : {}) };
  const engine = handoffEngines().chosen;
  if (!engine) return { text: own.text, meta };
  const earlier = session.blocks.flatMap((block) => (block.handoff?.fromSessionId ? [{ agent: block.handoff.from, id: block.handoff.fromSessionId }] : []));
  const last = input.fromSessionId ? [{ agent: input.from, id: input.fromSessionId }] : [];
  const said = await engineText(engine, {
    protocol: 1,
    method: "handoff",
    chat: { id: session.id, title: session.title, folder: input.cwd, sessions: [...earlier, ...last].filter((one, at, all) => all.findIndex((other) => other.id === one.id) === at) },
    from: { agent: input.from, model: input.fromModel },
    to: { agent: session.harness, model: session.model, yours },
    request: input.request,
    budget,
    history: own.text,
    entries: entries.map(({ n, who, by, text }) => ({ n, who, ...(by ? { by } : {}), text })),
  });
  return "text" in said ? { text: said.text, meta: { ...meta, engine: engine.name } } : { text: own.text, meta: { ...meta, engine: engine.name, trouble: said.trouble } };
}
