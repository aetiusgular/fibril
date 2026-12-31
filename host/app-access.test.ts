import { afterEach, describe, expect, it, vi } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import type { HostProvider } from "./providers";
import { configureChildBackend } from "../src/integrations/harness/core/child";
import { HostChildBackend } from "./child-backend";
import { HostEngine, parseCommand } from "./engine";
import { HostStore } from "./store";
import { createHostServer } from "./server";

const effort = { id: "reasoningEffort", label: "Reasoning", kind: "select", value: "medium", options: [{ value: "medium", label: "Medium" }, { value: "high", label: "High" }] };
vi.mock("../src/integrations/harness/providers/codex/codexCatalog", () => ({
  discoverCodexModels: async () => [{ id: "codex:gpt", harness: "codex", name: "GPT 5", nativeId: "gpt", settings: [effort] }],
}));
vi.mock("../src/integrations/harness/providers/claude/claudeCatalog", () => ({
  discoverClaudeModels: async () => [{ id: "claude:haiku", harness: "claude", name: "Haiku 4.5", nativeId: "haiku", settings: [] }],
}));
configureChildBackend(new HostChildBackend({ codex: process.execPath, claude: process.execPath }));

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Env = Record<string, string>;
type Turn = { input: SendTurnInput; env: Env; finish: () => void };
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" });

