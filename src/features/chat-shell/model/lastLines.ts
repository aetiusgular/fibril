import { useEffect, useSyncExternalStore } from "react";
import { machineChat } from "../../connections/model/machineChats";
import type { Session } from "../../sessions/model/session";
import { firstSentence } from "./firstSentence";

/** The first line of each chat's last reply, for lists that say what came of it. */
const KEY = "fibril.lastLines";
const MAX = 400;
let lines: Record<string, string> | undefined;
const listeners = new Set<() => void>();
const seen = new WeakMap<object, string>();

function load() {
  if (lines) return lines;
  try {
    lines = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>;
  } catch {
    lines = {};
  }
  return (lines ??= {});
}
/** A chat on another machine is not among them: that machine tells its last line with the rest. */
export const lastLine = (id: string) => load()[id] || machineChat(id)?.lastLine || "";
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
