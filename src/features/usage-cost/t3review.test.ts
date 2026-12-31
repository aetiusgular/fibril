import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { UsageTurn } from "../chat-shell/model/usage";
import { forkBlocks } from "../rewind/model/rewind";
import type { Session } from "../sessions/model/session";
import { costByModel } from "./usageCost";
import { parseRateTable } from "./usagePricing";

it("does not price a turn of many small requests as one huge one", () => {
  const prices = parseRateTable({ "some-model": {
    input_cost_per_token: 3e-6, output_cost_per_token: 15e-6, cache_read_input_token_cost: 3e-7, cache_creation_input_token_cost: 3.75e-6,
    input_cost_per_token_above_200k_tokens: 6e-6, output_cost_per_token_above_200k_tokens: 22.5e-6, cache_read_input_token_cost_above_200k_tokens: 6e-7, cache_creation_input_token_cost_above_200k_tokens: 7.5e-6,
  } });
  // Thirty requests of 50,000 tokens each, as the store adds them up.
  const turn: UsageTurn = { cwd: "/", harness: "claude", model: "claude:some-model", at: 1, tokens: 20_000, input: 10_000, output: 10_000, cacheRead: 1_490_000, cacheWrite: 0 };
  const [row] = costByModel([turn], prices, () => false);
  expect(row.usd).toBeCloseTo(0.03 + 0.15 + 0.447);
});

it("counts the turns that a fork copied once", async () => {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const rust = readFileSync("src-tauri/src/session_store.rs", "utf8");
  const sql = /fn list_usage[\s\S]*?conn\.prepare\(\s*"([\s\S]*?)",\s*\)/.exec(rust)![1];
  const blocks = [{ id: "u", role: "user", text: "Go", startedAt: 2_000, turnMetrics: { inputTokens: 100, outputTokens: 5 } }, { id: "a", role: "assistant", text: "Done" }];
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE sessions (cwd TEXT, harness TEXT, model TEXT, updated_at INTEGER, blocks_json TEXT)");
  const add = (list: unknown) => db.prepare("INSERT INTO sessions VALUES ('/a', 'claude', 'claude:opus', 3000, ?)").run(JSON.stringify(list));
  const spent = () => (db.prepare(sql).all(1_000) as Record<string, number>[]).reduce((sum, row) => sum + row["input"] + row["output"], 0);
  add(blocks);
  expect(spent()).toBe(105);
  add(forkBlocks({ blocks } as unknown as Session, 2));
  expect(spent()).toBe(105);
});
