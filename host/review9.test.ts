import { afterEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import { configureChildBackend } from "../src/integrations/harness/core/child";
import { planNames } from "../src/features/model-handoff/model/modelMentions";
import type { OrchestrationProposal } from "../src/features/orchestration/model/orchestrationPlan";
import { HostChildBackend } from "./child-backend";
import { HostEngine } from "./engine";
import { HostFeatures } from "./features";
import { createHostWorktree } from "./git-worktrees";
import { HostGoOn } from "./go-on";
import { HostOrchestrator } from "./orchestrator";
import { HostPrWatches } from "./pr-watch";
import type { HostProvider } from "./providers";
import { createHostServer } from "./server";
import { HostStore } from "./store";
import { HostTasks } from "./tasks";

vi.mock("../src/integrations/harness/providers/codex/codexCatalog", () => ({ discoverCodexModels: async () => [{ id: "codex:one", harness: "codex", name: "One", nativeId: "one", settings: [] }] }));
vi.mock("../src/integrations/harness/providers/claude/claudeCatalog", () => ({ discoverClaudeModels: async () => [{ id: "claude:haiku", harness: "claude", name: "Haiku 4.5", nativeId: "haiku", settings: [] }] }));
configureChildBackend(new HostChildBackend({ codex: process.execPath, claude: process.execPath }));

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
type Turn = { id: string; input: SendTurnInput; env: Record<string, string>; ended: boolean; finish(): void };

/** The host program as `cli.ts` puts it together, one life after the other on the same data. */
function machine() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fibril-review9-")));
  const repo = join(root, "repo");
  const data = join(root, "data");
  mkdirSync(repo);
  mkdirSync(data);
  git(repo, "init", "-q", "-b", "main");
  for (const name of ["a.txt", "b.txt"]) writeFileSync(join(repo, name), name);
  writeFileSync(join(repo, ".gitignore"), "results\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "start");
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const open = async () => {
    const store = new HostStore(join(data, "host.db"));
    const project = store.addProject(repo, "Repo");
    const turns: Turn[] = [];
    const end = async (id: string) => turns.filter((turn) => turn.id === id).forEach((turn) => turn.finish());
    const orchestration = new HostOrchestrator(store, "/opt/fibril-host");
    const provider: HostProvider = {
      send: (input) => new Promise<void>((done) => {
        const id = input.sessionId;
        const turn: Turn = { id, input, env: { ...engine.access?.environment(id), ...orchestration.env(id) }, ended: false, finish: () => { turn.ended = true; done(); } };
        turns.push(turn);
      }),
      cancel: end,
      stop: end,
      bind: () => {},
      approve: () => {},
      answer: () => {},
    };
    const engine: HostEngine = new HostEngine(store, orchestration.providers({ codex: provider, claude: provider }));
    const tasks = new HostTasks(store, engine);
    const goOn = new HostGoOn(store, engine);
    const features = new HostFeatures(store, engine);
    orchestration.attach(engine);
    const server = createHostServer(engine, ["codex", "claude"], undefined, tasks, undefined, orchestration, features);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    await orchestration.start();
    goOn.start();
    const { token } = store.issueDevice("Laptop");
    const { port } = server.address() as { port: number };
    const rpc = async (method: string, params: unknown = {}) => {
      const response = await fetch(`http://127.0.0.1:${port}/rpc`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ version: 1, environmentId: store.environmentId, method, params }) });
      const { result, error } = (await response.json()) as { result?: any; error?: string };
      if (error) throw new Error(error);
      return result;
    };
    let asked = 0;
    const app = async ({ env }: Turn, action: string, input: unknown = {}) =>
      (await (await fetch(`http://${env.FIBRIL_APP_ENDPOINT}/app`, { method: "POST", headers: { Authorization: `Bearer ${env.FIBRIL_APP_TOKEN}` }, body: JSON.stringify({ namespace: "app", action, input, requestId: `r${++asked}` }) })).json()) as { ok: boolean; result?: any; error?: string };
    const chat = (more: Record<string, unknown> = {}) =>
      engine.command({ type: "create", commandId: crypto.randomUUID(), projectId: project.id, harness: "codex", model: "codex:one", runtimeMode: "auto", ...more }).sessionId;
    const send = (sessionId: string, text: string, more: Record<string, unknown> = {}) => rpc("commands.dispatch", { type: "send", commandId: crypto.randomUUID(), sessionId, text, ...more });
    const turn = (id: string) => vi.waitFor(() => {
      const found = turns.findLast((one) => one.id === id && !one.ended);
      expect(found).toBeDefined();
      return found!;
    }, { timeout: 8_000 });
    const idle = (id: string) => vi.waitFor(() => expect(store.session(id).status).not.toBe("running"));
    const card = (id: string) => store.session(id).session.blocks.findLast((block) => block.orchestration) as { id: string; orchestration: OrchestrationProposal };
    /** A run whose one worker is at work. */
    const run = async (lead: string) => {
      await send(lead, "Improve it", { intent: "orchestrate" });
      const planning = await turn(lead);
      planning.input.onEvent({ type: "message.delta", text: `<fibril_proposal>${JSON.stringify({ title: "Both", summary: "One", tasks: [{ id: "one", title: "one", prompt: "Do it", harness: "codex", model: "codex:one", files: ["a.txt"], dependsOn: [] }] })}</fibril_proposal>` });
      planning.finish();
      await vi.waitFor(() => expect(card(lead).orchestration.status).toBe("ready"));
      await rpc("orchestration.run", { action: "confirm", sessionId: lead, blockId: card(lead).id });
      const task = () => orchestration.runs.run(lead)!.tasks[0];
      return { task, worker: await turn(task().sessionId), lead: await turn(lead) };
    };
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      goOn.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
      await orchestration.close();
      await engine.close();
      store.close();
    };
    cleanups.push(close);
    return { store, project, engine, orchestration, features, turns, turn, idle, rpc, app, chat, send, run, close };
  };
  return { root, repo, data, open };
}