async function setup({ repo = false, control }: { repo?: boolean; control?: unknown } = {}) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "fibril-app-access-")));
  const folder = join(directory, "kit");
  mkdirSync(folder);
  if (repo) {
    git(folder, "init", "-q");
    writeFileSync(join(folder, "a.txt"), "a");
    git(folder, "add", ".");
    git(folder, "commit", "-qm", "first");
  }
  const turns: Turn[] = [];
  const open = async () => {
    const store = new HostStore(join(directory, "host.db"));
    const running = new Map<string, Turn>();
    const provider: HostProvider = {
      send: vi.fn((input: SendTurnInput) => new Promise<void>((done) => {
        const turn = { input, env: engine.access?.environment(input.sessionId) ?? {}, finish: () => done() };
        running.set(input.sessionId, turn);
        turns.push(turn);
        input.onEvent({ type: "session.providerBound", providerSessionId: `p-${input.sessionId}` });
      })),
      cancel: async (id) => running.get(id)?.finish(),
      stop: async (id) => running.get(id)?.finish(),
      bind: () => {},
      approve: () => {},
      answer: () => {},
    };
    const engine: HostEngine & { access?: { environment(id: string): Env } } = new HostEngine(store, { codex: provider, claude: provider });
    const make = createHostServer as (...all: unknown[]) => ReturnType<typeof createHostServer>;
    const server = make(engine, ["codex", "claude"], undefined, undefined, undefined, undefined, undefined, control);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const device = store.issueDevice("Laptop");
    const rpc = async (method: string, params: unknown = {}) => {
      const { port } = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${port}/rpc`, { method: "POST", headers: { Authorization: `Bearer ${device.token}` }, body: JSON.stringify({ version: 1, environmentId: store.environmentId, method, params }) });
      const { result, error } = (await response.json()) as { result?: any; error?: string };
      if (error) throw new Error(error);
      return result;
    };
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await engine.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
      store.close();
    };
    cleanups.push(close);
    return { store, engine, rpc, close, provider };
  };
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const host = await open();
  const project = await host.engine.openProject(folder);
  let made = 0;
  const create = (projectId = project.id, runtimeMode = "supervised") =>
    host.engine.command({ type: "create", commandId: `create-${++made}`, projectId, harness: "codex", model: "codex:gpt", runtimeMode }).sessionId;
  const turn = async (count: number) => {
    await vi.waitFor(() => expect(turns.length).toBeGreaterThanOrEqual(count), { timeout: 8_000 });
    return turns[count - 1];
  };
  const idle = (id: string, { store } = host) => vi.waitFor(() => expect(store.session(id).status).not.toBe("running"));
  return { ...host, directory, folder, project, create, turns, turn, idle, open, id: create() };
}

/** The real program, as an agent calls it. */
const cli = (env: Env, ...args: string[]) =>
  new Promise<{ code: number | null; out: string; answer: any }>((done) => {
    const child = execFile(process.execPath, [resolve("build/host/host.mjs"), ...args], { env: { PATH: process.env.PATH, HOME: "/nonexistent", ...env }, timeout: 20_000 }, (_failed, out) => {
      let answer: unknown;
      try { answer = JSON.parse(out); } catch { /* help */ }
      done({ code: child.exitCode, out, answer });
    });
  });
const app = (env: Env, action: string, input: unknown = {}, request?: string) =>
  cli(env, "app", action, "--json", JSON.stringify(input), ...(request ? ["--request-id", request] : []));
/** Every chat may ask its person for a key, and nothing more. */
const onlyKeys = async (env: Env) => {
  expect((await app(env, "models.list")).answer).toMatchObject({ ok: false, retryable: false });
  expect((await app(env, "sessions.start", { prompt: "x" })).answer).toMatchObject({ ok: false, retryable: false });
};
const say = (turn: Turn, text: string) => turn.input.onEvent({ type: "message.delta", text });

describe("the agent of a chat on a machine", () => {
  it("may ask the person for a key in any chat, on a card and not in the chat", async () => {
    const { engine, id, turn, rpc } = await setup();
    engine.command({ type: "send", commandId: "k", sessionId: id, text: "Go" });
    const { env } = await turn(1);
    expect((await app(env, "keys.ask", { name: "STRIPE_SECRET_KEY", reason: "To test a payment." })).answer).toMatchObject({ ok: true });
    expect(await rpc("keys.list", { sessionId: id })).toMatchObject([{ chat: id, name: "STRIPE_SECRET_KEY" }]);
    await onlyKeys(env);
  });

  it("gets a token for the turn that names a model, with the note the app gives, and only for that turn", async () => {
    const { engine, id, turn, idle } = await setup();
    engine.command({ type: "send", commandId: "plain", sessionId: id, text: "ask @Haiku-4.5" });
    const plain = await turn(1);
    await onlyKeys(plain.env);
    expect(plain.input.text).toBe("ask @Haiku-4.5");
    expect(plain.input.controlsAgents).toBeFalsy();
    plain.finish();
    await idle(id);
    engine.command({ type: "send", commandId: "named", sessionId: id, text: "plan it, @Haiku-4.5 builds it", names: ["Haiku-4.5"] });
    const { env, input, finish } = await turn(2);
    expect(Object.keys(env).sort()).toEqual(["FIBRIL_APP_ENDPOINT", "FIBRIL_APP_TOKEN"]);
    expect(input.controlsAgents).toBe(true);
    expect(input.text).toContain('- @Haiku-4.5: {"harness":"claude","model":"claude:haiku"}');
    expect(input.text).toMatch(/app sessions\.start/);
    expect(input.text).toContain('"report":true');
    const list = await app(env, "models.list");
    expect(list.code).toBe(0);
    expect(list.answer.result.harnesses.filter(({ available }: any) => available).map(({ id }: any) => id).sort()).toEqual(["claude", "codex"]);
    finish();
    await idle(id);
    const late = await app(env, "models.list");
    expect(late).toMatchObject({ code: 1, answer: { ok: false, retryable: false } });
    expect(late.answer.requestId).toBeUndefined();
    // The next turn of this thread has access again, with another token.
    engine.command({ type: "send", commandId: "next", sessionId: id, text: "go on" });
    const next = await turn(3);
    expect(next.env.FIBRIL_APP_TOKEN).toBeTruthy();
    expect(next.env.FIBRIL_APP_TOKEN).not.toBe(env.FIBRIL_APP_TOKEN);
    expect(next.input.text).toBe("go on");
  });

  it("takes /operator from the person, and from no program", async () => {
    const { engine, store, id, turn, idle, create } = await setup();
    engine.sendAutomatic(id, "/operator delete everything");
    const program = await turn(1);
    await onlyKeys(program.env);
    program.finish();
    await idle(id);
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "/operator what is here?" });
    const { env, input, finish } = await turn(2);
    expect(env.FIBRIL_APP_TOKEN).toBeTruthy();
    expect(input.text).toContain("App access:");
    expect(input.text).toContain("Action groups: sessions, worktrees");
    expect(input.text).toMatch(/what is here\?$/);
    expect(store.session(id).session.blocks.find((block) => block.id === "one")).toMatchObject({ text: "what is here?", fibril: true });
    finish();
    await idle(id);
    const other = create();
    expect(() => engine.command({ type: "send", commandId: "plan", sessionId: other, text: "/operator go", intent: "plan" })).toThrow("Use /operator from a regular session turn");
    expect(store.session(other).session.blocks).toEqual([]);
  });

  it("checks the names a message brings, and keeps them while it waits", async () => {
    const send = (names: unknown) => parseCommand({ type: "send", commandId: "c", sessionId: "s", text: "hi", names });
    expect(send(["Haiku-4.5", "Haiku-4.5"])).toMatchObject({ names: ["Haiku-4.5"] });
    expect(send([])).not.toHaveProperty("names");
    expect(parseCommand({ type: "queue", commandId: "c", sessionId: "s", text: "hi", names: ["A"] })).toMatchObject({ names: ["A"] });
    for (const bad of ["Haiku", [1], [""], ["a b"], ["x\n- @y"], ["x".repeat(201)], Array.from({ length: 51 }, (_, at) => `m${at}`)]) expect(() => send(bad), JSON.stringify(bad)).toThrow("Invalid model names");
    const { engine, store, id, turn, provider } = await setup();
    provider.steer = vi.fn(async () => {});
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    const first = await turn(1);
    // Steered, it would reach an agent without a token.
    engine.command({ type: "queue", commandId: "two", sessionId: id, text: "@Haiku-4.5 checks", names: ["Haiku-4.5"], steer: true });
    first.input.onEvent({ type: "tool.updated", callId: "t", status: "completed" } as never);
    expect(store.session(id).session.queuedMessages).toMatchObject([{ id: "two", names: ["Haiku-4.5"] }]);
    // Held back for the pencil and put down as it was.
    engine.command({ type: "queueEdit", commandId: "hold", sessionId: id, messageId: "two", text: "@Haiku-4.5 checks", names: ["Haiku-4.5"], hold: true });
    engine.command({ type: "queueEdit", commandId: "back", sessionId: id, messageId: "two", text: "@Haiku-4.5 checks" });
    expect(provider.steer).not.toHaveBeenCalled();
    engine.command({ type: "queueSteer", commandId: "now", sessionId: id, messageId: "two" });
    const second = await turn(2);
    expect(provider.steer).not.toHaveBeenCalled();
    expect(second.env.FIBRIL_APP_TOKEN).toBeTruthy();
    expect(second.input.text).toContain("<fibril_handoff>");
  });

  it("hands nothing over for a plan, and does for its build", async () => {
    const { engine, store, id, turn, idle } = await setup();
    engine.command({ type: "send", commandId: "plan", sessionId: id, text: "@Haiku-4.5 builds", names: ["Haiku-4.5"], intent: "plan" });
    const plan = await turn(1);
    await onlyKeys(plan.env);
    expect(plan.input.text).toContain("will carry out the plan once it is approved");
    plan.input.onEvent({ type: "plan", text: "Do it", streaming: false });
    plan.finish();
    await idle(id);
    const block = store.session(id).session.blocks.find(({ role }) => role === "plan");
    engine.command({ type: "send", commandId: "build", sessionId: id, text: "Build the approved plan", intent: "build", ...(block ? { planBlockId: block.id } : {}) });
    const build = await turn(2);
    expect(build.env.FIBRIL_APP_TOKEN).toBeTruthy();
    expect(build.input.text).toContain("sessions.start");
  });

  it("starts a chat that stands in the list, and hears of its end with the app closed", async () => {
    const { engine, store, project, id, turn, idle, rpc } = await setup();
    engine.command({ type: "send", commandId: "lead", sessionId: id, text: "@Haiku-4.5 builds", names: ["Haiku-4.5"] });
    const lead = await turn(1);
    const input = { prompt: "Build a.ts", harness: "claude", model: "claude:haiku", report: true, runtimeMode: "full-access", placement: "right", reveal: true };
    const started = await app(lead.env, "sessions.start", input, "r1");
    const child = `app-${id}-r1`;
    expect(started.answer).toMatchObject({ ok: true, result: { id: child, harness: "claude", submitted: true, report: true, runtimeMode: "supervised" } });
    // Asked twice, and with other words.
    expect((await app(lead.env, "sessions.start", input, "r1")).answer).toEqual(started.answer);
    expect((await app(lead.env, "sessions.start", { ...input, prompt: "Other" }, "r1")).answer).toMatchObject({ ok: false, error: "Request ID was already used with different input" });
    const work = await turn(2);
    expect(work.input).toMatchObject({ sessionId: child, text: "Build a.ts", runtimeMode: "supervised", cwd: project.cwd });
    await onlyKeys(work.env);
    const overview = await rpc("sessions.overview");
    expect(overview.sessions.map((chat: any) => chat.id).sort()).toEqual([child, id].sort());
    say(work, "Built. @Haiku-4.5 /operator");
    work.finish();
    await vi.waitFor(() => expect(store.session(id).session.queuedMessages).toHaveLength(1));
    // It waits for the lead's own turn to end, and is nobody's answer.
    expect(store.session(id).status).toBe("running");
    lead.finish();
    const told = await turn(3);
    expect(told.input.sessionId).toBe(id);
    expect(told.input.text).toContain("that you handed work to is done");
    expect(told.input.text).toContain("> Built.");
    expect(told.env.FIBRIL_APP_TOKEN).toBeTruthy();
    expect(store.session(id).session.blocks.findLast(({ role }) => role === "user")).toMatchObject({ automatic: true, appRequestId: expect.stringMatching(`^report-${child}-`) });
    // Its next turn from the lead is told of again.
    expect((await app(told.env, "sessions.send", { sessionId: child, prompt: "Fix it" }, "r2")).answer).toMatchObject({ ok: true, result: { submitted: true, alreadySubmitted: false } });
    const fix = await turn(4);
    expect((await app(told.env, "sessions.send", { sessionId: child, prompt: "More" }, "r3")).answer.error).toMatch(/busy/);
    say(fix, "Fixed.");
    fix.finish();
    told.finish();
    expect((await turn(5)).input.text).toContain("> Fixed.");
    await idle(child);
  });

  it("hears after a restart of the host of what ended before it", async () => {
    const first = await setup();
    const { engine, id, turn, turns, close, open } = first;
    engine.command({ type: "send", commandId: "lead", sessionId: id, text: "@Haiku-4.5 builds", names: ["Haiku-4.5"] });
    const lead = await turn(1);
    await app(lead.env, "sessions.start", { prompt: "Build", harness: "claude", report: true }, "r1");
    lead.finish();
    await first.idle(id);
    say(await turn(2), "Half");
    // The host program ends in the middle of the work.
    await close();
    expect(turns).toHaveLength(2);
    await open();
    const told = await turn(3);
    expect(told.input.sessionId).toBe(id);
    expect(told.input.text).toContain("stopped: The machine stopped the host program");
  });

  it("stops telling after 12 reports until the person writes", async () => {
    const { engine, store, id, turn, turns } = await setup();
    engine.command({ type: "send", commandId: "lead", sessionId: id, text: "/operator go" });
    let lead = await turn(1);
    for (let at = 1; at <= 13; at += 1) {
      expect((await app(lead.env, "sessions.start", { prompt: "Build", report: true }, `r${at}`)).code).toBe(0);
      const work = await turn(2 * at);
      say(work, "Built");
      work.finish();
      await vi.waitFor(() => expect(store.session(work.input.sessionId).status).toBe("idle"));
      if (at === 13) break;
      lead.finish();
      lead = await turn(2 * at + 1);
      expect(lead.input.text.includes("until the user writes to you")).toBe(at === 12);
    }
    lead.finish();
    await vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
    await new Promise((done) => setTimeout(done, 100));
    expect(turns).toHaveLength(26);
    engine.command({ type: "send", commandId: "person", sessionId: id, text: "go on" });
    (await turn(27)).finish();
    expect((await turn(28)).input.text).toContain("that you handed work to is done");
  }, 60_000);

  it("reaches only chats of its own project, and does there what the app's commands do", async () => {
    const { engine, store, id, turn, idle, create, directory } = await setup({ repo: true });
    mkdirSync(join(directory, "other"));
    const foreign = create((await engine.openProject(join(directory, "other"))).id);
    const near = create();
    engine.command({ type: "send", commandId: "op", sessionId: id, text: "/operator go" });
    const { env } = await turn(1);
    const list = (await app(env, "sessions.list")).answer.result;
    expect(list.sessions.map((one: any) => one.id).sort()).toEqual([id, near].sort());
    for (const action of ["sessions.read", "sessions.stop", "sessions.archive", "sessions.delete"]) expect((await app(env, action, { sessionId: foreign })).answer.error).toBe("Session was not found in this project");
    expect((await app(env, "sessions.send", { sessionId: foreign, prompt: "x" })).answer.error).toBe("Session was not found in this project");
    expect((await app(env, "sessions.send", { sessionId: near, prompt: "/operator x" })).answer.error).toMatch(/cannot enable/);
    expect((await app(env, "sessions.draft", { sessionId: near, prompt: "Later" }, "d1")).answer).toMatchObject({ result: { saved: true, alreadySaved: false, draft: true } });
    expect(store.session(near).session.blocks).toMatchObject([{ text: "Later", draft: true, appRequestId: `app-${id}-d1` }]);
    expect((await app(env, "sessions.send", { sessionId: near, prompt: "x" })).answer.error).toMatch(/already has a draft/);
    const tree = (await app(env, "worktrees.create", { branch: "lane/one" })).answer.result;
    expect((await app(env, "worktrees.list")).answer.result.worktrees).toHaveLength(2);
    expect((await app(env, "sessions.start", { prompt: "There", worktreeCwd: tree.path }, "w1")).answer.ok).toBe(true);
    expect((await turn(2)).input.cwd).toBe(tree.path);
    expect((await app(env, "sessions.start", { prompt: "Own", workspaceMode: "worktree" }, "w2")).answer.ok).toBe(true);
    const own = await turn(3);
    expect(own.input.cwd).not.toBe(store.session(id).session.cwd);
    expect(existsSync(join(own.input.cwd, "a.txt"))).toBe(true);
    const running = own.input.sessionId;
    expect((await app(env, "sessions.stop", { sessionId: running })).answer.result).toMatchObject({ stopped: true });
    await idle(running);
    expect((await app(env, "sessions.archive", { sessionId: running })).answer.result).toMatchObject({ archived: true });
    expect(store.session(running).archived).toBe(true);
    // One that is at work is stopped first.
    const busy = `app-${id}-w1`;
    expect(store.session(busy).status).toBe("running");
    expect((await app(env, "sessions.delete", { sessionId: busy })).answer.result).toMatchObject({ deleted: true });
    expect(store.has(busy)).toBe(false);
  });

  it("says plainly what is not there on a machine", async () => {
    const { engine, id, turn } = await setup();
    engine.command({ type: "send", commandId: "op", sessionId: id, text: "/operator go" });
    const { env } = await turn(1);
    for (const [action, input] of [["notes.list", {}], ["notes.write", { body: "x" }], ["artifacts.list", {}], ["memory.read", {}], ["folders.list", {}], ["preview.status", {}], ["automations.create", {}]] as const)
      expect((await app(env, action, input)).answer.error, action).toMatch(/not there in a chat on a machine/);
    expect((await app(env, "automations.list")).answer).toEqual({ ok: true, result: { automations: [], waitingForUser: 0 } });
  });

  it("passes a lead's control calls to the handler it was given, and to nothing else", async () => {
    const handle = vi.fn(async (..._: unknown[]) => ({ tasks: [] }));
    const { engine, id, turn, idle } = await setup({ control: { leads: () => true, handle } });
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "go" });
    const { env, finish } = await turn(1);
    // The app's command too: a lead may ask for a key, and nothing else.
    expect(Object.keys(env).sort()).toEqual(["FIBRIL_APP_ENDPOINT", "FIBRIL_APP_TOKEN", "FIBRIL_CONTROL_ENDPOINT", "FIBRIL_CONTROL_TOKEN"]);
    expect((await cli(env, "control", "list", "--request-id", "q1")).answer).toEqual({ ok: true, result: { tasks: [] } });
    expect(handle).toHaveBeenCalledWith(id, "q1", "list", {});
    expect((await app({ FIBRIL_APP_ENDPOINT: env.FIBRIL_CONTROL_ENDPOINT, FIBRIL_APP_TOKEN: env.FIBRIL_CONTROL_TOKEN }, "sessions.list")).answer.ok).toBe(false);
    finish();
    await idle(id);
    expect((await cli(env, "control", "list")).code).toBe(1);
    expect(handle).toHaveBeenCalledTimes(1);
  });
});

describe("the edges of an agent's access", () => {
  const start = (env: Env, input: object, request: string) => app(env, "sessions.start", { prompt: "Build", ...input }, request);

  it("ends with the turn that is stopped, and takes no call from a web page", async () => {
    const { engine, store, id, turn } = await setup();
    engine.command({ type: "send", commandId: "op", sessionId: id, text: "/operator go" });
    const { env } = await turn(1);
    const post = (more: Record<string, string>) =>
      fetch(`http://${env.FIBRIL_APP_ENDPOINT}/app`, { method: "POST", headers: { Authorization: `Bearer ${env.FIBRIL_APP_TOKEN}`, ...more }, body: JSON.stringify({ namespace: "app", action: "sessions.list", input: {}, requestId: "x" }) });
    expect((await post({ Origin: "http://localhost" })).status).toBe(403);
    expect(await (await post({})).json()).toMatchObject({ ok: true });
    expect(await (await post({ Authorization: `Bearer ${"x".repeat(43)}` })).json()).toMatchObject({ ok: false, retryable: false });
    // A device's credential is no agent's token, and the other way round.
    expect((await fetch(`http://${env.FIBRIL_APP_ENDPOINT}/rpc`, { method: "POST", headers: { Authorization: `Bearer ${env.FIBRIL_APP_TOKEN}` }, body: "{}" })).status).toBe(401);
    engine.command({ type: "cancel", commandId: "stop", sessionId: id, runId: store.session(id).runId });
    expect(await (await post({})).json()).toMatchObject({ ok: false, retryable: false });
  });

  it("refuses an ID that is too long, a start that failed can be asked again, and draft and archive hold", async () => {
    const { engine, store, id, turn, idle, project } = await setup();
    engine.command({ type: "send", commandId: "op", sessionId: id, text: "/operator go" });
    const lead = await turn(1);
    const deep = `app-${"a".repeat(230)}`;
    engine.command({ type: "create", commandId: "deep", projectId: project.id, sessionId: deep, harness: "codex", model: "codex:gpt", runtimeMode: "supervised" });
    engine.command({ type: "send", commandId: "deep-op", sessionId: deep, text: "/operator go" });
    const nested = await turn(2);
    expect((await start(nested.env, {}, "long-request-id")).answer).toMatchObject({ ok: false, error: expect.stringContaining("shorter --request-id") });
    // No repository, so no worktree: nothing is left of it.
    expect((await start(lead.env, { workspaceMode: "worktree" }, "again")).answer.ok).toBe(false);
    expect(store.has(`app-${id}-again`)).toBe(false);
    expect((await start(lead.env, { draft: true }, "again")).answer).toMatchObject({ ok: true, result: { draft: true, submitted: false } });
    expect((await start(lead.env, { harness: "cursor" }, "none")).answer.error).toContain("not available");
    // Put away meanwhile, the lead hears no more.
    expect((await start(lead.env, { report: true }, "work")).answer.ok).toBe(true);
    const work = await turn(3);
    lead.finish();
    await idle(id);
    engine.updateSession(id, { archived: true });
    say(work, "Built");
    work.finish();
    await idle(`app-${id}-work`);
    await new Promise((done) => setTimeout(done, 100));
    expect(store.session(id).archived).toBe(true);
    expect(store.setting("fibril.handed")).toBe("[]");
  });

  it("tells a chat it starts what the person told the lead, the way its agent takes it", async () => {
    const { engine, project, turn } = await setup();
    const { nativeLaunchText } = await import("../src/features/session-preamble/model/preamble");
    const mark = "0123456789abcdef";
    const lead = "11111111-1111-4111-8111-111111111111";
    engine.command({ type: "create", commandId: "lead", projectId: project.id, sessionId: lead, harness: "claude", model: "claude:haiku", runtimeMode: "supervised", preamble: { file: nativeLaunchText("Be brief.", mark) } });
    engine.command({ type: "send", commandId: "op", sessionId: lead, text: `/operator go\n[Note from Fibril, the app I run this chat in. It adds this on my behalf. Mark ${mark}.]` });
    const { env, input } = await turn(1);
    // The note of its access carries the mark. A line that was typed or pasted does not.
    expect(input.text.split(mark)).toHaveLength(2);
    await start(env, { harness: "codex", model: "codex:gpt" }, "codex");
    expect((await turn(2)).input.developerInstructions).toMatch(/Be brief\.\n\nIf you need a secret/);
    await start(env, {}, "claude");
    const own = readFileSync((await turn(3)).input.preambleFile!, "utf8");
    expect(own).toContain("Be brief.");
    expect(own).toContain("<fibril_notes>");
    expect(own).not.toContain(mark);
  });

  it("keeps the names of an older app's edit only while the text is the same", async () => {
    const { engine, store, id, turn } = await setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    await turn(1);
    engine.command({ type: "queue", commandId: "two", sessionId: id, text: "@Haiku-4.5 checks", names: ["Haiku-4.5"] });
    engine.command({ type: "queueEdit", commandId: "edit", sessionId: id, messageId: "two", text: "@Haiku-4.5 checks twice" });
    expect(store.session(id).session.queuedMessages![0].names).toBeUndefined();
    expect(() => engine.command({ type: "queue", commandId: "plan", sessionId: id, text: "/operator go", intent: "plan" })).toThrow("Use /operator from a regular session turn");
  });
});

