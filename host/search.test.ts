import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Block } from "../src/features/sessions/model/session";
import { searchChats } from "./search";
import { HostStore } from "./store";

let directory: string;
let store: HostStore;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "fibril-search-test-"));
  store = new HostStore(join(directory, "host.db"));
});
afterEach(() => {
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

let project: string;
function chat(id: string, title: string, blocks: Array<Partial<Block> & { role: Block["role"]; text: string }>, more: { updatedAt?: number; archived?: boolean } = {}) {
  project ??= store.addProject("/home/me/kit", "kit").id;
  store.save({
    projectId: store.addProject("/home/me/kit", "kit").id, revision: 1, status: "idle", updatedAt: more.updatedAt ?? 1, archived: more.archived,
    session: { id, cwd: "/home/me/kit", harness: "pi", model: "pi:q", modelSettings: {}, runtimeMode: "supervised", title, blocks: blocks.map((block, i) => ({ id: `${id}-${i}`, ...block })) },
  } as never, { type: "test" });
}

it("finds a text in titles, messages and steps, the newest chat first", async () => {
  chat("old", "Fix the clamp", [{ role: "user", text: "Look at CLAMP please" }, { role: "assistant", text: "Fine." }], { updatedAt: 10 });
  chat("new", "Something else", [
    { role: "user", text: "Go" },
    { role: "tool", text: "", tool: { kind: "read", title: "Read src/clamp.py" } as never },
    { role: "assistant", text: `${"word ".repeat(40)}the clamp function takes three values${" word".repeat(40)}` },
  ], { updatedAt: 20 });
  chat("none", "Unrelated", [{ role: "user", text: "Hello" }], { updatedAt: 30 });
  const { hits, truncated } = await searchChats(store, " Clamp ");
  expect(truncated).toBe(false);
  expect(hits.map(({ kind, sessionId, blockId }) => [kind, sessionId, blockId])).toEqual([
    ["message", "new", "new-1"], ["message", "new", "new-2"], ["conversation", "old", undefined], ["message", "old", "old-0"],
  ]);
  expect(hits[1]).toMatchObject({ role: "assistant", title: "Something else", harness: "pi", updatedAt: 20 });
  expect(hits[1].preview).toMatch(/^….*the clamp function takes three values.*…$/);
  expect(hits[1].preview.length).toBeLessThan(120);
});

it("finds what the stored text spells in another way", async () => {
  chat("a", "A", [{ role: "user", text: 'Say "hi"\nthen Größe\\n' }]);
  for (const query of ['"hi"', "GRÖSSE".toLowerCase().replace("ss", "ß"), "größe\\n", '"hi"\nthen'])
    expect((await searchChats(store, query)).hits.map((hit) => hit.blockId), query).toEqual(["a-0"]);
  // Names of the stored fields are no text of a chat.
  for (const query of ["runtimeMode", "blockRevisions", "updatedAt", "", "  "]) expect((await searchChats(store, query)).hits, query).toEqual([]);
});

it("marks chats in the archive, and stops at a number of hits", async () => {
  chat("kept", "Kept", [{ role: "user", text: "needle" }], { archived: true });
  expect((await searchChats(store, "needle")).hits[0]).toMatchObject({ sessionId: "kept", archived: true });
  for (let i = 0; i < 30; i++) chat(`c${i}`, "Many", Array.from({ length: 20 }, () => ({ role: "user" as const, text: "needle" })), { updatedAt: 100 + i });
  const { hits, truncated } = await searchChats(store, "needle");
  expect(truncated).toBe(true);
  expect(hits.length).toBeLessThanOrEqual(80);
  // One long chat does not crowd out the others.
  expect(hits.filter((hit) => hit.sessionId === "c29")).toHaveLength(5);
  expect(new Set(hits.map((hit) => hit.sessionId)).size).toBeGreaterThan(10);
});
