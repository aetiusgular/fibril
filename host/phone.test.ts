import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import { HostEngine } from "./engine";
import { HostGoOn } from "./go-on";
import { HostPhone } from "./phone";
import type { HostProvider } from "./providers";
import { HostStore } from "./store";

let directory: string;
let store: HostStore;
let engine: HostEngine;
let goOn: HostGoOn;
let phone: HostPhone;
let sent: Array<[string, string]>;
let turns: Array<{ input: SendTurnInput; finish: () => void; fail: (error: Error) => void }>;
let id: string;
let n = 0;

const settings = { on: true, topic: "adas-chats", alerts: { needs: "alert", finished: "alert", scheduled: "alert", usage: "alert" }, quiet: null, timeZone: "America/Los_Angeles" };
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: Date.UTC(2026, 11, 29, 20, 0) });
  directory = mkdtempSync(join(tmpdir(), "fibril-phone-test-"));
  store = new HostStore(join(directory, "host.db"));
  sent = [];
  turns = [];
  const provider: HostProvider = {
    send: vi.fn((input) => new Promise<void>((resolve, reject) => turns.push({ input, finish: resolve, fail: reject }))),
    cancel: vi.fn(async () => turns.at(-1)?.finish()),
    stop: vi.fn(async () => turns.at(-1)?.finish()),
    bind: vi.fn(), approve: vi.fn(), answer: vi.fn(),
  };
  engine = new HostEngine(store, { claude: provider });
  goOn = new HostGoOn(store, engine);
  phone = new HostPhone(store, engine, async (topic, line) => { sent.push([topic, line]); });
  const project = store.addProject(directory, "Kit");
  id = engine.command({ type: "create", commandId: "create", projectId: project.id, harness: "claude", model: "claude:m", runtimeMode: "full-access" }).sessionId;
  engine.updateSession(id, { projectId: project.id, title: "Drive" } as never);
});
afterEach(async () => {
  goOn.close();
  phone.close();
  await engine.close();
  store.close();
  vi.useRealTimers();
  rmSync(directory, { recursive: true, force: true });
});
const tell = (type: string, more: object = {}) => engine.command({ type, commandId: `c${++n}`, sessionId: id, ...more });
const work = async () => {
  const count = turns.length;
  tell("send", { text: "Work" });
  await vi.waitFor(() => expect(turns).toHaveLength(count + 1));
  return turns.at(-1)!;
};
const idle = () => vi.waitFor(() => expect(engine.runningCount()).toBe(0));
const lines = () => sent.map(([, line]) => line);

it("says once that a chat is done, needs you, failed or met a limit, by its name alone", async () => {
  phone.set(settings);
  const one = await work();
  one.input.onEvent({ type: "approval.requested", requestId: 1, title: "rm -rf secret" });
  one.input.onEvent({ type: "status", text: "still there" });
  tell("approve", { runId: store.session(id).runId, requestId: 1, decision: "allow" });
  one.finish();
  await idle();
  (await work()).fail(new Error("The model in /home/ada is gone"));
  await idle();
  const limited = await work();
  limited.input.onEvent({ type: "usage.limited" });
  limited.finish();
  await idle();
  expect(sent).toEqual([["adas-chats", "Needs you: Drive"], ["adas-chats", "Finished: Drive"], ["adas-chats", "Failed: Drive"], ["adas-chats", "Usage limit: Drive"]]);
});

it("says nothing for what you stopped, what has more to do, and a task with nothing to report", async () => {
  phone.set(settings);
  await work();
  tell("cancel", { runId: store.session(id).runId });
  await idle();
  const first = await work();
  tell("queue", { text: "And then this" });
  first.finish();
  // The message that waited at the stop comes first.
  await vi.waitFor(() => expect(turns).toHaveLength(3));
  expect(lines()).toEqual([]);
  turns[2].input.onEvent({ type: "message.delta", text: "Nothing to report." });
  turns[2].finish();
  await idle();
  expect(lines()).toEqual([]);
});

it("leaves it to Fibril while that is connected, and speaks up when it has gone", async () => {
  phone.set(settings);
  phone.seen();
  (await work()).finish();
  await idle();
  await vi.advanceTimersByTimeAsync(5_000);
  phone.seen();
  await vi.advanceTimersByTimeAsync(200_000);
  expect(lines()).toEqual([]);

  phone.seen();
  (await work()).finish();
  await idle();
  expect(lines()).toEqual([]);
  // The computer went to sleep: nobody asked again.
  await vi.advanceTimersByTimeAsync(100_000);
  expect(lines()).toEqual(["Finished: Drive"]);
  // So that Fibril does not say it once more when it is back.
  expect(phone.toldAt(id)).toBeGreaterThanOrEqual(store.session(id).updatedAt);
});

it("keeps to what you chose, on your clock", async () => {
  // Noon in Los Angeles.
  phone.set({ ...settings, quiet: { from: 11 * 60, to: 13 * 60 } });
  (await work()).finish();
  await idle();
  phone.set({ ...settings, alerts: { ...settings.alerts, finished: "badge" } });
  (await work()).finish();
  await idle();
  phone.set({ ...settings, on: false });
  (await work()).finish();
  await idle();
  expect(lines()).toEqual([]);
  for (const bad of ["", "../v1", "a b", "a/b"]) expect(() => phone.set({ ...settings, topic: bad })).toThrow("Invalid topic");
  // It is still known after a restart.
  phone.set(settings);
  phone.close();
  phone = new HostPhone(store, engine, async (topic, line) => { sent.push([topic, line]); });
  (await work()).finish();
  await idle();
  expect(lines()).toEqual(["Finished: Drive"]);
});

it("says that a chat gave up, and stays calm when it goes on by itself", async () => {
  phone.set({ ...settings, alerts: { ...settings.alerts, usage: "badge" } });
  tell("byItself", { limit: true });
  const limited = await work();
  limited.input.onEvent({ type: "usage.limited", resetsAt: Date.now() + 60_000 });
  limited.finish();
  await idle();
  expect(lines()).toEqual([]);
  engine.giveUp(id, "It stopped.");
  expect(lines()).toEqual(["Needs you: Drive"]);
});
