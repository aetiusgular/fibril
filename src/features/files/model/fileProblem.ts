import { basename } from "../../../platform/tauri/fs";

/** Why a file cannot be shown, in words rather than the system's numbers. */
export function fileProblem(path: string, message: string): { title: string; text: string; gone: boolean } {
  const code = Number(/\(os error (\d+)\)/.exec(message)?.[1] ?? 0);
  // 2 and 3: nothing at that path, or no such folder. 1 and 13: not allowed.
  if (code === 2 || code === 3) return { title: `${basename(path)} is no longer there`, text: "It was moved, renamed or deleted.", gone: true };
  return { title: `Couldn’t open ${basename(path)}`, text: code === 1 || code === 13 ? "The system does not let Fibril read it." : message, gone: false };
}
