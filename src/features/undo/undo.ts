import { useSyncExternalStore } from "react";

/** One thing that was just done and can be taken back for a few seconds. */
export type Offer = { id: number; text: string; undo: () => unknown };
export const UNDO_MS = 6_000;
let offer: Offer | null = null;
let count = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const set = (next: Offer | null) => { offer = next; for (const notify of listeners) notify(); };

export function offerUndo(text: string, undo: () => unknown) {
  count += 1;
  set({ id: count, text, undo });
  holdOffer(false);
}
/** The time stands still while the pointer or the keyboard is on it. */
export function holdOffer(held: boolean) {
  clearTimeout(timer);
  if (!held && offer) timer = setTimeout(() => set(null), UNDO_MS);
}
export function takeBack() {
  const now = offer;
  clearTimeout(timer);
  set(null);
  void now?.undo();
}
export const currentOffer = () => offer;
export const useOffer = () => useSyncExternalStore((notify) => { listeners.add(notify); return () => listeners.delete(notify); }, currentOffer, currentOffer);
