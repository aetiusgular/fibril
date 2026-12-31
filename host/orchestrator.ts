import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isEditTool } from "../src/integrations/harness/core/preview";
import type { HarnessEvent, SendTurnInput } from "../src/integrations/harness/core/types";
import type { CommandReceipt, HostCommand, HostModelCatalog, RemoteProvider } from "../src/features/connections/model/protocol";
import { editProposal, type CardEdit } from "../src/features/orchestration/model/orchestrationCard";
import {
  Orchestrator,
  orchestrationCheckoutCwd,
  orchestrationProjectCwd,
  workspaceIdentity,
  type OrchestrationHost,
  type OrchestrationRun,
  type OrchestrationTask,
} from "../src/features/orchestration/model/orchestration";
import {
  completeOrchestrationProposal,
  orchestrationPlanningPrompt,
  orchestrationRepairPrompt,
  proposalBlock,
  restoreOrchestrationProposal,
  validateOrchestrationSettings,
  withOrchestrationProposal,
  type OrchestrationProposal,
  type OrchestrationSettings,
} from "../src/features/orchestration/model/orchestrationPlan";
import type { WorkerAsk } from "../src/features/orchestration/model/orchestrationState";
import { releaseOrchestrationWorker } from "../src/features/orchestration/model/orchestrationWorkspace";
import { mergeModelSettings, resolveModel } from "../src/features/sessions/model/models";
import { isProviderFailureText } from "../src/features/sessions/model/plan";
import { HARNESSES, type HarnessId, type Session } from "../src/features/sessions/model/session";
import { detachSessionWorktree, orchestrationWorktreeBranchName } from "../src/features/source-control/model/worktrees";
import { parseCommand, type HostEngine } from "./engine";
import { EngineSessions, overseen, type Providers, type TurnEnd } from "./orchestrator-engine";
import { WorkerCheckouts, checkLeadCheckout } from "./orchestrator-git";
import { RunStorage } from "./orchestrator-storage";
import type { HostStore } from "./store";

type Input = Record<string, unknown>;
/** A lead that plans. What it writes becomes the card, and is not shown as text. */
type Planning = { prompt: (request: string) => string; text: string; native: string };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const say = (what: string) => (error: unknown) => console.error(`${what}:`, messageOf(error));
const checkoutOf = (session: Session) => session.worktreeCwd ?? session.cwd;
const isRecord = (value: unknown): value is Input => !!value && typeof value === "object" && !Array.isArray(value);

function cardEdit(input: Input): CardEdit {
  const { maxWorkers, answers, tasks } = input;
  const text = (value: unknown): value is string => typeof value === "string" && value.length <= 30_000 && !value.includes("\0");
  if (
    typeof maxWorkers !== "number" ||
    !Array.isArray(tasks) ||
    tasks.length > 40 ||
    !tasks.every(
      (task) =>
        isRecord(task) &&
        [task.id, task.title, task.prompt, task.harness, task.model].every(text) &&
        (task.modelSettings === undefined || (isRecord(task.modelSettings) && Object.values(task.modelSettings).every(text))),
    )
  )
    throw new Error("Invalid assignments");
  return {
    maxWorkers,
    ...(answers === "you" ? { answers: "you" as const } : {}),
    tasks: tasks.map(({ id, title, prompt, harness, model, modelSettings }) => ({ id, title, prompt, harness, model, ...(modelSettings ? { modelSettings } : {}) })),
  };
}

/**
 * Leads and their workers on a machine: the app's own `Orchestrator`, with the
 * chats, the files and the git of this machine under it.
 */
export class HostOrchestrator {
  readonly runs: Orchestrator;
  /** Which agents and models there are here. The server knows. */
  models: (projectId: string) => Promise<HostModelCatalog> = async () => ({ models: {}, errors: {} });
  private readonly storage: RunStorage;
  private readonly checkouts: WorkerCheckouts;
  private engine!: HostEngine;
  private chats!: EngineSessions;
  private agents: Providers = {};
  private available: ReturnType<OrchestrationHost["choices"]> = [];
  private planning = new Map<string, Planning>();
  private asked = new Map<string, Promise<CommandReceipt>>();
  private confirming = new Set<string>();
  /** Turns that the run itself began, and what their agent said so far. */
  private own = new Map<string, string>();
  private scratch = new Map<string, string>();
  private closed = false;

