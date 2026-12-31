import { createHash, randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { renameHostWorktreeBranch, resolveHostWorktree } from "./git-worktrees";
import {
  applyHarnessEvent,
  stopStreaming,
} from "../src/integrations/harness/core/apply";
import { resolveModel } from "../src/features/sessions/model/models";
import { isVisionImage } from "../src/features/sessions/model/attachments";
import type {
  HarnessEvent,
  HarnessSessionInput,
} from "../src/integrations/harness/core/types";
import {
  HARNESS_LABEL,
  RUNTIME_MODES,
  canReplaceSessionTitle,
  formatSessionTitle,
  sessionDisplayTitle,
  titleFromPrompt,
  type Attachment,
  type QueuedMessage,
  type Session,
} from "../src/features/sessions/model/session";
import {
  canDispatchQueuedHead,
  dequeueQueuedMessage,
} from "../src/features/sessions/model/messageQueue";
import { automaticPrompt, nextWaiting } from "../src/features/sessions/model/automaticMessage";
import {
  WaitingMessages,
  editWaiting,
  endsStep,
} from "../src/features/sessions/model/waiting";
import {
  failedMessage,
  lastTurnError,
} from "../src/features/sessions/model/sessionDone";
import { namedWorktreeBranch } from "../src/features/source-control/model/worktrees";
import {
  isRemoteProvider,
  type HostCommand,
  type HostPreamble,
  type HostSession,
  type CommandReceipt,
  type RemoteProvider,
} from "../src/features/connections/model/protocol";
import { takeLookAgain, withLookAgainHint } from "../src/features/by-itself/model/lookAgain";
import { sanitizeByItself } from "../src/features/by-itself/model/byItself";
import type { HostProvider } from "./providers";
import { HostStore } from "./store";
import { parseRemoteAttachments, resolveAttachments } from "./attachments";
import { forgetPreamble, keepPreamble, preambleFile } from "./preamble";
import { Turns } from "./turns";
import { indexHostFiles } from "./workspace";
import { planNames } from "../src/features/model-handoff/model/modelMentions";
import { applyFileMentionsToTurn } from "../src/features/files/model/fileMentions";
import {
  applySkillsToTurn,
  invalidateSkills,
  isNativeCommandPrompt,
} from "../src/features/skills/model/skills";
import { nativeCommandPrompt } from "../src/integrations/harness/core/nativeCommands";
import {
  harnessToolAccess,
  sanitizeToolAccess,
} from "../src/features/tool-access/model/toolAccess";
import { conversationRecap } from "../src/features/conversation-export/model/exportMarkdown";
import { truncateBeforeLastUserTurn } from "../src/features/sessions/model/editLastTurn";
import { consumeOperatorCommand } from "../src/features/sessions/model/operatorCommand";
import { withoutFence } from "../src/integrations/harness/core/noteFence";
import { withPreambleBlock } from "../src/features/session-preamble/model/preamble";

// Streamed output is written in batches. Anything a user may need to act on
// (approvals, questions, errors, completion) is written immediately.
const FLUSH_MS = 120;
const BATCHED = new Set<string>([
  "message.delta",
  "reasoning.delta",
  "tool.updated",
  "agent.step",
  "status",
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A chat that an agent started. Its preamble is a file of this name. */
export const APP_CHAT = /^app-[A-Za-z0-9_-]{1,236}$/;

const text = (value: unknown, label: string, max = 128): string => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    value.includes("\0")
  )
    throw new Error(`Invalid ${label}`);
  return value;
};

function modelSettings(value: unknown): Record<string, string> {
  if (value == null) return {};
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid model settings");
  const entries = Object.entries(value);
  if (
    entries.length > 20 ||
    entries.some(
      ([key, setting]) =>
        !/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(key) ||
        typeof setting !== "string" ||
        setting.length > 128 ||
        setting.includes("\0"),
    )
  )
    throw new Error("Invalid model settings");
  return Object.fromEntries(entries) as Record<string, string>;
}

/** Names stand in a note to the agent, so nothing else may come with them. */
export function parseNames(value: unknown): { names?: string[] } {
  if (value === undefined) return {};
  if (
    !Array.isArray(value) ||
    value.length > 50 ||
    value.some((name) => typeof name !== "string" || name.length > 200 || !/^[\p{L}\p{N}][\p{L}\p{N}.-]*$/u.test(name))
  )
    throw new Error("Invalid model names");
  return value.length ? { names: [...new Set<string>(value)] } : {};
}

export function parsePreamble(value: unknown): HostPreamble {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid instructions");
  const out: HostPreamble = {};
  for (const [key, part] of Object.entries(value)) {
    if (
      !["file", "developer", "message"].includes(key) ||
      typeof part !== "string" ||
      part.length > 400_000 ||
      part.includes("\0")
    )
      throw new Error("Invalid instructions");
    out[key as keyof HostPreamble] = part;
  }
  return out;
}

const switches = (v: Record<string, unknown>, ...keys: string[]) =>
  Object.fromEntries(keys.flatMap((key) => (typeof v[key] === "boolean" ? [[key, v[key]]] : [])));

export function parseCommand(input: unknown): HostCommand {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Invalid command");
  const v = input as Record<string, unknown>;
  const commandId = text(v.commandId, "command ID");
  if (v.type === "create") {
    if (
      !isRemoteProvider(v.harness) ||
      !RUNTIME_MODES.includes(v.runtimeMode as never)
    )
      throw new Error("Invalid provider or permission mode");
    if (
      v.autoWorktreeBranch !== undefined &&
      (v.worktreeCwd === undefined ||
        typeof v.autoWorktreeBranch !== "string" ||
        !/^fibril\/[a-z0-9]{8}$/.test(v.autoWorktreeBranch))
    )
      throw new Error("Invalid automatically created worktree branch");
    if (v.sessionId !== undefined && !UUID.test(String(v.sessionId)) && !APP_CHAT.test(String(v.sessionId)))
      throw new Error("Invalid session ID");
    return {
      type: "create",
      commandId,
      projectId: text(v.projectId, "project ID"),
      ...(v.sessionId !== undefined ? { sessionId: String(v.sessionId) } : {}),
      ...(v.worktreeCwd !== undefined
        ? { worktreeCwd: text(v.worktreeCwd, "working copy", 4096) }
        : {}),
      ...(v.autoWorktreeBranch !== undefined
        ? { autoWorktreeBranch: v.autoWorktreeBranch as string }
        : {}),
      harness: v.harness,
      model: text(v.model, "model", 200),
      ...(v.modelSettings !== undefined
        ? { modelSettings: modelSettings(v.modelSettings) }
        : {}),
      runtimeMode: v.runtimeMode as Session["runtimeMode"],
      ...(v.preamble !== undefined ? { preamble: parsePreamble(v.preamble) } : {}),
      ...(sanitizeByItself(v.byItself) ? { byItself: sanitizeByItself(v.byItself) } : {}),
    };
  }
  const sessionId = text(v.sessionId, "session ID", 256);
  if (v.type === "configure") {
    if (!RUNTIME_MODES.includes(v.runtimeMode as never))
      throw new Error("Invalid permission mode");
    return {
      type: "configure",
      commandId,
      sessionId,
      model: text(v.model, "model", 200),
      modelSettings: modelSettings(v.modelSettings),
      runtimeMode: v.runtimeMode as Session["runtimeMode"],
    };
  }
  if (v.type === "rules")
    return {
      type: "rules",
      commandId,
      sessionId,
      toolAccess: sanitizeToolAccess(v.toolAccess) ?? {},
    };
  if (v.type === "byItself")
    return { type: "byItself", commandId, sessionId, ...switches(v, "limit", "restart", "later", "dismissLook", "atReset", "dismissLimit") };
  if (v.type === "compact") return { type: "compact", commandId, sessionId };
  if (v.type === "queueResume")
    return { type: "queueResume", commandId, sessionId };
  if (v.type === "queueSteer" || v.type === "queueEdit") {
    const messageId = text(v.messageId, "message ID");
    if (v.type === "queueSteer")
      return { type: "queueSteer", commandId, sessionId, messageId };
    if (v.text !== undefined && (typeof v.text !== "string" || v.text.length > LONGEST_MESSAGE || v.text.includes("\0")))
      throw new Error("Invalid prompt");
    return {
      type: "queueEdit",
      commandId,
      sessionId,
      messageId,
      ...(typeof v.text === "string" ? { text: v.text } : {}),
      ...parseNames(v.names),
      ...(v.hold === true ? { hold: true } : {}),
    };
  }
  if (v.type === "queue") {
    const attachments = parseRemoteAttachments(v.attachments);
    if (
      typeof v.text !== "string" ||
      v.text.length > LONGEST_MESSAGE ||
      v.text.includes("\0") ||
      (!v.text.trim() && !attachments.length)
    )
      throw new Error("Invalid prompt");
    return {
      type: "queue",
      commandId,
      sessionId,
      text: v.text,
      ...(attachments.length ? { attachments } : {}),
      ...(v.intent === "plan" ? { intent: "plan" as const } : {}),
      ...(v.steer === true ? { steer: true } : {}),
      ...parseNames(v.names),
    };
  }
  if (v.type === "send" || v.type === "draft") {
    const attachments = parseRemoteAttachments(v.attachments);
    if (
      typeof v.text !== "string" ||
      v.text.length > LONGEST_MESSAGE ||
      v.text.includes("\0") ||
      (!v.text.trim() &&
        attachments.length === 0 &&
        !(
          v.type === "send" &&
          (v.draftBlockId !== undefined ||
            v.queuedMessageId !== undefined ||
            v.retryBlockId !== undefined)
        ))
    )
      throw new Error("Invalid prompt");
    if (
      v.type === "send" &&
      v.intent !== undefined &&
      !["default", "plan", "build"].includes(String(v.intent))
    )
      throw new Error("Invalid turn intent");
    if (
      v.planBlockId !== undefined &&
      (v.type !== "send" || v.intent !== "build")
    )
      throw new Error("Invalid plan build");
    const said = {
      commandId,
      sessionId,
      text: v.text,
      ...(attachments.length ? { attachments } : {}),
    };
    if (v.type === "draft") return { type: "draft", ...said };
    return {
      type: "send",
      ...said,
      ...(v.intent
        ? { intent: v.intent as "default" | "plan" | "build" }
        : {}),
      ...(v.draftBlockId !== undefined
        ? { draftBlockId: text(v.draftBlockId, "draft block ID") }
        : {}),
      ...(v.planBlockId !== undefined
        ? { planBlockId: text(v.planBlockId, "plan block ID") }
        : {}),
      ...(v.queuedMessageId !== undefined
        ? { queuedMessageId: text(v.queuedMessageId, "message ID") }
        : {}),
      ...(v.retryBlockId !== undefined
        ? { retryBlockId: text(v.retryBlockId, "message ID") }
        : {}),
      ...parseNames(v.names),
    };
  }
  if (v.type === "removeDraft")
    return {
      type: "removeDraft",
      commandId,
      sessionId,
      draftBlockId: text(v.draftBlockId, "draft block ID"),
    };
  const runId = text(v.runId, "run ID");
  if (v.type === "cancel")
    return { type: "cancel", commandId, sessionId, runId };
  if (!Number.isSafeInteger(v.requestId) || Number(v.requestId) < 0)
    throw new Error("Invalid request ID");
  const requestId = Number(v.requestId);
  if (v.type === "approve" && (v.decision === "allow" || v.decision === "deny"))
    return {
      type: "approve",
      commandId,
      sessionId,
      runId,
      requestId,
      decision: v.decision,
    };
  if (v.type === "answer") {
    const reply = v.reply as
      { kind?: string; answers?: unknown; custom?: unknown } | undefined;
    if (reply?.kind === "skipped")
      return {
        type: "answer",
        commandId,
        sessionId,
        runId,
        requestId,
        reply: { kind: "skipped" },
      };
    if (
      reply?.kind === "answered" &&
      reply.answers &&
      typeof reply.answers === "object" &&
      !Array.isArray(reply.answers)
    ) {
      const entries = Object.entries(reply.answers);
      if (
        entries.length > 50 ||
        entries.some(
          ([key, value]) =>
            key.length > 200 ||
            !Array.isArray(value) ||
            value.length > 50 ||
            value.some((x) => typeof x !== "string" || x.length > 10_000),
        )
      )
        throw new Error("Invalid question answers");
      if (
        reply.custom != null &&
        (typeof reply.custom !== "object" ||
          Array.isArray(reply.custom) ||
          Object.values(reply.custom).some(
            (x) => typeof x !== "string" || x.length > 10_000,
          ))
      )
        throw new Error("Invalid custom answers");
      return {
        type: "answer",
        commandId,
        sessionId,
        runId,
        requestId,
        reply: {
          kind: "answered",
          answers: Object.fromEntries(entries),
          ...(reply.custom
            ? { custom: reply.custom as Record<string, string> }
            : {}),
        },
      };
    }
  }
  throw new Error("Unsupported command");
}

const queued = (session: Session, id: string): QueuedMessage => {
  const message = session.queuedMessages?.find((entry) => entry.id === id);
  if (!message) throw new Error("This message is no longer waiting");
  return message;
};

/** One that hands work over or asks for the app's commands: only a turn's start can give the agent a token. */
const ownTurn = ({ text, names, intent, automatic }: QueuedMessage): boolean =>
  !automatic && ((!!names?.length && intent !== "plan") || consumeOperatorCommand(text).matched);

/** What waits does not follow a turn that failed or was stopped, until the person says so. */
const held = (session: Session): Session =>
  session.queuedMessages?.length
    ? { ...session, queueStatus: "paused" }
    : session;

/** Agents get pictures as data and other files by their path. */
const withPictures = (files: Attachment[]): Attachment[] =>
  files.map((file) =>
    isVisionImage(file.mimeType) && file.path && file.size <= 20 * 1024 * 1024
      ? { ...file, data: readFileSync(file.path).toString("base64") }
      : file,
  );

/**
 * What the agent gets for a message: where each `@file` lives, and the text of
 * the skills it names. The chat keeps what the person wrote.
 */
async function forAgent(
  { id, harness, cwd }: Session,
  { text: written, automatic, fibril }: { text: string; automatic?: boolean; fibril?: boolean },
): Promise<string> {
  const text = automatic ? automaticPrompt(written) : written;
  if (!fibril && isNativeCommandPrompt(text, harness))
    return nativeCommandPrompt(harness, text);
  const named = await applyFileMentionsToTurn(text, cwd, async () =>
    (await indexHostFiles(cwd)).map((relative) => ({
      name: basename(relative),
      path: join(cwd, relative),
      relative,
    })),
  );
  // One may have been written since the last message.
  invalidateSkills();
  return applySkillsToTurn(named, { harness, cwd, sessionId: id });
}

const NOT_SAVED =
  "The machine could not save this chat, so the turn was stopped. Look at what it did before you go on.";
export const LONGEST_MESSAGE = 256_000;
/** A program that calls in a circle must not fill a chat. */
const MOST_AUTOMATIC = 20;
const NO_OPERATOR = "Use /operator from a regular session turn, outside an orchestration run.";
type TurnEnd = { error?: string; cancelled: boolean };

/** Fibril's own commands for the agent of a running turn. See `app-access.ts`. */
export type TurnAccess = {
  /** Lets the turn's agent in, if it may. `before` and `after` go around the message, and `told` is kept once it got there. */
  begin(value: HostSession): Promise<{ kind?: "app" | "control"; mark?: string; before?: string; after?: string; told?: (session: Session) => string | undefined } | undefined>;
  end(sessionId: string): void;
  /** What the process of its agent gets with it. */
  environment(sessionId: string): Record<string, string>;
  /** A chat is not at work, and something about it changed. */
  rested(value: HostSession): void;
};

export class HostEngine {
  private switchingProjects = new Set<string>();
  private running = new Map<
    string,
    {
      runId: string;
      done: Promise<void>;
      cancelled: boolean;
      /** Stopped for a message that goes out next. */
      goesOn?: boolean;
      persistenceFailed: boolean;
      stop: AbortController;
    }
  >();
  /** Running sessions, including streamed events not yet written to disk. */
  private live = new Map<
    string,
    {
      value: HostSession;
      events: HarnessEvent[];
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  private retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly waiting = new WaitingMessages({
    session: (id) => this.live.get(id)?.value.session,
    update: (id, change) => {
      try {
        this.flush(id);
        const current = this.store.session(id);
        const session = change(current.session);
        if (session === current.session) return;
        const saved = this.save({ ...current, session }, { type: "queue.changed" });
        const live = this.live.get(id);
        if (live) live.value = saved;
      } catch (error) {
        console.error("Saving a waiting message failed:", error instanceof Error ? error.message : "unknown error");
      }
    },
    agent: ({ harness }) => {
      const { steer, withdraw, hurry } = this.provider(harness);
      return steer && { steer, withdraw, hurry };
    },
    prepare: async (session, message) => {
      if (ownTurn(message)) throw new Error("It gets a turn of its own");
      return {
        sessionId: session.id,
        cwd: session.cwd,
        model: session.model,
        modelSettings: session.modelSettings,
        text: await forAgent(session, message),
        attachments: withPictures(message.attachments),
      };
    },
    read: (id, messageId) => {
      const live = this.live.get(id);
      if (live) this.event(id, live.value.runId!, { type: "message.read", messageId });
    },
    stop: (id) => this.cancel(id, true),
    given: (id) => this.sendQueued(id),
  });
  private closing = false;
  /** Told when a turn has ended, and with what. */
  onSettled?: (sessionId: string, end: TurnEnd) => void;
  /** Told what a chat is like whenever it is not at work and something about it changed. */
  onAtRest?: (value: HostSession) => void;
  /** Told what a person who is away would want to know. */
  onNews?: (value: HostSession, what: "finished" | "failed" | "needs" | "limit" | "gaveUp") => void;
  access?: TurnAccess;
  /** What every chat here is told at its launch, beside the person's own instructions. */
  standing?: string;
  /** A worktree was made for a chat here. */
  /** Whether a chat leads a run of several agents that is not over. */
  leads?: (sessionId: string) => boolean;
  onWorktree?: (project: { id: string; cwd: string }, path: string) => void;
  /** Done before each turn, such as getting its worktree ready. */
  beforeTurn?: (session: Session, say: (text: string) => void, stopped: AbortSignal) => Promise<void>;
  /** What the latest turn of each chat changed. */
  readonly turns: Turns;

  constructor(
    readonly store: HostStore,
    private readonly providers: Partial<Record<RemoteProvider, HostProvider>>,
  ) {
    this.turns = new Turns(store.directory);
    // Provider dispatch is not transactional with SQLite. Never replay a send
    // automatically after a crash; its external effects may already exist.
    for (const value of store.sessions()) {
      if (value.status === "running") {
        this.save(
          {
            ...this.settled(
              value,
              "interrupted",
              "The machine or its host program started again, and this turn ended there. Look at what it did before you go on.",
              value.updatedAt,
            ),
            cutOff: true,
          },
          { type: "interrupted" },
        );
      }
      if (value.session.providerSessionId)
        this.provider(value.session.harness).bind(
          value.session.id,
          value.session.providerSessionId,
          value.session.cwd,
        );
    }
  }

  async openProject(path: string) {
    if (!isAbsolute(path) || path.includes("\0"))
      throw new Error("Choose an absolute directory path on the host");
    const cwd = await realpath(path);
    if (!(await stat(cwd)).isDirectory())
      throw new Error("Project path is not a directory");
    return this.store.addProject(cwd, basename(cwd));
  }

  /** How many chats have an agent at work. */
  runningCount(): number {
    return this.running.size;
  }

  async withIdleProject<T>(
    projectId: string,
    action: () => Promise<T>,
  ): Promise<T> {
    if (this.switchingProjects.has(projectId))
      throw new Error("A branch switch is already in progress");
    if (
      this.store
        .summaries(projectId)
        .some((session) => session.status === "running")
    )
      throw new Error(
        "Wait for running host sessions before switching branches",
      );
    this.switchingProjects.add(projectId);
    try {
      return await action();
    } finally {
      this.switchingProjects.delete(projectId);
      for (const { id } of this.store.summaries(projectId)) this.sendQueued(id);
    }
  }

  private provider(id: string): HostProvider {
    const provider = this.providers[id as RemoteProvider];
    if (!provider) throw new Error(`${id} is not available on this host`);
    return provider;
  }

  private save(value: HostSession, event: unknown): HostSession {
    return this.store.transaction(() =>
      this.store.save(
        { ...value, revision: value.revision + 1, updatedAt: Date.now() },
        event,
      ),
    );
  }

  async deleteSession(id: string): Promise<void> {
    this.store.deleteSession(id);
    forgetPreamble(this.store, id);
    await this.turns.forget(id);
  }

  /** Its turn, if one runs, has ended and is saved. */
  async ended(id: string): Promise<void> {
    await this.running.get(id)?.done;
  }

  private rest(value: HostSession): void {
    this.onAtRest?.(value);
    this.access?.rested(value);
  }

  updateSession(id: string, patch: Parameters<HostStore["updateSession"]>[1]) {
    this.flush(id);
    const summary = this.store.updateSession(id, patch);
    const live = this.live.get(id);
    if (live) live.value = this.store.session(id);
    return summary;
  }

  private flush(id: string): void {
    const live = this.live.get(id);
    if (!live) return;
    clearTimeout(live.timer);
    live.timer = undefined;
    if (!live.events.length) return;
    const events = live.events;
    live.value = this.save(live.value, { type: "events", events });
    live.events = [];
  }

  private scheduledFlush(id: string, provider: HostProvider): void {
    try {
      this.flush(id);
    } catch (error) {
      const active = this.running.get(id);
      if (active) active.persistenceFailed = true;
      console.error(
        "Session persistence failed; stopping its provider:",
        error instanceof Error ? error.message : "unknown error",
      );
      void provider.stop(id);
    }
  }

  /** Whoever listens cannot keep a chat from going on. */
  private tell(id: string, end: TurnEnd): void {
    try {
      this.onSettled?.(id, end);
    } catch (error) {
      console.error("After the turn:", error instanceof Error ? error.message : "unknown error");
    }
  }

  private news(value: HostSession, what: Parameters<NonNullable<HostEngine["onNews"]>>[1]): void {
    try {
      this.onNews?.(value, what);
    } catch (error) {
      console.error("Telling the news failed:", error instanceof Error ? error.message : "unknown error");
    }
  }

  private retrySettlement(
    id: string,
    runId: string,
    provider: HostProvider,
  ): void {
    if (this.closing || this.retryTimers.has(id)) return;
    const timer = setTimeout(() => {
      this.retryTimers.delete(id);
      void (async () => {
        try {
          await provider.stop(id);
          this.flush(id);
          const latest = this.store.session(id);
          if (latest.runId === runId && latest.status === "running") {
            this.save(
              this.settled(latest, "interrupted", NOT_SAVED, latest.updatedAt),
              { type: "interrupted", reason: "persistence failure" },
            );
            this.tell(id, { error: NOT_SAVED, cancelled: false });
          }
          this.live.delete(id);
          this.running.delete(id);
          this.access?.rested(this.store.session(id));
          if (latest.session.providerSessionId)
            provider.bind(
              id,
              latest.session.providerSessionId,
              latest.session.cwd,
            );
        } catch (error) {
          console.error(
            "Retrying session persistence:",
            error instanceof Error ? error.message : "unknown error",
          );
          this.retrySettlement(id, runId, provider);
        }
      })();
    }, 1_000);
    timer.unref?.();
    this.retryTimers.set(id, timer);
  }

  /** A message that nobody wrote. It counts until a turn is finished again. */
  goOn(sessionId: string, text: string, why: "cutOff" | "lookAgain" = "cutOff"): void {
    this.command({ type: "send", commandId: randomUUID(), sessionId, text }, why);
  }

  /**
   * A message from a program on this machine. It waits in line while the chat
   * is busy, and is never given to a running turn: a question or an approval
   * there is for the person.
   */
  sendAutomatic(chat: string, text: string): { sessionId: string; waits: boolean } {
    if (!text.trim()) throw new Error("The message is empty");
    if (text.length > LONGEST_MESSAGE) throw new Error("The message is too long");
    const chats = this.store.newestFirst();
    const named = chats.filter(({ sessionId }) => sessionId === chat);
    if (!named.length) named.push(...chats.filter(({ title, harness }) => title === chat || sessionDisplayTitle(title, harness) === chat));
    if (!named.length) throw new Error(`There is no chat "${chat}" on this machine. Give its whole name or its ID`);
    if (named.length > 1) throw new Error(`More than one chat has that name. Use an ID: ${named.map(({ sessionId }) => sessionId).join(", ")}`);
    const { sessionId } = named[0];
    const inLine = () => this.store.session(sessionId).session.queuedMessages ?? [];
    if (inLine().filter(({ automatic }) => automatic).length >= MOST_AUTOMATIC) throw new Error(`${MOST_AUTOMATIC} automatic messages wait in this chat already`);
    const commandId = randomUUID();
    this.command({ type: "queue", commandId, sessionId, text }, "automatic");
    const left = inLine().find(({ id }) => id === commandId);
    if (left?.error) throw new Error(`It stays in line, because it could not be sent: ${left.error}`);
    return { sessionId, waits: !!left };
  }

  giveUp(id: string, text: string): void {
    const value = this.store.session(id);
    const saved = this.save(
      {
        ...value,
        cutOff: undefined,
        session: {
          ...value.session,
          lookAgain: undefined,
          usageLimit: value.session.usageLimit && { ...value.session.usageLimit, resumeAtReset: false },
          blocks: [...value.session.blocks, { id: randomUUID(), role: "system", text, notice: "error", streaming: false }],
        },
      },
      { type: "gaveUp" },
    );
    this.access?.rested(saved);
    this.news(saved, "gaveUp");
  }

  /** `appRequestId`: an agent or the program itself asks, under this ID. */
  command(raw: unknown, unasked?: "cutOff" | "lookAgain" | "automatic" | "scheduled", appRequestId?: string): CommandReceipt {
    if (this.closing) throw new Error("Host is stopping");
    const command = parseCommand(raw);
    const signature = createHash("sha256")
      .update(JSON.stringify(command))
      .digest("hex");
    const previous = this.store.receipt(command.commandId, signature);
    if (previous) return previous;
    // Commands apply to the latest state, including batched stream output.
    if (command.type !== "create") this.flush(command.sessionId);
    let effect: ((saved: HostSession) => void) | undefined;
    const { receipt, saved } = this.store.transaction(() => {
      let value: HostSession;
      if (command.type === "create") {
        const project = this.store.project(command.projectId);
        if (this.switchingProjects.has(project.id))
          throw new Error("Wait for the branch switch to finish");
        this.provider(command.harness);
        if (command.sessionId && this.store.has(command.sessionId))
          throw new Error("This chat is already on the machine");
        const cwd = resolveHostWorktree(project.cwd, command.worktreeCwd);
        const now = Date.now();
        const { file, ...told } = command.preamble ?? {};
        const id = command.sessionId ?? randomUUID();
        if (file) keepPreamble(this.store, id, this.standing ? `${file}\n\n${this.standing}` : file);
        value = {
          projectId: project.id,
          ...(told.developer || told.message ? { preamble: told } : {}),
          autoWorktreeBranch: command.autoWorktreeBranch,
          revision: 0,
          status: "idle",
          createdAt: now,
          updatedAt: now,
          session: {
            id,
            cwd,
            harness: command.harness,
            model: command.model,
            runtimeMode: command.runtimeMode,
            modelSettings: command.modelSettings ?? {},
            title: "New remote session",
            ...(command.byItself ? { byItself: command.byItself } : {}),
            ...(command.autoWorktreeBranch
              ? { branch: command.autoWorktreeBranch, worktreeCwd: cwd }
              : {}),
            blocks: [],
          },
        };
      } else {
        value = this.store.session(command.sessionId);
        if (
          (command.type === "send" || command.type === "compact") &&
          this.switchingProjects.has(value.projectId)
        )
          throw new Error("Wait for the branch switch to finish");
        const provider = this.provider(value.session.harness);
        if (command.type === "configure") {
          if (value.status === "running")
            throw new Error(
              "Wait for the current turn before changing settings",
            );
          value = {
            ...value,
            session: {
              ...value.session,
              model: command.model,
              modelSettings: command.modelSettings,
              runtimeMode: command.runtimeMode,
            },
          };
        } else if (command.type === "rules") {
          const { harness } = value.session;
          const toolAccess = sanitizeToolAccess(command.toolAccess);
          value = { ...value, session: { ...value.session, toolAccess } };
          effect = () =>
            provider.setToolAccess?.(
              command.sessionId,
              harnessToolAccess(harness, toolAccess),
            );
        } else if (command.type === "byItself") {
          const { limit, restart, later, dismissLook, atReset, dismissLimit } = command;
          const waits = value.session.usageLimit;
          const arm = atReset ?? limit;
          value = {
            ...value,
            // Switched on now, it is not for a turn that was cut off before.
            ...(restart === undefined ? {} : { cutOff: undefined }),
            session: {
              ...value.session,
              byItself: sanitizeByItself({ ...value.session.byItself, ...switches(command, "limit", "restart", "later") }),
              lookAgain: dismissLook || later === false ? undefined : value.session.lookAgain,
              usageLimit: dismissLimit ? undefined : waits && arm !== undefined ? { ...waits, resumeAtReset: arm } : waits,
            },
          };
        } else if (command.type === "draft") {
          if (
            value.status === "running" ||
            value.session.blocks.some((block) => block.draft)
          )
            throw new Error("This session cannot save another draft right now");
          const attachments = resolveAttachments(
            this.store,
            command.attachments ?? [],
          );
          value = {
            ...value,
            session: {
              ...value.session,
              title: value.session.blocks.length
                ? value.session.title
                : titleFromPrompt(
                    command.text,
                    value.session.harness,
                    attachments,
                  ),
              blocks: [
                ...value.session.blocks,
                {
                  id: command.commandId,
                  role: "user",
                  text: command.text,
                  ...(attachments.length ? { attachments } : {}),
                  ...(appRequestId ? { appRequestId } : {}),
                  draft: true,
                },
              ],
            },
          };
        } else if (command.type === "removeDraft") {
          const draft = value.session.blocks.find(
            (block) => block.id === command.draftBlockId && block.draft,
          );
          if (!draft) throw new Error("Draft not found");
          value = {
            ...value,
            session: {
              ...value.session,
              blocks: value.session.blocks.filter(
                (block) => block.id !== draft.id,
              ),
            },
          };
        } else if (command.type === "queue") {
          const attachments = resolveAttachments(
            this.store,
            command.attachments ?? [],
          );
          const { session } = value;
          const failed = failedMessage(session.blocks);
          const message: QueuedMessage = {
            id: command.commandId,
            text: command.text,
            attachments,
            ...(command.intent ? { intent: command.intent } : {}),
            ...(command.names ? { names: command.names } : {}),
            ...(unasked === "automatic" ? { automatic: true } : {}),
            ...(appRequestId ? { appRequestId } : {}),
          };
          if (command.intent && ownTurn(message)) throw new Error(NO_OPERATOR);
          value = {
            ...value,
            session: {
              ...session,
              queuedMessages: [
                ...(session.queuedMessages ?? []),
                command.steer && !command.intent && !ownTurn(message) ? { ...message, soon: true } : message,
              ],
              // The person's message that did not get through can still be sent again.
              queueStatus:
                session.queueStatus === "paused" || (unasked === "automatic" && failed && !failed.automatic) ? "paused" : "active",
            },
          };
          effect = () =>
            this.running.has(command.sessionId)
              ? this.waiting.give(command.sessionId)
              : this.sendQueued(command.sessionId);
        } else if (command.type === "queueSteer") {
          const message = queued(value.session, command.messageId);
          const alone = value.status === "running" && ownTurn(message);
          if (alone)
            value = {
              ...value,
              session: {
                ...editWaiting(value.session, message.id, {}),
                queueStatus: "active",
                queuedMessages: [{ ...message, stopped: true, error: undefined }, ...value.session.queuedMessages!.filter((entry) => entry !== message)],
              },
            };
          else if (value.status !== "running")
            value = { ...value, session: editWaiting(value.session, message.id, {}) };
          effect = () => {
            if (!this.running.has(command.sessionId)) return this.sendQueued(command.sessionId, message.id);
            if (alone) return this.cancel(command.sessionId, true);
            void this.waiting
              .sendNow(command.sessionId, message.id)
              .catch((reason) => console.error("Sending a waiting message now failed:", reason));
          };
        } else if (command.type === "queueEdit") {
          const message = queued(value.session, command.messageId);
          if (command.text !== undefined && !command.text.trim() && !message.attachments.length)
            throw new Error("Invalid prompt");
          // Held back and put down as it was, it still names whom it named.
          const names = command.names ?? (command.text === message.text ? message.names : undefined);
          const edit = command.text === undefined ? null : { text: command.text, names, hold: command.hold };
          // One the agent has is taken back first. One it reads meanwhile stands in the chat.
          if (message.handed)
            effect = () => {
              void this.waiting
                .edit(command.sessionId, message.id, edit)
                .catch((reason) => console.error("Changing a waiting message failed:", reason));
            };
          else {
            value = { ...value, session: editWaiting(value.session, message.id, edit) };
            effect = () =>
              this.running.has(command.sessionId)
                ? this.waiting.give(command.sessionId)
                : this.sendQueued(command.sessionId);
          }
        } else if (command.type === "queueResume") {
          value = {
            ...value,
            session: {
              ...value.session,
              usageLimit: undefined,
              editingQueuedMessageId: undefined,
              queueStatus: value.session.queuedMessages?.length
                ? "active"
                : undefined,
              queuedMessages: value.session.queuedMessages?.map(
                ({ error: _error, ...entry }) => entry,
              ),
            },
          };
          effect = () => this.sendQueued(command.sessionId);
        } else if (command.type === "send" || command.type === "compact") {
          if (value.status === "running")
            throw new Error("This session is already running");
          if (value.session.worktreeRemoved) throw new Error("The worktree of this chat was deleted. Start a new chat to go on.");
          const waiting =
            command.type === "send" && command.queuedMessageId
              ? queued(value.session, command.queuedMessageId)
              : undefined;
          const { blocks } = value.session;
          const again =
            command.type === "send" && command.retryBlockId
              ? failedMessage(blocks)
              : undefined;
          if (
            command.type === "send" &&
            command.retryBlockId &&
            again?.id !== command.retryBlockId
          )
            throw new Error(
              "This message cannot be sent again: the agent had begun on it",
            );
          const planned = waiting ?? again;
          const automatic = planned?.automatic;
          const written = command.type === "compact" ? "/compact" : (planned?.text ?? command.text);
          // Only the person turns the app's commands on, also in a task they saved.
          const operator = command.type === "send" && !automatic && !appRequestId && (!unasked || unasked === "scheduled")
            ? consumeOperatorCommand(written)
            : { matched: false, text: written };
          const prompt = operator.matched
            ? operator.text.trim() || "Explain what you can do in Fibril with the app CLI."
            : written;
          const goesOn = unasked === "cutOff" || unasked === "lookAgain";
          const intent =
            command.type === "send"
              ? planned
                ? planned.intent === "plan"
                  ? "plan"
                  : undefined
                : command.intent
              : undefined;
          if (operator.matched && (intent === "plan" || intent === "build")) throw new Error(NO_OPERATOR);
          // An approved plan has them in the request it was made for.
          const names = command.type !== "send"
            ? undefined
            : intent === "build"
              ? planNames(blocks, command.planBlockId)
              : planned
                ? planned.names
                : command.names;
          if (command.type === "compact" && !provider.compact)
            throw new Error(
              "Context compaction is unavailable for this provider",
            );
          const draft =
            command.type === "send" && command.draftBlockId
              ? value.session.blocks.find(
                  (block) => block.id === command.draftBlockId && block.draft,
                )
              : undefined;
          if (command.type === "send" && command.draftBlockId && !draft)
            throw new Error("Draft not found");
          const plan =
            command.type === "send" && command.planBlockId
              ? value.session.blocks.find(
                  (block) =>
                    block.id === command.planBlockId && block.role === "plan",
                )
              : undefined;
          if (
            command.type === "send" &&
            command.planBlockId &&
            (!plan ||
              !plan.text.trim() ||
              plan.streaming ||
              plan.plan?.status === "building" ||
              plan.plan?.status === "built")
          )
            throw new Error("Plan is not ready to build");
          const attachments =
            command.type === "send"
              ? (waiting?.attachments ??
                again?.attachments ??
                draft?.attachments ??
                resolveAttachments(this.store, command.attachments ?? []))
              : [];
          const runId = randomUUID();
          const from = appRequestId ?? planned?.appRequestId ?? draft?.appRequestId;
          const earlier = again
            ? blocks.slice(0, blocks.indexOf(again))
            : blocks;
          const firstTurn =
            command.type === "send" && !earlier.some((block) => !block.draft);
          const placeholderTitle =
            value.session.title === "New remote session" ||
            canReplaceSessionTitle(
              value.session.title,
              value.session.harness,
              // The failed first try has named the chat after its message.
              again
                ? titleFromPrompt(prompt, value.session.harness, attachments)
                : HARNESS_LABEL[value.session.harness],
            );
          const model = resolveModel(
            value.session.harness,
            value.session.model,
          );
          value = {
            ...value,
            status: "running",
            runId,
            // Nobody would see it work, or ask, in there.
            archived: false,
            cutOff: undefined,
            unattended: goesOn ? (value.unattended ?? 0) + 1 : waiting ? value.unattended : undefined,
            session: {
              ...(waiting
                ? dequeueQueuedMessage(value.session, waiting.id)
                : value.session),
              busy: true,
              usageLimit: undefined,
              // In the same step as its turn begins, so it can never come twice.
              ...(unasked === "lookAgain" ? { lookAgain: undefined } : {}),
              // What waited for the turn that was cut off goes out after this one.
              // The same once the person's failed message is sent again.
              ...((goesOn || again) && value.session.queuedMessages?.length ? { queueStatus: "active" as const } : {}),
              pendingQuestion: undefined,
              title:
                firstTurn && placeholderTitle
                  ? titleFromPrompt(
                      prompt,
                      value.session.harness,
                      attachments,
                    )
                  : value.session.title,
              blocks: [
                ...earlier
                  .filter((block) => !block.draft || automatic || unasked)
                  .map((block) =>
                    block === plan
                      ? {
                          ...block,
                          plan: {
                            ...(block.plan ?? { status: "ready" as const }),
                            status: "building" as const,
                            approvedText: block.text,
                          },
                        }
                      : block,
                  ),
                {
                  id: waiting?.id ?? command.commandId,
                  role: "user",
                  text: prompt,
                  ...(attachments.length ? { attachments } : {}),
                  ...(intent === "plan" ? { intent } : {}),
                  ...(names ? { names } : {}),
                  ...(operator.matched || (names && intent !== "plan") || again?.fibril ? { fibril: true } : {}),
                  ...(from ? { appRequestId: from } : {}),
                  ...(waiting?.stopped ? { aside: true } : {}),
                  ...(automatic ? { automatic } : {}),
                  ...(unasked || again?.unasked ? { unasked: true } : {}),
                  startedAt: Date.now(),
                  turnModel: {
                    harness: value.session.harness,
                    id: value.session.model,
                    name:
                      model.id === value.session.model
                        ? model.name
                        : value.session.model.replace(/^[^:]+:/, ""),
                  },
                },
              ],
            },
          };
          effect = (saved) => {
            this.run(
              saved,
              command.type === "compact" ? null : prompt,
              intent,
              attachments,
            );
            if (firstTurn && command.type === "send") {
              this.generateFirstTurnNames(
                saved,
                prompt,
                placeholderTitle,
              );
            }
          };
        } else {
          if (value.runId !== command.runId || value.status !== "running")
            throw new Error(
              "This request belongs to a finished or replaced turn",
            );
          if (command.type === "cancel") {
            effect = () => this.cancel(command.sessionId);
          } else if (command.type === "approve") {
            const pending = value.session.blocks.some(
              (block) =>
                block.approval?.requestId === command.requestId &&
                !block.approval.decided,
            );
            if (!pending) throw new Error("Approval is already resolved");
            value = {
              ...value,
              session: applyHarnessEvent(value.session, {
                type: "approval.resolved",
                requestId: command.requestId,
                decision: command.decision,
              }),
            };
            effect = () =>
              provider.approve(
                command.sessionId,
                command.requestId,
                command.decision,
              );
          } else {
            if (value.session.pendingQuestion?.requestId !== command.requestId)
              throw new Error("Question is already resolved");
            value = {
              ...value,
              session: { ...value.session, pendingQuestion: undefined },
            };
            effect = () =>
              provider.answer(
                command.sessionId,
                command.requestId,
                command.reply,
              );
          }
        }
      }
      const saved = this.store.save(
        {
          ...value,
          revision: value.revision + 1,
          // Creation already initialized both timestamps from the same clock read.
          updatedAt: command.type === "create" ? value.updatedAt : Date.now(),
        },
        { type: "command", command },
      );
      const result = {
        commandId: command.commandId,
        sessionId: saved.session.id,
        revision: saved.revision,
      };
      this.store.recordReceipt(signature, result);
      return { receipt: result, saved };
    });
    const live = this.live.get(saved.session.id);
    if (live) live.value = saved;
    // A receipt means durable host acceptance, not provider completion.
    effect?.(saved);
    if (saved.status !== "running") this.rest(saved);
    return receipt;
  }

  /** Starts the next turn with the message that waits first, if one may go. */
  private sendQueued(id: string, pressed?: string): void {
    if (this.closing || this.running.has(id)) return;
    const { status, session, projectId } = this.store.session(id);
    const head = session.queuedMessages?.find((entry) => entry.id === pressed && entry.automatic) ?? nextWaiting(session);
    if (
      !head ||
      status === "running" ||
      this.waiting.isGiving(head.id) ||
      session.editingQueuedMessageId === head.id ||
      this.switchingProjects.has(projectId) ||
      !canDispatchQueuedHead(session)
    )
      return;
    try {
      this.command({
        type: "send",
        commandId: randomUUID(),
        sessionId: id,
        text: head.text,
        queuedMessageId: head.id,
      });
    } catch (reason) {
      const { session: now, ...rest } = this.store.session(id);
      this.save(
        {
          ...rest,
          session: {
            ...held(now),
            queuedMessages: now.queuedMessages?.map((entry) =>
              entry.id === head.id
                ? { ...entry, error: reason instanceof Error ? reason.message : String(reason) }
                : entry,
            ),
          },
        },
        { type: "queue.failed" },
      );
    }
  }

  /** Stops the turn. With `goesOn` the queue goes on with its first message. */
  private cancel(id: string, goesOn = false): void {
    const active = this.running.get(id);
    if (active) {
      active.goesOn = goesOn && (active.goesOn || !active.cancelled);
      active.cancelled = true;
      active.stop.abort();
    }
    this.access?.end(id);
    const provider = this.provider(this.store.session(id).session.harness);
    void provider.cancel(id).catch(() => provider.stop(id));
  }

  private generateFirstTurnNames(
    value: HostSession,
    message: string,
    generateTitle: boolean,
  ): void {
    const provider = this.provider(value.session.harness);
    const { id, cwd, harness, title, model, modelSettings } = value.session;
    const about = { sessionId: id, cwd, message, model, modelSettings };
    if (generateTitle && provider.generateTitle) {
      void provider
        .generateTitle(about)
        .then((generated) => {
          if (!generated) return;
          this.flush(id);
          const current = this.store.session(id);
          if (current.session.title !== title) return;
          const saved = this.save(
            {
              ...current,
              session: {
                ...current.session,
                title: formatSessionTitle(harness, generated.title),
              },
            },
            { type: "session.generatedTitle" },
          );
          const live = this.live.get(id);
          if (live) live.value = saved;
        })
        .catch((error) =>
          console.debug("[fibril] remote session title", error),
        );
    }
    const temporary = value.autoWorktreeBranch;
    if (temporary && provider.generateBranchName) {
      void provider
        .generateBranchName(about)
        .then(async (fragment) => {
          const branch = fragment ? namedWorktreeBranch(fragment) : null;
          if (!branch) return;
          // A title/branch request may finish after the conversation was deleted.
          const currentBeforeRename = this.store.session(id);
          if (currentBeforeRename.autoWorktreeBranch !== temporary) return;
          const project = this.store.project(value.projectId);
          await renameHostWorktreeBranch(project.cwd, cwd, temporary, branch,
            () => this.store.session(id).autoWorktreeBranch === temporary);
          this.flush(id);
          const current = this.store.session(id);
          const saved = this.save(
            {
              ...current,
              autoWorktreeBranch: undefined,
              session: { ...current.session, branch },
            },
            { type: "session.generatedBranch", branch },
          );
          const live = this.live.get(id);
          if (live) live.value = saved;
        })
        .catch((error) =>
          console.debug("[fibril] remote worktree branch", error),
        );
    }
  }

  private run(
    value: HostSession,
    prompt: string | null,
    intent?: HarnessSessionInput["intent"],
    attachments: Session["blocks"][number]["attachments"] = [],
  ): void {
    const { session, runId } = value;
    const provider = this.provider(session.harness);
    const active: NonNullable<ReturnType<typeof this.running.get>> = {
      runId: runId!,
      done: Promise.resolve(),
      cancelled: false,
      persistenceFailed: false,
      stop: new AbortController(),
    };
    this.running.set(session.id, active);
    this.live.set(session.id, { value, events: [] });
    active.done = Promise.resolve()
      .then(async () => {
        let error: string | undefined;
        let told: ((session: Session) => string | undefined) | undefined;
        try {
          await this.beforeTurn?.(session, (text) => this.event(session.id, runId!, { type: "status", text }), active.stop.signal);
          await this.turns
            .begin(session.id, session.cwd)
            .catch((reason) => console.debug("[fibril] files before the turn", reason));
          const access = prompt === null || this.closing || active.cancelled ? undefined : await this.access?.begin(value);
          if (!this.closing && !active.cancelled) {
            const input: HarnessSessionInput = {
              sessionId: session.id,
              cwd: session.cwd,
              model: session.model,
              modelSettings: session.modelSettings,
              runtimeMode: session.runtimeMode,
              toolAccess: harnessToolAccess(session.harness, session.toolAccess),
              intent,
              // Adapters use these when a conversation with the agent begins.
              preambleFile: preambleFile(this.store, session.id),
              developerInstructions: value.preamble?.developer && [value.preamble.developer, this.standing].filter(Boolean).join("\n\n"),
              onEvent: (event) => this.event(session.id, runId!, event),
            };
            if (prompt === null) await provider.compact!(input);
            else {
              const asked = session.blocks.findLast((block) => block.role === "user" && !block.draft);
              const written = await forAgent(session, { text: prompt, automatic: asked?.automatic, fibril: asked?.fibril });
              // What Fibril did not write cannot pass as the note that comes with the access.
              const given = withLookAgainHint(session, access ? withoutFence(written, access.mark) : written);
              const commandFirst = prompt.startsWith("/") && !asked?.fibril;
              const noted = withPreambleBlock(access?.after ? `${given}\n\n${access.after}` : given, access?.before ?? "", commandFirst);
              await provider.send({
                ...input,
                ...(access?.kind ? { controlsAgents: true, appAccess: access.kind === "app" } : {}),
                text:
                  value.preamble?.message && !session.providerSessionId
                    ? withPreambleBlock(noted, value.preamble.message, commandFirst)
                    : noted,
                attachments: attachments && withPictures(attachments),
                // Asked for only when the agent has lost the conversation.
                recap: () =>
                  conversationRecap({
                    harness: session.harness,
                    blocks: truncateBeforeLastUserTurn(session.blocks),
                  }),
              });
              told = access?.told;
            }
          }
        } catch (reason) {
          error = reason instanceof Error ? reason.message : String(reason);
        }
        this.access?.end(session.id);
        // Keep the session running until the old process has stopped. Otherwise
        // a follow-up can race cleanup and have its newly spawned child killed.
        await provider.stop(session.id);
        await this.turns
          .finish(session.id)
          .catch((reason) => console.debug("[fibril] files after the turn", reason));
        this.flush(session.id);
        this.live.delete(session.id);
        const latest = this.store.session(session.id);
        if (latest.runId === runId) {
          // Stopped by the person: nothing to say, as in a chat on this computer.
          const message = this.closing
            ? "The machine stopped the host program, and this turn with it. Look at what it did before you go on."
            : active.persistenceFailed
              ? NOT_SAVED
              : active.cancelled
                ? undefined
                : error;
          const cut = this.closing || active.persistenceFailed;
          const ended = this.settled(latest, cut ? "interrupted" : "idle", message);
          const finished = !message && !active.cancelled && !ended.session.usageLimit && !lastTurnError(ended.session.blocks);
          const next: HostSession = {
            ...ended,
            ...(finished ? { session: takeLookAgain(ended.session) } : {}),
            ...(this.closing ? { cutOff: true } : {}),
            unattended: finished ? undefined : ended.unattended,
            ...(told && finished ? { appTold: told(ended.session) } : {}),
          };
          this.save(
            message || (active.cancelled && !active.goesOn) ? { ...next, session: held(next.session) } : next,
            { type: "settled", error, cancelled: active.cancelled },
          );
          this.tell(session.id, {
            error: message ?? lastTurnError(next.session.blocks),
            cancelled: active.cancelled,
          });
        }
        this.running.delete(session.id);
        // stop/forget releases callbacks and native resources; bind only retained
        // provider conversation identity for an explicit future follow-up.
        const persisted = this.store.session(session.id).session;
        if (persisted.providerSessionId)
          provider.bind(session.id, persisted.providerSessionId, persisted.cwd);
        this.sendQueued(session.id);
        if (this.closing || this.running.has(session.id)) return;
        const rested = this.store.session(session.id);
        this.rest(rested);
        if (active.cancelled) return;
        this.news(rested, rested.session.usageLimit ? "limit" : error || lastTurnError(rested.session.blocks) ? "failed" : "finished");
      })
      .catch((error) => {
        clearTimeout(this.live.get(session.id)?.timer);
        console.error(
          "Session persistence failed; stopping its provider:",
          error instanceof Error ? error.message : "unknown error",
        );
        void provider.stop(session.id);
        this.retrySettlement(session.id, runId!, provider);
      });
  }

  private event(id: string, runId: string, event: HarnessEvent): void {
    this.apply(id, runId, event);
    if (event.type === "approval.requested" || event.type === "question.asked") {
      const live = this.live.get(id);
      if (live?.value.runId === runId) this.news(live.value, "needs");
    }
    if (endsStep(event)) this.waiting.give(id, true);
  }

  private apply(id: string, runId: string, event: HarnessEvent): void {
    const live = this.live.get(id);
    if (!live || live.value.runId !== runId || live.value.status !== "running")
      return;
    const session = applyHarnessEvent(live.value.session, event);
    if (session === live.value.session) return;
    live.value = { ...live.value, session };
    live.events.push(event);
    if (!BATCHED.has(event.type))
      this.scheduledFlush(id, this.provider(session.harness));
    else
      live.timer ??= setTimeout(
        () => this.scheduledFlush(id, this.provider(session.harness)),
        FLUSH_MS,
      );
  }

  private settled(
    value: HostSession,
    status: "idle" | "interrupted",
    message?: string,
    endedAt = Date.now(),
  ): HostSession {
    const stopped = stopStreaming(value.session, endedAt);
    const session = {
      ...stopped,
      blocks: stopped.blocks.map((block) =>
        block.role === "plan" && block.plan?.status === "building"
          ? {
              ...block,
              plan: {
                ...block.plan,
                status:
                  status === "idle" && !message
                    ? ("built" as const)
                    : ("ready" as const),
              },
            }
          : block,
      ),
    };
    // Most agents say what went wrong themselves before the turn ends with it.
    if (message && !(status === "idle" && lastTurnError(session.blocks)))
      session.blocks.push({
        id: randomUUID(),
        role: "system",
        text: message,
        notice: status === "idle" ? "error" : "interrupt",
        streaming: false,
      });
    return {
      ...value,
      status,
      session: status === "interrupted" ? held(session) : session,
    };
  }

  async close(): Promise<void> {
    this.closing = true;
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();
    await Promise.all(
      [...this.running.keys()].map((id) =>
        this.provider(this.store.session(id).session.harness).stop(id),
      ),
    );
    await Promise.all([...this.running.values()].map((active) => active.done));
  }
}
