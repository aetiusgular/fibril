import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import { checkPasses } from "./check";
import { HostEngine } from "./engine";
import type { HostProvider } from "./providers";
import { HostStore } from "./store";
import { HostTasks, onTheirClock } from "./tasks";

const HOUR = 3_600_000;
let directory: string;
let store: HostStore;
let engine: HostEngine;
let tasks: HostTasks;
let turns: Array<{ input: SendTurnInput; finish: () => void; fail: (error: Error) => void }>;
let provider: HostProvider;
let zone: string | undefined;

beforeEach(async () => {
  // A server elsewhere: its own clock is not the person's.
  zone = process.env.TZ;
  process.env.TZ = "UTC";
  directory = realpathSync(mkdtempSync(join(tmpdir(), "fibril-tasks-test-")));
  store = new HostStore(join(directory, "host.db"));
  turns = [];
  provider = {
    send: vi.fn((input) => new Promise<void>((resolve, reject) => turns.push({ input, finish: resolve, fail: reject }))),
    cancel: vi.fn(async () => turns.at(-1)?.finish()),
    stop: vi.fn(async (id) => turns.filter((turn) => turn.input.sessionId === id).forEach((turn) => turn.finish())),
    bind: vi.fn(),
    approve: vi.fn(),
    answer: vi.fn(),
  };
  engine = new HostEngine(store, { pi: provider });
  tasks = new HostTasks(store, engine);
});
afterEach(async () => {
  tasks.close();
  await engine.close();
  store.close();
  rmSync(directory, { recursive: true, force: true });
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const folder = async (name = "kit") => {
  mkdirSync(join(directory, name), { recursive: true });
  return engine.openProject(join(directory, name));
};
const task = async (more: Record<string, unknown> = {}, trigger: Record<string, unknown> = {}) =>
  tasks.save({
    projectId: (await folder()).id, name: "Check main", prompt: "Check that main is green.", line: "every day at 8:40, check that main is green",
    harness: "pi", model: "pi:qwen", runtimeMode: "full-access", timeZone: "America/Los_Angeles",
    trigger: { kind: "time", scheduleKind: "daily", time: "08:40", ...trigger }, ...more,
  });
const run = () => tasks.runs()[0];
const begun = (count = 1) => vi.waitFor(() => expect(turns).toHaveLength(count));
const ended = (status: string) => vi.waitFor(() => expect(run().status).toBe(status));

it("starts a chat at the time meant by the person who wrote it, and then waits for the next", async () => {
  const saved = await task();
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit" });
  expect(clock.format(saved.nextRunAt)).toBe("08:40");
  expect(process.env.TZ).toBe("UTC");

  tasks.look(saved.nextRunAt - 1);
  expect(tasks.runs()).toEqual([]);
  tasks.look(saved.nextRunAt);
  await begun();
  const { sessionId } = run();
  expect(turns[0].input).toMatchObject({ sessionId, cwd: join(directory, "kit"), model: "pi:qwen", runtimeMode: "full-access", text: "Check that main is green." });
  expect(run()).toMatchObject({ taskId: saved.id, trigger: "scheduled", scheduledFor: saved.nextRunAt, status: "running" });
  expect(clock.format(tasks.list()[0].nextRunAt)).toBe("08:40");
  expect(tasks.list()[0].nextRunAt).toBeGreaterThan(saved.nextRunAt + 22 * HOUR);

  // Looking again does not start it again.
  tasks.look(saved.nextRunAt + 60_000);
  expect(tasks.runs()).toHaveLength(1);
  turns[0].finish();
  await ended("succeeded");
  expect(store.session(sessionId!).status).toBe("idle");
});

it("gives a task without a project its folder back, which is cleared away while it is empty", async () => {
  const home = await folder("chats/m1-abcd");
  const { id } = await task({ projectId: home.id });
  rmSync(home.cwd, { recursive: true });
  tasks.runNow(id);
  await begun();
  expect(existsSync(home.cwd)).toBe(true);
  // A project's folder that is gone stays gone: that is the person's to know.
  const kit = await folder("other");
  const second = await task({ projectId: kit.id });
  rmSync(kit.cwd, { recursive: true });
  tasks.runNow(second.id);
  await new Promise((next) => setTimeout(next, 50));
  expect(existsSync(kit.cwd)).toBe(false);
});

it("says how a run ended", async () => {
  const { id } = await task();
  tasks.runNow(id);
  await begun();
  turns[0].fail(new Error("The model is not there. Try another one."));
  await ended("failed");
  expect(run()).toMatchObject({ trigger: "manual", error: "The model is not there" });

  tasks.runNow(id);
  await begun(2);
  const { sessionId } = run();
  engine.command({ type: "cancel", commandId: "stop", sessionId, runId: store.session(sessionId!).runId });
  await ended("cancelled");
  // A person goes on in that chat: the run stays what it was.
  engine.command({ type: "send", commandId: "more", sessionId, text: "Again" });
  await begun(3);
  turns[2].finish();
  await vi.waitFor(() => expect(store.session(sessionId!).status).toBe("idle"));
  expect(run().status).toBe("cancelled");
});

it("starts no second run while one goes on", async () => {
  const saved = await task({}, { scheduleKind: "hourly", minute: 5 });
  tasks.look(saved.nextRunAt);
  await begun();
  expect(() => tasks.runNow(saved.id)).toThrow("This task is running already");
  tasks.look(tasks.list()[0].nextRunAt);
  expect(tasks.runs().map(({ status, error }) => [status, error])).toEqual([
    ["skipped", "The run before it had not ended."], ["running", undefined],
  ]);
  turns[0].finish();
  await vi.waitFor(() => expect(tasks.runs()[1].status).toBe("succeeded"));
});

it("catches up after a night with the machine off, and leaves out what is older", async () => {
  const saved = await task();
  tasks.look(saved.nextRunAt + 11 * HOUR);
  await begun();
  expect(run()).toMatchObject({ status: "running", scheduledFor: saved.nextRunAt });
  turns[0].finish();
  await ended("succeeded");

  const next = tasks.list()[0].nextRunAt;
  tasks.look(next + 80 * HOUR);
  expect(run()).toMatchObject({ status: "skipped", scheduledFor: next, error: "Skipped. The machine was asleep or off, and it was too late to run it." });
  expect(tasks.list()[0].nextRunAt).toBeGreaterThan(next + 80 * HOUR);
  expect(turns).toHaveLength(1);
});

it("runs a one-time task once", async () => {
  const at = Date.now() + HOUR;
  const saved = await task({}, { scheduleKind: "once", at });
  expect(saved.nextRunAt).toBe(at);
  tasks.look(at);
  await begun();
  expect(tasks.list()[0].enabled).toBe(false);
  tasks.look(at + 400 * 24 * HOUR);
  expect(tasks.runs()).toHaveLength(1);
  turns[0].finish();
  await ended("succeeded");
  await expect(task({}, { scheduleKind: "once", at: Date.now() - 1 })).rejects.toThrow("That time has passed");
});

it("can be paused, changed and deleted", async () => {
  const saved = await task();
  expect(tasks.setEnabled(saved.id, false).enabled).toBe(false);
  tasks.look(saved.nextRunAt);
  expect(tasks.runs()).toEqual([]);
  const later = tasks.save({ ...saved, id: saved.id, name: "Check it later", trigger: { ...saved.trigger, time: "21:15" }, enabled: true });
  expect(tasks.list()).toHaveLength(1);
  expect(later).toMatchObject({ id: saved.id, name: "Check it later", createdAt: saved.createdAt, enabled: true });
  tasks.runNow(saved.id);
  await begun();
  const { sessionId } = run();
  tasks.remove(saved.id);
  expect([tasks.list(), tasks.runs()]).toEqual([[], []]);
  // The chat it made goes on and stays.
  turns[0].finish();
  await vi.waitFor(() => expect(store.session(sessionId!).status).toBe("idle"));
  expect(() => tasks.setEnabled(saved.id, true)).toThrow("This task is not on the machine any more");
});

it("is still there after the program started again, and says what became of its run", async () => {
  const saved = await task();
  tasks.runNow(saved.id);
  await begun();
  tasks.close();
  const again = new HostTasks(store, engine);
  expect(again.list()).toEqual(tasks.list());
  expect(again.runs()[0]).toMatchObject({ status: "failed", error: "The machine or its host program started again during this run." });
  again.close();
});

it("gives each run its own worktree where that was asked for", async () => {
  const project = await folder();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: project.cwd, stdio: "pipe" });
  git("init", "-q");
  git("config", "user.email", "ada@example.invalid");
  git("config", "user.name", "Ada");
  writeFileSync(join(project.cwd, "a.txt"), "a");
  git("add", ".");
  git("commit", "-qm", "First");
  const saved = await task({ ownWorktree: true });
  tasks.runNow(saved.id);
  await begun();
  expect(turns[0].input.cwd).not.toBe(project.cwd);
  expect(turns[0].input.cwd).toMatch(/fibril-[a-f0-9]{8}$/);
  expect(store.session(run().sessionId!).session.branch).toMatch(/^fibril\/[a-f0-9]{8}$/);
  turns[0].finish();
  await ended("succeeded");
});

