import type { MarkdownViewMode } from "../../sessions/ui/MarkdownModeToggle";

const KEY = "fibril.fileViewMode";

// Holds a choice only while storage failed to keep it, so later files in this
// window still open in that view when localStorage is unavailable.
let unsaved: MarkdownViewMode | null = null;

/** The view a previewable file opens in until that file gets its own choice. */
export function loadFileViewMode(): MarkdownViewMode {
  if (unsaved) return unsaved;
  try {
    return localStorage.getItem(KEY) === "source" ? "source" : "preview";
  } catch {
    return "preview";
  }
}

export function saveFileViewMode(mode: MarkdownViewMode): void {
  try {
    localStorage.setItem(KEY, mode);
    unsaved = null;
  } catch {
    unsaved = mode;
  }
}

const RICH_KEY = "fibril.markdownView";
let unsavedRich: MarkdownViewMode | null = null;
/** How a Markdown file opens: as a page to write on, unless another view was picked last. */
export function loadRichMode(): MarkdownViewMode {
  if (unsavedRich) return unsavedRich;
  try {
    const kept = localStorage.getItem(RICH_KEY);
    return kept === "source" || kept === "preview" ? kept : "rich";
  } catch {
    return "rich";
  }
}
export function saveRichMode(mode: MarkdownViewMode): void {
  try {
    localStorage.setItem(RICH_KEY, mode);
    unsavedRich = null;
  } catch {
    unsavedRich = mode;
  }
}
