import type { UsageTurn } from "../src/features/chat-shell/model/usage";
import type { HostStore } from "./store";

/** The turns of the chats here since a time. Counted as `list_usage` in `session_store.rs` counts them, from this program's own tables. */
export function usageTurns({ db }: HostStore, since: unknown): UsageTurn[] {
  if (typeof since !== "number" || !Number.isFinite(since)) throw new Error("Invalid time");
  return db
    .prepare(`SELECT MIN(cwd) AS cwd, harness, model, at, input + output + cache_write AS tokens, input, output, cache_read AS cacheRead, cache_write AS cacheWrite FROM (
      SELECT cwd, harness, model, at, output, cache_read, cache_write, CASE WHEN harness = 'codex' THEN MAX(input - cache_read, 0) ELSE input END AS input FROM (
        SELECT p.cwd AS cwd,
               COALESCE(json_extract(b.value, '$.turnModel.harness'), json_extract(s.snapshot, '$.session.harness')) AS harness,
               COALESCE(json_extract(b.value, '$.turnModel.id'), json_extract(s.snapshot, '$.session.model')) AS model,
               json_extract(b.value, '$.startedAt') AS at,
               CAST(COALESCE(json_extract(b.value, '$.turnMetrics.inputTokens'), 0) AS INTEGER) AS input,
               CAST(COALESCE(json_extract(b.value, '$.turnMetrics.outputTokens'), 0) AS INTEGER) AS output,
               CAST(COALESCE(json_extract(b.value, '$.turnMetrics.cacheReadTokens'), 0) AS INTEGER) AS cache_read,
               CAST(COALESCE(json_extract(b.value, '$.turnMetrics.cacheWriteTokens'), 0) AS INTEGER) AS cache_write
          FROM sessions s JOIN projects p ON p.id = s.project_id, json_each(s.snapshot, '$.session.blocks') b
         WHERE json_extract(s.snapshot, '$.updatedAt') >= ?1 AND json_extract(b.value, '$.turnMetrics') IS NOT NULL
      )) WHERE at >= ?1 AND input + output + cache_read + cache_write > 0
      GROUP BY at, harness, model, input, output, cache_read, cache_write ORDER BY at`)
    .all(since)
    .map((row) => ({ ...row }) as unknown as UsageTurn);
}
