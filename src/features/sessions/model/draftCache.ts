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
 * restart with the files attached to it, which are read again from their
 * paths; pasted pictures and MCP tags last as long as the app runs.
 */
import type { McpTag } from "./mcpPicker";
import type { Attachment } from "./session";
import type { NamedText } from "../../model-handoff/model/modelMentions";

const KEPT = "fibril.draft.";
/** A draft nobody came back to in this time is dropped. */
const KEPT_MS = 30 * 24 * 60 * 60_000;
const drafts = new Map<string, string>();
const mcpTags = new Map<string, McpTag[]>();
const attached = new Map<string, Attachment[]>();
/** Files attached before the app was closed, until the box has read them again. */
/** Text in the box that did not come from the keyboard: an old message, or an agent's words. Only its `names` are the person's. */
const given = new Map<string, NamedText>();
const toRead = new Map<string, string[]>();
/** Sessions whose kept text was read, or replaced, in this run. */
const known = new Set<string>();
let pruned = false;

type Kept = { text: string; files: string[]; at: number; given?: NamedText };
function readKept(key: string): Kept | null {
  try {
    const { text, files, at, given: old } = JSON.parse(localStorage.getItem(key) ?? "null") as Record<keyof Kept, unknown>;
    const kept = {
      text: typeof text === "string" ? text : "",
      files: Array.isArray(files) ? files.filter((path): path is string => typeof path === "string") : [],
      at: typeof at === "number" ? at : 0,
      ...(typeof (old as NamedText | undefined)?.text === "string" ? { given: old as NamedText } : {}),
    };
    return (kept.text || kept.files.length) && Date.now() - kept.at < KEPT_MS ? kept : null;
  } catch {
    return null;
  }
}

function keep(sessionId: string) {
  known.add(sessionId);
  const text = drafts.get(sessionId) ?? "";
  const files = attached.get(sessionId)?.flatMap((file) => (file.path ? [file.path] : [])) ?? toRead.get(sessionId) ?? [];
  try {
    if (text || files.length) localStorage.setItem(KEPT + sessionId, JSON.stringify({ text, ...(files.length ? { files } : {}), ...(text && given.has(sessionId) ? { given: given.get(sessionId) } : {}), at: Date.now() }));
    else localStorage.removeItem(KEPT + sessionId);
    if (pruned) return;
    pruned = true;
    for (const key of Object.keys(localStorage)) if (key.startsWith(KEPT) && !readKept(key)) localStorage.removeItem(key);
  } catch {
    // Storage is full or off: the draft still lives as long as the app runs.
  }
}

/** Looks once, the first time a chat is opened in this run. */
function recall(sessionId: string) {
  if (known.has(sessionId)) return;
  known.add(sessionId);
  const kept = readKept(KEPT + sessionId);
  if (kept?.text) drafts.set(sessionId, kept.text);
  if (kept?.text && kept.given) given.set(sessionId, kept.given);
  if (kept?.files.length) toRead.set(sessionId, kept.files);
}

export function getComposerDraft(sessionId: string): string | undefined {
  recall(sessionId);
  return drafts.get(sessionId);
}

export function setComposerDraft(sessionId: string, text: string): void {
  recall(sessionId);
  if (text) {
    drafts.set(sessionId, text);
  } else {
    drafts.delete(sessionId);
    mcpTags.delete(sessionId);
    given.delete(sessionId);
  }
  keep(sessionId);
}

export function getGiven(sessionId: string): NamedText | undefined {
  recall(sessionId);
  return given.get(sessionId);
}

/** For a box that was filled anew. */
export function setGiven(sessionId: string, text: NamedText | undefined): void {
  recall(sessionId);
  if (text) given.set(sessionId, text);
  else given.delete(sessionId);
  keep(sessionId);
}

/** For words put into a box beside others. */
export function noteGiven(sessionId: string, text: NamedText): void {
  const before = getGiven(sessionId);
  setGiven(sessionId, before ? { text: `${before.text}\n${text.text}`, names: [...(before.names ?? []), ...(text.names ?? [])] } : text);
}

/** What is attached to the message being written. */
export function getComposerFiles(sessionId: string): Attachment[] {
  return attached.get(sessionId) ?? [];
}

/** Files attached before a restart, for the box to read again and hand to `setComposerFiles`. */
export function getComposerPaths(sessionId: string): string[] {
  recall(sessionId);
  return toRead.get(sessionId) ?? [];
}

export function setComposerFiles(sessionId: string, files: readonly Attachment[]): void {
  recall(sessionId);
  toRead.delete(sessionId);
  // An object URL dies with the box that made it.
  if (files.length) attached.set(sessionId, files.map(({ previewUrl: _url, ...file }) => file));
  else attached.delete(sessionId);
  keep(sessionId);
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
  given.delete(sessionId);
  drafts.delete(sessionId);
  mcpTags.delete(sessionId);
  attached.delete(sessionId);
  toRead.delete(sessionId);
  keep(sessionId);
}