  constructor(
    private readonly store: HostStore,
    cli: string,
  ) {
    this.storage = new RunStorage(store, cli);
    this.checkouts = new WorkerCheckouts(store);
    this.runs = new Orchestrator(this.storage);
  }

  /** What the engine gets for agents, so that every turn and every event comes by here. */
  providers(agents: Providers): Providers {
    this.agents = agents;
    return overseen(agents, (input) => this.given(input));
  }

  /** After all others that listen to the engine, because it passes on what they get. */
  attach(engine: HostEngine): void {
    this.engine = engine;
    this.chats = new EngineSessions(this.store, engine, () => this.agents);
    const { onSettled, onAtRest, onNews } = engine;
    engine.onSettled = (id, end) => {
      onSettled?.(id, end);
      // A turn that ends with the program is not over: its run is paused by the next start.
      if (!this.closed) this.chats.settled(id, end);
    };
    engine.onAtRest = (value) => {
      onAtRest?.(value);
      if (!this.closed && this.runs.run(value.session.id)) this.runs.sync();
    };
    engine.onNews = (value, what) => {
      const lead = this.storage.leadOf(value.session.id);
      if (lead === undefined) onNews?.(value, what);
      else if (what === "needs" && this.runs.run(lead)?.answers === "you") onNews?.(this.store.session(lead), what);
    };
    engine.leads = (id) => this.goesOn(id);
    this.runs.bind(this.host());
  }

  /** Runs that were going when the program ended wait for their person now. */
  async start(): Promise<void> {
    for (const lead of this.storage.open()) {
      if (this.store.has(lead)) await this.runs.hydrate(lead).catch(say("Reading an orchestration run failed"));
      else this.storage.forget(lead);
    }
    const rows = this.store.db
      .prepare(`SELECT id FROM sessions WHERE snapshot LIKE '%"orchestration":{%' AND (snapshot LIKE '%"status":"planning"%' OR snapshot LIKE '%"status":"starting"%')`)
      .all();
    for (const { id } of rows)
      for (const { id: blockId, orchestration: card } of this.store.session(String(id)).session.blocks)
        if (card?.status === "planning" || card?.status === "starting")
          this.write(card.leadId, blockId, this.runs.run(card.leadId)?.proposalId === blockId ? { ...card, status: "approved" } : restoreOrchestrationProposal(card));
  }

  async close(): Promise<void> {
    this.closed = this.storage.closed = true;
    await this.checkouts.close();
    for (const id of [...this.scratch.keys()]) this.dropScratch(id);
  }

  isWorker(id: string): boolean {
    return this.storage.leadOf(id) !== undefined;
  }

  /** What an agent's process gets on top: a worker, a folder of its own for scratch files. */
  env(id: string): Record<string, string> {
    const folder = this.scratch.get(id);
    return folder ? { TMPDIR: folder, TMP: folder, TEMP: folder } : {};
  }

  leads(id: string): boolean {
    return this.storage.granted(id);
  }

  /** Whether this turn of a chat only makes the assignments of a run. */
  plans(id: string): boolean {
    return this.planning.has(id);
  }

  /** Whether workers of this chat are at work, or have results that nobody took yet. */
  goesOn(id: string): boolean {
    return ["active", "paused"].includes(this.runs.run(id)?.status ?? "");
  }

  async end(id: string): Promise<void> {
    await this.runs.hydrate(id);
    if (this.goesOn(id)) await this.runs.stopRun(id);
  }

  /** A command of the lead's agent, from `fibril-host control`. */
  async handle(leadId: string, requestId: string, action: string, input: Input): Promise<unknown> {
    if (!this.storage.granted(leadId)) throw new Error("Connection revoked or unauthorized");
    if (typeof requestId !== "string" || !requestId.trim() || requestId.length > 128) throw new Error("Invalid request ID");
    if (!isRecord(input)) throw new Error("Input must be a JSON object");
    return this.runs.handle(leadId, requestId, action, input);
  }

  /** Why a chat cannot take a message from its person now. */
  refusal(id: string): string | null {
    const chat = this.chats.find(id);
    if (!chat) return null;
    const holder = this.storage.holder(checkoutOf(chat));
    return (
      this.runs.submissionError(id) ??
      (holder && holder !== id ? "This checkout is controlled by an orchestrator. Stop that run before starting independent work." : null)
    );
  }

