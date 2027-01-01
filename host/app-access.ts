import { randomBytes } from "node:crypto";
import type { HostModelCatalog, HostSession, RemoteProvider } from "../src/features/connections/model/protocol";
import type { Automation } from "../src/features/automations/model/automations";
import { type AgentAppHost, handleAgentApp } from "../src/features/agent-app/model/agentApp";
import { HandoffReports } from "../src/features/model-handoff/model/handoffReports";
import { HandedWork } from "../src/features/model-handoff/model/reports";
import { handoffNote, type NamedModel, modelsOf, namedModels, planNote } from "../src/features/model-handoff/model/modelMentions";
import { appBlock } from "../src/features/session-preamble/model/appBlock";
import { buildPreamble, PREAMBLE_MAX_BYTES, preambleBlock } from "../src/features/session-preamble/model/preamble";
import { compactionCount } from "../src/features/session-preamble/model/sessionPreamble";
import { HARNESSES, type Session, sessionDraftBlock } from "../src/features/sessions/model/session";
import { setHarnessModels } from "../src/features/sessions/model/models";
import { type HarnessAvailability, setHarnessAvailability } from "../src/integrations/harness/core/availabilityState";
import { temporaryWorktreeBranchName } from "../src/features/source-control/model/worktrees";
import { markOf, preambleFrom, startChat } from "./app-access-chats";
import { hostCli } from "./app-access-cli";
import { APP_CHAT, type HostEngine, type TurnAccess } from "./engine";
import { createHostWorktree, hostWorktrees } from "./git-worktrees";
import type { HostTasks } from "./tasks";

/** Answers `fibril-host control` for the lead agents of orchestrations. */
export type HostControl = {
  /** Whether the agent of this chat leads a run now. It then gets this token and not the app's. */
  leads(sessionId: string): boolean;
  handle(sessionId: string, requestId: string, action: string, input: Record<string, unknown>): Promise<unknown>;
  /** Whether this turn only makes the assignments of a run. */
  plans?(sessionId: string): boolean;
  /** Ends the run of a chat, before the chat is stopped or put away. */
  end?(sessionId: string): Promise<void>;
  /** Deletes a chat with `remove`, and its run with it. */
  remove?(sessionId: string, remove: () => Promise<void>): Promise<void>;
};

/** `keys`: a chat that got none of the app's commands may still ask its person for a key. */
type Grant = { kind: "app" | "control" | "keys"; sessionId: string };
type Answer = { ok: true; result: unknown } | { ok: false; error: string; retryable?: false };

const APP_OVER =
  "Fibril app access is inactive. Use /operator once in this thread to enable it, then call the CLI during an active agent turn. Retrying this request now will not enable access.";
const CONTROL_OVER = "Fibril control is inactive: the turn it was given to has ended. Retrying this request now will not enable it.";
const HERE = "In this chat on a machine only the models, sessions and worktrees actions work, and automations.list and automations.run.";
const NOT_HERE = /^(notes|artifacts|memory|folders|preview)\.|^automations\.(create|update|remove)$/;
const MOST_RECEIPTS = 256;

/** What an agent of a chat on this machine may do in Fibril, while its turn runs. */
export class HostAppAccess implements TurnAccess {
  /** By token. */
  private readonly grants = new Map<string, Grant>();
  private readonly receipts = new Map<string, { signature: string; promise: Promise<unknown> }>();
  /** Asks the person for a key, on a card in the app. */
  keys?: (sessionId: string, input: Record<string, unknown>) => unknown;
  private readonly work: HandedWork;
  private readonly reports: HandoffReports;

  constructor(
    private readonly engine: HostEngine,
    private readonly tasks: HostTasks,
    private readonly ports: {
      endpoint(): string;
      catalog(projectId: string): Promise<HostModelCatalog>;
      /** There is another worktree now. */
      treesChanged(): void;
      control?: HostControl;
    },
  ) {
    const { store } = engine;
    this.work = new HandedWork({ read: (key) => store.setting(key), write: (key, text) => store.setSetting(key, text) });
    this.reports = new HandoffReports(this.work, {
      open: (id) => (store.has(id) ? resting(store.session(id)) : undefined),
      load: async () => null,
      tell: async (chat, text, requestId) => this.tell(chat, text, requestId),
    });
  }

