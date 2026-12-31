import { useSyncExternalStore } from "react";
import { storeQuickAttachments } from "../../quick-composer/model/quickAttachments";
import type { Attachment } from "./session";

/**
 * Messages put aside for later: written, not sent, and out of the box. One
 * list for every chat, kept over a restart. Files come back from their paths,
 * so the message box writes a pasted picture to disk before it puts it here.
 */
export type Aside = { id: string; text: string; files: string[]; at: number; names?: string[] };
const KEY = "fibril.aside";
const MOST = 50;
/** Files as they were attached, by the message they belong to. */
const held = new Map<string, Attachment[]>();
const listeners = new Set<() => void>();
let raw: string | null | undefined;
let list: readonly Aside[] = [];

export function asideMessages(): readonly Aside[] {
  let next: string | null = null;
  try { next = localStorage.getItem(KEY); } catch { return list; }
  if (next === raw) return list;
  raw = next;
  try {
    const all: unknown = JSON.parse(next ?? "[]");
    list = (Array.isArray(all) ? all : []).flatMap((one: Partial<Record<keyof Aside, unknown>> | null) =>
      typeof one?.id === "string" && typeof one.text === "string"
        ? [{ id: one.id, text: one.text, files: Array.isArray(one.files) ? one.files.filter((path): path is string => typeof path === "string") : [], at: typeof one.at === "number" ? one.at : 0, ...(Array.isArray(one.names) ? { names: one.names.filter((name): name is string => typeof name === "string") } : {}) }]
        : [],
    );
  } catch { list = []; }
  return list;
}

function save(next: readonly Aside[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { return false; }
  for (const id of [...held.keys()]) if (!next.some((one) => one.id === id)) held.delete(id);
  for (const notify of listeners) notify();
  return true;
}

/** Why it was not put aside, or null when it was. Then the box may be emptied. */
export function putAside(text: string, files: readonly Attachment[], names?: readonly string[]): string | null {
  if (!text.trim() && !files.length) return "There is nothing to put aside.";
  const all = asideMessages();
  // None is dropped to make room: each is something a person wrote.
  if (all.length >= MOST) return `${MOST} messages are put aside already. Take one back or delete one first.`;
  const id = crypto.randomUUID();
  held.set(id, files.map(({ previewUrl: _url, ...file }) => file));
  if (save([{ id, text, files: files.flatMap((file) => (file.path ? [file.path] : [])), at: Date.now(), ...(names ? { names: [...names] } : {}) }, ...all])) return null;
  held.delete(id);
  return "There is no room left to keep it, so it stays here.";
}

/** Puts a refused message aside, with pasted pictures written to disk first if that works. False when there is no room. */
/** The box may hold other pictures by now, so those are named too and not cleaned away. */
export async function keepAside(text: string, files: readonly Attachment[], names?: readonly string[], inBox: readonly Attachment[] = []): Promise<boolean> {
  const kept = [...asideMessages().flatMap((one) => one.files), ...inBox.flatMap((file) => file.path ?? [])];
  return !putAside(text, await storeQuickAttachments([...files], kept).catch(() => files), names);
}

export const dropAside = (id: string) => void save(asideMessages().filter((one) => one.id !== id));

/** The files a message had: as they were, or their paths to read again after a restart. */
export const asideFiles = (one: Aside): { files: Attachment[] } | { paths: string[] } => {
  const files = held.get(one.id);
  return files ? { files } : { paths: one.files };
};

export const useAsideMessages = () =>
  useSyncExternalStore((notify) => {
    listeners.add(notify);
    window.addEventListener("storage", notify);
    return () => { listeners.delete(notify); window.removeEventListener("storage", notify); };
  }, asideMessages);
