import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "../../../../platform/tauri/fs";
import { setHarnessModels, type AgentModel } from "../../../../features/sessions/model/models";
import { AcpClient } from "../../core/acp";
import { killChild, spawnChild, unwatchChild, watchChild } from "../../core/child";

/**
 * Agents you add by the command that starts them (ACP, agentclientprotocol.com).
 * Each one shows as a choice under the "Added agents" harness.
 */
export type AcpAgent = { id: string; name: string; command: string[] };

const KEY = "fibril.acpAgents";
export const ACP_AGENTS_CHANGE = "fibril:acp-agents-change";
const NONE: AgentModel = { id: "acp:none", harness: "acp", name: "No agent added", nativeId: "none" } as AgentModel;

export function parseAgents(raw: string | null): AcpAgent[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    return list.flatMap((entry) => {
      const { id, name, command } = (entry ?? {}) as Partial<AcpAgent>;
      const ok =
        typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id) && !seen.has(id) && typeof name === "string" && !!name.trim() &&
        Array.isArray(command) && command.length > 0 && command.every((part) => typeof part === "string") && !!command[0].trim();
      if (!ok) return [];
      seen.add(id);
      return [{ id, name: name.trim(), command }];
    });
  } catch {
    return [];
  }
}
export const loadAgents = (): AcpAgent[] => {
  try {
    return parseAgents(localStorage.getItem(KEY));
  } catch {
    return [];
  }
};
function save(agents: AcpAgent[]) {
  localStorage.setItem(KEY, JSON.stringify(agents));
  publishAgents();
  window.dispatchEvent(new Event(ACP_AGENTS_CHANGE));
}
export function addAgent(name: string, command: string[]): AcpAgent {
  const agents = loadAgents();
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "agent";
  let id = base === "none" ? "agent" : base;
  for (let n = 2; agents.some((agent) => agent.id === id); n += 1) id = `${base}-${n}`;
  const agent = { id, name: name.trim() || base, command };
  save([...agents, agent]);
  return agent;
}
export const removeAgent = (id: string) => save(loadAgents().filter((agent) => agent.id !== id));

/** Shows each added agent as something to pick in the harness menu. */
export function publishAgents() {
  const agents = loadAgents();
  setHarnessModels("acp", agents.length ? agents.map((agent) => ({ id: `acp:${agent.id}`, harness: "acp", name: agent.name, nativeId: agent.id }) as AgentModel) : [NONE]);
}

/**
 * Splits a command line into its parts the way a shell reads quotes. Anything
 * a shell would act on, such as a pipe or a variable, is refused: the command
 * is started directly, not through a shell.
 */
export function splitCommand(line: string): string[] | null {
  const parts: string[] = [];
  let part = "";
  let open: '"' | "'" | null = null;
  let has = false;
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at];
    if (open) {
      if (char === open) open = null;
      else if (char === "\\" && open === '"' && /["\\]/.test(line[at + 1] ?? "")) part += line[(at += 1)];
      else part += char;
    } else if (char === '"' || char === "'") {
      open = char;
      has = true;
    } else if (/\s/.test(char)) {
      if (has || part) parts.push(part);
      part = "";
      has = false;
    } else if (/[|&;<>()$`\n]/.test(char)) return null;
    else if (char === "\\" && at + 1 < line.length) part += line[(at += 1)];
    else part += char;
  }
  if (open) return null;
  if (has || part) parts.push(part);
  return parts.length && parts[0] ? parts : null;
}

export function agentFor(model: string | undefined): AcpAgent {
  const id = model?.replace(/^acp:/, "");
  const agent = loadAgents().find((entry) => entry.id === id);
  if (!agent) throw new Error("This agent is no longer added. Pick another one, or add it again in Settings, Harnesses.");
  return agent;
}

export async function resolveAgent(agent: AcpAgent): Promise<{ path: string; args: string[] }> {
  const path = await invoke<string>("acp_resolve", { program: agent.command[0] });
  return { path, args: agent.command.slice(1) };
}

export function sessionIdFrom(result: unknown): string | undefined {
  const id = (result as { sessionId?: unknown } | null)?.sessionId;
  return typeof id === "string" && id.trim() ? id.trim() : undefined;
}

export function startupError(agent: AcpAgent, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  // -32000 is ACP's "authentication required".
  if (/auth|sign in|log ?in|api key|credential/i.test(detail)) return new Error(`${agent.name} needs you to sign in first. Run ${agent.command[0]} in a terminal once, then try again.\n\n${detail}`);
  if (/timed out/i.test(detail)) return new Error(`${agent.name} did not answer. Check that its command starts it in ACP mode.`);
  return new Error(`${agent.name} did not start. ${detail}`);
}

export type AgentTest = { ok: boolean; message: string; name?: string };

/** Starts the command, says hello over ACP, opens a session, and stops it again. */
export async function testAgent(agent: AcpAgent): Promise<AgentTest> {
  const probe = `fibril-acp-test-${crypto.randomUUID()}`;
  const acp = new AcpClient(probe, {
    onRequest: (id, method) => void acp.respondError(id, { code: -32601, message: `Method not found: ${method}` }).catch(() => undefined),
  });
  let stderr = "";
  watchChild(probe, (line) => acp.pushLine(line), () => acp.close(new Error(stderr || "it stopped right away")), (line) => { stderr = line.trim() || stderr; });
  try {
    const { path, args } = await resolveAgent(agent);
    const cwd = await homeDir();
    await spawnChild(probe, path, args, cwd, undefined, "acp", undefined, undefined, agent.command[0]);
    // npx and uvx may download the agent first.
    const hello = await acp.request<{ agentInfo?: { name?: string; version?: string } }>("initialize", {
      protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "fibril", version: "0.1.0" },
    }, 120_000);
    const who = [hello?.agentInfo?.name, hello?.agentInfo?.version].filter(Boolean).join(" ");
    try {
      await acp.request("session/new", { cwd, mcpServers: [] }, 45_000);
    } catch (error) {
      return { ok: false, message: startupError(agent, error).message };
    }
    return { ok: true, name: hello?.agentInfo?.name, message: `It answered${who ? `: ${who}` : ""}.` };
  } catch (error) {
    return { ok: false, message: startupError(agent, error).message };
  } finally {
    acp.close();
    unwatchChild(probe);
    await killChild(probe).catch(() => undefined);
  }
}

export type RegistryAgent = { id: string; name: string; version: string; description: string; command: string[] | null };
export const loadRegistry = () => invoke<RegistryAgent[]>("acp_registry");
