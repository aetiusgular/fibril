import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { appendSteerUser } from "../src/integrations/harness/core/apply";
import type { ApprovalDecision, SendTurnInput } from "../src/integrations/harness/core/types";
import type { HostCommand, HostSession, RemoteProvider } from "../src/features/connections/model/protocol";
import type { Session } from "../src/features/sessions/model/session";
import type { UserQuestionReply } from "../src/features/sessions/model/userQuestion";
import type { HostEngine } from "./engine";
import { preambleFile } from "./preamble";
import type { HostProvider } from "./providers";
import type { HostStore } from "./store";

export type Providers = Partial<Record<RemoteProvider, HostProvider>>;
export type TurnEnd = { error?: string; cancelled: boolean };
export type NewWorker = Pick<Session, "id" | "title" | "harness" | "model" | "modelSettings"> & { cwd: string; branch: string };

/** All that an orchestrator needs of the chats on a machine. */
export type HostSessions = {
  /** With the project as `cwd` and its own checkout as `worktreeCwd`, as the app has them. */
  find(id: string): Session | undefined;
  running(): Session[];
  create(leadId: string, worker: NewWorker): void;
  change(id: string, change: (session: Session) => Session): void;
  /** Resolves once the turn has ended and its agent is gone. Throws when it could not start. */
  send(id: string, text: string, internal?: boolean): Promise<TurnEnd>;
  stop(id: string): Promise<void>;
  steer(id: string, text: string): Promise<void>;
  approve(id: string, requestId: number, decision: ApprovalDecision): void;
  answer(id: string, requestId: number, reply: UserQuestionReply): void;
};

const STOPS_IN_MS = 30_000;

export class EngineSessions implements HostSessions {
  private ends = new Map<string, Array<(end: TurnEnd) => void>>();

  constructor(
    private readonly store: HostStore,
    private readonly engine: HostEngine,
    private readonly providers: () => Providers,
  ) {}

  /** The turn's own last steps come first: only then may the next one begin. */
  settled(id: string, end: TurnEnd): void {
    const told = this.ends.get(id);
    this.ends.delete(id);
    if (told) queueMicrotask(() => told.forEach((tell) => tell(end)));
  }

  end(id: string): Promise<TurnEnd> {
    return new Promise((resolve) => this.ends.set(id, [...(this.ends.get(id) ?? []), resolve]));
  }

  private shown({ session, projectId, status }: HostSession): Session {
    const project = this.store.project(projectId).cwd;
    return {
      ...session,
      cwd: project,
      worktreeCwd: session.cwd === project ? undefined : session.cwd,
      busy: status === "running",
    };
  }

  find(id: string): Session | undefined {
    return this.store.has(id) ? this.shown(this.store.session(id)) : undefined;
  }

  running(): Session[] {
    return this.store
      .projects()
      .flatMap((project) => this.store.summaries(project.id))
      .filter((chat) => chat.status === "running")
      .map((chat) => this.shown(this.store.session(chat.id)));
  }

  change(id: string, change: (session: Session) => Session): void {
    // Written first: what still streams would otherwise overwrite this.
    this.engine.updateSession(id, {});
    this.store.transaction(() => {
      const value = this.store.session(id);
      this.store.save({ ...value, revision: value.revision + 1, updatedAt: Date.now(), session: change(value.session) }, { type: "orchestration" });
    });
    this.engine.updateSession(id, {});
  }

  create(leadId: string, { id, title, harness, model, modelSettings, cwd, branch }: NewWorker): void {
    const lead = this.store.session(leadId);
    // The person's standing text for agents, as the lead got it. Another agent
    // may read no file at launch, so there it comes with the first message.
    const file = preambleFile(this.store, leadId);
    const told = { ...(file ? { file: readFileSync(file, "utf8") } : {}), ...lead.preamble };
    const text = told.file ?? told.developer ?? told.message;
    const preamble = harness === lead.session.harness ? told : text ? { message: text } : {};
    this.engine.command({
      type: "create",
      commandId: randomUUID(),
      sessionId: id,
      projectId: lead.projectId,
      worktreeCwd: cwd,
      harness: harness as RemoteProvider,
      model,
      modelSettings,
      runtimeMode: lead.session.runtimeMode,
      ...(Object.keys(preamble).length ? { preamble } : {}),
    } satisfies HostCommand);
    this.change(id, (session) => ({ ...session, title, worktreeCwd: cwd, branch, orchestrationLeadId: leadId }));
  }

  send(id: string, text: string, internal = false): Promise<TurnEnd> {
    const commandId = randomUUID();
    this.engine.command({ type: "send", commandId, sessionId: id, text });
    const end = this.end(id);
    if (internal)
      this.change(id, (session) => ({ ...session, blocks: session.blocks.map((block) => (block.id === commandId ? { ...block, internal: true } : block)) }));
    return end;
  }

  async stop(id: string): Promise<void> {
    if (!this.store.has(id)) return;
    const { status, runId, session } = this.store.session(id);
    if (status !== "running") return;
    const end = this.end(id);
    this.engine.command({ type: "cancel", commandId: randomUUID(), sessionId: id, runId: runId! });
    await this.providers()[session.harness as RemoteProvider]?.stop(id);
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`"${session.title}" did not stop in time`)), STOPS_IN_MS);
      timer.unref();
    });
    await Promise.race([end, late]).finally(() => clearTimeout(timer));
  }

  async steer(id: string, text: string): Promise<void> {
    const session = this.find(id);
    if (!session) throw new Error("This agent is no longer available");
    if (!session.busy) throw new Error("This agent is not running a turn; send it a fresh one with message.");
    const steer = this.providers()[session.harness as RemoteProvider]?.steer;
    if (!steer) throw new Error(`${session.harness} cannot take guidance mid-turn. Wait for the turn to finish, then use message.`);
    // Written down first, so the worker's chat shows why it changed course.
    this.change(id, (chat) => appendSteerUser(chat, text));
    await steer({ sessionId: id, cwd: session.worktreeCwd ?? session.cwd, model: session.model, modelSettings: session.modelSettings, text });
  }

  approve(id: string, requestId: number, decision: ApprovalDecision): void {
    this.engine.command({ type: "approve", commandId: randomUUID(), sessionId: id, runId: this.store.session(id).runId, requestId, decision });
  }

  answer(id: string, requestId: number, reply: UserQuestionReply): void {
    this.engine.command({ type: "answer", commandId: randomUUID(), sessionId: id, runId: this.store.session(id).runId, requestId, reply });
  }
}

/** The same agents, but each turn passes through `given` first. It may refuse, and it may listen. */
export const overseen = (providers: Providers, given: (input: SendTurnInput) => SendTurnInput): Providers =>
  Object.fromEntries(
    Object.entries(providers).map(([id, provider]) => [id, { ...provider, send: async (input: SendTurnInput) => provider.send(given(input)) }]),
  );
