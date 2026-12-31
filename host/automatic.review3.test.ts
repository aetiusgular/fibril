// Third review: what a program sends, what a save on a machine keeps, and who owns the data folder. A failing test under "fault" is a fault.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import type { HostEngine as Engine } from "./engine";
import type { HostProvider } from "./providers";

/** The app of one computer: what it can read, and the machine it asks. */
const app = vi.hoisted(() => ({ files: {} as Record<string, string | Error>, ask: async (_method: string, _input: Record<string, unknown>): Promise<unknown> => undefined }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: async (name: string, { file, path }: { file?: string; path?: string } = {}) => {
    const found = app.files[file ?? path ?? ""];
    if (found instanceof Error) throw found;
    if (name === "project_context_read") return { text: found ?? null, hash: "" };
    if (name === "read_text_file" && found !== undefined) return found;
    throw new Error(`No ${name} here`);
  },
}));
vi.mock("../src/features/connections/model/connections", async (original) => {
  const machine = { id: "m", environmentId: "rig", name: "rig" };
  return {
    ...(await original<typeof import("../src/features/connections/model/connections")>()),
    knownRemoteMachines: () => [machine], knownRemoteMachine: () => machine, remoteMachineFor: async () => machine,
    remoteRequest: async (_machine: string, method: string, input: Record<string, unknown>) => JSON.parse(JSON.stringify(await app.ask(method, JSON.parse(JSON.stringify(input))))),
  };
});
const { HostEngine } = await import("./engine");
const { acquireHostOwner } = await import("./owner");
const { HostStore } = await import("./store");
const { HostTasks } = await import("./tasks");
const { changeMachineTask } = await import("../src/features/connections/model/machineTasks");
const { rememberRemoteProjects, remoteProjectKey } = await import("../src/features/connections/model/remoteProjects");
const { savePinnedFiles } = await import("../src/features/chat-shell/model/pinnedFiles");

const cleanups: Array<() => Promise<void> | void> = [];
beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), clear: () => kept.clear() });
  vi.stubGlobal("window", new EventTarget());
  app.files = {};
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllGlobals();
});