  /** The person's commands, on their way to the engine. */
  async dispatch(raw: Input): Promise<CommandReceipt> {
    const id = String(raw.sessionId ?? "");
    if (raw.type === "send" && raw.intent === "orchestrate") return this.plan(raw);
    if (raw.type === "cancel") {
      const command = parseCommand(raw);
      void this.runs.stopForSession(id)?.catch(say("Stopping an orchestration run failed"));
      return this.engine.command(command);
    }
    if (["send", "queue", "compact", "queueSteer", "queueResume"].includes(String(raw.type)) && !this.taken(raw)) {
      const refused = this.refusal(id);
      if (refused) throw new Error(refused);
    }
    return this.engine.command(raw);
  }

  /** Whether a command was carried out already, and only its answer got lost. */
  private taken({ commandId }: Input): boolean {
    return !!this.store.db.prepare("SELECT 1 FROM receipts WHERE id=?").get(String(commandId));
  }

  /** What a card of a chat can ask for, from `orchestration.run`. */
  async request(params: Input): Promise<unknown> {
    const id = String(params.sessionId ?? "");
    const chat = this.store.session(id);
    const blockId = String(params.blockId ?? "");
    if (["state", "resume", "stop", "answers", "decide"].includes(String(params.action))) await this.runs.hydrate(id);
    switch (params.action) {
      case "state": {
        const run = this.seen(this.runs.run(id));
        const tag = createHash("sha256").update(JSON.stringify(run)).digest("base64url");
        return params.tag === tag ? { tag, same: true } : { tag, run };
      }
      case "update": {
        const card = this.card(id, blockId);
        if (chat.status !== "running" && card.status === "ready" && !this.confirming.has(id))
          this.write(id, blockId, editProposal(card, cardEdit(params)));
        return {};
      }
      case "confirm":
        await this.confirm(id, blockId, params.tasks === undefined ? undefined : cardEdit(params));
        return {};
      case "retry": {
        const card = this.card(id, blockId);
        return this.plan({ type: "send", commandId: params.commandId, sessionId: id, text: card.request }, card);
      }
      case "resume": {
        const run = this.runs.run(id);
        if (run?.status !== "paused") throw new Error("This run is not paused");
        await this.discover(id);
        await this.runs.start(id, run.allowedHarnesses, run.maxWorkers);
        return {};
      }
      case "answers":
        await this.runs.setAnswers(id, params.who === "you" ? "you" : undefined);
        return {};
      case "decide": {
        const { taskId, requestId, answer } = params;
        const worker = this.runs.run(id)?.tasks.find((task) => task.id === taskId)?.sessionId;
        if (!worker || !this.store.has(worker)) throw new Error("This was answered already");
        const reply = answer === "allow" || answer === "deny"
          ? answer
          : parseCommand({ type: "answer", commandId: randomUUID(), sessionId: worker, runId: this.store.session(worker).runId, requestId, reply: answer });
        this.runs.decide(id, String(taskId), Number(requestId), typeof reply === "string" ? reply : (reply as Extract<HostCommand, { type: "answer" }>).reply);
        return {};
      }
      case "stop":
        // An agent may take a while to end. The card shows how it goes.
        void this.runs.stopRun(id).catch(say("Stopping an orchestration run failed"));
        return {};
    }
    throw new Error("Unsupported orchestration request");
  }

  /** Whether a worker of this chat waits for the person. */
  needsPerson(id: string): boolean {
    return this.runs.asks(id).length > 0;
  }

  /** A run without what is long: the card shows how far it is, and what its workers ask the person. */
  private seen(run: OrchestrationRun | undefined): (OrchestrationRun & { asks: WorkerAsk[] }) | null {
    return run
      ? { ...run, cli: "", requests: {}, dispatches: [], tasks: run.tasks.map((task) => ({ ...task, prompt: "", result: "", recoveryPrompt: undefined })), asks: this.runs.asks(run.leadId).map((ask) => ({ ...ask, detail: ask.detail?.slice(0, 4_000) })) }
      : null;
  }