it("starts nothing for a task that was deleted while its worktree was being made", async () => {
  const project = await folder();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: project.cwd, stdio: "pipe" }).toString();
  git("init", "-q");
  git("config", "user.email", "ada@example.invalid");
  git("config", "user.name", "Ada");
  writeFileSync(join(project.cwd, "a.txt"), "a");
  git("add", ".");
  git("commit", "-qm", "First");
  const lost = vi.fn();
  process.on("unhandledRejection", lost);
  try {
    const saved = await task({ ownWorktree: true });
    tasks.runNow(saved.id);
    tasks.remove(saved.id);
    await new Promise((done) => setTimeout(done, 1_000));
    expect(turns).toEqual([]);
    expect(tasks.runs()).toEqual([]);
    expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
    expect(lost).not.toHaveBeenCalled();
  } finally {
    process.off("unhandledRejection", lost);
  }
});

it("refuses a change that was made from an older state of the task, and takes one that doesn't say", async () => {
  const saved = await task();
  vi.spyOn(Date, "now").mockReturnValue(saved.updatedAt + 5);
  try {
    tasks.setEnabled(saved.id, false);
    await expect(task({ id: saved.id, name: "Other", madeFrom: saved.updatedAt })).rejects.toThrow("changed meanwhile");
    expect(tasks.list()[0]).toMatchObject({ name: "Check main", enabled: false });
    expect(await task({ id: saved.id, name: "Other", enabled: false, madeFrom: tasks.list()[0].updatedAt })).toMatchObject({ name: "Other", enabled: false });
    expect(await task({ id: saved.id, name: "From an older app" })).toMatchObject({ name: "From an older app" });
  } finally {
    vi.mocked(Date.now).mockRestore();
  }
});

