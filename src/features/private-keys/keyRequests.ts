import { useSyncExternalStore } from "react";
import { pastedSecretNameProblem } from "./pastedSecret";

/** A key an agent asks for. The value itself is never kept here. */
export type KeyRequest = { id: string; chat: string; name: string; reason: string };
let all: readonly KeyRequest[] = [];
const listeners = new Set<() => void>();
const set = (next: readonly KeyRequest[]) => { all = next; for (const notify of listeners) notify(); };
export const keyRequests = () => all;
export const answered = (id: string) => set(all.filter((one) => one.id !== id));
export const useKeyRequests = (chat: string): readonly KeyRequest[] =>
  useSyncExternalStore((notify) => { listeners.add(notify); return () => listeners.delete(notify); }, keyRequests, keyRequests).filter((one) => one.chat === chat);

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
  if (!all.some((one) => one.chat === chat && one.name === name)) {
    if (all.filter((one) => one.chat === chat).length >= 5) return says("The person has five such cards open already. Wait for an answer.", true);
    set([...all, { id: crypto.randomUUID(), chat, name, reason }]);
  }
  return says(`The person sees a private card for ${name}. A message with the path of its file comes when they fill it in, or that they did not. Go on with what you can do without it, or end your turn. Do not ask in the chat.`);
}