let n = 0;
function setup() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "fibril-review3-")));
  const store = new HostStore(join(directory, "host.db"));
  const project = store.addProject(directory, "Test");
  const turns: Array<{ input: SendTurnInput; finish: () => void }> = [];
  const provider: HostProvider = {
    send: vi.fn((input) => new Promise<void>((resolve) => void turns.push({ input, finish: resolve }))),
    compact: vi.fn(async () => undefined),
    cancel: vi.fn(async () => turns.at(-1)?.finish()),
    stop: vi.fn(async () => turns.at(-1)?.finish()),
    bind: vi.fn(), approve: vi.fn(), answer: vi.fn(),
  };
  const engine: Engine = new HostEngine(store, { codex: provider });
  const tasks = new HostTasks(store, engine);
  const id = engine.command({ type: "create", commandId: "create", projectId: project.id, harness: "codex", model: "codex:test", runtimeMode: "supervised" }).sessionId;
  cleanups.push(async () => {
    tasks.close();
    await engine.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const tell = (type: string, rest: object = {}) => engine.command({ type, commandId: `c${++n}`, sessionId: id, ...rest });
  const auto = (text: string) => engine.sendAutomatic(id, text);
  const session = () => store.session(id).session;
  const begun = async (count: number) => {
    await vi.waitFor(() => expect(turns).toHaveLength(count));
    return turns[count - 1];
  };
  const idle = () => vi.waitFor(() => { expect(store.session(id).status).not.toBe("running"); expect(engine.runningCount()).toBe(0); });
  const waiting = () => (session().queuedMessages ?? []).map(({ text }) => text);
  const planned = async () => {
    tell("send", { text: "Plan it", intent: "plan" });
    const { input, finish } = await begun(turns.length + 1);
    input.onEvent({ type: "plan", text: "1. Build", streaming: false });
    finish();
    await idle();
  };
  const planStatus = () => session().blocks.find(({ role }) => role === "plan")?.plan?.status;
  const save = (more: object = {}) => tasks.save({
    projectId: project.id, name: "Check", prompt: "Check main", line: "every day at 8:40, check main", harness: "codex", model: "codex:test", runtimeMode: "supervised",
    timeZone: "UTC", trigger: { kind: "time", scheduleKind: "daily", time: "08:40" }, ...more,
  });
  /** The app of a computer that is connected to this machine. */
  const connect = () => {
    rememberRemoteProjects("rig", [{ id: project.id, cwd: directory }] as never);
    app.ask = async (method, input) => {
      if (method === "tasks.list") return { tasks: tasks.list().map(({ preamble: _told, ...task }) => ({ ...task, cwd: directory })), runs: tasks.runs() };
      if (method === "environment.describe") return { capabilities: ["tasks.chat", "tasks.times"] };
      if (method === "tasks.save") return tasks.save(input);
      throw new Error(method);
    };
    return remoteProjectKey("rig", directory);
  };
  return { engine, tasks, tell, auto, session, begun, idle, waiting, planned, planStatus, turns, id, save, connect };
}
/** Long enough for a turn that should not begin. */
const aMoment = () => new Promise((next) => setTimeout(next, 80));

describe("fault: past a plan that nobody has decided on", () => {
  it.each(["a scheduled task", "a chat that went on by itself"])("still waits after the person sent the failed message of %s again", async (what) => {
    const { engine, tasks, save, id, tell, auto, session, begun, idle, waiting, planned, planStatus, turns } = setup();
    await planned();
    auto("News");
    if (what === "a scheduled task") tasks.runNow(save({ sessionId: id }).id);
    else engine.goOn(id, "Go on");
    const failed = await begun(2);
    failed.input.onEvent({ type: "session.error", message: "Not logged in" });
    failed.finish();
    await idle();
    expect(waiting()).toEqual(["News"]);
    tell("send", { text: "", retryBlockId: session().blocks.findLast(({ role }) => role === "user")!.id });
    const again = await begun(3);
    again.input.onEvent({ type: "message.delta", text: "All is green." });
    again.finish();
    await aMoment();
    expect(planStatus()).toBe("ready");
    expect(waiting()).toEqual(["News"]);
    expect(turns).toHaveLength(3);
  });
});

describe("fault: what the person typed", () => {
  it.each(["a scheduled task", "a chat that goes on by itself"])("keeps the saved draft when %s begins a turn", async (what) => {
    const { engine, tasks, save, id, tell, session, begun } = setup();
    tell("draft", { text: "Half a day of words" });
    if (what === "a scheduled task") tasks.runNow(save({ sessionId: id }).id);
    else engine.goOn(id, "Go on");
    (await begun(1)).finish();
    expect(session().blocks.filter(({ draft }) => draft).map(({ text }) => text)).toEqual(["Half a day of words"]);
  });
});

describe("fault: a new name takes the instructions of a task away", () => {
  const told = (tasks: { list(): unknown[] }) => JSON.stringify((tasks.list()[0] as { preamble?: unknown }).preamble ?? null);

  it("when it is given on a computer that has none for this project", async () => {
    const { tasks, save, connect } = setup();
    save({ preamble: { developer: "Never push to main." } });
    connect();
    await changeMachineTask(`rig:${tasks.list()[0].id}`, () => ({ name: "Other" }));
    expect(tasks.list()[0].name).toBe("Other");
    expect(told(tasks)).toContain("Never push to main.");
  });

  it.each(["MEMORY.md", "pinned.md"])("when %s can't be read at that moment", async (file) => {
    const { tasks, save, connect } = setup();
    const project = connect();
    if (file === "pinned.md") savePinnedFiles(project, [{ path: file, on: true }]);
    app.files = { "notes.md": "Answer in German.", [file]: "- Never push to main." };
    save();
    const id = `rig:${tasks.list()[0].id}`;
    await changeMachineTask(id, () => ({ name: "Before" }));
    expect(told(tasks)).toContain("Never push to main.");
    app.files[file] = new Error("The machine does not answer");
    // Either is right: they stay, or nothing is saved.
    await changeMachineTask(id, () => ({ name: "After" })).catch(() => undefined);
    expect(told(tasks)).toContain("Never push to main.");
  });
});

describe("held", () => {
  it("nothing of a program goes out while a question or an approval waits, and each goes once after it", async () => {
    const { auto, tell, begun, waiting, turns, session } = setup();
    tell("send", { text: "Mine" });
    const { input, finish } = await begun(1);
    input.onEvent({ type: "question.asked", requestId: "q", questions: [{ id: "1", prompt: "Which?", options: [] }] } as never);
    auto("One");
    input.onEvent({ type: "tool.updated", callId: "t", status: "completed" } as never);
    auto("Two");
    await aMoment();
    expect(waiting()).toEqual(["One", "Two"]);
    expect(session().pendingQuestion?.requestId).toBe("q");
    finish();
    (await begun(2)).finish();
    (await begun(3)).finish();
    await aMoment();
    expect(turns.map(({ input: { text } }) => text.split("\n").at(-1))).toEqual(["Mine", "One", "Two"]);
    expect(waiting()).toEqual([]);
  });

  it("the person's word on the plan lets it go, also after a run by itself and a compaction", async () => {
    const { engine, id, auto, tell, begun, idle, waiting, planned, turns } = setup();
    await planned();
    auto("News");
    engine.goOn(id, "Go on");
    (await begun(2)).finish();
    await idle();
    tell("compact");
    await idle();
    expect(waiting()).toEqual(["News"]);
    tell("send", { text: "Leave it" });
    (await begun(3)).finish();
    expect((await begun(4)).input.text).toContain("News");
    turns[3].finish();
    await idle();
    expect(waiting()).toEqual([]);
  });

  it("a retry that fails again holds the line back again", async () => {
    const { auto, tell, session, begun, idle, waiting, turns } = setup();
    tell("send", { text: "Mine" });
    for (const turn of [1, 2]) {
      const { input, finish } = await begun(turn);
      input.onEvent({ type: "session.error", message: "Not logged in" });
      finish();
      await idle();
      if (turn === 1) { auto("News"); tell("send", { text: "", retryBlockId: session().blocks[0].id }); }
    }
    await aMoment();
    expect(waiting()).toEqual(["News"]);
    expect(session().queueStatus).toBe("paused");
    expect(turns).toHaveLength(2);
  });

  it("only one of many gets the data folder, and the next one only once it is free", async () => {
    const directory = mkdtempSync(join(tmpdir(), "fibril-review3-owner-"));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    let owners = 0;
    let most = 0;
    const work = async () => {
      const release = await acquireHostOwner(directory, 3_000);
      most = Math.max(most, ++owners);
      await new Promise((next) => setTimeout(next, 60));
      expect(existsSync(join(directory, "owner.lock"))).toBe(true);
      owners--;
      release();
    };
    await Promise.all(Array.from({ length: 6 }, work));
    expect(most).toBe(1);
    const release = await acquireHostOwner(directory);
    const at = Date.now();
    await expect(acquireHostOwner(directory, 300)).rejects.toThrow("already owns");
    expect(Date.now() - at).toBeGreaterThanOrEqual(300);
    release();
  });

  it("of real programs started at once, one stays; stopped and killed ones are followed by one", async () => {
    const directory = mkdtempSync(join(tmpdir(), "fibril-review3-serve-"));
    const probe = createServer();
    await new Promise<void>((next) => probe.listen(0, "127.0.0.1", next));
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((next) => void probe.close(() => next()));
    const all: Array<ReturnType<typeof spawn>> = [];
    const serve = () => { const child = spawn(process.execPath, [resolve("build/host/host.mjs"), "serve", "--data-dir", directory, "--port", String(port)], { stdio: "ignore" }); all.push(child); return child; };
    const alive = () => all.filter(({ exitCode, signalCode }) => exitCode === null && signalCode === null);
    const running = () => { try { return JSON.parse(readFileSync(join(directory, "running.json"), "utf8")).pid as number; } catch { return undefined; } };
    const one = () => vi.waitFor(() => { expect(alive()).toHaveLength(1); expect(running()).toBe(alive()[0].pid); }, { timeout: 12_000, interval: 50 });
    cleanups.push(async () => {
      for (const child of alive()) { const gone = new Promise((next) => child.once("exit", next)); child.kill("SIGKILL"); await gone; }
      rmSync(directory, { recursive: true, force: true });
    });
    for (let i = 0; i < 4; i++) serve();
    await one();
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      const last = alive()[0];
      const gone = new Promise((next) => last.once("exit", next));
      last.kill(signal);
      if (signal === "SIGTERM") await vi.waitFor(() => expect(running()).toBeUndefined(), { timeout: 5_000, interval: 1 });
      else await gone;
      serve();
      serve();
      await one();
    }
  }, 60_000);
});