it("stops the run of a lead that another chat's agent deletes, and gives its checkout back", async () => {
  const { open } = machine();
  const { store, chat, send, run, turn, idle, app } = await open();
  const lead = chat();
  const operator = chat({ worktreeCwd: (await createHostWorktree(store.projects()[0].cwd, "beside", "HEAD", false)).path });
  const going = await run(lead);
  going.lead.finish();
  await idle(lead);
  await send(operator, "/operator tidy the chats");
  expect(await app(await turn(operator), "sessions.delete", { sessionId: lead })).toMatchObject({ ok: true });
  expect(store.has(lead)).toBe(false);
  // The person's own Delete does both of these.
  await new Promise((done) => setTimeout(done, 1_000));
  expect.soft(going.worker.ended, "the worker goes on with nobody to look at it").toBe(true);
  going.worker.finish();
  await new Promise((done) => setTimeout(done, 1_000));
  const said = await send(chat(), "Hello").then(() => "sent", (error) => String(error));
  expect(said, "a new chat in the checkout").toBe("sent");
});

it("does not delete the checkout of a lead whose workers are at work", async () => {
  const { repo, open } = machine();
  const { chat, run, idle, rpc } = await open();
  const { path } = await createHostWorktree(repo, "lead", "HEAD", false);
  const lead = chat({ worktreeCwd: path });
  const going = await run(lead);
  going.lead.finish();
  await idle(lead);
  expect(going.worker.ended).toBe(false);
  await rpc("worktrees.remove", { cwd: repo, path, force: false, keepSessions: true }).catch(() => undefined);
  expect(existsSync(path)).toBe(true);
});