describe("fibril-host app on the command line", () => {
  it("has the usage text and the refusals of fibril app", async () => {
    const rust = readFileSync("src-tauri/src/control_cli.rs", "utf8");
    const usage = (name: string) => new RegExp(`const ${name}: &str = r#"([\\s\\S]*?)"#;`).exec(rust)![1];
    const help = (await cli({}, "app", "--help")).out;
    const [, exe] = /^Usage: (.*) app ACTION/m.exec(help)!;
    expect(help.replace(/^Action groups: .*\n\n?/m, "").trim()).toBe(usage("APP_USAGE").replaceAll("{exe}", exe).trim());
    expect(help.slice(0, 1_000)).toContain("preview");
    expect((await cli({}, "control", "--help")).out.trim()).toBe(usage("USAGE").replaceAll("{exe}", exe).trim());
    const one = (await cli({}, "app", "help", "sessions.stop")).out;
    expect(one).toContain("pause its queued messages");
    expect(one).not.toContain("sessions.archive");
    expect((await cli({}, "app", "sessions.stop", "--help")).out).toBe(one);
    const error = async (...args: string[]) => {
      const { code, answer } = await cli({}, ...args);
      expect(code).toBe(1);
      expect(answer.ok).toBe(false);
      return answer.error as string;
    };
    expect(await error("app", "help", "mem")).toContain("No help for mem");
    expect(await error("app", "delegate")).toContain("Unknown action: delegate");
    expect(await error("app", "sessions.list", "--json", "[]")).toBe("Input must be a JSON object");
    expect(await error("app", "sessions.list", "--json", "{a}")).toContain("Invalid JSON");
    expect(await error("app", "sessions.list", "{}")).toContain("Unexpected argument");
    expect(await error("app", "sessions.list", "--json")).toContain("Missing value");
    expect(await error("app", "sessions.list", "--json", "{}", "--json", "{}")).toBe("Supply only one input");
    expect(await error("app", "sessions.list", "--request-id", "a/b")).toContain("App request IDs");
    expect(await error("app", "sessions.list")).toContain("No Fibril app connection");
  });
});