it("keeps a project that has a task", async () => {
  const saved = await task();
  expect(() => store.removeProject(saved.projectId)).not.toThrow();
  expect(store.project(saved.projectId).id).toBe(saved.projectId);
  tasks.remove(saved.id);
  store.removeProject(saved.projectId);
  expect(() => store.project(saved.projectId)).toThrow();
});

it("says why a run could not begin", async () => {
  // Not a repository, so there is no worktree to make.
  const saved = await task({ ownWorktree: true });
  const trouble = vi.fn();
  tasks.onTrouble = trouble;
  tasks.runNow(saved.id);
  await ended("failed");
  expect(run().error).toBeTruthy();
  expect(trouble).toHaveBeenCalledWith("Check main");
  expect(turns).toEqual([]);
});

it("takes only what it understands", async () => {
  await expect(task({}, { scheduleKind: "sometimes" })).rejects.toThrow("Invalid schedule");
  await expect(task({}, { kind: "github" })).rejects.toThrow("Invalid schedule");
  await expect(task({}, { time: "soon" })).rejects.toThrow("Invalid time of day");
  await expect(task({ timeZone: "Mars/Olympus" })).rejects.toThrow("does not know your time zone");
  await expect(task({ projectId: "nowhere" })).rejects.toThrow("Project is not registered");
  await expect(task({ prompt: " " })).rejects.toThrow("Invalid prompt");
  await expect(task({ runtimeMode: "anything" })).rejects.toThrow("Invalid provider or permission mode");
  expect(tasks.list()).toEqual([]);
});

it("puts the clock back whatever happens", () => {
  expect(() => onTheirClock("Asia/Tokyo", () => { throw new Error("no"); })).toThrow("no");
  expect(process.env.TZ).toBe("UTC");
  delete process.env.TZ;
  expect(onTheirClock("Asia/Tokyo", () => new Date(0).getHours())).toBe(9);
  expect(process.env.TZ).toBeUndefined();
});

const chatIn = (projectId: string) =>
  engine.command({ type: "create", commandId: "bot-chat", projectId, sessionId: "95ee1b01-34ba-4a44-a8e6-128c3fa17d6a", harness: "pi", model: "pi:other", runtimeMode: "supervised" }).sessionId;

