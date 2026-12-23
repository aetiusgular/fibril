type Entry = { dismiss: () => void; settled: boolean };

const open = new Set<Entry>();

/** An open menu that knows how to close itself. */
export function trackPopover(dismiss: () => void): () => void {
  const entry: Entry = { dismiss, settled: false };
  open.add(entry);
  // The press that opens a menu can also bring its pane to the front.
  const timer = setTimeout(() => (entry.settled = true));
  return () => {
    clearTimeout(timer);
    open.delete(entry);
  };
}

/**
 * Closes the menus of what is no longer in front. A press outside a menu does
 * that by itself; a key that brings up a page or another tab does not.
 */
export function closePopovers(): void {
  for (const entry of [...open]) if (entry.settled) entry.dismiss();
}
