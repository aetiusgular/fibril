import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import { HostEngine } from "./engine";
import { HostGoOn, RESTARTED } from "./go-on";
import type { HostProvider } from "./providers";
import { HostStore } from "./store";

const MINUTE = 60_000;
let directory: string;
let store: HostStore;
let engine: HostEngine;
let goOn: HostGoOn;
let turns: Array<{ input: SendTurnInput; finish: () => void }>;
let id: string;

const program = () => {
  const provider: HostProvider = {
    send: vi.fn((input) => new Promise<void>((resolve) => turns.push({ input, finish: resolve }))),
    cancel: vi.fn(async () => turns.at(-1)?.finish()),
    stop: vi.fn(async () => turns.at(-1)?.finish()),
    bind: vi.fn(), approve: vi.fn(), answer: vi.fn(),
  };
  engine = new HostEngine(store, { claude: provider });
  goOn = new HostGoOn(store, engine);
};
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "fibril-go-on-test-"));
  store = new HostStore(join(directory, "host.db"));
  turns = [];
  program();
  const project = store.addProject(directory, "Kit");
  id = engine.command({ type: "create", commandId: "create", projectId: project.id, harness: "claude", model: "claude:m", runtimeMode: "full-access" }).sessionId;
});
afterEach(async () => {
  goOn.close();
  await engine.close();
  store.close();
  rmSync(directory, { recursive: true, force: true });
});
let n = 0;
const tell = (type: string, more: object = {}) => engine.command({ type, commandId: `c${++n}`, sessionId: id, ...more });
const begun = (count: number) => vi.waitFor(() => expect(turns).toHaveLength(count));
const idle = (status = "idle") => vi.waitFor(() => { expect(store.session(id).status).toBe(status); expect(engine.runningCount()).toBe(0); });
const limited = async (resetsAt?: number) => {
  turns.at(-1)!.input.onEvent({ type: "usage.limited", ...(resetsAt ? { resetsAt } : {}) });
  turns.at(-1)!.finish();
  await idle();
};
/** The program ends in the middle of a turn, and starts again. */
const restart = async (kindly: boolean) => {
  goOn.close();
  if (kindly) await engine.close();
  program();
  goOn.start();
};
const notices = () => store.session(id).session.blocks.filter(({ role }) => role === "system").map(({ text }) => text);

it("goes on after a usage limit where that was switched on, once it has reset", async () => {
  tell("byItself", { limit: true });
  tell("send", { text: "Work" });
  await begun(1);
  const resetsAt = Date.now() + 2 * MINUTE;
  await limited(resetsAt);
  expect(store.session(id).session.usageLimit).toEqual({ resetsAt, resumeAtReset: true });
  goOn.look(resetsAt);
  expect(turns).toHaveLength(1);
  goOn.look(resetsAt + 30_000);
  await begun(2);
  expect(turns[1].input.text).toBe("Continue from where you left off.");
  expect(store.session(id).session.usageLimit).toBeUndefined();
  goOn.look(resetsAt + 60_000);
  turns[1].finish();
  await idle();
  goOn.look(resetsAt + 90 * MINUTE);
  expect(turns).toHaveLength(2);
});

it("waits at a limit without the switch, and takes the switch while it waits", async () => {
  tell("send", { text: "Work" });
  await begun(1);
  const resetsAt = Date.now() + 2 * MINUTE;
  await limited(resetsAt);
  goOn.look(resetsAt + MINUTE);
  expect(turns).toHaveLength(1);
  tell("byItself", { atReset: true });
  goOn.look(resetsAt + MINUTE);
  await begun(2);
  await limited(resetsAt + 5 * MINUTE);
  // That was for the one limit.
  goOn.look(resetsAt + 60 * MINUTE);
  expect(turns).toHaveLength(2);
});

it("tries at longer and longer times when nobody knows the reset, and stops after three", async () => {
  tell("byItself", { limit: true });
  tell("send", { text: "Work" });
  await begun(1);
  await limited();
  const said = vi.fn();
  engine.onNews = (_, what) => void (what === "gaveUp" && said());
  let now = Date.now();
  for (const [hours, count] of [[1, 2], [2, 3], [3, 4]]) {
    goOn.look(now + (hours * 60 - 5) * MINUTE);
    expect(turns).toHaveLength(count - 1);
    now += hours * 60 * MINUTE + 5 * MINUTE;
    goOn.look(now);
    await begun(count);
    await limited();
    now = Date.now();
  }
  goOn.look(now + 900 * MINUTE);
  expect(turns).toHaveLength(4);
  expect(notices().at(-1)).toMatch(/3 times/);
  expect(said).toHaveBeenCalledTimes(1);
  // A word from the person begins the count anew.
  tell("send", { text: "Go on" });
  await begun(5);
  expect(store.session(id).unattended).toBeUndefined();
});

it.each([true, false])("goes on once after a restart where that was switched on (stopped in order: %s)", async (kindly) => {
  tell("byItself", { restart: true });
  tell("send", { text: "Work" });
  await begun(1);
  tell("queue", { text: "And then this" });
  await restart(kindly);
  await begun(2);
  expect(turns[1].input.text).toBe(RESTARTED);
  goOn.look(Date.now() + MINUTE);
  expect(turns).toHaveLength(2);
  turns[1].finish();
  // What waited goes out after it.
  await begun(3);
  expect(turns[2].input.text).toBe("And then this");
  turns[2].finish();
  await idle();
  await restart(true);
  goOn.look(Date.now() + MINUTE);
  expect(turns).toHaveLength(3);
});

