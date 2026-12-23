/**
 * Text typed in an editor and not saved yet, by file path. Closing a tab can
 * offer to save it, and the saved workspace carries it over a restart.
 */
type Editor = { text: () => string; save: () => Promise<boolean> };
export type UnsavedText = { path: string; text: string };

/** Past this a draft is not kept with the workspace, which is written often. */
const MAX_KEPT = 2_000_000;
const editors = new Map<string, Editor>();
/** From the last run, until the file's editor is drawn and takes it. */
const kept = new Map<string, string>();

/** An editor with unsaved text says so. Returns how it lets go again. */
export function holdUnsaved(path: string, editor: Editor): () => void {
  editors.set(path, editor);
  return () => {
    if (editors.get(path) === editor) editors.delete(path);
  };
}

const listeners = new Set<() => void>();
let telling: ReturnType<typeof setTimeout> | undefined;
/** An editor's text changed. Whoever saves the workspace hears of it now and then, also while the typing goes on. */
export function unsavedTyping() {
  telling ??= setTimeout(() => {
    telling = undefined;
    for (const listener of listeners) listener();
  }, 1500);
}
export function onUnsavedTyping(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The unsaved text among these files, for the saved workspace. */
export function unsavedAmong(paths: Iterable<string>): UnsavedText[] {
  const found: UnsavedText[] = [];
  for (const path of new Set(paths)) {
    const text = editors.get(path)?.text() ?? kept.get(path);
    if (text !== undefined && text.length <= MAX_KEPT) found.push({ path, text });
  }
  return found;
}

export function keepUnsaved(texts: readonly UnsavedText[]) {
  for (const { path, text } of texts) kept.set(path, text);
}
export const hasKept = (path: string) => kept.has(path);
/** Hands the text over once. */
export function takeKept(path: string): string | undefined {
  const text = kept.get(path);
  kept.delete(path);
  return text;
}
export function dropKept(paths: Iterable<string>) {
  for (const path of paths) kept.delete(path);
}

/** Saves these files. False when one could not be saved, so nothing should close. */
export async function saveUnsaved(paths: Iterable<string>, write: (path: string, text: string) => Promise<void>): Promise<boolean> {
  let all = true;
  for (const path of new Set(paths)) {
    const editor = editors.get(path);
    const text = kept.get(path);
    try {
      if (editor) all = (await editor.save()) && all;
      else if (text !== undefined) {
        await write(path, text);
        kept.delete(path);
      }
    } catch {
      all = false;
    }
  }
  return all;
}

export function parseUnsaved(raw: unknown): UnsavedText[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const { path, text } = (entry ?? {}) as { path?: unknown; text?: unknown };
    return typeof path === "string" && path && typeof text === "string" ? [{ path, text }] : [];
  });
}
