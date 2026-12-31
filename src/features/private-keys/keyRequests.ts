import { useSyncExternalStore } from "react";
import { type Answer, askIn, type KeyRequest } from "./keyAsk";
import { pastedSecretNameProblem } from "./pastedSecret";

export type { KeyRequest };
/** Kept over a restart: the agent was told that an answer comes. */
const KEPT = "fibril.keyRequests";
let raw: string | null | undefined;
let all: readonly KeyRequest[] = [];
const listeners = new Set<() => void>();
const set = (next: readonly KeyRequest[]) => {
  all = next;
  // Without storage the cards live as long as the window.
  try { localStorage.setItem(KEPT, JSON.stringify(next)); } catch { /* full or off */ }
  try { raw = localStorage.getItem(KEPT); } catch { /* off */ }
  for (const notify of listeners) notify();
};
export function keyRequests(): readonly KeyRequest[] {
  let next: string | null = null;
  try { next = localStorage.getItem(KEPT); } catch { return all; }
  if (next === raw) return all;
  raw = next;
  try {
    const kept: unknown = JSON.parse(next ?? "[]");
    all = (Array.isArray(kept) ? kept : []).flatMap((one: Partial<Record<keyof KeyRequest, unknown>> | null) =>
      typeof one?.id === "string" && typeof one.chat === "string" && typeof one.name === "string" && !pastedSecretNameProblem(one.name, []) && typeof one.reason === "string" ? [{ id: one.id, chat: one.chat, name: one.name, reason: one.reason }] : [],
    );
  } catch { all = []; }
  return all;
}
export const answered = (id: string) => set(keyRequests().filter((one) => one.id !== id));
export const useKeyRequests = (chat: string): readonly KeyRequest[] =>
  useSyncExternalStore((notify) => {
    listeners.add(notify);
    window.addEventListener("storage", notify);
    return () => { listeners.delete(notify); window.removeEventListener("storage", notify); };
  }, keyRequests, keyRequests).filter((one) => one.chat === chat);

/** What the agent's tool does: it shows the card and answers at once. */
export const askForKey = (chat: string, input: Record<string, unknown>): Answer => askIn(keyRequests(), set, chat, input);