it("does a bot's task in the bot's chat, as that chat is set, run after run", async () => {
  const chat = chatIn((await folder()).id);
  const { id } = await task({ sessionId: chat });
  tasks.runNow(id);
  await begun();
  expect(turns[0].input).toMatchObject({ sessionId: chat, model: "pi:other", runtimeMode: "supervised", text: "Check that main is green." });
  turns[0].finish();
  await ended("succeeded");
  tasks.runNow(id);
  await begun(2);
  expect(tasks.runs().map((entry) => entry.sessionId)).toEqual([chat, chat]);
  turns[1].finish();
  await ended("succeeded");
});

it("leaves a bot's chat alone while it is at work, and one that is gone", async () => {
  const project = (await folder()).id;
  const chat = chatIn(project);
  const { id } = await task({ sessionId: chat });
  engine.command({ type: "send", commandId: "mine", sessionId: chat, text: "Talk to me" });
  await begun();
  tasks.runNow(id);
  await begun(2);
  expect(run().sessionId).not.toBe(chat);
  // What the person asked does not end the run.
  turns[0].finish();
  await vi.waitFor(() => expect(store.session(chat).status).toBe("idle"));
  expect(run().status).toBe("running");
  turns[1].finish();
  await ended("succeeded");
  store.deleteSession(chat);
  tasks.runNow(id);
  await begun(3);
  expect(run().sessionId).not.toBe(chat);
  turns[2].finish();
  await ended("succeeded");
});

it("skips a run while its chat is busy, whoever is busy in it, so there is never a second lead", async () => {
  const project = (await folder()).id;
  const chat = chatIn(project);
  const first = await task({ sessionId: chat, ifBusy: "skip" });
  const second = await task({ sessionId: chat, ifBusy: "skip", name: "Also that" });
  tasks.look(first.nextRunAt);
  await begun();
  expect(tasks.runs().map(({ taskId, status, error, sessionId }) => [taskId, status, error, sessionId]).sort()).toEqual([
    [first.id, "running", undefined, chat], [second.id, "skipped", "Its chat was busy.", undefined],
  ].sort());
  expect(() => tasks.runNow(second.id)).toThrow("Its chat is busy");
  expect(store.summaries(project)).toHaveLength(1);
  turns[0].finish();
  await vi.waitFor(() => expect(store.session(chat).status).toBe("idle"));
  engine.command({ type: "send", commandId: "mine", sessionId: chat, text: "Talk to me" });
  await begun(2);
  tasks.look(tasks.list()[0].nextRunAt);
  expect(tasks.runs().filter(({ status }) => status === "skipped")).toHaveLength(3);
  expect(store.summaries(project)).toHaveLength(1);
  expect(turns).toHaveLength(2);
});

it("begins a chat that was deleted anew, once for all its tasks", async () => {
  const project = (await folder()).id;
  const chat = chatIn(project);
  const first = await task({ sessionId: chat, ifBusy: "skip" });
  await task({ sessionId: chat, ifBusy: "skip", name: "Also that" });
  store.deleteSession(chat);
  tasks.look(first.nextRunAt);
  await begun();
  expect(tasks.runs().map(({ status }) => status).sort()).toEqual(["running", "skipped"]);
  expect(store.summaries(project).map(({ id }) => id)).toEqual([chat]);
});

it("lets the chats its runs make go on by themselves, where that was asked for", async () => {
  const { id, byItself } = await task({ byItself: { limit: true, restart: true, anything: true } });
  expect(byItself).toEqual({ limit: true, restart: true });
  tasks.runNow(id);
  await begun();
  expect(store.session(run().sessionId!).session.byItself).toEqual({ limit: true, restart: true });
});

