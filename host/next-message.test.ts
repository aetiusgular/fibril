import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block, Session } from "../src/features/sessions/model/session";
import { HostEngine } from "./engine";
import { HostNextMessage } from "./next-message";
import { hostProviders } from "./providers";
import { HostStore } from "./store";

let directory: string;
let store: HostStore;
let next: HostNextMessage;
let chat: string;
let answer: (text: string) => void;
const ask = vi.fn((..._: unknown[]) => new Promise<string>((done) => { answer = done; }));
const say = (more: Partial<Session> = {}, blocks: Partial<Block>[] = [{ role: "user", text: "Fix it" }, { role: "assistant", text: "Fixed" }], status: "idle" | "running" = "idle", runId = "r1") =>
  store.transaction(() => { const value = store.session(chat); store.save({ ...value, status, runId, revision: value.revision + 1, session: { ...value.session, ...more, blocks: blocks.map((block, at) => ({ id: String(at), ...block })) as Block[] } }, {}); });
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "fibril-next-test-"));
  store = new HostStore(join(directory, "host.db"));
  const engine = new HostEngine(store, hostProviders);
  const { id } = await engine.openProject(directory);
  chat = engine.command({ type: "create", commandId: "make", projectId: id, harness: "claude", model: "claude:sonnet", modelSettings: { effort: "low" }, runtimeMode: "supervised" }).sessionId;
  ask.mockClear();
  next = new HostNextMessage(store, ask as never, 30);
});
afterEach(() => { next.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });

it("asks the chat's own agent once, however many computers want to know, and in short waits", async () => {
  say();
  expect(await next.guess(chat)).toEqual({ waits: true });
  const both = [next.guess(chat), next.guess(chat)];
  answer('"Run the tests"');
  expect(await Promise.all(both)).toEqual([{ text: "Run the tests" }, { text: "Run the tests" }]);
  expect(await next.guess(chat)).toEqual({ text: "Run the tests" });
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask.mock.calls[0]).toEqual([
    expect.objectContaining({ kind: "route", harness: "claude", modelId: "claude:sonnet", modelSettings: { effort: "low" }, sessionId: chat }),
    expect.objectContaining({ cwd: store.session(chat).session.cwd, short: true, prompt: expect.stringContaining("Fixed") }),
  ]);
});

it("asks nothing where there is nothing for a person to write", async () => {
  for (const [more, blocks, status] of [
    [{}, undefined, "running"],
    [{}, [], "idle"],
    [{ queuedMessages: [{ id: "q", text: "x", attachments: [] }] }, undefined, "idle"],
    [{}, [{ role: "user", text: "Lane 2 is done", automatic: true }, { role: "assistant", text: "Good" }], "idle"],
    [{}, [{ role: "user", text: "Nightly", unasked: true }, { role: "assistant", text: "Good" }], "idle"],
    [{ harness: "devin", model: "devin:x" }, undefined, "idle"],
  ] as [Partial<Session>, Partial<Block>[] | undefined, "idle" | "running"][]) {
    say({ queuedMessages: undefined, harness: "claude", ...more }, blocks, status);
    expect(await next.guess(chat)).toEqual({ text: null });
  }
  await expect(next.guess("nobody")).rejects.toThrow("Session not found");
  expect(ask).not.toHaveBeenCalled();
});

it("drops a guess when the next turn begins, and gives none when the agent fails", async () => {
  say();
  const first = next.guess(chat);
  next.stop(chat);
  expect((ask.mock.calls[0][1] as { signal: AbortSignal }).signal.aborted).toBe(true);
  expect(await first).toEqual({ text: null });
  say({}, undefined, "idle", "r2");
  ask.mockImplementationOnce(() => Promise.reject(new Error("no quota")));
  expect(await next.guess(chat)).toEqual({ text: null });
  expect(await next.guess(chat)).toEqual({ text: null });
  expect(ask).toHaveBeenCalledTimes(2);
});
