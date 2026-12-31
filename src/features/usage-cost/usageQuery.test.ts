import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** The SQL of `list_usage`, run here because a Rust build is not part of these tests. */
it("counts a turn once in however many forks it is, and tells turns apart that only look alike", () => {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const sql = /fn list_usage[\s\S]*?conn\.prepare\(\s*"([\s\S]*?)",\s*\)/.exec(readFileSync("src-tauri/src/session_store.rs", "utf8"))![1];
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE sessions (id TEXT, cwd TEXT, harness TEXT, model TEXT, updated_at INTEGER, blocks_json TEXT)");
  const add = (id: string, model: string, ...starts: number[]) =>
    db.prepare("INSERT INTO sessions VALUES (?, '/a', 'claude', ?, 3000, ?)").run(id, model, JSON.stringify(starts.map((startedAt) => ({ role: "user", startedAt, turnMetrics: { inputTokens: 100 } }))));
  const starts = () => (db.prepare(sql).all(1_000) as { at: number }[]).map(({ at }) => at);
  add("source", "claude:opus", 2_000);
  add("fork", "claude:opus", 2_000, 2_500);
  add("fork of the fork", "claude:opus", 2_000, 2_500, 2_600);
  expect(starts()).toEqual([2_000, 2_500, 2_600]);
  add("other model", "claude:haiku", 2_000);
  expect(starts()).toEqual([2_000, 2_000, 2_500, 2_600]);
  db.exec("DELETE FROM sessions WHERE id IN ('source', 'other model')");
  expect(starts()).toEqual([2_000, 2_500, 2_600]);
});
