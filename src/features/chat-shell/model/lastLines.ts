import { useEffect, useSyncExternalStore } from "react";
import type { Session } from "../../sessions/model/session";

/** The first line of each chat's last reply, for lists that say what came of it. */
const KEY = "fibril.lastLines";
const MAX = 400;
let lines: Record<string, string> | undefined;
const listeners = new Set<() => void>();
const seen = new WeakMap<object, string>();

export function firstSentence(text: string): string {
  const line = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .split("\n")
    .map((entry) => entry.replace(/^\s*(?:#{1,6}|[-*+>]|\d+[.)])\s+/, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim())
    .find((entry) => /[\p{L}\p{N}]/u.test(entry) && !/^\|/.test(entry));
  if (!line) return "";
  const sentence = /^.{12,}?[.!?](?=\s|$)/u.exec(line)?.[0] ?? line;
  return sentence.replace(/\.$/, "").slice(0, 160);
}
function load() {
  if (lines) return lines;
  try {
    lines = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>;
  } catch {
    lines = {};
  }
  return (lines ??= {});
}
export const lastLine = (id: string) => load()[id] ?? "";
export const useLastLineTick = () =>
  useSyncExternalStore((change) => { listeners.add(change); return () => void listeners.delete(change); }, load, load);

export function rememberLastLines(sessions: readonly Pick<Session, "id" | "busy" | "blocks">[]) {
  const next = { ...load() };
  let changed = false;
  for (const { id, busy, blocks } of sessions) {
    if (busy || !blocks.length) continue;
    let line = seen.get(blocks);
    if (line === undefined) {
      const last = [...blocks].reverse().find((block) => block.role === "assistant" && !!block.text?.trim());
      line = last?.text ? firstSentence(last.text) : "";
      seen.set(blocks, line);
    }
    if (!line || next[id] === line) continue;
    delete next[id];
    next[id] = line;
    changed = true;
  }
  if (!changed) return;
  lines = Object.fromEntries(Object.entries(next).slice(-MAX));
  try {
    localStorage.setItem(KEY, JSON.stringify(lines));
  } catch {
    /* kept for this window */
  }
  for (const notify of listeners) notify();
}
export const useRememberLastLines = (sessions: readonly Session[]) => useEffect(() => rememberLastLines(sessions), [sessions]);
