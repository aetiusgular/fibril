import { invoke } from "@tauri-apps/api/core";
import type { UsageTurn } from "../chat-shell/model/usage";
import { findModel } from "../sessions/model/models";
import { lookupRate, parseRateTable, priceUsageWithCacheSavings, type RateTable } from "./usagePricing";

export const loadPrices = async (): Promise<RateTable> => parseRateTable(JSON.parse(await invoke<string>("model_prices")));

/** The full name of a Claude model that goes by a short one ("haiku" shown as "Haiku 5.5"). Null without a version: a price is never guessed. */
export function claudeName(model: string, name: string): string | null {
  if (!model.startsWith("claude:")) return null;
  for (const text of [model.slice("claude:".length), name]) {
    const found = /^([a-z]+)[ -](\d+)(?:[.-](\d+))?(?![\d.])/i.exec(text.trim());
    if (found) return ["claude", found[1].toLowerCase(), found[2], found[3]].filter(Boolean).join("-");
  }
  return null;
}

/** The names a price list may have for a model, the most exact first. */
export function priceNames(model: string, name = ""): string[] {
  const known = findModel(model);
  const native = known?.nativeId ?? model.replace(/^[a-z-]+:/, "");
  const bare = native.slice(native.lastIndexOf("/") + 1);
  return [...new Set([native, bare, bare.replace(/-\d{8}$/, ""), claudeName(model, known?.name ?? name) ?? ""])].filter(Boolean);
}

export type ModelCost = { model: string; name: string; harness: string; tokens: number; read: number; local: boolean; usd: number | null };

/** What the turns would have cost at API prices, by model. A model of your own costs nothing, and one without a price says so. */
export function costByModel(turns: readonly (UsageTurn & { /** Of a model that only its machine knows. */ name?: string })[], prices: RateTable | null, local: (turn: UsageTurn) => boolean): ModelCost[] {
  const rows = new Map<string, ModelCost>();
  const names = new Map<string, string | null>();
  for (const turn of turns) {
    const key = `${turn.harness}\n${turn.model}`;
    const mine = local(turn);
    const row = rows.get(key) ?? { model: turn.model, name: findModel(turn.model)?.name ?? turn.name ?? turn.model, harness: turn.harness, tokens: 0, read: 0, local: mine, usd: prices ? 0 : null };
    row.tokens += turn.tokens;
    row.read += turn.cacheRead;
    if (prices && !mine) {
      let name = names.get(turn.model);
      if (name === undefined) names.set(turn.model, (name = priceNames(turn.model, turn.name).find((one) => lookupRate(prices, one)) ?? null));
      // The size of each request is not known, only their sum: `Infinity` keeps to the base price.
      const cost = name && priceUsageWithCacheSavings(prices, { model: name, speed: "standard", modelCalls: Infinity, reportedCostUsd: null, totals: { uncachedInputTokens: turn.input, cachedInputTokens: turn.cacheRead, cacheCreationTokens: turn.cacheWrite, outputTokens: turn.output, reasoningTokens: 0 } });
      row.usd = cost && cost.costSource !== "unpriced" && row.usd !== null ? row.usd + cost.costUsd : null;
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0) || b.tokens - a.tokens);
}

export const dollars = (usd: number): string => (usd > 0 && usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`);
