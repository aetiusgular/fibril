import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { HostEngine } from "./engine";
import { HostFeatures } from "./features";
import { HostStore } from "./store";

let directory: string;
let store: HostStore;
let engine: HostEngine;
let features: HostFeatures;
let chat: string;
beforeEach(async () => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "fibril-features-test-")));
  store = new HostStore(join(directory, "host.db"));
  engine = new HostEngine(store, { pi: { bind: () => undefined } as never });
  features = new HostFeatures(store, engine);
  const { id } = await engine.openProject(directory);
  chat = engine.command({ type: "create", commandId: "make", projectId: id, harness: "pi", model: "pi:q", runtimeMode: "supervised" }).sessionId;
});
afterEach(async () => { features.close(); await engine.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });

it("answers what the app asks, and refuses what it does not know as the server does", async () => {
  const path = (await features.answer("keys.save", { value: "sk-1" })) as string;
  expect(existsSync(path)).toBe(true);
  features.keys.ask(chat, { name: "A_KEY", reason: "x" });
  const [{ id }] = (await features.answer("keys.list", { sessionId: chat })) as { id: string }[];
  await features.answer("keys.answered", { id });
  expect(await features.answer("keys.list", { sessionId: chat })).toEqual([]);
  expect(await features.answer("prs.list", {})).toEqual([]);
  expect(await features.answer("usage.turns", { since: 0 })).toEqual([]);
  expect(await features.answer("sessions.guess", { sessionId: chat })).toEqual({ text: null });
  await expect(features.answer("worktrees.unused", { cwd: "/nowhere", days: 14 })).rejects.toThrow("not registered");
  await expect(features.answer("worktrees.unused", { cwd: directory, days: "x" })).rejects.toThrow("Invalid number of days");
  for (const method of ["nothing.here", undefined, "toString"]) await expect(features.answer(method, {})).rejects.toThrow("Unsupported host method");
});

it("starts once and closes twice without harm", () => {
  features.start();
  features.close();
  features.close();
});