it("keeps the worktree of a cancelled worker while a file that git ignores is only there", async () => {
  const { open } = machine();
  const { chat, run, orchestration } = await open();
  const lead = chat();
  const { task, worker } = await run(lead);
  const { cwd } = worker.input;
  // A command wrote it: no edit tool said so.
  mkdirSync(join(cwd, "results"));
  writeFileSync(join(cwd, "results", "measured.csv"), "an hour of work");
  worker.finish();
  await vi.waitFor(() => expect(task().status).toBe("completed"));
  await orchestration.handle(lead, "drop", "cancel", { taskId: task().id });
  expect(existsSync(join(cwd, "results", "measured.csv"))).toBe(true);
});

it("builds a plan with the models of its own request, as a chat on this computer does", async () => {
  const { open } = machine();
  const { store, chat, send, turn, idle } = await open();
  const id = chat();
  const plan = async (text: string, names?: string[]) => {
    await send(id, text, { intent: "plan", ...(names ? { names } : {}) });
    const planning = await turn(id);
    planning.input.onEvent({ type: "plan", text: `Plan: ${text}` } as never);
    planning.finish();
    await idle(id);
    return store.session(id).session.blocks.findLast(({ role }) => role === "plan")!.id;
  };
  const build = async (planBlockId: string) => {
    await send(id, "Build approved plan", { intent: "build", planBlockId });
    const building = await turn(id);
    building.finish();
    await idle(id);
    return building.input.text;
  };
  await plan("@Haiku-4.5 builds it", ["Haiku-4.5"]);
  const shorter = await plan("Make it shorter");
  expect(planNames(store.session(id).session.blocks, shorter)).toEqual(["Haiku-4.5"]);
  expect(await build(shorter)).toContain("@Haiku-4.5");
});

it("gives no other model work for an older plan that named none", async () => {
  const { open } = machine();
  const { store, chat, send, turn, idle } = await open();
  const id = chat();
  const plans: string[] = [];
  for (const [text, names] of [["Do it alone", undefined], ["Or let @Haiku-4.5 do it", ["Haiku-4.5"]]] as const) {
    await send(id, text, { intent: "plan", ...(names ? { names } : {}) });
    const planning = await turn(id);
    planning.input.onEvent({ type: "plan", text: `Plan: ${text}` } as never);
    planning.finish();
    await idle(id);
    plans.push(store.session(id).session.blocks.findLast(({ role }) => role === "plan")!.id);
  }
  expect(new Set(plans).size).toBe(2);
  expect(planNames(store.session(id).session.blocks, plans[0])).toBeUndefined();
  await send(id, "Build approved plan", { intent: "build", planBlockId: plans[0] });
  const { input } = await turn(id);
  expect(input.text).not.toContain("sessions.start");
  expect(input.appAccess).toBeFalsy();
});

it("tells the lead of an orchestration nothing of a hand-over that never comes", async () => {
  const { open } = machine();
  const { chat, send, turn } = await open();
  const lead = chat();
  await send(lead, "@Haiku-4.5 does the tests", { intent: "orchestrate", names: ["Haiku-4.5"] });
  expect((await turn(lead)).input.text).not.toContain("<fibril_handoff>");
});

it("goes on with /compare when the program ended right after it had made a worktree", async () => {
  const { open, repo } = machine();
  const { store, project, rpc, turns } = await open();
  const command = { type: "compare", commandId: "cmp", projectId: project.id, text: "@Haiku-4.5 @One write a poem", names: ["Haiku-4.5", "One"], runtimeMode: "supervised" };
  await rpc("commands.dispatch", command);
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  // What is on the disk when it ends between `git worktree add` and the chat.
  for (const turn of turns) turn.finish();
  for (const { id } of store.summaries(project.id)) {
    await vi.waitFor(() => expect(store.session(id).status).not.toBe("running"));
    store.deleteSession(id);
  }
  store.db.exec("DELETE FROM receipts");
  expect(git(repo, "worktree", "list").split("\n")).toHaveLength(3);
  expect(await rpc("commands.dispatch", command)).not.toHaveProperty("failed");
});

