import { useSyncExternalStore } from "react";
import { IS_MAC, IS_WIN } from "../../../platform/tauri/platform";

/**
 * Whose habits the files window follows: Finder, File Explorer, or Files on
 * Ubuntu. A look decides words, places, columns, order, corners and keys. It
 * never brings a color: those are the theme's. Research note CT has the
 * sources.
 */
export type Look = "mac" | "windows" | "ubuntu";
export type LookChoice = "system" | Look;
export type SortBy = "name" | "date" | "size" | "kind";

export const LOOK_NAMES: Record<Look, string> = { mac: "Mac", windows: "Windows", ubuntu: "Ubuntu" };
export const systemLook = (): Look => (IS_WIN ? "windows" : IS_MAC ? "mac" : "ubuntu");

type Column = { by: SortBy; name: string; width: number; end?: true };
export type LookWords = {
  newFolder: string; newFile: string; rename: string; trash: string; copyPath: string; pin: string; unpin: string;
  addToChat: string; openAsProject: string;
  /** The main button when a folder is chosen. */
  chooseFolder: string; open: string; save: string; replace: string;
  /** What the name field is called when saving. */
  saveAs: string;
  places: string | null; pinned: string | null; disks: string | null;
  home: string | null; recent: string; computer: string; search: (folder: string) => string;
};
export type LookSpec = {
  words: LookWords;
  columns: Column[];
  row: number;
  foldersFirst: boolean;
  /** The main button comes before Cancel. */
  mainFirst: boolean;
  /** Folders say how many things they hold. */
  counts: boolean;
};

export const LOOKS: Record<Look, LookSpec> = {
  mac: {
    words: {
      newFolder: "New Folder", newFile: "New File", rename: "Rename", trash: "Move to Trash", copyPath: "Copy as Pathname",
      pin: "Add to Sidebar", unpin: "Remove from Sidebar", addToChat: "Add to Chat", openAsProject: "Open as Project",
      chooseFolder: "Open", open: "Open", save: "Save", replace: "Replace", saveAs: "Save as:",
      places: "Favorites", pinned: null, disks: "Locations", home: null, recent: "Recents", computer: "Locations", search: () => "Search",
    },
    columns: [
      { by: "date", name: "Date Modified", width: 176 },
      { by: "size", name: "Size", width: 66, end: true },
      { by: "kind", name: "Kind", width: 104 },
    ],
    row: 26, foldersFirst: false, mainFirst: false, counts: false,
  },
  windows: {
    words: {
      newFolder: "New folder", newFile: "New file", rename: "Rename", trash: "Delete", copyPath: "Copy as path",
      pin: "Pin to Quick access", unpin: "Unpin from Quick access", addToChat: "Add to chat", openAsProject: "Open as project",
      chooseFolder: "Select Folder", open: "Open", save: "Save", replace: "Replace", saveAs: "File name:",
      places: null, pinned: null, disks: null, home: "Home", recent: "Recent", computer: "This PC", search: (folder) => `Search ${folder}`,
    },
    columns: [
      { by: "date", name: "Date modified", width: 150 },
      { by: "kind", name: "Type", width: 104 },
      { by: "size", name: "Size", width: 76, end: true },
    ],
    row: 30, foldersFirst: true, mainFirst: true, counts: false,
  },
  ubuntu: {
    words: {
      newFolder: "New Folder", newFile: "New File", rename: "Rename", trash: "Move to Trash", copyPath: "Copy Location",
      pin: "Add to Bookmarks", unpin: "Remove from Bookmarks", addToChat: "Add to Chat", openAsProject: "Open as Project",
      chooseFolder: "Select", open: "Open", save: "Save", replace: "Replace", saveAs: "Name",
      places: null, pinned: null, disks: null, home: "Home", recent: "Recent", computer: "Computer", search: () => "Search",
    },
    columns: [
      { by: "size", name: "Size", width: 88 },
      { by: "date", name: "Modified", width: 92 },
    ],
    row: 38, foldersFirst: true, mainFirst: false, counts: true,
  },
};

/** The bin has the system's own name, whatever the look: that is where things go. */
export const BIN = IS_WIN ? "the Recycle Bin" : "the Trash";
/** The same for the system's file manager, which "Show in" really opens. */
export const FILE_MANAGER = IS_WIN ? "File Explorer" : IS_MAC ? "Finder" : "Files";

const LOOK_KEY = "fibril.filesLook";
const SYSTEM_KEY = "fibril.filesSystemChooser";
const HIDDEN_KEY = "fibril.filesHidden";
const CHANGED = "fibril-files-look";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* kept until the window closes */
  }
  window.dispatchEvent(new Event(CHANGED));
}
function subscribe(listener: () => void) {
  window.addEventListener(CHANGED, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener("storage", listener);
  };
}

export function loadLookChoice(): LookChoice {
  const saved = read(LOOK_KEY);
  return saved === "mac" || saved === "windows" || saved === "ubuntu" ? saved : "system";
}
export const saveLookChoice = (choice: LookChoice) => write(LOOK_KEY, choice === "system" ? null : choice);
/** Ask the system for its own chooser every time, as before. */
export const loadSystemChooser = () => read(SYSTEM_KEY) === "1";
export const saveSystemChooser = (on: boolean) => write(SYSTEM_KEY, on ? "1" : null);
export const loadHidden = () => read(HIDDEN_KEY) === "1";
export const saveHidden = (on: boolean) => write(HIDDEN_KEY, on ? "1" : null);

export const useLookChoice = () => useSyncExternalStore(subscribe, loadLookChoice, loadLookChoice);
export const useSystemChooser = () => useSyncExternalStore(subscribe, loadSystemChooser, loadSystemChooser);
export const useHidden = () => useSyncExternalStore(subscribe, loadHidden, loadHidden);
export function useLook(): Look {
  const choice = useLookChoice();
  return choice === "system" ? systemLook() : choice;
}
