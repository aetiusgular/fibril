// Review of messages that a program on the machine sends. A failing test is a fault.
import { afterEach, describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { formatSessionTitle, sessionDisplayTitle } from "../src/features/sessions/model/session";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import { HostEngine } from "./engine";
import type { HostProvider } from "./providers";
import { HostStore } from "./store";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

let n = 0;
function setup(more: Partial<HostProvider> = {}) {
  const directory = mkdtempSync(join(tmpdir(), "fibril-review-"));
  const store = new HostStore(join(directory, "host.db"));
  const project = store.addProject(directory, "Test");
  const turns: Array<{ input: SendTurnInput; finish: () => void }> = [];
  const provider: HostProvider = {
    send: vi.fn((input) => new Promise<void>((resolve) => void turns.push({ input, finish: resolve }))),
    cancel: vi.fn(async () => turns.at(-1)?.finish()),
    stop: vi.fn(async () => turns.at(-1)?.finish()),
    bind: vi.fn(), approve: vi.fn(), answer: vi.fn(),
    ...more,
  };
  const host = { engine: new HostEngine(store, { codex: provider }) };
  const id = host.engine.command({ type: "create", commandId: "create", projectId: project.id, harness: "codex", model: "codex:test", runtimeMode: "supervised" }).sessionId;
  cleanups.push(async () => {
    await host.engine.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const restart = async () => {
    await host.engine.close();
    host.engine = new HostEngine(store, { codex: provider });
  };
  const tell = (type: string, rest: object = {}) => host.engine.command({ type, commandId: `c${++n}`, sessionId: id, ...rest });
  const auto = (text: string) => host.engine.sendAutomatic(id, text);
  const session = () => store.session(id).session;
  const begun = async (count: number) => {
    await vi.waitFor(() => expect(turns).toHaveLength(count));
    return turns[count - 1];
  };
  const idle = () => vi.waitFor(() => { expect(store.session(id).status).not.toBe("running"); expect(host.engine.runningCount()).toBe(0); });
  const waiting = () => (session().queuedMessages ?? []).map(({ text }) => text);
  /** A plan that the person has not decided on. */
  const planned = async () => {
    tell("send", { text: "Plan it", intent: "plan" });
    const { input, finish } = await begun(1);
    input.onEvent({ type: "plan", text: "1. Build", streaming: false });
    finish();
    await idle();
  };
  const plan = () => session().blocks.find(({ role }) => role === "plan")!;
  return { store, host, restart, tell, auto, session, begun, idle, waiting, planned, plan, turns, id };
}
/** Long enough for a turn that should not begin. */
const aMoment = () => new Promise((next) => setTimeout(next, 60));

describe("fault: the chat's name", () => {
  it("finds a chat by the name that the person gave it in Fibril", () => {
    const { host, id, session } = setup();
    // What App.tsx sends when a chat on a machine is renamed.
    host.engine.updateSession(id, { title: formatSessionTitle("codex", "Driver") });
    expect(sessionDisplayTitle(session().title, "codex")).toBe("Driver");
    expect(host.engine.sendAutomatic("Driver", "Lane 2 is done").sessionId).toBe(id);
  });
});

describe("fault: past a plan that waits for the person", () => {
  it("lets only the one message past that the person pressed Send now on", async () => {
    const { tell, auto, session, begun, idle, waiting, planned, plan, turns } = setup();
    await planned();
    auto("A");
    auto("B");
    tell("queueSteer", { messageId: session().queuedMessages![0].id });
    (await begun(2)).finish();
    await aMoment();
    expect(plan().plan?.status).toBe("ready");
    expect(waiting()).toEqual(["B"]);
    expect(turns).toHaveLength(2);
    await idle();
  });

  it("still waits when the person only asked about the plan, in plan mode", async () => {
    const { tell, auto, begun, waiting, planned, plan, turns } = setup();
    await planned();
    auto("Go on");
    tell("queue", { text: "Why step 1?", intent: "plan" });
    const { input, finish } = await begun(2);
    input.onEvent({ type: "message.delta", text: "Because it comes first." });
    finish();
    await aMoment();
    expect(plan().plan?.status).toBe("ready");
    expect(waiting()).toEqual(["Go on"]);
    expect(turns).toHaveLength(2);
  });
});

describe("fault: Send now while the turn that made the plan still runs", () => {
  it("sends the message the turn was stopped for", async () => {
    const { tell, auto, session, begun, waiting } = setup();
    tell("send", { text: "Plan it", intent: "plan" });
    const { input } = await begun(1);
    input.onEvent({ type: "plan", text: "1. Build", streaming: false });
    auto("News");
    // This agent takes nothing into a running turn, so it is stopped.
    tell("queueSteer", { messageId: session().queuedMessages![0].id });
    await aMoment();
    expect(waiting()).toEqual([]);
    expect((await begun(2)).input.text).toContain("News");
  });
});

describe("fault: after a turn that failed", () => {
  it("leaves the person's failed message to be sent again", async () => {
    const { tell, auto, session, begun, idle, turns } = setup();
    tell("send", { text: "Mine" });
    const { input, finish } = await begun(1);
    input.onEvent({ type: "session.error", message: "Not logged in" });
    finish();
    await idle();
    const failed = session().blocks[0].id;
    auto("News");
    await aMoment();
    turns.at(-1)!.finish();
    await idle();
    expect(() => tell("send", { text: "", retryBlockId: failed })).not.toThrow();
  });
});

describe("fault: an older host program still runs", () => {
  it("says to start it again, also for a text that is longer than it reads", async () => {
    const directory = mkdtempSync(join(tmpdir(), "fibril-review-old-"));
    // As the lifecycle handler was before this change.
    const old = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => { body += String(chunk); if (body.length > 1_024) request.destroy(); });
      request.on("end", () => response.writeHead(400).end());
    });
    await new Promise<void>((next) => old.listen(0, "127.0.0.1", next));
    cleanups.push(() => { old.closeAllConnections(); old.close(); rmSync(directory, { recursive: true, force: true }); });
    const { port } = old.address() as AddressInfo;
    writeFileSync(join(directory, "running.json"), JSON.stringify({ pid: process.pid, port, secret: "s" }));
    const say = (text: string) => new Promise<string>((next) => {
      const child = execFile(process.execPath, [resolve("build/host/host.mjs"), "chat", "send", "Driver", "--data-dir", directory], { timeout: 10_000 }, (_failed, _out, error) => next(error));
      child.stdin!.on("error", () => {});
      child.stdin!.end(text);
    });
    expect(await say("Short")).toContain("Start it again");
    expect(await say("x".repeat(100_000))).toContain("Start it again");
  });
});