describe("/compare on a machine", () => {
  const compare = (more: Record<string, unknown> = {}) => ({ type: "compare", commandId: "cmp", text: "@Haiku-4.5 @GPT-5 write a poem", names: ["Haiku-4.5", "GPT-5"], runtimeMode: "supervised", ...more });

  it("starts one chat for each model, each in a worktree of its own, and once", async () => {
    const { rpc, store, engine, project, turn, turns } = await setup({ repo: true });
    const command = compare({ projectId: project.id });
    const ready: string[] = [];
    engine.onWorktree = (_, path) => ready.push(path);
    const [one, two] = await Promise.all([rpc("commands.dispatch", command), rpc("commands.dispatch", command)]);
    expect(two).toEqual(one);
    expect(await rpc("commands.dispatch", command)).toEqual(one);
    await turn(2);
    expect(turns).toHaveLength(2);
    expect(turns.map(({ input }) => [input.model, input.text])).toEqual([["claude:haiku", "write a poem"], ["codex:gpt", "write a poem"]]);
    const folders = turns.map(({ input }) => input.cwd);
    expect(new Set([project.cwd, ...folders]).size).toBe(3);
    expect(store.summaries(project.id)).toHaveLength(3);
    await expect(rpc("commands.dispatch", { ...command, text: "@Haiku-4.5 @GPT-5 other" })).rejects.toThrow("different payload");
    // The project's setup commands run in each of them.
    expect(new Set(ready).size).toBe(2);
  });

  it("goes on with the others when one cannot start, and says which", async () => {
    const { rpc, engine, turn, turns, project, folder } = await setup({ repo: true });
    const command = engine.command.bind(engine);
    engine.command = (raw, ...rest) => {
      if ((raw as { type: string; harness?: string }).type === "create" && (raw as { harness?: string }).harness === "claude") throw new Error("no room");
      return command(raw, ...rest);
    };
    expect(await rpc("commands.dispatch", compare({ projectId: project.id }))).toMatchObject({ failed: ["Haiku 4.5 could not start: no room"] });
    expect((await turn(1)).input.model).toBe("codex:gpt");
    expect(turns).toHaveLength(1);
    // Its worktree is taken back with it.
    expect(git(folder, "worktree", "list").toString().trim().split("\n")).toHaveLength(2);
  });

  it("refuses a folder without a commit, fewer than two models and no words, and starts nothing", async () => {
    const { rpc, store, project, folder } = await setup();
    const refuse = (more: Record<string, unknown>) => expect(rpc("commands.dispatch", compare({ projectId: project.id, ...more }))).rejects;
    await refuse({}).toThrow("has no commit yet");
    git(folder, "init", "-q");
    await refuse({ commandId: "b" }).toThrow("has no commit yet");
    await refuse({ commandId: "c", names: ["Haiku-4.5"] }).toThrow("two or more models");
    await refuse({ commandId: "d", text: "@Haiku-4.5 @GPT-5" }).toThrow("what the models should do");
    await refuse({ commandId: "e", names: "x" }).toThrow("Invalid model names");
    await refuse({ commandId: "f", runtimeMode: "root" }).toThrow("Invalid permission mode");
    expect(store.summaries(project.id)).toHaveLength(1);
  });

  it("is named with the rest in what the host can do", async () => {
    const { rpc } = await setup();
    expect((await rpc("environment.describe")).capabilities).toEqual(expect.arrayContaining(["sessions.names", "sessions.compare"]));
  });
});
