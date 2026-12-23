import type { OpenOptions, SaveOptions } from "../../../platform/tauri/dialogs";
import type { EditedBy } from "./editedBy";

/** What the window was opened for. */
export type FilesRequest =
  | { kind: "browse"; path?: string; changed?: boolean }
  | { kind: "open"; options: OpenOptions }
  | { kind: "save"; options: SaveOptions };

export type FilesActions = {
  /** The project in front, to start in. */
  startFolder: () => string | undefined;
  openFile: (path: string) => void;
  /** Opens a file's changes, in the folder they were listed for. */
  openChange: (path: string, root: string) => void;
  addToChat: (entries: { path: string; isDir: boolean }[]) => void;
  openProject: (path: string) => void;
  editedBy: (root: string) => Promise<EditedBy>;
};

const EVENT = "fibril:browse-files";
/** Opens the window by itself, to look around. */
export function browseFiles(path?: string, changed = false) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { path, changed } }));
}
export function onBrowseFiles(run: (request: FilesRequest) => void): () => void {
  const listen = (event: Event) => run({ kind: "browse", ...(event as CustomEvent<{ path?: string; changed?: boolean }>).detail });
  window.addEventListener(EVENT, listen);
  return () => window.removeEventListener(EVENT, listen);
}

/** Menu commands that mean something else while the window is open. */
export type FilesCommand = "close" | "back" | "forward" | "search" | "newFolder" | "open";
let taker: ((command: FilesCommand) => void) | null = null;
export function takeCommands(next: (command: FilesCommand) => void): () => void {
  taker = next;
  return () => {
    if (taker === next) taker = null;
  };
}
/** The files window lies over the app. */
export const filesOpen = () => taker !== null;

const MEANS: Record<string, FilesCommand> = { close: "close", back: "back", forward: "forward", find: "search", find_in_project: "search", new_folder: "newFolder", open_project: "open" };
/** True when a command of the app went to the files window, or was held back by it. */
export function filesTook(name: string): boolean {
  if (!taker || name === "reload") return false;
  const command = MEANS[name];
  if (command) taker(command);
  return true;
}
