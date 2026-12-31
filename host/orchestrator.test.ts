import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import type { OrchestrationProposal } from "../src/features/orchestration/model/orchestrationPlan";
import type { OrchestrationRun } from "../src/features/orchestration/model/orchestrationState";
import type { HostProvider } from "./providers";
import { HostEngine } from "./engine";
import { HostStore } from "./store";
import { HostOrchestrator } from "./orchestrator";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

type Turn = {
  id: string;
  input: SendTurnInput;
  ended: boolean;
  /** Writes a file and says so, as an agent's edit tool does. */
  edit(path: string, text: string | null): void;
  say(text: string): void;
  finish(): void;
};
type Task = { id: string; title?: string; files: string[]; dependsOn?: string[]; model?: string };

const catalog = {
  models: {
    codex: [{ id: "codex:one", harness: "codex" as const, name: "One" }, { id: "codex:two", harness: "codex" as const, name: "Two" }],
    claude: [{ id: "claude:one", harness: "claude" as const, name: "Claude One" }],
  },
  errors: {},
};
const proposal = (tasks: Task[]) =>
  `<fibril_proposal>${JSON.stringify({
    title: "Both halves",
    summary: "Two workers",
    tasks: tasks.map((task) => ({ title: task.id, prompt: `Do ${task.id}`, harness: "codex", model: "codex:one", dependsOn: [], ...task })),
  })}</fibril_proposal>`;

/** A repository, and one life of the host program after the other on the same data. */
function machine() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fibril-orchestrator-")));
  const repo = join(root, "repo");
  const data = join(root, "data");
  mkdirSync(repo);
  mkdirSync(data);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@example.com");
  git(repo, "config", "user.name", "T");
  for (const name of ["a.txt", "b.txt"]) writeFileSync(join(repo, name), `${name}\n`);
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "start");
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));

  const open = () => {
    const store = new HostStore(join(data, "host.db"));
    const project = store.addProject(repo, "Repo");
    const turns: Turn[] = [];
    const steered: string[] = [];
    const end = async (id: string) => turns.filter((turn) => turn.id === id).forEach((turn) => turn.finish());
    const provider: HostProvider = {
      send: (input) =>
        new Promise<void>((resolve) => {
          const turn: Turn = {
            id: input.sessionId,
            input,
            ended: false,
            edit: (path, text) => {
              const file = join(input.cwd, path);
              if (text === null) rmSync(file);
              else {
                mkdirSync(dirname(file), { recursive: true });
                writeFileSync(file, text);
              }
              input.onEvent({ type: "tool.started", callId: path + text, kind: "edit", title: `Edit ${path}`, preview: { kind: "write", path: file }, paths: [file] } as never);
              input.onEvent({ type: "tool.updated", callId: path + text, status: "completed", kind: "edit", preview: { kind: "write", path: file }, paths: [file] } as never);
            },
            say: (text) => input.onEvent({ type: "message.delta", text }),
            finish: () => {
              turn.ended = true;
              resolve();
            },
          };
          turns.push(turn);
        }),
      cancel: vi.fn(end),
      stop: vi.fn(end),
      steer: async ({ text }) => void steered.push(text),
      bind: () => {},
      approve: vi.fn(),
      answer: vi.fn(),
    };
    const orchestration = new HostOrchestrator(store, "/opt/fibril-host");
    orchestration.models = async () => catalog;
    const engine = new HostEngine(store, orchestration.providers({ codex: provider, claude: provider }));
    orchestration.attach(engine);
    const turn = (id: string) =>
      vi.waitFor(() => {
        const found = turns.findLast((entry) => entry.id === id && !entry.ended);
        expect(found).toBeDefined();
        return found!;
      });
    const run = (lead: string) => orchestration.runs.run(lead)!;
    const worker = async (lead: string, title: string) => turn(run(lead).tasks.find((task) => task.title === title)!.sessionId);
    const task = (lead: string, title: string) => run(lead).tasks.find((entry) => entry.title === title)!;
    const settled = (lead: string, title: string, status: string) =>
      vi.waitFor(() => expect(task(lead, title).status, task(lead, title).error).toBe(status), { timeout: 10_000 });
    let count = 0;
    const control = (lead: string, action: string, input: Record<string, unknown> = {}) => orchestration.handle(lead, `r${++count}`, action, input);
    const chat = (extra: Record<string, unknown> = {}) =>
      engine.command({ type: "create", commandId: crypto.randomUUID(), projectId: project.id, harness: "codex", model: "codex:one", runtimeMode: "auto", ...extra }).sessionId;
    const card = (lead: string) =>
      store.session(lead).session.blocks.findLast((block) => block.orchestration) as { id: string; orchestration: OrchestrationProposal };
    const ask = (lead: string, text = "Improve both", commandId: string = crypto.randomUUID()) =>
      orchestration.dispatch({ type: "send", commandId, sessionId: lead, text, intent: "orchestrate" });
    const planned = async (tasks: Task[], lead = chat()) => {
      await ask(lead);
      const planning = await turn(lead);
      planning.say(proposal(tasks));
      planning.finish();
      await vi.waitFor(() => expect(card(lead).orchestration.status).toBe("ready"));
      return lead;
    };
    const started = async (tasks: Task[], lead?: string) => {
      const id = await planned(tasks, lead);
      await orchestration.request({ action: "confirm", sessionId: id, blockId: card(id).id });
      return id;
    };
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await orchestration.close();
      await engine.close();
      store.close();
    };
    cleanups.push(close);
    return { store, project, provider, engine, orchestration, turns, steered, turn, run, worker, task, settled, control, chat, card, ask, planned, started, close };
  };
  return { root, repo, data, open };
}
const two: Task[] = [{ id: "one", files: ["a.txt"] }, { id: "two", files: ["b.txt", "new"] }];