  /** What ended while the program was not there. */
  start(): void {
    for (const one of this.work.all()) void this.reports.report(one, true, true);
  }

  rested({ session: { id } }: HostSession): void {
    // Not in the middle of what is being saved now.
    void Promise.resolve().then(() => {
      for (const one of this.work.all())
        if ((one.to === id || one.from === id) && this.engine.store.has(one.to)) void this.reports.report(one, true);
    }).catch((error) => console.debug("[fibril] handed work", error));
  }

  private tell(chat: string, text: string, requestId: string): boolean {
    const { store } = this.engine;
    if (!store.has(chat)) return false;
    const { session, archived, cutOff } = store.session(chat);
    if (session.blocks.some((block) => block.appRequestId === requestId) || session.queuedMessages?.some((one) => one.appRequestId === requestId)) return true;
    // Put away: nobody pays for a turn there, and nothing follows its work any more.
    if (archived) {
      this.work.forget((one) => one.from === chat);
      return false;
    }
    // It first hears that its own turn was cut off. The next look comes when that turn has ended.
    if (cutOff && session.byItself?.restart) return false;
    this.engine.command({ type: "queue", commandId: crypto.randomUUID(), sessionId: chat, text }, "automatic", requestId);
    return true;
  }

  /** The models of this machine by the names the app shows for them. */
  async models(projectId: string): Promise<NamedModel[]> {
    const { models } = await this.ports.catalog(projectId);
    return namedModels(HARNESSES.filter((harness) => models[harness as RemoteProvider]), (harness) => models[harness as RemoteProvider] ?? []);
  }

  async begin(value: HostSession) {
    const { session } = value;
    const { id, blocks } = session;
    const lead = !!this.ports.control?.leads(id);
    const app = !lead && !session.orchestrationLeadId && blocks.some((block) => block.role === "user" && !block.draft && block.fibril);
    const asked = blocks.findLast((block) => block.role === "user" && !block.draft);
    const named = lead || session.orchestrationLeadId || this.ports.control?.plans?.(id) || !asked?.names
      ? []
      : modelsOf(asked.names, await this.models(value.projectId).catch((error) => { console.debug("[fibril] models for a message", error); return []; }));
    const cli = `${hostCli()} app`;
    const planned = named.length && asked?.intent === "plan" ? planNote(named) : undefined;
    this.end(id);
    this.grants.set(randomBytes(32).toString("base64url"), { kind: lead ? "control" : app ? "app" : "keys", sessionId: id });
    if (!lead && !app) return { after: planned };
    if (lead) return { kind: "control" as const };
    // Told once in each conversation of the agent, and again when it was shortened.
    const compactions = compactionCount(blocks);
    const told = (saved: Session) => (saved.providerSessionId ? `${saved.providerSessionId}:${compactions}` : undefined);
    const mark = markOf(this.engine, id);
    return {
      kind: "app" as const,
      mark,
      told,
      ...(value.appTold && value.appTold === told(session) ? {} : { before: appNote(cli, mark) }),
      ...(named.length ? { after: planned ?? handoffNote(named, cli) } : {}),
    };
  }

  end(sessionId: string): void {
    for (const [token, grant] of this.grants) if (grant.sessionId === sessionId) this.grants.delete(token);
  }

  environment(sessionId: string): Record<string, string> {
    for (const [token, grant] of this.grants) {
      if (grant.sessionId !== sessionId) continue;
      const name = grant.kind === "control" ? "FIBRIL_CONTROL" : "FIBRIL_APP";
      // A lead asks for a key with the app's command, as every agent is told.
      return Object.fromEntries([name, "FIBRIL_APP"].flatMap((one) => [[`${one}_ENDPOINT`, this.ports.endpoint()], [`${one}_TOKEN`, token]]));
    }
    return {};
  }

