import type { HostSession } from "../src/features/connections/model/protocol";
import type { Block } from "../src/features/sessions/model/session";
import { transcriptBlockText } from "../src/features/sessions/model/transcriptFind";
import type { HostStore } from "./store";

export type HostSearchHit = {
  kind: "conversation" | "message";
  sessionId: string;
  projectId: string;
  harness: string;
  title: string;
  updatedAt: number;
  archived?: boolean;
  blockId?: string;
  role?: string;
  preview: string;
};

const MOST = 80;
const MOST_IN_ONE = 5;
const LONGEST_MS = 5_000;
const ROLES = new Set<Block["role"]>(["user", "assistant", "tool", "tasks", "plan", "image"]);

/** The words around the first place a text was found. */
function around(text: string, needle: string, radius = 42): string {
  const line = text.replace(/\s+/g, " ").trim();
  const at = Math.max(0, line.toLowerCase().indexOf(needle.replace(/\s+/g, " ")));
  const start = Math.max(0, at - radius);
  const end = Math.min(line.length, at + needle.length + radius);
  return `${start > 0 ? "…" : ""}${line.slice(start, end).trim()}${end < line.length ? "…" : ""}`;
}

/** Finds a text in all chats on this machine, the newest chat first. */
export async function searchChats(store: HostStore, query: string): Promise<{ hits: HostSearchHit[]; truncated: boolean }> {
  const needle = query.trim().toLowerCase();
  const hits: HostSearchHit[] = [];
  if (!needle) return { hits, truncated: false };
  // A chat is stored as JSON. One without the text in it is not read further.
  const stored = JSON.stringify(needle).slice(1, -1);
  const until = Date.now() + LONGEST_MS;
  for (const row of store.newestFirst()) {
    if (hits.length >= MOST || Date.now() > until) return { hits: hits.slice(0, MOST), truncated: true };
    const { sessionId, projectId, harness, title, updatedAt, archived } = row;
    const chat = { sessionId, projectId, harness, title, updatedAt, ...(archived ? { archived } : {}) };
    if (title.toLowerCase().includes(needle)) hits.push({ kind: "conversation", ...chat, preview: "" });
    const text = store.snapshotText(sessionId);
    if (text?.toLowerCase().includes(stored)) {
      let here = 0;
      // Read here, so the chats in use stay in the store's memory.
      for (const block of (JSON.parse(text) as HostSession).session.blocks) {
        if (here >= MOST_IN_ONE) break;
        if (!ROLES.has(block.role)) continue;
        const words = transcriptBlockText(block);
        if (!words.toLowerCase().includes(needle)) continue;
        here += 1;
        hits.push({ kind: "message", ...chat, blockId: block.id, role: block.role, preview: around(words, needle) });
      }
    }
    // Chats at work go on meanwhile.
    await new Promise((next) => setImmediate(next));
  }
  return { hits, truncated: false };
}