  /** Deletes a chat with `remove`, and lets go of what a run knows of it. */
  async remove(id: string, remove: () => void | Promise<void>): Promise<void> {
    await this.runs.hydrate(this.storage.leadOf(id) ?? id).catch(say("Reading an orchestration run failed"));
    const workers = this.storage.workersOf(id);
    await this.runs.deleteSession(id, async () => {
      await remove();
      this.storage.forget(id);
      this.checkouts.forget(id);
      this.dropScratch(id);
    });
    for (const worker of workers) if (this.store.has(worker)) this.chats.change(worker, (session) => releaseOrchestrationWorker(session, id));
  }

  /** Every turn of every chat comes by here, right before its agent gets it. */
  private given(input: SendTurnInput): SendTurnInput {
    const id = input.sessionId;
    const planning = this.planning.get(id);
    // Tasks, later looks and waiting messages do not come through `dispatch`.
    const refused = !planning && !this.own.has(id) && this.refusal(id);
    if (refused) throw new Error(refused);
    return {
      ...input,
      text: planning ? planning.prompt(input.text) : this.runs.prompt(id, input.text),
      controlsAgents: this.runs.run(id)?.status === "active",
      onEvent: (event) => {
        if (planning && this.planned(planning, event)) return;
        input.onEvent(event);
        this.event(id, event);
      },
    };
  }

  private planned(planning: Planning, event: HarnessEvent): boolean {
    if (event.type === "message.delta") planning.text = (planning.text + event.text).slice(-200_000);
    else if (event.type === "message.completed") planning.text += "\n";
    else if (event.type === "plan") planning.native = event.append ? planning.native + event.text : event.text;
    else return false;
    return true;
  }

  private event(id: string, event: HarnessEvent): void {
    const said = this.own.get(id);
    if (said !== undefined && (event.type === "message.delta" || event.type === "message.completed"))
      this.own.set(id, (said + (event.type === "message.delta" ? event.text : "\n")).slice(-20_000));
    if ((event.type === "tool.started" || event.type === "tool.updated") && this.isWorker(id) && isEditTool(event.kind, event.title, event.preview))
      this.checkouts.wrote(id, event.paths ?? (event.preview?.path ? [event.preview.path] : []));
    this.runs.observe(id, event);
    if (/^(approval|question)\./.test(event.type)) this.runs.sync();
  }

  private card(id: string, blockId: string): OrchestrationProposal {
    const card = this.store.session(id).session.blocks.find((block) => block.id === blockId)?.orchestration;
    if (!card) throw new Error("This assignment card is no longer there");
    return card;
  }

  private write(id: string, blockId: string, card: OrchestrationProposal): void {
    this.chats.change(id, (session) => withOrchestrationProposal(session, blockId, card));
  }

  private async discover(id: string): Promise<OrchestrationSettings> {
    const { models } = await this.models(this.store.session(id).projectId);
    this.available = HARNESSES.flatMap((harness) => {
      const found = models[harness as RemoteProvider]?.map(({ id, name }) => ({ id, name }));
      return found?.length ? [{ harness, models: found }] : [];
    });
    return validateOrchestrationSettings({
      maxWorkers: 2,
      choices: this.available.flatMap(({ harness, models }) => models.map(({ id, name }) => ({ harness, model: id, name }))),
    });
  }

  private async plan(raw: Input, previous?: OrchestrationProposal): Promise<CommandReceipt> {
    const command = parseCommand({ ...raw, intent: "plan" });
    if (command.type !== "send") throw new Error("Invalid command");
    if (this.taken(raw)) return this.engine.command(command);
    const { commandId, sessionId: id } = command;
    const pending = this.asked.get(commandId);
    if (pending) return pending;
    const work = (async () => {
      const ready = () => {
        const chat = this.chats.find(id);
        if (!chat) throw new Error("Session not found on this machine");
        const refused = this.refusal(id) ?? (this.runs.run(id)?.status === "active" ? "Stop the current run before starting another proposal" : null);
        if (refused) throw new Error(refused);
        if (chat.busy) throw new Error("This session is already running");
        return chat;
      };
      await checkLeadCheckout(checkoutOf(ready()));
      const settings = await this.discover(id);
      const chat = ready();
      const draft: OrchestrationProposal = {
        version: 1,
        leadId: id,
        cwd: chat.cwd,
        checkoutCwd: checkoutOf(chat),
        request: command.text,
        author: { harness: chat.harness, model: chat.model, name: resolveModel(chat.harness, chat.model).name },
        settings,
        status: "planning",
        title: "Orchestration plan",
        summary: "",
        tasks: [],
      };
      const receipt = this.think(
        id,
        previous?.response
          ? () => orchestrationRepairPrompt({ ...draft, error: previous.error, response: previous.response })
          : (request) => orchestrationPlanningPrompt(request, settings, checkoutOf(chat)),
        () => this.engine.command(command),
      );
      const blockId = randomUUID();
      const end = this.chats.end(id);
      this.chats.change(id, (session) => ({
        ...session,
        blocks: [...session.blocks.map((block) => (block.id === commandId ? { ...block, intent: "orchestrate" as const } : block)), proposalBlock(blockId, draft)],
      }));
      void this.complete(id, blockId, draft, end)
        .then((card) => this.write(id, blockId, card))
        .catch(say("Finishing an assignment card failed"));
      return receipt;
    })().finally(() => this.asked.delete(commandId));
    this.asked.set(commandId, work);
    return work;
  }

