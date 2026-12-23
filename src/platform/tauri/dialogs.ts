import * as system from "@tauri-apps/plugin-dialog";
import type { ConfirmDialogOptions, MessageDialogOptions, MessageDialogResult, OpenDialogOptions, OpenDialogReturn, SaveDialogOptions } from "@tauri-apps/plugin-dialog";

/**
 * Choosing files, choosing where to save, and asking. The same functions as the
 * system's dialogs, answered by Fibril's own windows when they are there.
 * Without one (a window that has none, a test, or a person who prefers the
 * system's) the system answers as before.
 */
export type ChooserHints = {
  /** The folder becomes a project, so the window says whether it is a git repo. */
  forProject?: boolean;
  /** What the main button says, such as "Attach". */
  action?: string;
  /** Looks at the folders of a connected machine. Paths are that machine's own. */
  machine?: { id: string; environmentId: string; name: string };
};
export type OpenOptions = OpenDialogOptions & ChooserHints;
export type SaveOptions = SaveDialogOptions & { /** The picture being saved, to look at. */ picture?: string };
export type DialogHost = {
  /** `undefined` hands the request over to the system. */
  open?: (options: OpenOptions) => Promise<string | string[] | null> | undefined;
  save?: (options: SaveOptions) => Promise<string | null> | undefined;
};

let host: DialogHost | null = null;
export function setDialogHost(next: DialogHost): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

/** The system's own windows. */
export function systemOpen({ forProject: _project, action: _action, machine, ...options }: OpenOptions): Promise<string | string[] | null> {
  // The system sees only this computer.
  return machine ? Promise.resolve(null) : system.open(options);
}
export function systemSave({ picture: _picture, ...options }: SaveOptions): Promise<string | null> {
  return system.save(options);
}

export function open<T extends OpenOptions>(options: T): Promise<OpenDialogReturn<T>> {
  return (host?.open?.(options) ?? systemOpen(options)) as Promise<OpenDialogReturn<T>>;
}
export function save(options: SaveOptions = {}): Promise<string | null> {
  return host?.save?.(options) ?? systemSave(options);
}
export const ask = (message: string, options?: string | ConfirmDialogOptions): Promise<boolean> => system.ask(message, options);
export const message = (text: string, options?: string | MessageDialogOptions): Promise<MessageDialogResult> => system.message(text, options);
