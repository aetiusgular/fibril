import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Block } from "../src/features/sessions/model/session";
import { HostStore } from "./store";
import { usageTurns } from "./usage";

let directory: string;
let store: HostStore;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "fibril-usage-test-")); store = new HostStore(join(directory, "host.db")); });
afterEach(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });

it("counts the turns of the chats here as this computer counts its own", () => {
  const project = store.addProject("/srv/kit", "kit");
  const metrics = (inputTokens: number, more = {}) => ({ inputTokens, outputTokens: 10, ...more });
  const chats: [string, string, string, number, Partial<Block>[]][] = [
    ["a", "claude", "claude:opus", 9_000, [
      { role: "user", startedAt: 2_000, turnMetrics: metrics(100, { cacheReadTokens: 50, cacheWriteTokens: 5 }) },
      { role: "assistant", startedAt: 2_100 },
      { role: "user", startedAt: 3_000, turnModel: { harness: "claude", id: "claude:haiku", name: "Haiku" }, turnMetrics: metrics(7) },
      { role: "user", startedAt: 3_100, turnMetrics: { inputTokens: 0 } },
      { role: "user", startedAt: 100, turnMetrics: metrics(9) },
    ] as never],
    ["fork", "claude", "claude:opus", 9_000, [{ role: "user", startedAt: 2_000, turnMetrics: metrics(100, { cacheReadTokens: 50, cacheWriteTokens: 5 }) }] as never],
    ["codex", "codex", "codex:gpt", 9_000, [{ role: "user", startedAt: 4_000, turnMetrics: metrics(100, { cacheReadTokens: 60 }) }, { role: "user", startedAt: 5_000, turnMetrics: metrics(10, { cacheReadTokens: 60 }) }] as never],
    ["old", "claude", "claude:opus", 500, [{ role: "user", startedAt: 2_500, turnMetrics: metrics(1) }] as never],
  ];
  const sql = /fn list_usage[\s\S]*?conn\.prepare\(\s*"([\s\S]*?)",\s*\)/.exec(readFileSync("src-tauri/src/session_store.rs", "utf8"))![1];
  const app = new DatabaseSync(":memory:");
  app.exec("CREATE TABLE sessions (id TEXT, cwd TEXT, harness TEXT, model TEXT, updated_at INTEGER, blocks_json TEXT)");
  for (const [id, harness, model, updatedAt, blocks] of chats) {
    app.prepare("INSERT INTO sessions VALUES (?, '/srv/kit', ?, ?, ?, ?)").run(id, harness, model, updatedAt, JSON.stringify(blocks));
    // A chat in a worktree belongs to its project.
    store.transaction(() => store.save({ projectId: project.id, revision: 1, status: "idle", updatedAt, session: { id, cwd: "/srv/kit-worktrees/x", harness, model, title: id, runtimeMode: "supervised", blocks: blocks.map((block, at) => ({ id: `${id}${at}`, text: "x", ...block })) } as never }, {}));
  }
  const theirs = app.prepare(sql).all(1_000).map((row) => { const [cwd, harness, model, at, tokens, input, output, cacheRead, cacheWrite] = Object.values(row); return { cwd, harness, model, at, tokens, input, output, cacheRead, cacheWrite }; });
  const ours = usageTurns(store, 1_000);
  expect(ours).toHaveLength(4);
  expect(ours).toEqual(theirs);
  expect(() => usageTurns(store, "x")).toThrow("Invalid time");
  expect(usageTurns(store, 10_000)).toEqual([]);
});