it("starts at each of its times, on each of its days, and keeps them all", async () => {
  const at = (id: string, more: object) => ({ id, kind: "time", ...more });
  // Tuesday 29 December 2026, 10:00 there.
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 18), toFake: ["Date"] });
  try {
    const triggers = [at("a", { scheduleKind: "weekly", dayOfWeek: 2, time: "13:42" }), at("b", { scheduleKind: "weekly", dayOfWeek: 5, time: "13:42" })];
    const saved = await task({ triggers });
    expect(saved.triggers?.map(({ dayOfWeek }) => dayOfWeek)).toEqual([2, 5]);
    expect(saved.nextRunAt).toBe(Date.UTC(2026, 11, 29, 21, 42));
    vi.setSystemTime(saved.nextRunAt + 5);
    tasks.look(Date.now());
    await begun();
    expect(tasks.list()[0]).toMatchObject({ enabled: true, nextRunAt: Date.UTC(2027, 0, 1, 21, 42) });
    expect(tasks.setEnabled(saved.id, true).triggers).toHaveLength(2);
    // Changed back to one time: the others are gone.
    expect((await task({ id: saved.id })).triggers).toBeUndefined();
    await expect(task({ triggers: Array.from({ length: 21 }, () => triggers[0]) })).rejects.toThrow("Invalid schedule");
    await expect(task({ triggers: [] })).rejects.toThrow("Invalid schedule");
    await expect(task({ triggers: [triggers[0], at("c", { scheduleKind: "once", at: Date.now() + HOUR })] })).rejects.toThrow("Invalid schedule");
  } finally {
    vi.useRealTimers();
  }
});

it("is started by its name or ID, but not twice, not when paused, and not by half a name", async () => {
  const saved = await task();
  const other = await task({ name: "Check main later" });
  await task({ name: "Check main later" });
  expect(() => tasks.runNamed("Check")).toThrow('There is no task "Check" on this machine');
  expect(() => tasks.runNamed("check main later")).toThrow("More than one task has that name");
  expect(tasks.runNamed(" check main ").taskId).toBe(saved.id);
  await begun();
  expect(turns[0].input.text).toBe("Check that main is green.");
  expect(() => tasks.runNamed("Check main")).toThrow("This task is running already");
  tasks.setEnabled(other.id, false);
  expect(() => tasks.runNamed(other.id)).toThrow("This task is paused");
});

it("takes no chat of another project for a task", async () => {
  const chat = chatIn((await folder("other")).id);
  await expect(task({ sessionId: chat })).rejects.toThrow("another project");
});

it("asks its check first, and starts the agent only when that ends with 0", async () => {
  const saved = await task({ onlyIf: " test -e new.txt " });
  expect(saved.onlyIf).toBe("test -e new.txt");
  tasks.look(saved.nextRunAt);
  await ended("skipped");
  expect(run().error).toBe("Its check found nothing to do.");
  expect(turns).toHaveLength(0);
  writeFileSync(join(directory, "kit", "new.txt"), "x");
  tasks.look(tasks.list()[0].nextRunAt);
  await begun();
  turns[0].finish();
  await ended("succeeded");
});

it("runs a task as it is after its check, and one that runs once although that turned it off", async () => {
  const at = Date.now() + 60_000;
  const saved = await task({ onlyIf: "sleep 0.4", trigger: { kind: "time", scheduleKind: "once", at } });
  tasks.look(at);
  expect(tasks.list()[0].enabled).toBe(false);
  await begun();
  turns[0].finish();
  await ended("succeeded");
  const daily = await task({ onlyIf: "sleep 0.4" });
  tasks.look(daily.nextRunAt);
  tasks.save({ ...daily, triggers: undefined, prompt: "Changed", madeFrom: undefined });
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1].input.text).toBe("Changed");
  expect(saved.id).not.toBe(daily.id);
});

it("starts no task that runs once when the person pauses it during its check", async () => {
  const at = Date.now() + 60_000;
  const saved = await task({ onlyIf: "sleep 0.4", trigger: { kind: "time", scheduleKind: "once", at } });
  tasks.look(at);
  await new Promise((done) => setTimeout(done, 50));
  tasks.setEnabled(saved.id, false);
  await ended("skipped");
  expect(run().error).toBe("It was paused before it started.");
  expect(turns).toHaveLength(0);
});

it("starts no check once it closes, and stops one that began", async () => {
  const stop = new AbortController();
  const began = Date.now();
  const check = checkPasses("sleep 20", directory, 30_000, stop.signal);
  stop.abort();
  expect(await check).toBe(false);
  expect(await checkPasses("true", directory, 30_000, stop.signal)).toBe(false);
  expect(Date.now() - began).toBeLessThan(5_000);
});

it("lets the person start it whatever its check says, and tells of a check that hangs", async () => {
  tasks.close();
  tasks = new HostTasks(store, engine, 300);
  const trouble = vi.fn();
  tasks.onTrouble = trouble;
  const saved = await task({ onlyIf: "sleep 30" });
  tasks.runNow(saved.id);
  await begun();
  turns[0].finish();
  await ended("succeeded");
  tasks.look(saved.nextRunAt);
  await ended("failed");
  expect(run().error).toContain("did not end within");
  expect(trouble).toHaveBeenCalledWith("Check main");
  expect(turns).toHaveLength(1);
});