describe("an orchestrator on a machine", () => {
  it("plans, runs two workers at once, and brings their files into the lead's checkout", async () => {
    const { repo, open } = machine();
    writeFileSync(join(repo, "a.txt"), "not committed\n");
    writeFileSync(join(repo, "loose.txt"), "new here\n");
    const host = open();
    const lead = host.chat();
    await host.ask(lead, "Improve both");
    const planning = await host.turn(lead);
    expect(planning.input).toMatchObject({ intent: "plan" });
    expect(planning.input.text).toContain("<user_request>\nImprove both\n</user_request>");
    expect(planning.input.text).toContain("claude:one");
    expect(host.store.session(lead).session.title).toContain("Improve both");
    planning.say(proposal(two));
    expect(host.card(lead).orchestration.status).toBe("planning");
    planning.finish();
    await vi.waitFor(() => expect(host.card(lead).orchestration.status).toBe("ready"));
    const { blocks } = host.store.session(lead).session;
    expect(blocks[0]).toMatchObject({ role: "user", text: "Improve both", intent: "orchestrate" });
    expect(blocks.some((block) => block.role === "assistant")).toBe(false);
    expect(host.turns).toHaveLength(1);

    await host.orchestration.request({ action: "confirm", sessionId: lead, blockId: host.card(lead).id });
    const [one, second] = await Promise.all([host.worker(lead, "one"), host.worker(lead, "two")]);
    expect(host.card(lead).orchestration.status).toBe("approved");
    expect([one.ended, second.ended]).toEqual([false, false]);
    expect(one.input.cwd).not.toBe(repo);
    expect(one.input.cwd).not.toBe(second.input.cwd);
    expect(readFileSync(join(one.input.cwd, "a.txt"), "utf8")).toBe("not committed\n");
    expect(readFileSync(join(one.input.cwd, "loose.txt"), "utf8")).toBe("new here\n");
    const supervising = await host.turn(lead);
    expect(supervising.input.text).toContain("/opt/fibril-host control");
    expect(supervising.input.controlsAgents).toBe(true);
    const scratch = host.orchestration.env(one.id).TMPDIR!;
    expect(one.input.text).toContain(scratch);
    if (process.platform !== "win32") expect(statSync(scratch).mode & 0o777).toBe(0o700);

    one.edit("a.txt", "from one\n");
    second.edit("b.txt", null);
    second.edit("new/c.txt", "from two\n");
    one.say("One is done");
    one.finish();
    second.finish();
    await host.settled(lead, "one", "completed");
    await host.settled(lead, "two", "completed");
    expect(host.task(lead, "one").result).toBe("One is done");
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("not committed\n");

    expect(await host.control(lead, "review", { taskId: host.task(lead, "one").id })).toMatchObject({ accepted: true, integrated: true, cleaned: true });
    expect(await host.control(lead, "review", { taskId: host.task(lead, "two").id })).toMatchObject({ accepted: true, cleaned: true });
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("from one\n");
    expect(readFileSync(join(repo, "new/c.txt"), "utf8")).toBe("from two\n");
    expect(existsSync(join(repo, "b.txt"))).toBe(false);
    expect(readFileSync(join(repo, "loose.txt"), "utf8")).toBe("new here\n");
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
    expect(git(repo, "branch", "--list", "fibril/*")).toBe("");
    expect(existsSync(scratch)).toBe(false);
    expect(await host.control(lead, "finish")).toEqual({ finished: true });
    await expect(host.control(lead, "list")).rejects.toThrow("Connection revoked or unauthorized");
  });

  it("stops only the worker that writes outside its files", async () => {
    const { repo, open } = machine();
    const host = open();
    const lead = await host.started(two);
    const one = await host.worker(lead, "one");
    const second = await host.worker(lead, "two");
    one.edit("b.txt", "not mine\n");
    await host.settled(lead, "one", "blocked");
    expect(host.task(lead, "one").error).toContain("outside its assignment");
    expect(host.task(lead, "two").status).toBe("running");
    await expect(host.control(lead, "review", { taskId: host.task(lead, "one").id })).rejects.toThrow("Only a completed result");
    expect(readFileSync(join(repo, "b.txt"), "utf8")).toBe("b.txt\n");
    expect(existsSync(one.input.cwd)).toBe(true);
    second.finish();
    await host.settled(lead, "two", "completed");
    await host.control(lead, "cancel", { taskId: host.task(lead, "one").id });
    // Its change was never looked at, so its checkout stays.
    expect(readFileSync(join(one.input.cwd, "b.txt"), "utf8")).toBe("not mine\n");
  });

  it("keeps the worktree of a worker whose files clash, and lets the lead go on once they do not", async () => {
    const { repo, open } = machine();
    const host = open();
    const lead = await host.started(two);
    const one = await host.worker(lead, "one");
    one.edit("a.txt", "from one\n");
    one.finish();
    await host.settled(lead, "one", "completed");
    writeFileSync(join(repo, "a.txt"), "from the person\n");
    const review = () => host.control(lead, "review", { taskId: host.task(lead, "one").id });
    await expect(review()).rejects.toThrow("Cannot integrate a.txt: the lead checkout changed since this worker started");
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("from the person\n");
    expect(readFileSync(join(one.input.cwd, "a.txt"), "utf8")).toBe("from one\n");
    expect(host.task(lead, "one").accepted).toBe(false);
    writeFileSync(join(repo, "a.txt"), "a.txt\n");
    expect(await review()).toMatchObject({ accepted: true, cleaned: true });
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("from one\n");
  });

  it("is paused by a restart in the middle and goes on in the same worktrees", async () => {
    const { repo, open } = machine();
    const before = open();
    const lead = await before.started(two);
    const one = await before.worker(lead, "one");
    await before.worker(lead, "two");
    one.edit("a.txt", "half\n");
    await before.close();

    const host = open();
    await host.orchestration.start();
    expect(host.run(lead)).toMatchObject({ status: "paused" });
    expect(host.run(lead).tasks.map((task) => task.status)).toEqual(["interrupted", "interrupted"]);
    expect(host.turns).toHaveLength(0);
    const seen = (await host.orchestration.request({ action: "state", sessionId: lead })) as { tag: string; run: OrchestrationRun };
    expect(seen.run.status).toBe("paused");
    expect(await host.orchestration.request({ action: "state", sessionId: lead, tag: seen.tag })).toEqual({ tag: seen.tag, same: true });
    expect(() => host.engine.command({ type: "send", commandId: "early", sessionId: lead, text: "And now?" })).not.toThrow();
    await vi.waitFor(() => expect(host.store.session(lead).status).toBe("idle"));
    expect(host.store.session(lead).session.blocks.at(-1)!.text).toContain("Resume or stop orchestration");
    await expect(host.orchestration.dispatch({ type: "send", commandId: "early2", sessionId: lead, text: "And now?" })).rejects.toThrow("Resume or stop orchestration");

    await host.orchestration.request({ action: "resume", sessionId: lead });
    const again = await host.worker(lead, "one");
    const second = await host.worker(lead, "two");
    expect(again.input.cwd).toBe(one.input.cwd);
    expect(again.input.text).toContain("Continue the existing assignment");
    expect(readFileSync(join(again.input.cwd, "a.txt"), "utf8")).toBe("half\n");
    again.edit("a.txt", "whole\n");
    again.finish();
    second.finish();
    await host.settled(lead, "one", "completed");
    await host.settled(lead, "two", "completed");
    // Nobody supervises after the restart, so the lead is woken with the results.
    expect((await host.turn(lead)).input.text).toContain("Worker results are ready");
    await host.control(lead, "review", { taskId: host.task(lead, "one").id });
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("whole\n");
  });

  it("goes on from what was written down when it ended while a worktree was made", async () => {
    const { repo, open } = machine();
    const before = open();
    const lead = await before.started(two);
    await before.close();
    const host = open();
    await host.orchestration.start();
    expect(host.run(lead).tasks.map((task) => task.status).sort()).toEqual(["interrupted", "queued"]);
    await host.orchestration.request({ action: "resume", sessionId: lead });
    for (const title of ["one", "two"]) {
      const worker = await host.worker(lead, title);
      worker.finish();
      await host.settled(lead, title, "completed");
    }
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(3);
  });

  it("asks the lead once more for a card it cannot read, and then says why", async () => {
    const { open } = machine();
    const host = open();
    const lead = host.chat();
    await host.ask(lead);
    const first = await host.turn(lead);
    first.say("I would do two things.");
    first.finish();
    const second = await vi.waitFor(() => {
      expect(host.turns).toHaveLength(2);
      return host.turns[1];
    });
    expect(second.input.text).toContain("Validation error");
    expect(second.input.text).toContain("I would do two things.");
    second.say("No.");
    second.finish();
    await vi.waitFor(() => expect(host.card(lead).orchestration.status).toBe("invalid"));
    expect(host.card(lead).orchestration.error).toContain("Could not prepare the assignment card");
    expect(host.store.session(lead).session.blocks.filter((block) => block.role === "user" && !block.internal)).toHaveLength(1);

    await host.orchestration.request({ action: "retry", sessionId: lead, blockId: host.card(lead).id, commandId: "again" });
    const third = await host.turn(lead);
    expect(third.input.text).toContain("Validation error");
    third.say(proposal(two));
    third.finish();
    await vi.waitFor(() => expect(host.card(lead).orchestration.status).toBe("ready"));
  });

  it("marks a card that was being planned when the program ended", async () => {
    const { open } = machine();
    const before = open();
    const lead = before.chat();
    await before.ask(lead);
    await before.turn(lead);
    await before.close();
    const host = open();
    await host.orchestration.start();
    expect(host.card(lead).orchestration).toMatchObject({ status: "invalid", error: "Planning was interrupted. Generate the assignments again." });
  });

  it("starts with what the person changed on the card, and with nothing else", async () => {
    const { open } = machine();
    const host = open();
    const lead = await host.planned(two);
    const { id, orchestration: card } = host.card(lead);
    const edited = card.tasks.map((task) => (task.id === "one" ? { ...task, title: "First", prompt: "Do it well", harness: "claude", model: "claude:one", files: ["."] } : task));
    await host.orchestration.request({ action: "update", sessionId: lead, blockId: id, maxWorkers: 1, tasks: edited });
    expect(host.card(lead).orchestration.settings.maxWorkers).toBe(1);
    expect(host.card(lead).orchestration.tasks[0]).toMatchObject({ title: "First", prompt: "Do it well", model: "claude:one", files: ["a.txt"] });
    await expect(host.orchestration.request({ action: "update", sessionId: lead, blockId: id, maxWorkers: 9, tasks: edited })).rejects.toThrow("1 to 4");
    await expect(host.orchestration.request({ action: "confirm", sessionId: lead, blockId: id, maxWorkers: 1, tasks: [{ ...edited[0], model: "claude:gone" }, edited[1]] })).rejects.toThrow("outside the available catalog");
    expect(host.card(lead).orchestration.status).toBe("ready");
    await host.orchestration.request({ action: "confirm", sessionId: lead, blockId: id, maxWorkers: 2, tasks: edited });
    const worker = await host.worker(lead, "First");
    expect(worker.input).toMatchObject({ model: "claude:one" });
    expect(worker.input.text).toContain("Do it well");
    expect(host.run(lead).maxWorkers).toBe(2);
    await expect(host.orchestration.request({ action: "confirm", sessionId: lead, blockId: id })).rejects.toThrow("Wait for the proposal");
  });

  it("refuses a card whose lead runs another model by now", async () => {
    const { open } = machine();
    const host = open();
    const lead = await host.planned(two);
    host.engine.command({ type: "configure", commandId: "other", sessionId: lead, model: "codex:two", modelSettings: {}, runtimeMode: "auto" });
    await expect(host.orchestration.request({ action: "confirm", sessionId: lead, blockId: host.card(lead).id })).rejects.toThrow("The lead model has changed");
    expect(host.orchestration.runs.run(lead)).toBeUndefined();
  });

  it("takes a request once, and tells other chats that the checkout is taken", async () => {
    const { open } = machine();
    const host = open();
    const other = host.chat();
    const lead = await host.started(two);
    const first = await host.orchestration.handle(lead, "same", "delegate", { title: "Three", harness: "codex", prompt: "Do", files: ["c.txt"] });
    expect(await host.orchestration.handle(lead, "same", "delegate", { title: "Three", harness: "codex", prompt: "Do", files: ["c.txt"] })).toEqual(first);
    expect(host.run(lead).tasks).toHaveLength(3);
    await expect(host.orchestration.handle(lead, "same", "list", {})).rejects.toThrow("already used");
    await expect(host.orchestration.handle(lead, "", "list", {})).rejects.toThrow("request ID");
    await expect(host.orchestration.handle(lead, "x".repeat(129), "list", {})).rejects.toThrow("request ID");
    await expect(host.orchestration.handle(lead, "input", "list", [] as never)).rejects.toThrow("JSON object");
    await expect(host.orchestration.handle(other, "o", "list", {})).rejects.toThrow("Connection revoked or unauthorized");
    await expect(host.orchestration.dispatch({ type: "send", commandId: "o", sessionId: other, text: "Me too" })).rejects.toThrow("active orchestrator");
    const worker = await host.worker(lead, "one");
    await expect(host.orchestration.dispatch({ type: "send", commandId: "w", sessionId: worker.id, text: "Hello" })).rejects.toThrow("managed by the orchestrator");
    expect([host.orchestration.isWorker(worker.id), host.orchestration.isWorker(lead)]).toEqual([true, false]);
  });

  it("lets the person answer a worker, tells them, and refuses the lead", async () => {
    const { open } = machine();
    const host = open();
    const news: string[][] = [];
    const lead = await host.started(two);
    const told = host.engine.onNews;
    host.engine.onNews = (value, what) => { news.push([value.session.id, what]); told?.(value, what); };
    const one = await host.worker(lead, "one");
    const { id } = host.task(lead, "one");
    await host.orchestration.request({ action: "answers", sessionId: lead, who: "you" });
    one.input.onEvent({ type: "approval.requested", requestId: 7, title: "Run rm", kind: "execute" } as never);
    await vi.waitFor(() => expect(host.orchestration.needsPerson(lead)).toBe(true));
    const { run } = (await host.orchestration.request({ action: "state", sessionId: lead })) as { run: { asks: unknown[] } };
    expect(run.asks).toMatchObject([{ taskId: id, kind: "approval", requestId: 7 }]);
    await expect(host.control(lead, "respond", { taskId: id, requestId: 7, decision: "allow" })).rejects.toThrow("the user answers");
    await expect(host.orchestration.request({ action: "decide", sessionId: lead, taskId: id, requestId: 7, answer: { kind: "nonsense" } })).rejects.toThrow();
    expect(host.provider.approve).not.toHaveBeenCalled();
    await host.orchestration.request({ action: "decide", sessionId: lead, taskId: id, requestId: 7, answer: "allow" });
    expect(host.provider.approve).toHaveBeenCalledWith(one.id, 7, "allow");
  });

  it("lets the lead steer a worker and decide what it asks, and stops all with the lead", async () => {
    const { repo, open } = machine();
    const host = open();
    const lead = await host.started(two);
    const one = await host.worker(lead, "one");
    const { id } = host.task(lead, "one");
    await host.control(lead, "steer", { taskId: id, text: "Shorter" });
    expect(host.steered).toEqual(["Shorter"]);
    const waiting = host.control(lead, "wait", { timeoutSeconds: 25 });
    one.input.onEvent({ type: "approval.requested", requestId: 7, title: "Run rm", kind: "execute" } as never);
    expect(((await waiting) as OrchestrationRun).tasks.find((task) => task.id === id)).toMatchObject({ needsInput: { kind: "approval", requestId: 7 } });
    await host.control(lead, "respond", { taskId: id, requestId: 7, decision: "deny" });
    expect(host.provider.approve).toHaveBeenCalledWith(one.id, 7, "deny");

    const supervising = await host.turn(lead);
    await host.orchestration.dispatch({ type: "cancel", commandId: "stop", sessionId: lead, runId: host.store.session(lead).runId! });
    await vi.waitFor(() => expect(host.run(lead).tasks.every((task) => task.status === "cancelled")).toBe(true));
    await vi.waitFor(() => expect(git(repo, "worktree", "list").split("\n"), "the worktrees are gone").toHaveLength(1));
    expect(supervising.ended && one.ended).toBe(true);
    expect(host.run(lead).status).toBe("stopped");
    await expect(host.orchestration.request({ action: "resume", sessionId: lead })).rejects.toThrow("not paused");
  });

  it("leaves no worktree behind when it is stopped while one is made", async () => {
    const { repo, open } = machine();
    const host = open();
    const lead = await host.started(two);
    await host.orchestration.request({ action: "stop", sessionId: lead });
    await vi.waitFor(() => expect(git(repo, "branch", "--list", "fibril/*")).toMatch(/orch/));
    await vi.waitFor(() => expect(git(repo, "branch", "--list", "fibril/*")).toBe(""), { timeout: 8_000 });
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
    expect(host.run(lead).tasks.map((task) => task.status)).toEqual(["cancelled", "cancelled"]);
    // The same chat can plan again.
    await host.planned(two, lead);
  });

  it("lets go of the workers of a deleted lead, and of a deleted worker", async () => {
    const { open } = machine();
    const host = open();
    const lead = await host.started(two);
    const [one, second] = [await host.worker(lead, "one"), await host.worker(lead, "two")];
    await host.orchestration.remove(one.id, () => host.store.deleteSession(one.id));
    expect(host.store.has(one.id)).toBe(false);
    expect(host.run(lead)).toMatchObject({ status: "stopped" });
    expect(host.run(lead).tasks.map((task) => task.title)).toEqual(["two"]);
    await host.orchestration.remove(lead, () => host.store.deleteSession(lead));
    expect(host.orchestration.runs.run(lead)).toBeUndefined();
    expect(host.store.session(second.id).session.orchestrationLeadId).toBeUndefined();
    expect(host.orchestration.isWorker(second.id)).toBe(false);
  });

  it("asks for a git repository before anything is planned", async () => {
    const { root, repo, open } = machine();
    const host = open();
    const plain = join(root, "plain");
    mkdirSync(join(repo, "part"));
    mkdirSync(plain);
    for (const [path, reason] of [[plain, "not a git repository"], [join(repo, "part"), "top folder"]]) {
      const lead = host.chat({ projectId: host.store.addProject(path, "Other").id });
      await expect(host.ask(lead)).rejects.toThrow(reason);
      expect(host.store.session(lead).session.blocks).toEqual([]);
    }
    expect(host.turns).toHaveLength(0);
  });

  it("starts one plan for a message that comes twice", async () => {
    const { open } = machine();
    const host = open();
    const lead = host.chat();
    const receipts = await Promise.all([host.ask(lead, "Improve", "once"), host.ask(lead, "Improve", "once")]);
    expect(receipts[1]).toEqual(receipts[0]);
    expect(await host.ask(lead, "Improve", "once")).toEqual(receipts[0]);
    expect(host.store.session(lead).session.blocks.filter((block) => block.orchestration)).toHaveLength(1);
    await expect(host.ask(lead, "Improve", "another")).rejects.toThrow("already running");
  });
});
