import { invoke } from "@tauri-apps/api/core";
import type { HarnessLaunchMcpServer } from "../../../integrations/harness/core/types";
import { splitCommand } from "../../../integrations/harness/providers/acp/acpAgents";
import { isRemoteProjectPath } from "../../projects/model/recents";
import type { HarnessId } from "../../sessions/model/session";
import { harnessCan } from "../../../integrations/harness/core/capabilities";
import type { HistoryEntry } from "./history";

/**
 * Handoff engines: programs a person adds by their command, which decide what
 * the next agent is told and can bring tools for every chat. None is built in
 * but Fibril's own history. The contract is docs/handoff-engines.md.
 */
export type HandoffEngine = { id: string; name: string; command: string[]; tools: HarnessLaunchMcpServer[] };

export type EngineRequest = {
  protocol: 1;
  method: "handoff";
  chat: { id: string; title: string; folder: string; sessions: { agent: HarnessId; id: string }[] };
  from: { agent: HarnessId; model: string };
  to: { agent: HarnessId; model: string; yours: boolean };
  /** The message the next agent answers. It is sent beside the engine's text. */
  request: string;
  /** The longest text Fibril takes, in characters. */
  budget: number;
  /** What Fibril would send by itself. */
  history: string;
  entries: Omit<HistoryEntry, "line">[];
};

const KEY = "fibril.handoffEngines";
const CHOSEN = "fibril.handoffEngine";
const DESCRIBE_SECONDS = 15;
const HANDOFF_SECONDS = 30;
const MAX_TOOLS = 16;
const listeners = new Set<() => void>();

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const words = (value: unknown): value is string[] => Array.isArray(value) && value.every((part) => typeof part === "string");

/** Tools an engine names: plain names that are not Fibril's own, each with the command that starts it. */
export function readTools(value: unknown): HarnessLaunchMcpServer[] | string {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TOOLS) return `It may bring up to ${MAX_TOOLS} tool servers.`;
  const seen = new Set<string>();
  const out: HarnessLaunchMcpServer[] = [];
  for (const entry of value) {
    const { name, command, args } = (entry ?? {}) as Partial<HarnessLaunchMcpServer>;
    if (typeof name !== "string" || !/^[A-Za-z0-9_-]{1,48}$/.test(name) || /^fibril/i.test(name) || seen.has(name)) return "One of its tool servers has a name that cannot be used.";
    if (typeof command !== "string" || !/^([/\\]|[A-Za-z]:)/.test(command) || !words(args ?? [])) return `Its tool server ${name} needs a full path to its program.`;
    seen.add(name);
    out.push({ name, command, args: args ?? [] });
  }
  return out;
}

export function parseEngines(raw: string | null): HandoffEngine[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    return list.flatMap((entry) => {
      const { id, name, command, tools } = (entry ?? {}) as Partial<HandoffEngine>;
      const kept = readTools(tools);
      if (typeof id !== "string" || !id || seen.has(id) || typeof name !== "string" || !name.trim() || !words(command) || !command[0]?.trim() || typeof kept === "string") return [];
      seen.add(id);
      return [{ id, name, command, tools: kept }];
    });
  } catch {
    return [];
  }
}

let cached: { key: string; value: { engines: HandoffEngine[]; chosen: HandoffEngine | null } } | undefined;
export function handoffEngines() {
  const [raw, id] = [read(KEY), read(CHOSEN)];
  const key = `${raw}\0${id}`;
  if (cached?.key !== key) {
    const engines = parseEngines(raw);
    cached = { key, value: { engines, chosen: engines.find((engine) => engine.id === id) ?? null } };
  }
  return cached.value;
}
export function subscribeHandoffEngines(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
const tell = () => { for (const listener of listeners) listener(); };
/** Null is Fibril's own history. */
export function chooseEngine(id: string | null) {
  if (id) localStorage.setItem(CHOSEN, id);
  else localStorage.removeItem(CHOSEN);
  tell();
}
export function removeEngine(id: string) {
  localStorage.setItem(KEY, JSON.stringify(handoffEngines().engines.filter((engine) => engine.id !== id)));
  if (read(CHOSEN) === id) localStorage.removeItem(CHOSEN);
  tell();
}

async function ask(command: readonly string[], request: object, seconds: number): Promise<Record<string, unknown>> {
  const said = await invoke<string>("handoff_engine_run", { program: command[0], args: command.slice(1), input: JSON.stringify(request), seconds });
  try {
    const answer: unknown = JSON.parse(said);
    if (answer && typeof answer === "object" && !Array.isArray(answer)) return answer as Record<string, unknown>;
  } catch { /* below */ }
  throw new Error("Its answer was not JSON.");
}
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Asks a program what it is. Nothing is kept yet, so that the person sees its tools first. */
export async function describeEngine(line: string): Promise<{ ok: true; engine: HandoffEngine } | { ok: false; message: string }> {
  const command = splitCommand(line.trim());
  if (!command) return { ok: false, message: "Give one command with its options. Pipes, variables and quotes left open are not read." };
  try {
    const answer = await ask(command, { protocol: 1, method: "describe" }, DESCRIBE_SECONDS);
    if (answer.protocol !== 1) return { ok: false, message: "It does not speak this version of Fibril's handoff contract." };
    const name = typeof answer.name === "string" ? answer.name.replace(/\s+/g, " ").trim().slice(0, 40) : "";
    if (!name) return { ok: false, message: "It did not say its name." };
    const tools = readTools(answer.tools);
    if (typeof tools === "string") return { ok: false, message: tools };
    return { ok: true, engine: { id: crypto.randomUUID(), name, command, tools } };
  } catch (error) {
    return { ok: false, message: reason(error) };
  }
}
export function addEngine(engine: HandoffEngine) {
  const others = handoffEngines().engines.filter((one) => one.command.join("\0") !== engine.command.join("\0"));
  localStorage.setItem(KEY, JSON.stringify([...others, engine]));
  chooseEngine(engine.id);
}

/** What the engine wants the next agent told, or why it said nothing. */
export async function engineText(engine: HandoffEngine, request: EngineRequest): Promise<{ text: string } | { trouble: string }> {
  try {
    const answer = await ask(engine.command, request, HANDOFF_SECONDS);
    if (typeof answer.text !== "string" || !answer.text.trim()) return { trouble: typeof answer.error === "string" && answer.error.trim() ? answer.error.trim().slice(0, 300) : "It gave no text." };
    if (answer.text.length > request.budget) return { trouble: "Its text was longer than the new model has room for." };
    return { text: answer.text.trim() };
  } catch (error) {
    return { trouble: reason(error).slice(0, 300) };
  }
}

/** The chosen engine's tools, for every chat on this computer whose agent takes tools from Fibril. */
export function engineServers(harness: HarnessId, cwd: string): HarnessLaunchMcpServer[] {
  const tools = handoffEngines().chosen?.tools ?? [];
  return tools.length && !isRemoteProjectPath(cwd) && (harnessCan(harness, "mcpInject") || harness === "opencode") ? tools : [];
}