describe("held", () => {
  it("a usage limit holds it, and the chat that goes on takes it after", async () => {
    const { host, id, auto, tell, begun, idle, waiting, turns } = setup();
    tell("send", { text: "Work" });
    const { input, finish } = await begun(1);
    input.onEvent({ type: "usage.limited" });
    finish();
    await idle();
    expect(auto("News").waits).toBe(true);
    await aMoment();
    expect(turns).toHaveLength(1);
    host.engine.goOn(id, "Go on");
    (await begun(2)).finish();
    expect((await begun(3)).input.text).toContain("News");
    expect(waiting()).toEqual([]);
    turns.at(-1)!.finish();
  });

  it("the person's edit of a waiting message keeps the ones behind it back", async () => {
    const { tell, auto, session, begun, idle, waiting, turns } = setup();
    tell("send", { text: "Work" });
    const { finish } = await begun(1);
    tell("queue", { text: "Mine" });
    const messageId = session().queuedMessages![0].id;
    tell("queueEdit", { messageId, text: "Mine", hold: true });
    finish();
    await idle();
    auto("News");
    await aMoment();
    expect(waiting()).toEqual(["Mine", "News"]);
    expect(turns).toHaveLength(1);
    tell("queueEdit", { messageId, text: "Mine, better" });
    expect((await begun(2)).input.text).toBe("Mine, better");
    turns.at(-1)!.finish();
    expect((await begun(3)).input.text).toContain("News");
    turns.at(-1)!.finish();
  });

  it("an approved plan is built before a waiting message goes, and once", async () => {
    const { tell, auto, begun, planned, plan, turns } = setup();
    await planned();
    auto("News");
    tell("send", { text: "Build the approved plan", intent: "build", planBlockId: plan().id });
    (await begun(2)).finish();
    const last = await begun(3);
    expect(plan().plan?.status).toBe("built");
    expect(last.input.text).toContain("News");
    last.finish();
    await aMoment();
    expect(turns).toHaveLength(3);
  });

  it.each(Array.from({ length: 40 }, (_, seed) => seed + 1))("loses nothing, sends nothing twice and keeps the order, whatever happens (%i)", async (seed) => {
    let state = seed * 2_654_435_761 >>> 0;
    const pick = (most: number) => (state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) % most;
    const { host, restart, tell, auto, session, turns, waiting, store, id } = setup();
    const sent: string[] = [];
    const running = () => store.session(id).status === "running";
    for (let step = 0; step < 40; step++) {
      const text = `[${step}]`;
      const what = pick(9);
      if (what < 3) { try { auto(text); sent.push(text); } catch (reason) { expect(String(reason)).toMatch(/20 automatic/); } }
      else if (what === 3) { tell("queue", { text }); sent.push(text); }
      else if (what === 4 && running()) turns.at(-1)?.finish();
      else if (what === 5 && running() && turns.length) { turns.at(-1)!.input.onEvent({ type: "session.error", message: "It broke" }); turns.at(-1)!.finish(); }
      else if (what === 6 && running()) tell("cancel", { runId: store.session(id).runId });
      else if (what === 7) tell("queueResume");
      else if (what === 8 && pick(3) === 0) await restart();
      if (pick(2)) await new Promise((next) => setTimeout(next, pick(6)));
    }
    for (let left = 0; left < 200 && (waiting().length || host.engine.runningCount()); left++) {
      if (!running()) tell("queueResume");
      await new Promise((next) => setTimeout(next, 5));
      turns.at(-1)?.finish();
      await new Promise((next) => setTimeout(next, 5));
    }
    expect(waiting()).toEqual([]);
    expect(session().blocks.filter(({ role }) => role === "user").map(({ text }) => text)).toEqual(sent);
    const given = turns.map(({ input }) => /\[\d+\]/.exec(input.text)![0]);
    expect(new Set(given).size).toBe(given.length);
  });
});
