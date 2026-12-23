import { invoke } from "@tauri-apps/api/core";
import { AcpClient } from "../../../integrations/harness/core/acp";
import { killChild, spawnChild, unwatchChild, watchChild } from "../../../integrations/harness/core/child";
import { splitCommand } from "../../../integrations/harness/providers/acp/acpAgents";
import { homeDir } from "../../../platform/tauri/fs";
import type { InstalledConnector } from "./installed";

/**
 * Tool servers added by the command that starts them or by their address,
 * without Docker. An address is reached through `mcp-remote`, which also does
 * the sign-in in your browser and works for harnesses that only start commands.
 */
export type OwnConnection = {
  /** What chats see; letters, digits, `_` and `-`. */
  name: string;
  title: string;
  /** The program, as an absolute path, then its arguments. */
  command: string[];
  /** The address, when that is what was given. */
  url?: string;
  tools: string[];
};

const KEY = "fibril.connections";
const NAME = /^[A-Za-z0-9_-]{1,48}$/;
const listeners = new Set<() => void>();
let cached: { raw: string | null; list: OwnConnection[] } | undefined;

export function parseOwnConnections(raw: string | null): OwnConnection[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    return list.flatMap((entry) => {
      const { name, title, command, url, tools } = (entry ?? {}) as Partial<OwnConnection>;
      if (typeof name !== "string" || !NAME.test(name) || seen.has(name)) return [];
      if (!Array.isArray(command) || !command.length || !command.every((part) => typeof part === "string") || !/^([/\\]|[A-Za-z]:)/.test(command[0])) return [];
      seen.add(name);
      return [{ name, title: typeof title === "string" && title.trim() ? title : name, command, ...(typeof url === "string" ? { url } : {}), tools: Array.isArray(tools) ? tools.filter((tool): tool is string => typeof tool === "string") : [] }];
    });
  } catch {
    return [];
  }
}
export function ownConnections(): OwnConnection[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    /* none */
  }
  if (!cached || cached.raw !== raw) cached = { raw, list: parseOwnConnections(raw) };
  return cached.list;
}
function save(list: OwnConnection[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  for (const notify of listeners) notify();
}
export function subscribeOwnConnections(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const removeOwnConnection = (name: string) => save(ownConnections().filter((entry) => entry.name !== name));

/** The same shape Docker's connectors have, so every list and switch treats them alike. */
export const asInstalled = (own: OwnConnection): InstalledConnector => ({
  profileId: `own_${own.name}`,
  server: own.name,
  title: own.title,
  description: own.url ?? own.command.map((part, index) => (index ? part : (part.split(/[/\\]/).pop() ?? part))).join(" "),
  kind: own.url ? "remote" : "container",
  auth: "none",
  sessionName: own.name,
  secrets: [],
  missingSecrets: [],
  settings: [],
  missingSettings: [],
  setup: "complete",
  test: { ok: true, tools: own.tools.length, at: 0, output: "", toolNames: own.tools },
  status: "ready",
  launch: { command: own.command[0], args: own.command.slice(1) },
});

/** What was typed, as a command, or why it is not one. */
export function readConnectionLine(line: string): { command: string[]; url?: string; title: string } | string {
  const text = line.trim();
  if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return "That address could not be read.";
    }
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (url.protocol !== "https:" && !local) return "Use an https address. Only this computer may be reached without it.";
    if (url.username || url.password) return "Leave the user name and password out of the address.";
    const host = url.hostname.replace(/^(mcp|www|api)\./, "").split(".");
    return { command: ["npx", "-y", "mcp-remote", url.href], url: url.href, title: local ? "Local server" : capital(host.length > 1 ? host[host.length - 2] : host[0]) };
  }
  const command = splitCommand(text);
  if (!command) return "Give an https address, or one command with its options.";
  const part = command.slice(1).find((entry) => !entry.startsWith("-") && /[a-z]/i.test(entry)) ?? command[0];
  const bare = /^(npx|uvx|bunx|node|python3?|docker)$/.test(command[0].split(/[/\\]/).pop() ?? "") ? part : command[0];
  const last = (bare.split(/[/\\]/).pop() ?? bare).replace(/@[\w.^~-]+$/, "").replace(/\.(m?js|ts|py)$/, "");
  return { command, title: capital(last.replace(/^(mcp-server-|server-|mcp-)|(-mcp-server|-mcp)$/g, "") || last) };
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Starts it, asks for its tools, stops it, and keeps it when it answered. */
export async function addOwnConnection(line: string, taken: readonly string[]): Promise<{ ok: true; connection: OwnConnection } | { ok: false; message: string }> {
  const read = readConnectionLine(line);
  if (typeof read === "string") return { ok: false, message: read };
  const probe = `fibril-mcp-test-${crypto.randomUUID()}`;
  const rpc = new AcpClient(probe, { onRequest: (id, method) => void rpc.respondError(id, { code: -32601, message: `Method not found: ${method}` }).catch(() => undefined) });
  let stderr = "";
  watchChild(probe, (text) => rpc.pushLine(text), () => rpc.close(new Error(stderr || "it stopped right away")), (text) => { stderr = text.trim() || stderr; });
  try {
    const path = await invoke<string>("acp_resolve", { program: read.command[0] });
    await spawnChild(probe, path, read.command.slice(1), await homeDir(), undefined, "acp", undefined, undefined, read.command[0]);
    // An address may need a sign-in in the browser first.
    await rpc.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fibril", version: "0.1.0" } }, read.url ? 300_000 : 120_000);
    await rpc.notify("notifications/initialized");
    const listed = await rpc.request<{ tools?: { name?: unknown }[] }>("tools/list", {}, 60_000);
    const tools = (listed?.tools ?? []).flatMap((tool) => (typeof tool.name === "string" ? [tool.name] : []));
    const base = read.title.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "tools";
    let name = base;
    for (let n = 2; taken.includes(name) || ownConnections().some((entry) => entry.name === name); n += 1) name = `${base}-${n}`;
    const connection: OwnConnection = { name, title: read.title, command: [path, ...read.command.slice(1)], ...(read.url ? { url: read.url } : {}), tools };
    save([...ownConnections(), connection]);
    return { ok: true, connection };
  } catch (error) {
    return { ok: false, message: `It did not answer. ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    rpc.close();
    unwatchChild(probe);
    await killChild(probe).catch(() => undefined);
  }
}
