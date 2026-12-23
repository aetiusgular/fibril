/**
 * Composer drafts, keyed by session id.
 *
 * SessionPane keeps the text you are typing in a React ref so retyping while
 * the pane stays mounted does not re-render on every keystroke. A plain ref
 * only lives as long as that one component instance though: closing a
 * session's pane (or moving it to another split) unmounts SessionPane, and
 * the ref - and whatever you had typed - is gone with no warning the moment
 * it remounts.
 *
 * This module-level map survives that, because it lives outside the React
 * tree for as long as the app process is running: the draft comes back when
 * the pane for that session opens again.
 *
 * The text is also kept in the page's storage, one entry per session so two
 * windows do not write over each other. It comes back after a reload or a
 * restart, without its attachments and MCP tags.
 */
import type { McpTag } from "./mcpPicker";

const KEPT = "fibril.draft.";
/** A draft nobody came back to in this time is dropped. */
const KEPT_MS = 30 * 24 * 60 * 60_000;
const drafts = new Map<string, string>();
const mcpTags = new Map<string, McpTag[]>();
/** Sessions whose kept text was read, or replaced, in this run. */
const known = new Set<string>();
let pruned = false;

function readKept(key: string): { text: string; at: number } | null {
  try {
    const { text, at } = JSON.parse(localStorage.getItem(key) ?? "null") as { text?: unknown; at?: unknown };
    return typeof text === "string" && text && typeof at === "number" && Date.now() - at < KEPT_MS ? { text, at } : null;
  } catch {
    return null;
  }
}

function keep(sessionId: string, text: string | null) {
  known.add(sessionId);
  try {
    if (text) localStorage.setItem(KEPT + sessionId, JSON.stringify({ text, at: Date.now() }));
    else localStorage.removeItem(KEPT + sessionId);
    if (pruned) return;
    pruned = true;
    for (const key of Object.keys(localStorage)) if (key.startsWith(KEPT) && !readKept(key)) localStorage.removeItem(key);
  } catch {
    // Storage is full or off: the draft still lives as long as the app runs.
  }
}

export function getComposerDraft(sessionId: string): string | undefined {
  if (!known.has(sessionId)) {
    known.add(sessionId);
    const kept = readKept(KEPT + sessionId);
    if (kept) drafts.set(sessionId, kept.text);
  }
  return drafts.get(sessionId);
}

export function setComposerDraft(sessionId: string, text: string): void {
  if (text) {
    drafts.set(sessionId, text);
  } else {
    drafts.delete(sessionId);
    mcpTags.delete(sessionId);
  }
  keep(sessionId, text || null);
}

export function getComposerMcpTags(sessionId: string): McpTag[] {
  return mcpTags.get(sessionId) ?? [];
}

export function setComposerMcpTags(sessionId: string, tags: McpTag[]): void {
  if (tags.length > 0) {
    mcpTags.set(sessionId, tags);
  } else {
    mcpTags.delete(sessionId);
  }
}

export function clearComposerDraft(sessionId: string): void {
  drafts.delete(sessionId);
  mcpTags.delete(sessionId);
  keep(sessionId, null);
}