const BOT_CHAT = "95ee1b01-34ba-4a44-a8e6-128c3fa17d6a";
const again = (saved: { id: string; projectId: string }, more: Record<string, unknown>) => {
  const { nextRunAt: _next, createdAt: _made, updatedAt, ...shown } = tasks.shown().find(({ id }) => id === saved.id)!;
  return tasks.save({ ...shown, madeFrom: updatedAt, ...more });
};

it.each(["skip", undefined])("goes on with another agent in a new chat of its own once the person picks one (busy: %s)", async (ifBusy) => {
  const claude = { ...provider, send: vi.fn(provider.send) };
  await engine.close();
  engine = new HostEngine(store, { pi: provider, claude });
  tasks.close();
  tasks = new HostTasks(store, engine);
  const chat = chatIn((await folder()).id);
  const saved = await task({ sessionId: chat, ifBusy });
  const changed = again(saved, { harness: "claude", model: "claude:opus-5-6", modelSettings: { effort: "medium" } });
  expect(changed.sessionId).not.toBe(chat);
  // The one it had stays as it is.
  expect(store.session(chat).session).toMatchObject({ harness: "pi", model: "pi:other" });
  expect(tasks.shown()[0]).toMatchObject({ harness: "claude", model: "claude:opus-5-6" });
  tasks.runNow(saved.id);
  await begun();
  expect(claude.send).toHaveBeenCalledOnce();
  expect(turns[0].input).toMatchObject({ sessionId: changed.sessionId, model: "claude:opus-5-6", modelSettings: { effort: "medium" }, runtimeMode: "full-access" });
  turns[0].finish();
  await ended("succeeded");
  // And it is a lasting one again.
  tasks.runNow(saved.id);
  await begun(2);
  expect(turns[1].input.sessionId).toBe(changed.sessionId);
  turns[1].finish();
  await ended("succeeded");
});

it("changes the model of its chat when only the model is changed", async () => {
  const chat = chatIn((await folder()).id);
  const saved = await task({ sessionId: chat, ifBusy: "skip" });
  const changed = again(saved, { model: "pi:qwen", modelSettings: { thinking: "high" } });
  expect(changed.sessionId).toBe(chat);
  expect(store.session(chat).session).toMatchObject({ model: "pi:qwen", modelSettings: { thinking: "high" }, runtimeMode: "supervised" });
});

it("shows the agent and the model its chat has, and leaves them when something else is changed", async () => {
  const chat = chatIn((await folder()).id);
  const saved = await task({ sessionId: chat });
  expect(tasks.shown()[0]).toMatchObject({ harness: "pi", model: "pi:other" });
  expect(again(saved, { name: "Check it" })).toMatchObject({ name: "Check it", sessionId: chat });
  expect(store.session(chat).session).toMatchObject({ model: "pi:other", runtimeMode: "supervised" });
});

it("saves nothing when its chat is at work and its model can't be changed", async () => {
  const chat = chatIn((await folder()).id);
  const saved = await task({ sessionId: chat });
  engine.command({ type: "send", commandId: "mine", sessionId: chat, text: "Talk to me" });
  await begun();
  expect(() => again(saved, { name: "Other", model: "pi:qwen" })).toThrow("Wait for the current turn");
  expect(tasks.list()[0]).toMatchObject({ name: "Check main" });
  turns[0].finish();
  await vi.waitFor(() => expect(store.session(BOT_CHAT).status).toBe("idle"));
});

it("keeps a bot's task in the chat that the bot was given, whatever agent that has", async () => {
  const project = (await folder()).id;
  const saved = await task({ harness: "pi" });
  const chat = chatIn(project);
  expect(again(saved, { sessionId: chat, model: "pi:old" }).sessionId).toBe(chat);
  expect(store.session(chat).session.model).toBe("pi:other");
});

it("names the chat of a run after its task, and asks no model for another name", async () => {
  provider.generateTitle = vi.fn(async () => ({ title: "Some other name" }) as never);
  const saved = await task();
  tasks.runNow(saved.id);
  await begun();
  expect(store.session(run().sessionId!).session.title).toBe("Check main");
  turns[0].finish();
  await ended("succeeded");
  expect(store.session(run().sessionId!).session.title).toBe("Check main");
  expect(provider.generateTitle).not.toHaveBeenCalled();
});
