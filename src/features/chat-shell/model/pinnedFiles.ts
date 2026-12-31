import { readTextFile } from "../../../platform/tauri/fs";
import { projectKey } from "../../../shared/lib/paths";
import type { PreamblePart } from "../../session-preamble/model/preamble";

/** Files a project gives every new chat, on top of its instructions. */
export type PinnedFile = { path: string; on: boolean };
const KEY = "fibril.pinnedFiles";
export const PINNED_CHANGE = "fibril:pinned-files-change";

function all(): Record<string, PinnedFile[]> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, PinnedFile[]>) : {};
  } catch {
    return {};
  }
}
export function pinnedFiles(project: string): PinnedFile[] {
  const list = all()[projectKey(project)];
  return Array.isArray(list) ? list.filter((file) => typeof file?.path === "string" && !!file.path).map((file) => ({ path: file.path, on: file.on !== false })).slice(0, 20) : [];
}
export function savePinnedFiles(project: string, files: PinnedFile[]) {
  localStorage.setItem(KEY, JSON.stringify({ ...all(), [projectKey(project)]: files }));
  window.dispatchEvent(new Event(PINNED_CHANGE));
}

/**
 * The pinned files as one part of what a new chat is told. Each file is a
 * unit that can be left out, last one first, when the model is too small.
 * With `strict`, one that is there and can't be read is an error.
 */
export async function pinnedPart(project: string, strict = false): Promise<PreamblePart | undefined> {
  const texts = await Promise.all(
    pinnedFiles(project).filter((file) => file.on).map(async (file) => {
      try {
        const text = (await readTextFile(file.path)).trim();
        return text ? `File ${file.path}:\n${text}` : "";
      } catch (reason) {
        if (strict && !/no such file|not found|os error [23]\b/i.test(String(reason))) throw reason;
        return "";
      }
    }),
  );
  // The builder drops from the front, so the first file pinned is kept longest.
  const lines = texts.filter(Boolean).reverse();
  return lines.length ? { id: "pinned", label: "Pinned files", text: lines.join("\n\n"), lines } : undefined;
}
