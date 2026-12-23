/**
 * Keys for a window that lies over the whole app. Many parts of the app listen
 * on the browser window itself and would act behind it. While one is open its
 * keys stop here, before any of those, and are handed to its own parts: from
 * the one with the focus outwards, the way events bubble. What a key does by
 * itself, such as typing a letter, is left alone.
 */
type Handler = (event: KeyboardEvent) => void;
const parts = new WeakMap<Element, Handler>();
let owner: HTMLElement | null = null;

/** Zoom acts on the app as a whole, so it still does. */
const isZoom = (event: KeyboardEvent) => (event.metaKey || event.ctrlKey) && !event.altKey && /^[-=+_0]$/.test(event.key);

function gate(event: KeyboardEvent) {
  if (!owner?.isConnected || isZoom(event)) return;
  const target = event.target instanceof Element ? event.target : document.body;
  // A menu opened from the window takes its own keys.
  if (target.closest('[role="menu"]')) return;
  event.stopImmediatePropagation();
  // The Enter that ends a word typed with an input method. WebKit sends it late, as 229.
  if (event.isComposing || event.keyCode === 229) return;
  for (let at: Element | null = owner.contains(target) ? target : owner; at; at = at.parentElement) {
    parts.get(at)?.(event);
    if (event.defaultPrevented || at === owner) return;
  }
}
// As the app loads, so it comes before every listener added while it runs.
if (typeof window !== "undefined") window.addEventListener("keydown", gate, true);

/** What one part of the window does with a key. It takes the key with `preventDefault`. */
export function keysFor(element: Element | null, handler: Handler) {
  if (element) parts.set(element, handler);
}
export function claimKeys(element: HTMLElement): () => void {
  owner = element;
  return () => {
    if (owner === element) owner = null;
  };
}