it("shows the person the key that a worker asks for", async () => {
  const { open } = machine();
  const { chat, run, app, rpc } = await open();
  const lead = chat();
  const { worker, lead: leading } = await run(lead);
  expect(await app(leading, "keys.ask", { name: "NPM_TOKEN", reason: "To publish." })).toMatchObject({ ok: true });
  expect(await app(leading, "sessions.list")).toMatchObject({ ok: false });
  await rpc("keys.answered", { id: (await rpc("keys.list", { sessionId: lead }))[0].id });
  expect(await app(worker, "keys.ask", { name: "STRIPE_SECRET_KEY", reason: "To test." })).toMatchObject({ ok: true });
  // The worker's own chat is in no list, so a card there is seen by nobody.
  expect((await rpc("sessions.overview")).sessions.map(({ id }: { id: string }) => id)).toEqual([lead]);
  expect(await rpc("keys.list", { sessionId: lead })).toMatchObject([{ name: "STRIPE_SECRET_KEY" }]);
});

it("tells a chat that goes on after a restart that its turn was cut off, also when work it handed over ended too", async () => {
  const { open } = machine();
  const first = await open();
  const id = first.chat({ byItself: { restart: true } });
  await first.send(id, "@Haiku-4.5 builds a part", { names: ["Haiku-4.5"] });
  expect(await first.app(await first.turn(id), "sessions.start", { prompt: "Build", harness: "claude", model: "claude:haiku", report: true })).toMatchObject({ ok: true });
  await vi.waitFor(() => expect(first.turns).toHaveLength(2));
  await first.close();
  const second = await open();
  const heard: string[] = [];
  for (let at = 0; at < 2; at += 1) {
    const next = await second.turn(id).catch(() => undefined);
    if (!next) break;
    heard.push(next.input.text);
    next.finish();
  }
  expect(heard.join("\n")).toContain("cut your last turn off");
}, 40_000);

/** A watched pull request, on a GitHub that gives as many comments as it is asked for. */
async function watched() {
  const { open } = machine();
  const { store, engine, chat, turns } = await open();
  const id = chat();
  const says = (name: string) => ({ id: name, author: { login: "ann" }, url: `https://github.com/a/b/pull/7#${name}` });
  const github = { comments: Array.from({ length: 41 }, (_, at) => says(`c${at}`)), thread: Array.from({ length: 8 }, (_, at) => says(`t${at}`)) };
  const gh = async (args: readonly string[]) => {
    if (args[0] === "pr") return JSON.stringify({ state: "OPEN", mergeable: "MERGEABLE", headRefOid: "h", statusCheckRollup: [] });
    const query = args.join(" ");
    const [, end, most] = / comments\((first|last): (\d+)\)[^(]*path isMinimized/.exec(query)!;
    return JSON.stringify({ data: { viewer: { login: "me" }, repository: { pullRequest: {
      comments: { nodes: github.comments.slice(-Number(/comments\(last: (\d+)/.exec(query)![1])) },
      reviews: { nodes: [] },
      reviewThreads: { nodes: [{ path: "a.txt", comments: { nodes: end === "last" ? github.thread.slice(-Number(most)) : github.thread.slice(0, Number(most)) } }] },
    } } } });
  };
  const watches = new HostPrWatches(store, engine, gh);
  cleanups.push(() => watches.close());
  await watches.set({ sessionId: id, repo: "a/b", number: 7, on: true });
  /** Looks again, and gives what the chat was told. */
  const look = async () => {
    await watches.look();
    await new Promise((done) => setTimeout(done, 500));
    return turns.map(({ input }) => input.text);
  };
  return { github, says, look };
}

it("hears of a new comment on a pull request", async () => {
  const { github, says, look } = await watched();
  github.comments.push(says("new"));
  expect(await look()).toHaveLength(1);
});

it("takes no old comment for a new one when another is deleted", async () => {
  const { github, look } = await watched();
  github.comments.pop();
  expect(await look()).toEqual([]);
});

it("hears of the ninth comment in a review thread", async () => {
  const { github, says, look } = await watched();
  github.thread.push(says("t8"));
  expect(await look()).toHaveLength(1);
});
