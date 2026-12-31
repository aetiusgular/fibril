import { useSyncExternalStore } from "react";
import { pastedSecretNameProblem } from "./pastedSecret";

/** A key an agent asks for. The value itself is never kept here. */
export type KeyRequest = { id: string; chat: string; name: string; reason: string };
/** Kept over a restart: the agent was told that an answer comes. */
const KEPT = "fibril.keyRequests";
const MOST = 100;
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

type Answer = { content: { type: "text"; text: string }[]; isError?: boolean };
const says = (text: string, isError = false): Answer => ({ content: [{ type: "text", text }], ...(isError ? { isError } : {}) });
// eslint-disable-next-line no-control-regex
const plain = (text: unknown, most: number) => (typeof text === "string" ? text : "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069]+/g, " ").trim().slice(0, most);

/** What the agent's tool does: it shows the card and answers at once. */
export function askForKey(chat: string, input: Record<string, unknown>): Answer {
  const name = plain(input.name, 65);
  const reason = plain(input.reason, 300);
  if (pastedSecretNameProblem(name, [])) return says("The name has to be one for an environment variable, such as STRIPE_SECRET_KEY.", true);
  if (!reason) return says("Say in one sentence what you need it for.", true);
  const open = keyRequests();
  if (!open.some((one) => one.chat === chat && one.name === name)) {
    if (open.filter((one) => one.chat === chat).length >= 5) return says("The person has five such cards open already. Wait for an answer.", true);
    // The oldest go first: those of chats that were deleted.
    set([...open, { id: crypto.randomUUID(), chat, name, reason }].slice(-MOST));
  }
  return says(`The person sees a private card for ${name}. A message with the path of its file comes when they fill it in, or that they did not. The card stays when the app restarts. Go on with what you can do without it, or end your turn. Do not ask in the chat.`);
}