  private think<T>(id: string, prompt: Planning["prompt"], begin: () => T): T {
    this.planning.set(id, { prompt, text: "", native: "" });
    try {
      return begin();
    } catch (error) {
      this.planning.delete(id);
      throw error;
    }
  }

  private async complete(id: string, blockId: string, draft: OrchestrationProposal, end: Promise<TurnEnd>): Promise<OrchestrationProposal> {
    const turn = async (ending: Promise<TurnEnd>) => {
      const { error, cancelled } = await ending;
      const { text, native } = this.planning.get(id)!;
      this.planning.delete(id);
      const response = native || text;
      const failed = error ?? (isProviderFailureText(response) ? response.trim() : undefined);
      return { final: cancelled || !!failed, card: cancelled ? restoreOrchestrationProposal(draft) : completeOrchestrationProposal(draft, response, failed) };
    };
    const first = await turn(end);
    if (first.final || first.card.status !== "invalid") return first.card;
    try {
      const again = this.think(id, () => orchestrationRepairPrompt(first.card), () => this.chats.send(id, "Correct the assignments", true));
      // The end of the first turn has marked it as interrupted.
      this.write(id, blockId, draft);
      return (await turn(again)).card;
    } catch {
      // A message that waited went first. The card says what was wrong with it.
      return first.card;
    }
  }

  private async confirm(id: string, blockId: string, edit?: CardEdit): Promise<void> {
    if (this.confirming.has(id)) throw new Error("The run is already starting");
    this.confirming.add(id);
    let card: OrchestrationProposal | undefined;
    try {
      await this.runs.hydrate(id);
      await this.discover(id);
      const chat = this.chats.find(id);
      const shown = this.card(id, blockId);
      if (!chat || chat.busy || shown.status !== "ready") throw new Error("Wait for the proposal to finish before confirming.");
      if (chat.harness !== shown.author.harness || chat.model !== shown.author.model)
        throw new Error("The lead model has changed. Switch back to the model shown on this card, or generate a new proposal.");
      const changed = edit ? editProposal(shown, edit) : shown;
      // Written down before anything can run.
      this.write(id, blockId, { ...changed, status: "starting" });
      card = changed;
      await checkLeadCheckout(checkoutOf(chat));
      await this.runs.startApproved(id, blockId, card);
      this.write(id, blockId, { ...card, status: "approved" });
    } catch (error) {
      if (card) this.write(id, blockId, { ...card, status: "ready" });
      throw error;
    } finally {
      this.confirming.delete(id);
    }
  }

