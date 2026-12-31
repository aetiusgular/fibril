import { expect, it } from "vitest";
import type { UsageTurn } from "../chat-shell/model/usage";
import { claudeName, costByModel, dollars, priceNames } from "./usageCost";
import { parseRateTable } from "./usagePricing";

const turn = (model: string, more: Partial<UsageTurn> = {}): UsageTurn => ({ cwd: "/", harness: "claude", model, at: 1, tokens: 3_000_000, input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 1_000_000, ...more });
const prices = parseRateTable({ "anthropic/some-model": { input_cost_per_token: 1e-6, output_cost_per_token: 5e-6, cache_read_input_token_cost: 1e-7, cache_creation_input_token_cost: 2e-6 } });
const local = (one: UsageTurn) => one.harness === "pi";

it("prices each kind of token by itself, and adds up a model's turns", () => {
  const [row] = costByModel([turn("claude:some-model"), turn("claude:some-model")], prices, local);
  expect(row).toMatchObject({ tokens: 6_000_000, read: 2_000_000, local: false });
  expect(row.usd).toBeCloseTo(2 * (1 + 5 + 0.1 + 2));
});

it("says when there is no price, and counts nothing for your own models", () => {
  const rows = costByModel([turn("claude:unknown"), turn("pi:rig/some-model", { harness: "pi" })], prices, local);
  expect(rows.find((row) => row.model === "claude:unknown")!.usd).toBeNull();
  expect(rows.find((row) => row.local)!.usd).toBe(0);
  expect(costByModel([turn("claude:some-model")], null, local)[0].usd).toBeNull();
});

it("finds a model under its plain name too", () => {
  expect(priceNames("pi:openrouter/some/model-20260101")).toEqual(["openrouter/some/model-20260101", "model-20260101", "model"]);
  expect([dollars(0), dollars(0.001), dollars(12.345)]).toEqual(["$0.00", "under $0.01", "$12.35"]);
});

it("finds a Claude model that goes by a short name", () => {
  expect(priceNames("claude:haiku-5.5")).toContain("claude-haiku-5-5");
  expect(claudeName("claude:haiku", "Haiku 5.5")).toBe("claude-haiku-5-5");
  expect(claudeName("claude:opus[1m]", "Opus 5.6 (1M context)")).toBe("claude-opus-5-6");
  // Without a version nothing is guessed, and no other agent's model becomes Claude's.
  expect(claudeName("claude:haiku", "Haiku")).toBeNull();
  expect(claudeName("claude:default", "Default (recommended)")).toBeNull();
  expect(claudeName("pi:haiku-5.5", "Haiku 5.5")).toBeNull();
});
