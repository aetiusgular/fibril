import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { HostEngine } from "./engine";
import { HostKeys } from "./private-keys";
import { HostStore } from "./store";

const DAY = 24 * 3_600_000;
let directory: string;
let store: HostStore;
let keys: HostKeys;
let chat: string;
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "fibril-keys-test-"));
  store = new HostStore(join(directory, "host.db"));
  const engine = new HostEngine(store, { pi: { bind: () => undefined } as never });
  const { id } = await engine.openProject(directory);
  chat = engine.command({ type: "create", commandId: "make", projectId: id, harness: "pi", model: "pi:q", runtimeMode: "supervised" }).sessionId;
  keys = new HostKeys(store);
});
afterEach(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });

it("keeps a key in a file that only its user can open, and nowhere else", () => {
  const path = keys.save("  sk-secret-value\n");
  expect(readFileSync(path, "utf8")).toBe("sk-secret-value");
  expect(path).toMatch(/private-keys[\\/][0-9a-f]{32}$/);
  if (process.platform !== "win32") {
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(directory, "private-keys")).mode & 0o777).toBe(0o700);
  }
  for (const table of ["metadata", "sessions", "receipts", "events"])
    expect(JSON.stringify(store.db.prepare(`SELECT * FROM ${table}`).all())).not.toContain("sk-secret-value");
});

it("closes a folder that others could open, and takes only what can be a key", () => {
  keys.save("a");
  if (process.platform !== "win32") {
    chmodSync(join(directory, "private-keys"), 0o755);
    keys.save("b");
    expect(statSync(join(directory, "private-keys")).mode & 0o777).toBe(0o700);
  }
  for (const empty of ["", " \n", undefined, 3]) expect(() => keys.save(empty)).toThrow("There is nothing to save.");
  expect(() => keys.save("x".repeat(64 * 1024 + 1))).toThrow("This is too long for a key.");
  expect(() => keys.save("é".repeat(40 * 1024))).toThrow("This is too long for a key.");
  expect(() => keys.save("a\0b")).toThrow("This is too long for a key.");
});

it("drops a key after a day, and one from a clock that was wrong, and nothing else", () => {
  const [old, young, ahead] = ["a", "b", "c"].map((value) => keys.save(value));
  const own = join(directory, "private-keys", "notes.txt");
  writeFileSync(own, "mine");
  const now = Date.now();
  for (const [path, at] of [[old, now - DAY], [young, now - DAY + 60_000], [ahead, now + 60_000], [own, 0]] as const) utimesSync(path, at / 1000, at / 1000);
  keys.dropOld(now);
  expect(readdirSync(join(directory, "private-keys")).map((name) => join(directory, "private-keys", name)).sort()).toEqual([young, own].sort());
  rmSync(join(directory, "private-keys"), { recursive: true });
  expect(() => keys.dropOld()).not.toThrow();
});

it("asks for a key once, says what is wrong, and remembers it over a restart", () => {
  expect(keys.ask(chat, { name: "not a name", reason: "x" })).toMatchObject({ isError: true });
  expect(keys.ask(chat, { name: "STRIPE_SECRET_KEY" })).toMatchObject({ isError: true });
  expect(keys.ask(chat, { name: "STRIPE_SECRET_KEY", reason: "To pay\nout" }).isError).toBeUndefined();
  keys.ask(chat, { name: "STRIPE_SECRET_KEY", reason: "Again" });
  expect(new HostKeys(store).list(chat)).toEqual([{ id: expect.any(String), chat, name: "STRIPE_SECRET_KEY", reason: "To pay out" }]);
  for (const name of ["A", "B", "C", "D"]) keys.ask(chat, { name, reason: "x" });
  expect(keys.ask(chat, { name: "E", reason: "x" }).content[0].text).toContain("five such cards");
  const [{ id }] = keys.list(chat);
  keys.answered(id);
  keys.answered(id);
  expect(keys.list(chat)).toHaveLength(4);
  expect(keys.list("another")).toEqual([]);
});

it("asks nothing in a chat that is not there, and forgets the cards of one that was deleted", () => {
  expect(() => keys.ask("nobody", { name: "A", reason: "x" })).toThrow("Session not found");
  keys.ask(chat, { name: "A", reason: "x" });
  store.deleteSession(chat);
  expect(keys.list(chat)).toEqual([]);
  expect(existsSync(join(directory, "private-keys"))).toBe(false);
});