it("stays as it was after a restart without the switch, and gives up after three", async () => {
  tell("send", { text: "Work" });
  await begun(1);
  await restart(false);
  goOn.look(Date.now() + MINUTE);
  expect(turns).toHaveLength(1);
  expect(store.session(id).status).toBe("interrupted");
  tell("byItself", { restart: true });
  goOn.look(Date.now() + MINUTE);
  expect(turns).toHaveLength(1);
  tell("send", { text: "Go on" });
  await begun(2);
  for (const count of [3, 4, 5]) {
    await restart(true);
    await begun(count);
  }
  await restart(true);
  goOn.look(Date.now() + MINUTE);
  expect(turns).toHaveLength(5);
  expect(notices().at(-1)).toMatch(/3 times/);
});

it("does not go on with what the person stopped", async () => {
  tell("byItself", { restart: true, limit: true });
  tell("send", { text: "Work" });
  await begun(1);
  tell("cancel", { runId: store.session(id).runId });
  await idle();
  await restart(true);
  goOn.look(Date.now() + 600 * MINUTE);
  expect(turns).toHaveLength(1);
});

const say = (text: string) => { turns.at(-1)!.input.onEvent({ type: "message.delta", text } as never); turns.at(-1)!.finish(); };
const said = () => store.session(id).session.blocks.filter(({ role }) => role === "assistant").map(({ text }) => text);

it("lets a chat look again once, later, where that was switched on", async () => {
  tell("send", { text: "Watch the run" });
  await begun(1);
  expect(turns[0].input.text).toBe("Watch the run");
  say("Still going.\nLOOK AGAIN IN 90 MINUTES: check the run");
  await idle();
  // Switched off, it is only a line in an answer.
  expect(store.session(id).session.lookAgain).toBeUndefined();
  expect(said()[0]).toContain("LOOK AGAIN");

  tell("byItself", { later: true });
  tell("send", { text: "Watch it now" });
  await begun(2);
  expect(turns[1].input.text).toMatch(/^Watch it now\n\n\(.*LOOK AGAIN IN 90 MINUTES: .*5 minutes.*24 hours.*\)$/s);
  expect(store.session(id).session.blocks.filter(({ role }) => role === "user")[1].text).toBe("Watch it now");
  const before = Date.now();
  say("Still going.\n\n`Look again in 2 minutes: check run 7`");
  await idle();
  const { lookAgain } = store.session(id).session;
  expect(lookAgain!.what).toBe("check run 7");
  // Never sooner than five minutes.
  expect(lookAgain!.at - before).toBeGreaterThanOrEqual(5 * MINUTE);
  expect(lookAgain!.at - before).toBeLessThan(6 * MINUTE);
  expect(said()[1]).toBe("Still going.");

  // The program starts again meanwhile, with no app connected.
  await restart(true);
  goOn.look(lookAgain!.at - 1_000);
  expect(turns).toHaveLength(2);
  goOn.look(lookAgain!.at);
  await begun(3);
  expect(turns[2].input.text).toMatch(/not by the person.*check run 7/s);
  expect(store.session(id).session.lookAgain).toBeUndefined();
  say("All done.");
  await idle();
  goOn.look(before + 48 * 60 * MINUTE);
  expect(turns).toHaveLength(3);
});

it("keeps one later look for a chat, and forgets it when the person says so", async () => {
  tell("byItself", { later: true });
  const ask = async (text: string, line: string) => { const next = turns.length + 1; tell("send", { text }); await begun(next); say(line); await idle(); return store.session(id).session.lookAgain; };
  const first = await ask("One", "LOOK AGAIN IN 1 HOUR: a");
  expect(await ask("Two", "No need to change that.")).toEqual(first);
  expect((await ask("Three", "**LOOK AGAIN IN 40 HOURS: b**"))!).toMatchObject({ what: "b" });
  expect(store.session(id).session.lookAgain!.at).toBeLessThanOrEqual(Date.now() + 24 * 60 * MINUTE);
  tell("byItself", { dismissLook: true });
  expect(store.session(id).session).toMatchObject({ byItself: { later: true } });
  expect(store.session(id).session.lookAgain).toBeUndefined();
  await ask("Four", "LOOK AGAIN IN 1 HOUR: c");
  tell("byItself", { later: false });
  expect(store.session(id).session.lookAgain).toBeUndefined();
});

it("counts later looks that finish nothing, and then stops", async () => {
  tell("byItself", { later: true, limit: true });
  tell("send", { text: "Watch" });
  await begun(1);
  say("LOOK AGAIN IN 5 MINUTES: x");
  await idle();
  let now = store.session(id).session.lookAgain!.at;
  for (let turn = 2; turn <= 4; turn++) {
    goOn.look(now);
    await begun(turn);
    await limited(now);
    now += 5 * 60 * MINUTE;
  }
  goOn.look(now);
  expect(turns).toHaveLength(4);
  expect(notices().at(-1)).toContain("went on by itself 3 times");
  expect(store.session(id).session.lookAgain).toBeUndefined();
});
