import { useSyncExternalStore } from "react";
import type { PrRef } from "../pr-bar/model/prBar";
import type { PrSeen, PrWatch } from "./prNews";

export { MOST_TOLD, newsOf, newsText, type PrNews, type PrSeen, type PrWatch } from "./prNews";

const KEY = "fibril.prWatch";
const MOST = 20;
const sameAs = (a: PrRef & { chat?: string }) => (b: PrWatch) => a.repo.toLowerCase() === b.repo.toLowerCase() && a.number === b.number;

const listeners = new Set<() => void>();
let raw: string | null | undefined;
let list: readonly PrWatch[] = [];
export function prWatches(): readonly PrWatch[] {
  let next: string | null = null;
  try { next = localStorage.getItem(KEY); } catch { return list; }
  if (next === raw) return list;
  raw = next;
  try {
    const all: unknown = JSON.parse(next ?? "[]");
    list = (Array.isArray(all) ? all : []).filter((one): one is PrWatch => /^[\w.-]+\/[\w.-]+$/.test(one?.repo) && Number.isSafeInteger(one.number) && one.number > 0 && typeof one.chat === "string" && typeof one.cwd === "string" && Number.isInteger(one.told));
  } catch { list = []; }
  return list;
}
function save(next: readonly PrWatch[]) {
  try { localStorage.setItem(KEY, JSON.stringify(next.slice(-MOST))); } catch { /* not kept */ }
  for (const notify of listeners) notify();
}
export const watchPr = (ref: PrRef, chat: string, cwd: string) => save([...prWatches().filter((one) => !sameAs(ref)(one)), { ...ref, chat, cwd, told: 0, since: Date.now() }]);
export const unwatchPr = (ref: PrRef) => save(prWatches().filter((one) => !sameAs(ref)(one)));
export const keepSeen = (ref: PrRef, seen: PrSeen, told: boolean) => save(prWatches().map((one) => (sameAs(ref)(one) ? { ...one, seen, told: one.told + (told ? 1 : 0) } : one)));
export const usePrWatch = (ref: PrRef | null): PrWatch | null => {
  const all = useSyncExternalStore((notify) => { listeners.add(notify); window.addEventListener("storage", notify); return () => { listeners.delete(notify); window.removeEventListener("storage", notify); }; }, prWatches, prWatches);
  return (ref && all.find(sameAs(ref))) || null;
};
