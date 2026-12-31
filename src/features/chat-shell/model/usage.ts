import { invoke } from "@tauri-apps/api/core";
import { findModel } from "../../sessions/model/models";
import type { HarnessId } from "../../sessions/model/session";
import { isYours, modelPlace } from "./modelPlace";

/** One finished turn, as the session store reads it back. */
export type UsageTurn = { cwd: string; harness: HarnessId; model: string; at: number; tokens: number; input: number; output: number; cacheRead: number; cacheWrite: number };
export type UsageSplit = { local: number; hosted: number };
export type UsageDay = UsageSplit & { day: number; label: string };

export const loadUsage = (since: number) => invoke<UsageTurn[]>("usage_turns", { since });

export function startOfDay(at: number, back = 0): number {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  // By calendar day, so a clock change does not shift a bar.
  day.setDate(day.getDate() - back);
  return day.getTime();
}

/** A turn's side of the split. A model that is gone from the list counts as hosted only if its harness is. */
export const turnIsLocal = (turn: UsageTurn) => isYours(modelPlace(findModel(turn.model) ?? { harness: turn.harness }));

export function usageByDay(turns: readonly UsageTurn[], now: number, days = 7, local = turnIsLocal): UsageDay[] {
  const out: UsageDay[] = Array.from({ length: days }, (_, index) => {
    const day = startOfDay(now, days - 1 - index);
    return { day, label: new Date(day).toLocaleDateString([], days > 7 ? { month: "short", day: "numeric" } : { weekday: "short" }), local: 0, hosted: 0 };
  });
  const byDay = new Map(out.map((entry) => [entry.day, entry]));
  for (const turn of turns) {
    const day = byDay.get(startOfDay(turn.at));
    if (day) day[local(turn) ? "local" : "hosted"] += turn.tokens;
  }
  return out;
}

export function usageBy<K extends string>(turns: readonly UsageTurn[], key: (turn: UsageTurn) => K, local = turnIsLocal): (UsageSplit & { key: K })[] {
  const found = new Map<K, UsageSplit & { key: K }>();
  for (const turn of turns) {
    const id = key(turn);
    const row = found.get(id) ?? { key: id, local: 0, hosted: 0 };
    row[local(turn) ? "local" : "hosted"] += turn.tokens;
    found.set(id, row);
  }
  return [...found.values()].sort((a, b) => b.local + b.hosted - a.local - a.hosted);
}

export function shortCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 999_500) return `${n < 9950 ? (n / 1000).toFixed(1).replace(/\.0$/, "") : Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** When a limit starts over. A weekday alone only names a day in the coming week. */
export function resetLabel(at: number, now: number, long = false): string {
  const date = new Date(at);
  if (at - now < 86_400_000) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (at - now < 6 * 86_400_000) return date.toLocaleString([], long ? { weekday: "long", hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric" });
  return date.toLocaleDateString([], { month: long ? "long" : "short", day: "numeric" });
}
