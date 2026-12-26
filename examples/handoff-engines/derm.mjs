#!/usr/bin/env node
/**
 * derm as a handoff engine for Fibril: https://github.com/aetiusgular/derm
 *
 * Fibril does not need derm, and derm does not know Fibril. This script reads
 * derm's own record of the agents a chat had and puts it under the chat's
 * history: what was refused, which steps read untrusted content, what changed
 * on disk and which hosts were reached, as far as derm recorded it.
 *
 * In Fibril: Settings, Harnesses, "When a chat goes on with another agent":
 *   node /path/to/derm.mjs
 *   node /path/to/derm.mjs --tools /path/to/tools.json
 *
 * tools.json is the usual {"mcpServers": {"name": {"command": "/full/path", "args": []}}}.
 * Those servers are then in every chat, whichever agent runs it.
 *
 * derm only has a record of agents its gate is set up for (derm status).
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);
const DERM = process.env.DERM_BIN || "derm";
const SHARE = 0.25;
const MOST = 40;

const say = (value) => process.stdout.write(JSON.stringify(value));
const line = (text, max = 240) => { const one = String(text ?? "").replace(/\s+/g, " ").trim(); return one.length > max ? `${one.slice(0, max)}…` : one; };

function tools() {
  const at = process.argv.indexOf("--tools");
  if (at < 0) return [];
  const servers = JSON.parse(readFileSync(process.argv[at + 1], "utf8")).mcpServers ?? {};
  return Object.entries(servers).map(([name, { command, args = [] }]) => ({ name, command, args }));
}

/** derm's records of one agent's conversation: the gate's own log, and the daemon's. */
async function records(ids) {
  const read = async (args) => {
    try {
      const { stdout } = await run(DERM, ["audit", "export", ...args], { maxBuffer: 256 * 1024 * 1024, timeout: 12_000 });
      return stdout.split("\n").flatMap((text) => {
        try { const { record, event } = JSON.parse(text); return record ?? event ? [record ?? event] : []; } catch { return []; }
      });
    } catch (error) {
      if (error.code === "ENOENT") throw new Error("derm was not found. Install it, or set DERM_BIN to its full path.");
      if (typeof error.code !== "number") throw new Error(`derm could not be started: ${line(error.message)}`);
      // Most conversations have no log of their own. The daemon's has to be readable.
      if (args.length) return [];
      throw new Error(`derm audit export: ${line(error.stderr || error.message)}`);
    }
  };
  const plain = ids.filter((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id));
  const light = await Promise.all(plain.map((id) => read(["--light", id])));
  // The daemon gives a run an id of its own, and the agent's stands in some of its records.
  const all = await read([]);
  const chats = new Set(plain);
  for (const { chatId, detail } of all) if (["session.id", "conversation.id"].some((key) => plain.includes(detail?.attributes?.[key]))) chats.add(chatId);
  const daemon = all.filter(({ chatId }) => chats.has(chatId));
  const seen = new Set();
  return [...light.flat(), ...daemon].filter(({ id }) => !seen.has(id) && seen.add(id)).sort((a, b) => a.at - b.at);
}

export function report(list) {
  if (!list.length) return "";
  const unique = (values) => [...new Set(values.filter(Boolean))];
  const decided = list.filter(({ kind }) => kind === "approval");
  const refused = decided.filter(({ detail }) => detail?.decision === "deny");
  const rows = [
    ["Refused, do not try them another way", unique(refused.map(({ detail, summary }) => `${line(detail?.tool ?? summary, 80)}: ${line(detail?.reason)}`))],
    ["Read untrusted content", unique(list.filter(({ kind }) => kind === "taint.mark").map(({ detail, summary }) => line(detail?.tool ?? summary)))],
    ["Changed on disk", unique(list.filter(({ kind }) => ["create", "write", "truncate", "rename", "unlink", "link"].includes(kind)).map(({ kind, detail }) => detail?.path && !detail.path.startsWith("/dev/") && `${kind} ${line(detail.path)}${detail.dest ? ` to ${line(detail.dest)}` : ""}`))],
    ["Kept from the network", unique(list.filter(({ kind, detail }) => kind === "net.connect" && detail?.blocked).map(({ detail, summary }) => line(detail.host ?? summary)))],
    ["Reached over the network", unique(list.filter(({ kind, detail }) => kind === "net.connect" && !detail?.blocked).map(({ detail, summary }) => line(detail?.host ?? detail?.dest ?? summary)))],
  ];
  const out = [`derm recorded ${list.length} events, ${decided.length} decisions of which ${refused.length} refused.`];
  for (const [title, all] of rows) if (all.length) out.push(`${title}:\n${all.slice(-MOST).map((one) => `- ${one}`).join("\n")}${all.length > MOST ? `\n(${all.length - MOST} earlier ones not shown)` : ""}`);
  return out.join("\n\n");
}

async function main() {
  let input = "";
  for await (const part of process.stdin.setEncoding("utf8")) input += part;
  const asked = JSON.parse(input);
  if (asked.method === "describe") return say({ protocol: 1, name: "derm", tools: tools() });
  if (asked.method !== "handoff") return say({ error: "This engine only does handoffs." });
  const ids = [asked.chat.id, ...asked.chat.sessions.map(({ id }) => id)];
  const added = report(await records(ids)).slice(0, Math.floor(asked.budget * SHARE));
  if (!added) return say({ text: asked.history });
  // The history gives way first at its oldest part, so that derm's part fits.
  const room = asked.budget - added.length - 200;
  const history = asked.history.length <= room ? asked.history : `(The oldest part is cut to make room.)\n\n${asked.history.slice(-(room - 50))}`;
  say({ text: `${history}\n\n---\nFrom derm's own record of the agents before you:\n\n${added}` });
}

if (process.argv[1] && import.meta.url.endsWith(encodeURI(process.argv[1].split("/").pop()))) main().catch((error) => { process.stderr.write(line(error.message, 400)); process.exit(1); });