  /** `read` gets the call only once its token is known. */
  async answer(token: string | undefined, read: () => Promise<Record<string, unknown>>): Promise<Answer> {
    const grant = token ? this.grants.get(token) : undefined;
    if (!grant) return { ok: false, error: APP_OVER, retryable: false };
    try {
      const { namespace, action, input, requestId } = await read();
      // The turn may have ended while the call came in. A lead's token is for its own actions, and for a key.
      const forKey = namespace === "app" && action === "keys.ask";
      if (this.grants.get(token!) !== grant || (!forKey && (grant.kind === "keys" || namespace !== grant.kind))) return { ok: false, error: namespace === "control" ? CONTROL_OVER : APP_OVER, retryable: false };
      if (typeof action !== "string" || !input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid request");
      if (typeof requestId !== "string" || !requestId || requestId.length > 128) throw new Error("Invalid request ID");
      const fields = input as Record<string, unknown>;
      const result = grant.kind === "control" && !forKey
        ? await this.ports.control!.handle(grant.sessionId, requestId, action, fields)
        : await this.once(grant, token!, requestId, action, fields);
      return { ok: true, result };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** The same request ID gives the same answer, and does nothing twice. */
  private once({ sessionId }: Grant, token: string, requestId: string, action: string, input: Record<string, unknown>): Promise<unknown> {
    const key = `${sessionId}:${requestId}`;
    const signature = JSON.stringify([action, input]);
    const before = this.receipts.get(key);
    if (before) {
      if (before.signature !== signature) throw new Error("Request ID was already used with different input");
      return before.promise;
    }
    const promise = this.act(sessionId, token, requestId, action, input);
    this.receipts.set(key, { signature, promise });
    promise.catch(() => this.receipts.delete(key));
    if (this.receipts.size > MOST_RECEIPTS) this.receipts.delete(this.receipts.keys().next().value!);
    return promise;
  }

  private async act(sessionId: string, token: string, requestId: string, action: string, input: Record<string, unknown>): Promise<unknown> {
    if (action === "keys.ask" && this.keys) return this.keys(sessionId, input);
    if (NOT_HERE.test(action)) throw new Error(`${action} is not there in a chat on a machine. ${HERE}`);
    const value = this.engine.store.session(sessionId);
    const catalog = action === "models.list" || action === "sessions.start" ? await this.ports.catalog(value.projectId) : undefined;
    const over = () => (this.grants.has(token) ? undefined : "The turn that asked for this has ended");
    const why = over();
    if (why) throw new Error(why);
    // Shared by all projects here, and read before anything else can run.
    if (catalog) {
      for (const [harness, models] of Object.entries(catalog.models)) setHarnessModels(harness as RemoteProvider, models);
      setHarnessAvailability(Object.fromEntries(HARNESSES.map((harness) => [harness, harness in catalog.models || harness in catalog.errors])) as HarnessAvailability);
    }
    return handleAgentApp(this.view(value), requestId, action, input, this.host(value, over));
  }

  /** As the app sees a chat: in its project, and where it works beside that. */
  private view({ session, projectId, status }: HostSession): Session {
    const { cwd } = this.engine.store.project(projectId);
    return { ...session, cwd, worktreeCwd: session.cwd === cwd ? undefined : session.cwd, busy: status === "running" };
  }

  private host(source: HostSession, over: () => string | undefined): AgentAppHost {
    const { engine, tasks } = this;
    const { store } = engine;
    const project = store.project(source.projectId);
    const near = (id: string) => {
      const value = store.has(id) ? store.session(id) : undefined;
      if (value?.projectId !== project.id || value.session.orchestrationLeadId) throw new Error("Session is unavailable in this project");
      return value;
    };
    const stop = async (id: string) => {
      near(id);
      await this.ports.control?.end?.(id);
      const { status, runId } = near(id);
      if (status !== "running") return;
      engine.command({ type: "cancel", commandId: crypto.randomUUID(), sessionId: id, runId });
    };
    const write = (type: "send" | "draft", id: string, prompt: string, requestId: string) => {
      const { status, session } = near(id);
      const before = session.blocks.find((block) => block.appRequestId === requestId);
      if (before) {
        if (before.text !== prompt) throw new Error("Request ID was already used with another prompt");
        if (type === "send" && before.draft) throw new Error("Request ID belongs to an unsent draft");
        return { again: true, draft: !!before.draft };
      }
      if (status === "running") throw new Error("Session is busy; try again when it finishes");
      if (sessionDraftBlock(session)) throw new Error("Session already has a draft; send or remove it first");
      engine.command({ type, commandId: crypto.randomUUID(), sessionId: id, text: prompt }, undefined, requestId);
      return { again: false, draft: type === "draft" };
    };
    const none = async () => { throw new Error(HERE); };
    return {
      // `placement` and `reveal` are about windows: a chat here stands in the list of the machine.
      start: async (launch, id) => {
        if (!APP_CHAT.test(id)) throw new Error("This request ID is too long for a chat on a machine. Use a shorter --request-id.");
        const before = store.has(id) ? store.session(id).session.blocks : [];
        if (before.length) {
          const first = before.find((block) => block.appRequestId === id);
          if (first?.text !== launch.prompt || (!launch.draft && first.draft)) throw new Error("Request ID was already used for another session launch");
          return;
        }
        const harness = launch.harness as RemoteProvider;
        await startChat(engine, project, {
          id,
          prompt: launch.prompt,
          draft: launch.draft,
          harness,
          model: launch.model!,
          modelSettings: launch.modelSettings ?? {},
          runtimeMode: launch.runtimeMode ?? source.session.runtimeMode,
          preamble: preambleFrom(engine, source, harness),
          worktreeCwd: launch.worktreeCwd,
          ...(launch.workspaceMode === "worktree" ? { tree: { branch: temporaryWorktreeBranchName(), base: launch.worktreeBase ?? "HEAD", from: source.session.cwd } } : {}),
        }, over, id);
        this.ports.treesChanged();
      },
      sessions: async () =>
        store.summaries(project.id).map(({ id, title, harness, model, status, draft, archived }) => ({ id, title, harness, model: model ?? "", busy: status === "running", hasDraft: !!draft, archived: !!archived })),
      session: async (id) => (store.has(id) && store.session(id).projectId === project.id && !store.session(id).session.orchestrationLeadId ? this.view(store.session(id)) : null),
      send: async (id, prompt, requestId) => ({ alreadySubmitted: write("send", id, prompt, requestId).again }),
      draft: async (id, prompt, requestId) => {
        const { again, draft } = write("draft", id, prompt, requestId);
        return { alreadySaved: again, draft };
      },
      stop,
      remove: async (id, mode) => {
        await stop(id);
        await engine.ended(id);
        if (mode === "archive") engine.updateSession(near(id).session.id, { archived: true });
        else {
          const drop = async () => { await engine.deleteSession(near(id).session.id); };
          await (this.ports.control?.remove ? this.ports.control.remove(id, drop) : drop());
        }
      },
      worktrees: () => hostWorktrees(project.cwd),
      createWorktree: async (_cwd, branch, base, existing) => {
        const tree = await createHostWorktree(project.cwd, branch, base, existing, source.session.cwd);
        engine.onWorktree?.(project, tree.path);
        this.ports.treesChanged();
        return tree;
      },
      notes: none,
      note: none,
      saveNote: none,
      hand: this.work.remember,
      runAutomation: async (id) => void tasks.runNamed(id),
      automations: {
        list: async () =>
          tasks.shown().map((task) => ({ ...task, triggers: task.triggers ?? [task.trigger], cwd: store.project(task.projectId).cwd, lastRunStatus: tasks.runs(task.id)[0]?.status }) as unknown as Automation),
        propose: none,
        waiting: async () => [],
      },
    };
  }
}

/** Work that goes on by itself soon is not over. */
function resting({ session, status, cutOff }: HostSession): Session {
  const goesOn = (cutOff && session.byItself?.restart) || (session.usageLimit ? session.usageLimit.resumeAtReset : session.lookAgain);
  return { ...session, busy: status === "running" || !!goesOn };
}

function appNote(cli: string, mark?: string): string {
  const text = appBlock({ cli, alwaysEnabled: false }).replace("\n</fibril_app>", ` ${HERE}\n</fibril_app>`);
  return preambleBlock(buildPreamble([{ id: "operator", label: "App access (/operator)", text, required: true }], PREAMBLE_MAX_BYTES, "plain").text, "app", mark);
}
