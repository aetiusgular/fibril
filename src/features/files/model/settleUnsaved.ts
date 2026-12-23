import { message } from "@tauri-apps/plugin-dialog";
import { basename, notifyGitChanged, readTextFile, writeTextFile } from "../../../platform/tauri/fs";
import { detectLineEnding, restoreLineEnding } from "../editor/editorDoc";
import { dropKept, saveUnsaved } from "./unsavedText";

async function writeKept(path: string, text: string) {
  const now = await readTextFile(path).catch(() => "");
  await writeTextFile(path, restoreLineEnding(text, detectLineEnding(now)));
}

/**
 * Asks what to do with unsaved text before its tab closes: save it, drop it,
 * or stay. True when the tab may close. A native sheet, since `window.confirm`
 * is swallowed when a macOS menu accelerator fires.
 */
export async function settleUnsaved(files: readonly { path: string }[]): Promise<boolean> {
  const paths = [...new Set(files.map((file) => file.path))];
  if (paths.length === 0) return true;
  const answer = await message("If you don't save, what you typed is lost.", {
    title: paths.length === 1 ? `Save changes to ${basename(paths[0])}?` : `Save changes to ${paths.length} files?`,
    kind: "warning",
    buttons: { yes: "Save", no: "Don't save", cancel: "Cancel" },
  });
  if (answer === "Don't save") {
    dropKept(paths);
    return true;
  }
  if (answer !== "Save") return false;
  if (await saveUnsaved(paths, writeKept)) {
    notifyGitChanged();
    return true;
  }
  await message("The tab stays open with what you typed.", { title: "Could not save", kind: "error" });
  return false;
}
