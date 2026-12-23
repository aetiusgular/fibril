/** What keeps the keys it gets: fields, buttons, menus, dialogs, a terminal, a page. */
const OWNS_KEYS =
  "input,textarea,select,button,a,summary,[contenteditable=true],[role=dialog],[role=menu],[role=listbox],[role=separator],[data-popover-side],[data-page-space],.fibril-terminal,iframe";

/** A letter typed while the cursor is nowhere, such as after a click on empty space. */
export function typedNowhere(event: KeyboardEvent): boolean {
  if (event.key.length !== 1 || event.key === " " || event.ctrlKey || event.metaKey || event.altKey) return false;
  const at = document.activeElement;
  if (at && at !== document.body && at.closest(OWNS_KEYS)) return false;
  return !document.querySelector("[role=dialog],[role=menu]");
}

/** Puts the cursor in this tab's chat box, or the one on the page over it. The letter follows by itself. */
export function focusChatBox(tabId: string) {
  const boxes = document.querySelectorAll<HTMLTextAreaElement>("[data-composer] textarea");
  const seen = [...boxes].filter((box) => box.offsetParent !== null && !box.disabled);
  const box = seen.find((entry) => entry.closest<HTMLElement>("[data-workspace-tab]")?.dataset.workspaceTab === tabId) ?? seen.find((entry) => !entry.closest("[data-workspace-tab]"));
  box?.focus({ preventScroll: true });
}
