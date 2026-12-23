import type { Look } from "./looks";

export type FilesAction =
  | "accept" | "open" | "up" | "back" | "forward" | "path" | "search" | "hidden" | "newFolder" | "rename" | "trash"
  | "all" | "home" | "refresh" | "preview";

type Press = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

/**
 * What a key does in the list, by look. The command key and Control both count
 * as the main key everywhere, because a look may be used on another system's
 * keyboard. `browsing` is the window opened by itself, where Return renames on
 * a Mac, as in Finder. In a chooser it presses the main button.
 */
export function keyAction(look: Look, browsing: boolean, press: Press): FilesAction | null {
  const main = press.metaKey || press.ctrlKey;
  const { altKey: alt, shiftKey: shift } = press;
  const key = press.key.length === 1 ? press.key.toLowerCase() : press.key;
  if (main && !alt) {
    if (shift && key === "n") return "newFolder";
    if (!shift && key === "f") return "search";
    if (!shift && key === "a") return "all";
    if (look === "mac") {
      if (shift && key === "g") return "path";
      if (shift && key === "h") return "home";
      if (shift && (key === "." || key === ">" || press.code === "Period")) return "hidden";
      if (!shift && key === "[") return "back";
      if (!shift && key === "]") return "forward";
      if (!shift && key === "ArrowUp") return "up";
      if (!shift && (key === "ArrowDown" || key === "o")) return "open";
      if (!shift && (key === "Backspace" || key === "Delete")) return browsing ? "trash" : null;
      return null;
    }
    if (!shift && key === "l") return "path";
    if (look === "windows") {
      if (!shift && key === "e") return "search";
      if (!shift && key === "d") return browsing ? "trash" : null;
      return null;
    }
    if (!shift && key === "h") return "hidden";
    if (!shift && key === "o") return "open";
    if (!shift && key === "r") return "refresh";
    return null;
  }
  if (main) return null;
  if (alt) {
    if (look === "mac" || shift) return null;
    if (key === "ArrowUp") return "up";
    if (key === "ArrowLeft") return "back";
    if (key === "ArrowRight") return "forward";
    if (look === "windows" && key === "d") return "path";
    if (look === "ubuntu" && key === "ArrowDown") return "open";
    if (look === "ubuntu" && key === "Home") return "home";
    return null;
  }
  if (key === "Enter" && !shift) return look === "mac" && browsing ? "rename" : "accept";
  if (key === " " && !shift) return "preview";
  // A path starts with these, so typing one types a path.
  if (key === "/" || key === "~") return "path";
  if (look === "mac") return null;
  if (key === "F2") return "rename";
  if (key === "F5") return "refresh";
  if (key === "Delete") return browsing && !shift ? "trash" : null;
  if (look === "windows") {
    if (key === "Backspace") return browsing ? "back" : "up";
    if (key === "F3") return "search";
    if (key === "F4") return "path";
  }
  return null;
}

/** The keys as a look writes them, for menus and hints. */
export const KEY_HINTS: Record<Look, Partial<Record<FilesAction, string>>> = {
  mac: { newFolder: "⇧⌘N", rename: "Return", trash: "⌘⌫", path: "⇧⌘G", hidden: "⇧⌘.", up: "⌘↑", open: "⌘O" },
  windows: { newFolder: "Ctrl+Shift+N", rename: "F2", trash: "Del", path: "Ctrl+L", up: "Alt+Up", open: "Enter" },
  ubuntu: { newFolder: "Ctrl+Shift+N", rename: "F2", trash: "Del", path: "Ctrl+L", hidden: "Ctrl+H", up: "Alt+Up", open: "Enter" },
};