  private scratchOf(id: string): string {
    const known = this.scratch.get(id);
    if (known && existsSync(known)) return known;
    const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "fibril-worker-")));
    this.scratch.set(id, folder);
    return folder;
  }

  private dropScratch(id: string): void {
    const folder = this.scratch.get(id);
    this.scratch.delete(id);
    if (folder) rmSync(folder, { recursive: true, force: true });
  }

  /** The machine's side of what the app does in `App.tsx`. */
  private host(): OrchestrationHost {
    const { chats, checkouts } = this;
    const stop = async (id: string) => {
      await chats.stop(id);
      if (this.isWorker(id)) await checkouts.ended(id);
    };
    return {
      session: (id) => chats.find(id),
      sessions: () => chats.running(),
      choices: () => this.available,
      createWorker: (run, task) => this.createWorker(run, task),
      integrateWorker: async (run, task) => {
        if (!task.workspace) throw new Error("This worker's isolated checkout is unavailable");
        await chats.stop(task.sessionId);
        return checkouts.integrate(task.sessionId, orchestrationCheckoutCwd(run), task.writeScopes ?? []);
      },
      cleanupWorker: async (run, { sessionId: id, workspace, writeScopes = [] }, onlyIfUnchanged) => {
        if (workspace?.kind !== "worktree") return true;
        const { checkoutCwd: path, branch } = workspace;
        await chats.stop(id);
        if (!(await checkouts.clean(id, orchestrationCheckoutCwd(run), path, branch, onlyIfUnchanged, writeScopes))) return false;
        this.dropScratch(id);
        const chat = chats.find(id);
        if (chat) {
          chats.change(id, (session) => detachSessionWorktree(session, orchestrationProjectCwd(run), path));
          await this.agents[chat.harness as RemoteProvider]?.stop(id);
        }
        return true;
      },
      submit: (id, text, done) => {
        const over = async ({ error, cancelled }: TurnEnd) => {
          if (this.closed) return;
          const said = (this.own.get(id) ?? "").trim();
          this.own.delete(id);
          if (this.isWorker(id)) await checkouts.ended(id).catch(say("Looking at a worker's files failed"));
          const failed = !cancelled && (error !== undefined || isProviderFailureText(said));
          done({ status: cancelled ? "cancelled" : failed ? "failed" : "completed", text: said, ...(error ? { error } : {}) });
        };
        this.own.set(id, "");
        let end: Promise<TurnEnd>;
        try {
          end = chats.send(id, text, true);
        } catch (error) {
          end = Promise.resolve({ error: messageOf(error), cancelled: false });
        }
        void end.then(over).catch(say("After a turn of an orchestration run"));
      },
      stop,
      steer: (id, text) => chats.steer(id, text),
      respondApproval: (id, requestId, decision) => chats.approve(id, requestId, decision),
      answerQuestion: (id, requestId, reply) => chats.answer(id, requestId, reply),
    };
  }

  private async createWorker(run: OrchestrationRun, task: OrchestrationTask) {
    const { sessionId: id, harness, model } = task;
    const leadCwd = orchestrationCheckoutCwd(run);
    const tree = task.workspace
      ? await this.checkouts.reopen(leadCwd, task.workspace.checkoutCwd)
      : await this.checkouts.open(leadCwd, id, orchestrationWorktreeBranchName(task.id));
    const lead = this.chats.find(run.leadId);
    if (!lead) throw new Error("Lead session is unavailable");
    if (!this.storage.granted(run.leadId)) throw new Error("Lead connection is inactive");
    const workspace = workspaceIdentity(orchestrationProjectCwd(run), tree.path, tree.branch);
    const now = this.runs.run(run.leadId);
    if (!task.workspace && (now?.status !== "active" || now.tasks.find((entry) => entry.id === task.id)?.status !== "running")) {
      // Stopped while git was at work. Nobody else knows of this worktree yet.
      await this.checkouts.ended(id);
      await this.checkouts.clean(id, leadCwd, tree.path, tree.branch, true);
      return { workspace };
    }
    const scratchDir = this.scratchOf(id);
    const existing = this.chats.find(id);
    if (!existing) {
      const modelSettings = mergeModelSettings(resolveModel(harness as HarnessId, model), task.modelSettings);
      this.chats.create(run.leadId, { id, title: task.title, harness, model, modelSettings, cwd: tree.path, branch: tree.branch });
    } else if (existing.harness !== harness || existing.model !== model || (!existing.worktreeRemoved && checkoutOf(existing) !== tree.path))
      throw new Error("This worker's configuration changed. Restore its approved harness, model and project before retrying.");
    else
      // The lead's mode is its workers' mode, also when it was changed in the middle of a run.
      this.chats.change(id, (session) => ({
        ...session,
        cwd: tree.path,
        worktreeCwd: tree.path,
        branch: tree.branch,
        worktreeRemoved: false,
        runtimeMode: lead.runtimeMode,
        orchestrationLeadId: run.leadId,
      }));
    return { scratchDir, workspace };
  }
}
