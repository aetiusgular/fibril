// Second review: automatic messages and saving a task on the machine. A failing test under "fault" is a fault.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import { HostEngine } from "./engine";
import type { HostProvider } from "./providers";
import { HostStore } from "./store";
import { HostTasks } from "./tasks";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

let n = 0;
function setup() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "fibril-review2-")));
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
  const engine = new HostEngine(store, { codex: provider });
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
    const { input, finish } = await begun(1);
    input.onEvent({ type: "plan", text: "1. Build", streaming: false });
    finish();
    await idle();
  };
  const planStatus = () => session().blocks.find(({ role }) => role === "plan")?.plan?.status;
  const save = (more: object = {}) => tasks.save({
    projectId: project.id, name: "Check", prompt: "Check main", line: "every day at 8:40, check main", harness: "codex", model: "codex:test", runtimeMode: "supervised",
    timeZone: "UTC", trigger: { kind: "time", scheduleKind: "daily", time: "08:40" }, ...more,
  });
  return { engine, tasks, tell, auto, session, begun, idle, waiting, planned, planStatus, turns, id, save };
}
/** Long enough for a turn that should not begin. */
const aMoment = () => new Promise((next) => setTimeout(next, 80));

describe("fault: past a plan that nobody has decided on", () => {
  it("still waits after the chat went on by itself (usage limit, restart, a later look)", async () => {
    const { engine, id, auto, begun, waiting, planned, planStatus, turns } = setup();
    await planned();
    auto("News");
    engine.goOn(id, "Go on");
    (await begun(2)).finish();
    await aMoment();
    expect(planStatus()).toBe("ready");
    expect(waiting()).toEqual(["News"]);
    expect(turns).toHaveLength(2);
  });

  it("still waits after the person only compacted the chat", async () => {
    const { tell, auto, waiting, planned, planStatus, turns } = setup();
    await planned();
    auto("News");
    tell("compact");
    await aMoment();
    expect(planStatus()).toBe("ready");
    expect(waiting()).toEqual(["News"]);
    expect(turns).toHaveLength(1);
  });

  it("still waits after a scheduled task ran in this chat", async () => {
    const { tasks, save, id, auto, begun, waiting, planned, planStatus, turns } = setup();
    await planned();
    auto("News");
    tasks.runNow(save({ sessionId: id }).id);
    (await begun(2)).finish();
    await aMoment();
    expect(planStatus()).toBe("ready");
    expect(waiting()).toEqual(["News"]);
    expect(turns).toHaveLength(2);
  });
});

describe("fault: held back for a message that failed", () => {
  it("goes out once the person's message has got through", async () => {
    const { tell, auto, session, begun, idle, waiting } = setup();
    tell("send", { text: "Mine" });
    const first = await begun(1);
    first.input.onEvent({ type: "session.error", message: "Not logged in" });
    first.finish();
    await idle();
    expect(auto("News").waits).toBe(true);
    tell("send", { text: "", retryBlockId: session().blocks[0].id });
    const second = await begun(2);
    second.input.onEvent({ type: "message.delta", text: "Done." });
    second.finish();
    await aMoment();
    expect(waiting()).toEqual([]);
  });
});

describe("held", () => {
  it("a run between looking and saving does not make the machine refuse the change", async () => {
    const { tasks, save, begun } = setup();
    const { id, updatedAt, nextRunAt } = save();
    tasks.look(nextRunAt);
    (await begun(1)).finish();
    expect(save({ id, name: "Other", madeFrom: updatedAt }).name).toBe("Other");
  });

  it("a refused change leaves the task as it is, and one made from the newest state is taken", async () => {
    const { tasks, save } = setup();
    const { id, updatedAt } = save();
    await aMoment();
    const now = tasks.setEnabled(id, false);
    expect(() => save({ id, name: "Other", madeFrom: updatedAt })).toThrow(/changed meanwhile/);
    expect(tasks.list()[0]).toEqual(now);
    expect(save({ id, name: "Other", enabled: false, madeFrom: now.updatedAt })).toMatchObject({ name: "Other", enabled: false });
  });

  it("the person's own message passes a plan, and what a program sent follows it", async () => {
    const { tell, auto, begun, planned, turns } = setup();
    await planned();
    auto("News");
    tell("queue", { text: "Smaller" });
    (await begun(2)).finish();
    expect(turns[1].input.text).toBe("Smaller");
    expect((await begun(3)).input.text).toContain("News");
    turns[2].finish();
  });

  it("a plan made after the person's question is the one that counts", async () => {
    const { tell, auto, begun, idle, waiting, planned, turns } = setup();
    await planned();
    tell("send", { text: "Shorter", intent: "plan" });
    const { input, finish } = await begun(2);
    input.onEvent({ type: "plan", text: "1. Less", streaming: false });
    finish();
    await idle();
    auto("News");
    await aMoment();
    expect(waiting()).toEqual(["News"]);
    expect(turns).toHaveLength(2);
  });
});
