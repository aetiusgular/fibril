import { acpMcpKey } from "../../core/acp";
import { invoke } from "@tauri-apps/api/core";
import { keepToolResultImages } from "../../../../features/tool-images/data/toolImageStore";
import type { RuntimeMode } from "../../../../features/sessions/model/session";
import { answerToolCall, approvalTool, toolCallFromConfirm } from "./piAskFirst";
import { TurnNotReadyError } from "../../core/types";
import { nativeModelId } from "../../../../features/sessions/model/models";
import { taskListFromToolInput } from "../../../../features/sessions/model/taskList";
import { normalizeProjectPath } from "../../../../features/projects/model/recents";
import type { UserQuestionReply } from "../../../../features/sessions/model/userQuestion";
import type {
  CommandContext,
  NativeCommand,
  NativeCommandProvider,
} from "../../core/nativeCommands";
import { discoverOmpCommands, ompCommandsFromRpcData } from "./piSkills";
import { OMP_FLAVOR } from "./piFlavor";
import {
  killChild,
  spawnChild,
  unwatchChild,
  watchChild,
  writeChild,
} from "../../core/child";
import type { PiFlavor } from "./piFlavor";
import { PiRpc } from "./piClient";
import { PiBackground } from "./piBackground";
import { piSubagentEvents } from "./piSubagents";
import { beginAnew } from "../../core/recap";
import { exitReason } from "./piText";
import {
  addPiTurnUsage,
  agentEndWillRetry,
  asRecord,
  assistantDeltaFromEvent,
  buildPiPrompt,
  buildPiSpawnArgs,
  buildPiSteer,
  contextFromSessionStats,
  contextFromUsage,
  extensionUiResponse,
  extensionUiTitle,
  forkMessagesFromRpcData,
  isAgentSettled,
  isPiThinkingLevel,
  mergeToolInput,
  needsExtensionUiReply,
  parseExtensionUiRequest,
  parsePiModelRef,
  piNativeId,
  previewFromTool,
  providerSessionIdFromState,
  sessionFromState,
  statusFromPiEvent,
  stringField,
  summarizeToolRequest,
  toolCallDeltaFromEvent,
  toolCallEndFromEvent,
  toolCallStartFromEvent,
  toolExecutionEndFromEvent,
  toolExecutionStartFromEvent,
  toolExecutionUpdateFromEvent,
  toolKindFromName,
  handsOn,
  piChatKey,
  type PiChatSettings,
  throughAdapter,
  toolTitle,
  tryParseJsonRecord,
  turnErrorFromEvent,
  type PiExtensionUiRequest,
  type PiTurnUsage,
} from "./piProtocol";
import type {
  ApprovalDecision,
  CompactContextInput,
  HarnessEvent,
  HarnessSessionInput,
  HarnessToolAccess,
  RewindLastTurnInput,
  SendTurnInput,
  SteerTurnInput,
} from "../../core/types";

type PendingApproval = {
  request: PiExtensionUiRequest;
  resolve: (decision: ApprovalDecision) => void;
};

type InFlightTool = {
  id: string;
  /** As Pi reports it. `name` and `input` are the step itself (`throughAdapter`). */
  called: { name: string; input: Record<string, unknown> };
  name: string;
  input: Record<string, unknown>;
  partialJson: string;
  title: string;
  /** Set on `tool_execution_end`; later progress updates are stale. */
  finished?: boolean;
};

type Live = {
  rpc: PiRpc;
  cwd: string;
  providerSessionId: string;
  contextWindow?: number;
  nativeModel: string;
  thinking: string;
  fastModeEnabled?: boolean;
  fastModeRequested?: boolean;
  planning: boolean;
  /** The connections, switches and folders this process started with; a change restarts it. */
  mcpKey: string;
  runtimeMode: RuntimeMode;
  toolAccess?: HarnessToolAccess;
  ownChrome?: boolean;
  extraDirs?: string[];
  onEvent: (event: HarnessEvent) => void;
  approvals: Map<number, PendingApproval>;
  questions: Map<
    number,
    { id: string; resolve: (reply: UserQuestionReply) => void }
  >;
  availableCommands?: NativeCommand[];
  promptId: string | null;
  nextApprovalUiId: number;
  toolsByIndex: Map<number, InFlightTool>;
  toolsById: Map<string, InFlightTool>;
  /** Pi's steering queue as it reported it last. */
  steering: string[];
  /** Messages Pi has and has not read: the text it keeps them under, and what was sent. */
  unread: { messageId: string; text: string; command: Record<string, unknown> }[];
  /** The plugin pi-mid-task keeps commands going in the background, and says which. */
  inBackground: string;
  /** Helpers that work in processes of their own, and commands in the background. */
  background: PiBackground;
  /** The row in the chat for each of them, by its run. */
  helperRows: Map<string, { callId: string; title: string }>;
  /** Pi has nothing more to say, and the turn is kept open for them. */
  resting: boolean;
  restTimer?: ReturnType<typeof setTimeout>;
  cancelled: boolean;
  /** The saved session did not start; the next message tells the new one what was said. */
  begunAnew?: boolean;
  muteUpdates: boolean;
  compacting: boolean;
  retrying: boolean;
  settling: boolean;
  settleToken: number;
  turns: Promise<void>;
  turnDone: (() => void) | null;
  turnFailed: ((error: Error) => void) | null;
  turnEndPending: boolean;
  activeTurn: boolean;
  emittedAssistant: string;
  emittedReasoning: string;
  /** Reason the turn failed, held until we know it is not being retried. */
  turnError: string | null;
  turnUsage: PiTurnUsage;
};

type Resume = {
  sessionId: string;
  cwd: string;
};

const INIT_TIMEOUT_MS = 45_000;
const STATS_TIMEOUT_MS = 4_000;
const COMPACT_TIMEOUT_MS = 30 * 60_000;

type FlavorState = {
  liveByThread: Map<string, Live>;
  resumeByThread: Map<string, Resume>;
  cancelledThreads: Set<string>;
  resolveBinary: () => Promise<{ path: string }>;
  commandListeners: Map<string, Set<(commands: NativeCommand[]) => void>>;
};

/**
 * Pi and omp each get their own child processes and resume tables, so a live
 * session on one never collides with the other.
 */
const stateByFlavor = new Map<string, FlavorState>();

function stateFor(flavor: PiFlavor): FlavorState {
  let state = stateByFlavor.get(flavor.id);
  if (!state) {
    state = {
      liveByThread: new Map(),
      resumeByThread: new Map(),
      cancelledThreads: new Set(),
      resolveBinary: flavor.resolveBinary,
      commandListeners: new Map(),
    };
    stateByFlavor.set(flavor.id, state);
  }
  return state;
}

function commandContextKey(context: CommandContext): string {
  return `${context.sessionId ?? ""}\0${normalizeProjectPath(context.cwd)}`;
}

export const ompCommandProvider: NativeCommandProvider = {
  rawSlashCommands: true,
  async discover(context) {
    const live = context.sessionId
      ? stateFor(OMP_FLAVOR).liveByThread.get(context.sessionId)
      : undefined;
    if (
      !live ||
      normalizeProjectPath(live.cwd) !== normalizeProjectPath(context.cwd)
    ) {
      return discoverOmpCommands(context.cwd);
    }
    if (live.availableCommands) return live.availableCommands;
    const response = await live.rpc.request(
      { type: "get_available_commands" },
      INIT_TIMEOUT_MS,
    );
    return live.availableCommands ?? ompCommandsFromRpcData(response.data);
  },
  subscribe(context, onCommands) {
    const state = stateFor(OMP_FLAVOR);
    const key = commandContextKey(context);
    let listeners = state.commandListeners.get(key);
    if (!listeners) state.commandListeners.set(key, (listeners = new Set()));
    listeners.add(onCommands);
    const live = context.sessionId
      ? state.liveByThread.get(context.sessionId)
      : undefined;
    if (
      live?.availableCommands &&
      normalizeProjectPath(live.cwd) === normalizeProjectPath(context.cwd)
    ) {
      onCommands(live.availableCommands);
    }
    return () => {
      listeners.delete(onCommands);
      if (!listeners.size) state.commandListeners.delete(key);
    };
  },
};

/** Test seam. */
export function setPiBinaryResolver(
  flavor: PiFlavor,
  fn: () => Promise<{ path: string }>,
): void {
  stateFor(flavor).resolveBinary = fn;
}

/**
 * Live Pi adapter. Spawns `pi --mode rpc` with the user's config and extensions
 * loaded (no `--no-extensions`). Todos/subagents packages in `~/.pi/agent`
 * keep working; TUI-only widgets do not appear in Fibril.
 */
export async function sendTurn(
  flavor: PiFlavor,
  input: SendTurnInput,
): Promise<void> {
  const { cancelledThreads } = stateFor(flavor);
  let live: Live;
  try {
    live = await ensureLive(flavor, input);
  } catch (error) {
    cancelledThreads.delete(input.sessionId);
    throw error;
  }
  if (cancelledThreads.delete(input.sessionId)) return;
  if (live.begunAnew) {
    live.begunAnew = false;
    input = beginAnew(input, flavor.label);
  }

  live.onEvent = input.onEvent;
  live.turns = live.turns
    .catch(() => undefined)
    .then(async () => {
      live.cancelled = false;
      live.muteUpdates = false;
      try {
        await runTurn(flavor, live, input);
      } catch (error) {
        if (live.cancelled) return;
        throw error;
      }
    });
  await live.turns;
}

export async function compactContext(
  flavor: PiFlavor,
  input: CompactContextInput,
): Promise<void> {
  const state = stateFor(flavor);
  let live = state.liveByThread.get(input.sessionId);
  if (!live || live.cwd !== input.cwd) {
    live = await ensureLive(flavor, input);
  } else {
    live.onEvent = input.onEvent;
    await applyModel(flavor, live, input);
  }
  if (state.cancelledThreads.delete(input.sessionId)) return;

  live.onEvent = input.onEvent;
  live.turns = live.turns
    .catch(() => undefined)
    .then(async () => {
      live.cancelled = false;
      live.muteUpdates = false;
      const response = await live.rpc.request(
        { type: "compact" },
        COMPACT_TIMEOUT_MS,
      );
      const data = asRecord(response.data);
      const used = data?.estimatedTokensAfter;
      if (typeof used === "number" && Number.isFinite(used) && used > 0) {
        live.onEvent({
          type: "context",
          used,
          ...(live.contextWindow ? { window: live.contextWindow } : {}),
        });
      }
    });
  await live.turns;
}

export async function rewindLastTurn(
  flavor: PiFlavor,
  input: RewindLastTurnInput,
): Promise<{ submitted: boolean }> {
  const state = stateFor(flavor);
  let live = state.liveByThread.get(input.sessionId);
  if (!live || live.cwd !== input.cwd) {
    live = await ensureLive(flavor, input);
  } else {
    live.onEvent = input.onEvent;
    await applyModel(flavor, live, input);
  }
  if (live.activeTurn) {
    throw new Error("Stop the current turn before editing the last message");
  }

  const forkMessages = await live.rpc.request({ type: "get_fork_messages" });
  const messages = forkMessagesFromRpcData(forkMessages.data);
  const last = messages[messages.length - 1];
  if (!last) throw new Error("No user message to edit");

  const fork = await live.rpc.request({ type: "fork", entryId: last.entryId });
  if (asRecord(fork.data)?.cancelled === true) {
    throw new Error("Edit cancelled");
  }
  const forkState = await live.rpc.request({ type: "get_state" });
  const providerSessionId = providerSessionIdFromState(forkState.data);
  if (!providerSessionId) {
    throw new Error("Pi did not expose the forked session");
  }
  bindState(flavor, input.sessionId, live, forkState.data);
  live.onEvent({ type: "session.providerBound", providerSessionId });
  return { submitted: false };
}

export async function steerTurn(
  flavor: PiFlavor,
  input: SteerTurnInput,
): Promise<void> {
  const live = stateFor(flavor).liveByThread.get(input.sessionId);
  if (!live?.activeTurn) throw new TurnNotReadyError("No active turn to steer");
  const message = input.text.trim();
  const buildCommand =
    flavor.id === "omp" && message.startsWith("/")
      ? (input: Parameters<typeof buildPiPrompt>[0]) =>
          buildPiPrompt({ ...input, streaming: true })
      : buildPiSteer;
  // What a Pi at rest gets into its queue stays there until something else wakes it.
  const command = live.resting
    ? buildPiPrompt({ text: message, attachments: input.attachments, streaming: true })
    : buildCommand({ text: message, attachments: input.attachments });
  if (!command.message && !Array.isArray(command.images)) return;
  await give(live, command, input.messageId);
}

async function give(live: Live, command: Record<string, unknown>, messageId?: string): Promise<void> {
  const answer = asRecord((await live.rpc.request(command)).data);
  if (!messageId) return;
  // Pi reports its queue right before it answers, with the new message last.
  const text = answer?.disposition === "queued" ? live.steering[live.steering.length - 1] : undefined;
  if (text === undefined) live.onEvent({ type: "message.read", messageId });
  else live.unread.push({ messageId, text, command });
}

/** Whatever has left Pi's queue has been read. */
function noteQueue(live: Live, steering: string[]): void {
  live.steering = steering;
  const left = [...steering];
  live.unread = live.unread.filter(({ messageId, text }) => {
    const at = left.indexOf(text);
    if (at >= 0) {
      left.splice(at, 1);
      return true;
    }
    if (!live.muteUpdates) live.onEvent({ type: "message.read", messageId });
    return false;
  });
}

/** Pi gives its whole queue back at once, so the others go in again. */
export async function withdrawSteer(
  flavor: PiFlavor,
  sessionId: string,
  messageId: string,
): Promise<boolean> {
  const live = stateFor(flavor).liveByThread.get(sessionId);
  if (!live?.unread.some((entry) => entry.messageId === messageId)) return false;
  const held = live.unread;
  live.unread = [];
  const answer = asRecord((await live.rpc.request({ type: "clear_queue" })).data);
  const texts = (value: unknown) => (Array.isArray(value) ? value.filter((text): text is string => typeof text === "string") : []);
  let taken = false;
  for (const text of texts(answer?.steering)) {
    const at = held.findIndex((entry) => entry.text === text);
    const entry = at < 0 ? undefined : held.splice(at, 1)[0];
    if (entry?.messageId === messageId) taken = true;
    else await give(live, entry?.command ?? buildPiSteer({ text }), entry?.messageId);
  }
  for (const text of texts(answer?.followUp)) await live.rpc.request({ type: "follow_up", message: text });
  // Read while the answer was on its way.
  for (const entry of held) live.onEvent({ type: "message.read", messageId: entry.messageId });
  return taken;
}

/** How long a message may take to be read once its command has been let go. */
const HURRY_MS = 3_000;

/**
 * Has Pi read a message now while its command goes on. That is what the plugin
 * pi-mid-task adds, if the person has installed it (its README, "For apps").
 * Without it, or with nothing it can let go, Pi has to be stopped.
 */
export async function hurrySteer(
  flavor: PiFlavor,
  sessionId: string,
  messageId: string,
): Promise<boolean> {
  const live = stateFor(flavor).liveByThread.get(sessionId);
  const unread = () => live?.unread.some((entry) => entry.messageId === messageId);
  if (!live || !unread()) return true;
  const commands = asRecord((await live.rpc.request({ type: "get_commands" })).data)?.commands;
  if (!Array.isArray(commands) || !commands.some((command) => asRecord(command)?.name === "mid-task")) return !unread();
  const tell = (message: string) => live.rpc.request(buildPiPrompt({ text: message }));
  if ([...live.toolsById.values()].some(({ finished }) => !finished)) {
    await tell("/now");
    for (const end = Date.now() + HURRY_MS; unread() && Date.now() < end; )
      await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!unread()) return true;
  await tell("/mid-task interrupted");
  return false;
}

export function respondApproval(
  flavor: PiFlavor,
  sessionId: string,
  requestId: number,
  decision: ApprovalDecision,
): void {
  const live = stateFor(flavor).liveByThread.get(sessionId);
  const pending = live?.approvals.get(requestId);
  if (!pending) return;
  pending.resolve(decision);
}

/** A rule set in the middle of a turn holds from the next request on, and "never" also answers what is on screen. */
export function setToolAccess(
  flavor: PiFlavor,
  sessionId: string,
  access?: HarnessToolAccess,
): void {
  const live = stateFor(flavor).liveByThread.get(sessionId);
  if (!live) return;
  live.toolAccess = access;
  for (const { request, resolve } of [...live.approvals.values()]) {
    const call = toolCallFromConfirm(request);
    if (call && access?.never?.includes(call.tool)) resolve("deny");
  }
}

export function respondQuestion(
  flavor: PiFlavor,
  sessionId: string,
  requestId: number,
  reply: UserQuestionReply,
): void {
  stateFor(flavor)
    .liveByThread.get(sessionId)
    ?.questions.get(requestId)
    ?.resolve(reply);
}

export async function cancelTurn(
  flavor: PiFlavor,
  sessionId: string,
): Promise<void> {
  const { liveByThread, cancelledThreads } = stateFor(flavor);
  const live = liveByThread.get(sessionId);
  if (!live) {
    cancelledThreads.add(sessionId);
    return;
  }
  live.cancelled = true;
  live.muteUpdates = true;
  live.settleToken += 1;
  for (const [, pending] of live.approvals) pending.resolve("deny");
  live.approvals.clear();
  for (const question of live.questions.values())
    question.resolve({ kind: "skipped" });
  live.questions.clear();
  live.unread = [];
  leaveRest(live);
  // Stop means the whole run. A helper would go on in its own process.
  await Promise.all(live.background.stop().map((text) => live.rpc.request(buildPiPrompt({ text }), 5_000).catch(() => undefined)));
  if (live.inBackground) await live.rpc.request(buildPiPrompt({ text: "/mid-task stop" }), 5_000).catch(() => undefined);
  // `abort` alone goes on with what is queued (rpc-commands.md, clear_queue).
  if (flavor.givesQueueBack) await live.rpc.request({ type: "clear_queue" }, 5_000).catch(() => undefined);
  await live.rpc.request({ type: "abort" }, 5_000).catch(() => undefined);
  finishActiveTurn(live, [
    { type: "message.completed" },
    { type: "reasoning.completed" },
  ]);
}

export async function stopSession(
  flavor: PiFlavor,
  sessionId: string,
): Promise<void> {
  const { liveByThread, cancelledThreads } = stateFor(flavor);
  cancelledThreads.delete(sessionId);
  const live = liveByThread.get(sessionId);
  liveByThread.delete(sessionId);
  if (live) {
    clearTimeout(live.restTimer);
    live.muteUpdates = true;
    live.settleToken += 1;
    for (const [, pending] of live.approvals) pending.resolve("deny");
    live.approvals.clear();
    for (const question of live.questions.values())
      question.resolve({ kind: "skipped" });
    live.questions.clear();
    live.activeTurn = false;
    live.turnDone?.();
    live.turnDone = null;
    live.turnFailed = null;
    live.rpc.close();
  }
  unwatchChild(sessionId);
  await killChild(sessionId).catch(() => undefined);
}

export async function forgetSession(
  flavor: PiFlavor,
  sessionId: string,
): Promise<void> {
  stateFor(flavor).resumeByThread.delete(sessionId);
  await stopSession(flavor, sessionId);
}

export function bindSession(
  flavor: PiFlavor,
  threadId: string,
  providerSessionId: string,
  cwd: string,
): void {
  const sessionId = providerSessionId.trim();
  if (!threadId || !sessionId || !cwd.trim()) return;
  stateFor(flavor).resumeByThread.set(threadId, { sessionId, cwd });
}

const chatSettings = (input: HarnessSessionInput): PiChatSettings => ({
  connectors: input.disabledMcpServers,
  skills: input.disabledSkills,
  folders: input.extraDirs,
});

/** What Pi reads only when it starts. */
const startKey = (flavor: PiFlavor, input: HarnessSessionInput): string =>
  flavor.id === "pi" ? acpMcpKey(input.gatewayConnectors) + piChatKey(chatSettings(input)) : acpMcpKey(undefined);

async function ensureLive(
  flavor: PiFlavor,
  input: HarnessSessionInput,
): Promise<Live> {
  const { liveByThread, resumeByThread } = stateFor(flavor);
  const existing = liveByThread.get(input.sessionId);
  const wantPlanning = input.intent === "plan";
  if (
    existing &&
    existing.cwd === input.cwd &&
    existing.planning === wantPlanning &&
    existing.mcpKey === startKey(flavor, input)
  ) {
    existing.onEvent = input.onEvent;
    existing.runtimeMode = input.runtimeMode;
    existing.toolAccess = input.toolAccess;
    existing.ownChrome = input.ownChrome;
    await applyModel(flavor, existing, input);
    return existing;
  }
  if (existing) {
    if (existing.cwd !== input.cwd) resumeByThread.delete(input.sessionId);
    await stopSession(flavor, input.sessionId);
  }

  const resume = resumeByThread.get(input.sessionId);
  const canResume = resume != null && resume.cwd === input.cwd;
  if (resume && resume.cwd !== input.cwd) {
    resumeByThread.delete(input.sessionId);
  }

  try {
    return await startLive(
      flavor,
      input,
      canResume ? resume?.sessionId : undefined,
    );
  } catch (error) {
    // A start that took too long says nothing about the conversation.
    if (!canResume || !resume || /\btimed out\b/.test(String(error))) throw error;
    resumeByThread.delete(input.sessionId);
    await stopSession(flavor, input.sessionId);
    try {
      const live = await startLive(flavor, input, undefined);
      live.begunAnew = true;
      return live;
    } catch (again) {
      // Nothing starts, such as with a model that is not there: the
      // conversation was not the reason, so the chat keeps it.
      resumeByThread.set(input.sessionId, resume);
      throw again;
    }
  }
}

async function startLive(
  flavor: PiFlavor,
  input: HarnessSessionInput,
  resume: string | undefined,
): Promise<Live> {
  const connections = flavor.id === "pi" ? input.gatewayConnectors : undefined;
  const state = stateFor(flavor);
  const { liveByThread } = state;
  const { path } = await state.resolveBinary();
  const native = nativeModelId(input.model);
  const modelRef = parsePiModelRef(native);
  const liveRef: { current: Live | null } = { current: null };

  const rpc = new PiRpc(
    input.sessionId,
    (rec) => {
      const current = liveRef.current;
      if (!current) return;
      handleFrame(flavor, input.sessionId, current, rec);
    },
    flavor.label,
  );

  const live: Live = {
    rpc,
    cwd: input.cwd,
    providerSessionId: resume ?? "",
    nativeModel: native,
    thinking: input.modelSettings?.thinking ?? "",
    fastModeEnabled: undefined,
    fastModeRequested: undefined,
    planning: input.intent === "plan",
    mcpKey: startKey(flavor, input),
    runtimeMode: input.runtimeMode,
    toolAccess: input.toolAccess,
    ownChrome: input.ownChrome,
    extraDirs: input.extraDirs,
    onEvent: input.onEvent,
    approvals: new Map(),
    questions: new Map(),
    promptId: null,
    nextApprovalUiId: 1,
    toolsByIndex: new Map(),
    toolsById: new Map(),
    steering: [],
    unread: [],
    inBackground: "",
    background: new PiBackground(),
    helperRows: new Map(),
    resting: false,
    cancelled: false,
    muteUpdates: false,
    compacting: false,
    retrying: false,
    settling: false,
    settleToken: 0,
    turns: Promise.resolve(),
    turnDone: null,
    turnFailed: null,
    turnEndPending: false,
    activeTurn: false,
    emittedAssistant: "",
    emittedReasoning: "",
    turnError: null,
    turnUsage: { done: {}, open: {} },
  };
  liveRef.current = live;
  const printed: string[] = [];

  watchChild(
    input.sessionId,
    (line) => rpc.pushLine(line),
    (code) => {
      const ended = new Error(exitReason(flavor.label, printed));
      rpc.close(ended);
      clearTimeout(live.restTimer);
      liveByThread.delete(input.sessionId);
      const current = liveRef.current;
      if (!current?.muteUpdates) {
        (current?.onEvent ?? input.onEvent)({ type: "session.ended", code });
      }
      if (current) {
        for (const question of current.questions.values())
          question.resolve({ kind: "skipped" });
        for (const approval of current.approvals.values())
          approval.resolve("deny");
      }
      current?.turnFailed?.(ended);
      if (current) {
        current.turnDone = null;
        current.turnFailed = null;
      }
    },
    (line) => {
      console.debug(`[${flavor.id}]`, line);
      printed.push(line);
      if (printed.length > 20) printed.shift();
    },
  );

  // Always loaded, whatever the mode: the mode can change between turns, and
  // the answer comes from here. A chat that could not ask must not start.
  const askFirst =
    flavor.id === "pi" ? await invoke<string>("pi_ask_first_path") : undefined;
  await spawnChild(
    input.sessionId,
    path,
    buildPiSpawnArgs(flavor, {
      resume,
      model: modelRef ? native : undefined,
      plan: input.intent === "plan",
      askFirst,
      connections,
      chat: flavor.id === "pi" ? chatSettings(input) : undefined,
      instructions: flavor.id === "pi" ? input.preambleFile : undefined,
    }),
    input.cwd,
    undefined,
    flavor.id,
  );

  liveByThread.set(input.sessionId, live);

  try {
    const stateFrame = await rpc.request(
      { type: "get_state" },
      INIT_TIMEOUT_MS,
    );
    bindState(flavor, input.sessionId, live, stateFrame.data);
    await applyModel(flavor, live, input);
    if (live.providerSessionId) {
      live.onEvent({
        type: "session.providerBound",
        providerSessionId: live.providerSessionId,
      });
    }
    live.onEvent({ type: "session.started" });
    return live;
  } catch (error) {
    await stopSession(flavor, input.sessionId);
    throw error;
  }
}

async function runTurn(
  flavor: PiFlavor,
  live: Live,
  input: SendTurnInput,
): Promise<void> {
  await applyModel(flavor, live, input);
  live.emittedAssistant = "";
  live.emittedReasoning = "";
  live.turnError = null;
  live.turnUsage = { done: {}, open: {} };
  live.toolsByIndex.clear();
  live.toolsById.clear();
  live.compacting = false;
  live.retrying = false;
  live.settleToken += 1;
  live.settling = false;
  const promptId = `mc_turn_${crypto.randomUUID()}`;
  live.promptId = promptId;

  const turnPromise = new Promise<void>((resolve, reject) => {
    live.turnDone = resolve;
    live.turnFailed = reject;
  });
  live.activeTurn = true;
  settlePendingTurn(live);

  try {
    const response = await Promise.race([
      live.rpc.request(
        {
          ...buildPiPrompt({
            text: input.text,
            attachments: input.attachments,
          }),
          id: promptId,
        },
        flavor.id === "omp" ? COMPACT_TIMEOUT_MS : 15_000,
      ),
      turnPromise.then(() => null),
    ]);
    input.onAccepted?.();
    if (
      flavor.id === "omp" &&
      asRecord(response?.data)?.agentInvoked === false
    ) {
      finishActiveTurn(live, [
        { type: "message.completed" },
        { type: "reasoning.completed" },
      ]);
    }
    settlePendingTurn(live);
    await turnPromise;
  } catch (error) {
    if (live.cancelled) return;
    live.onEvent({
      type: "session.error",
      message: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    live.activeTurn = false;
    live.promptId = null;
    live.rpc.cancelRequest(promptId);
    live.turnDone = null;
    live.turnFailed = null;
  }
}

/**
 * OMP's advisor and extensions interject mid-turn. Frames marked display:true
 * exist so clients can show them: structured advisor notes replace the raw
 * advisory envelope when present, and even a blank body stays a labeled
 * boundary so the segments around it never silently merge.
 */
function customMessageText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .flatMap((part) => {
      const record = asRecord(part);
      return record?.type === "text" && typeof record.text === "string"
        ? [record.text]
        : [];
    })
    .join("\n");
}

function interjectionFromCustomMessage(
  message: Record<string, unknown>,
): Extract<HarnessEvent, { type: "interjection" }> | undefined {
  if (message.display !== true) return undefined;
  const customType = stringField(message, "customType") ?? "custom";
  if (customType === "advisor") {
    const notes = asRecord(message.details)?.notes;
    const bodies: string[] = [];
    let severity: Extract<HarnessEvent, { type: "interjection" }>["severity"];
    if (Array.isArray(notes)) {
      for (const raw of notes) {
        const note = asRecord(raw);
        const body = stringField(note, "note");
        if (!body) continue;
        bodies.push(body);
        // Keep the highest severity the retained notes actually carry.
        const level = note?.severity;
        if (level === "blocker") severity = "blocker";
        else if (level === "concern" && severity !== "blocker") {
          severity = "concern";
        } else if (level === "nit" && !severity) severity = "nit";
      }
    }
    if (bodies.length > 0) {
      return {
        type: "interjection",
        text: bodies.join("\n\n"),
        customType,
        ...(severity ? { severity } : {}),
      };
    }
  }
  return {
    type: "interjection",
    text: customMessageText(message.content),
    customType,
  };
}

function handleFrame(
  flavor: PiFlavor,
  sessionId: string,
  live: Live,
  rec: Record<string, unknown>,
): void {
  if (flavor.id === "omp" && rec.type === "available_commands_update") {
    try {
      live.availableCommands = ompCommandsFromRpcData(rec);
      const listeners = stateFor(flavor).commandListeners.get(
        commandContextKey({ sessionId, cwd: live.cwd }),
      );
      for (const listener of listeners ?? []) listener(live.availableCommands);
    } catch {
      // Preserve the last valid inventory when a runtime emits a malformed update.
    }
    return;
  }
  if (
    flavor.id === "omp" &&
    rec.type === "extension_ui_request" &&
    rec.method === "cancel"
  ) {
    for (const question of live.questions.values()) {
      if (question.id === rec.id) question.resolve({ kind: "skipped" });
    }
    return;
  }
  if (rec.type === "extension_ui_request" && rec.method === "setWidget" && rec.widgetKey === "subagent-async") {
    noteHelpers(live, rec.widgetLines);
    return;
  }
  const ui = parseExtensionUiRequest(rec);
  if (ui) {
    void handleExtensionUi(flavor, sessionId, live, ui);
    return;
  }
  if (live.muteUpdates) return;

  const type = stringField(rec, "type");
  if (type === "queue_update") {
    noteQueue(live, Array.isArray(rec.steering) ? rec.steering.filter((text): text is string => typeof text === "string") : []);
    return;
  }
  if (flavor.id === "omp") {
    // OMP emits persisted custom_message entries on the live RPC stream as a
    // message_start/message_end pair. Render the start once; consume the end
    // and hidden custom messages so none can leak through a generic path.
    if (type === "message_start" || type === "message_end") {
      const message = asRecord(rec.message);
      if (message?.role === "custom") {
        if (type === "message_start") {
          const interjection = interjectionFromCustomMessage(message);
          if (interjection) live.onEvent(interjection);
        }
        return;
      }
    }
    if (type === "advisor_yielded") {
      live.onEvent({ type: "status", text: "Advisor reviewed this turn" });
      return;
    }
    if (type === "session_info_update") {
      const providerSessionId = stringField(rec, "sessionId");
      if (providerSessionId) {
        bindState(flavor, sessionId, live, { sessionId: providerSessionId });
        live.onEvent({ type: "session.providerBound", providerSessionId });
      }
      return;
    }
    if (type === "config_update") {
      const model = asRecord(rec.model);
      const provider = stringField(model, "provider");
      const modelId = stringField(model, "id");
      const thinking = stringField(rec, "thinkingLevel");
      const fastModeEnabled =
        typeof rec.fastModeEnabled === "boolean"
          ? rec.fastModeEnabled
          : undefined;
      const native =
        provider && modelId ? piNativeId(provider, modelId) : undefined;
      if (native) live.nativeModel = native;
      if (isPiThinkingLevel(thinking)) live.thinking = thinking;
      if (fastModeEnabled != null) {
        live.fastModeEnabled = fastModeEnabled;
        live.fastModeRequested = fastModeEnabled;
      }
      live.onEvent({
        type: "session.configChanged",
        ...(native ? { model: `${flavor.id}:${native}` } : {}),
        ...(isPiThinkingLevel(thinking) || fastModeEnabled != null
          ? {
              modelSettings: {
                ...(isPiThinkingLevel(thinking) ? { thinking } : {}),
                ...(fastModeEnabled != null
                  ? { fast: String(fastModeEnabled) }
                  : {}),
              },
            }
          : {}),
      });
      return;
    }
    if (type === "command_output") {
      const text = stringField(rec, "text");
      if (text)
        live.onEvent({
          type: "status",
          text: extensionUiTitle({
            id: "output",
            method: "notify",
            title: text,
          }),
        });
      return;
    }
    if (type === "prompt_result") {
      if (
        live.activeTurn &&
        rec.id === live.promptId &&
        rec.agentInvoked === false
      ) {
        finishActiveTurn(live, [
          { type: "message.completed" },
          { type: "reasoning.completed" },
        ]);
      }
      return;
    }
    // OMP can acknowledge a prompt and later report an asynchronous error.
    if (
      type === "response" &&
      rec.command === "prompt" &&
      rec.id === live.promptId &&
      rec.success === false
    ) {
      live.turnFailed?.(
        new Error(stringField(rec, "error") ?? "OMP command failed"),
      );
      return;
    }
    if (type === "agent_end" && rec.isTerminal === false) return;
  }
  if (type === "agent_start") {
    leaveRest(live);
    // Pi goes on by itself while the end of its last answer is being noted.
    if (live.settling) {
      live.settling = false;
      live.settleToken += 1;
    }
  }
  if (type === "message_start") {
    live.background.told(rec.message);
    if (live.resting) settleOrRest(live);
  }
  if (type === "compaction_start") live.compacting = true;
  if (type === "compaction_end") live.compacting = false;
  if (type === "auto_retry_start") live.retrying = true;
  if (type === "auto_retry_end") live.retrying = false;

  const status = statusFromPiEvent(rec);
  if (status) live.onEvent({ type: "status", ...status });

  const turnError = turnErrorFromEvent(rec);
  if (turnError !== null) live.turnError = turnError;

  const context = contextFromUsage(rec, live.contextWindow);
  if (context) live.onEvent({ type: "context", ...context });
  const metrics = addPiTurnUsage(live.turnUsage, rec);
  if (metrics) live.onEvent({ type: "turn.metrics", ...metrics });

  const delta = assistantDeltaFromEvent(rec);
  if (delta) {
    if (delta.kind === "text") {
      live.emittedAssistant += delta.text;
      live.onEvent({ type: "message.delta", text: delta.text });
    } else {
      live.emittedReasoning += delta.text;
      live.onEvent({ type: "reasoning.delta", text: delta.text });
    }
  }

  const started = toolCallStartFromEvent(rec);
  if (started) {
    upsertTool(live, started.id, started.name, {}, started.index);
  }

  const jsonDelta = toolCallDeltaFromEvent(rec);
  if (jsonDelta) {
    const tool = live.toolsByIndex.get(jsonDelta.index);
    if (tool) {
      tool.partialJson += jsonDelta.delta;
      const parsed = tryParseJsonRecord(tool.partialJson);
      if (parsed) updateTool(live, tool, parsed);
    }
  }

  const ended = toolCallEndFromEvent(rec);
  if (ended) {
    upsertTool(live, ended.id, ended.name, ended.input);
  }

  const execStart = toolExecutionStartFromEvent(rec);
  const parent = live.toolsById.get(stringField(rec, "parentToolCallId") ?? "");
  // Later events of a call that was never taken in are left alone.
  if (execStart && !(parent && handsOn(parent.called.name))) {
    upsertTool(live, execStart.id, execStart.name, execStart.input);
    const tool = live.toolsById.get(execStart.id);
    if (tool) {
      live.onEvent({
        type: "tool.updated",
        callId: tool.id,
        title: tool.title,
        kind: toolKindFromName(tool.name),
        status: "running",
        preview: previewFromTool(tool.name, tool.input),
        ...rawCommand(tool.name, tool.input),
      });
    }
  }

  const execUpdate = toolExecutionUpdateFromEvent(rec);
  if (execUpdate) {
    const tool = live.toolsById.get(execUpdate.id);
    // omp can deliver an update after the tool's end (omp#12875, steer during
    // bash); replaying it would flip the finished card back to "running".
    if (tool && !tool.finished) {
      if (Object.keys(execUpdate.input).length > 0) {
        takeInput(tool, execUpdate.input);
      }
      live.onEvent({
        type: "tool.updated",
        callId: tool.id,
        title: tool.title,
        kind: toolKindFromName(tool.name),
        status: "running",
        detail: execUpdate.detail,
        preview: previewFromTool(tool.name, tool.input, execUpdate.detail),
        ...rawCommand(tool.name, tool.input),
      });
      if (toolKindFromName(tool.name) === "agent") {
        for (const event of piSubagentEvents(
          tool.id,
          tool.input,
          rec.partialResult,
          false,
        ))
          live.onEvent(event);
      }
    }
  }

  const execEnd = toolExecutionEndFromEvent(rec);
  if (execEnd) {
    const tool = live.toolsById.get(execEnd.id);
    if (tool) {
      tool.finished = true;
      live.background.tool(tool.name, tool.input, rec.result);
      live.onEvent({
        type: "tool.updated",
        callId: tool.id,
        title: tool.title,
        kind: toolKindFromName(tool.name),
        status: execEnd.isError ? "failed" : "completed",
        detail: execEnd.detail,
        preview: previewFromTool(tool.name, tool.input, execEnd.detail),
        ...rawCommand(tool.name, tool.input),
      });
      void keepToolResultImages({
        sessionId,
        callId: tool.id,
        images: execEnd.images ?? [],
        emit: (event) => live.onEvent(event),
        wanted: () => stateFor(flavor).liveByThread.get(sessionId) === live,
      });
      if (toolKindFromName(tool.name) === "agent") {
        for (const event of piSubagentEvents(
          tool.id,
          tool.input,
          rec.result,
          true,
          execEnd.isError,
        ))
          live.onEvent(event);
        const run = stringField(asRecord(asRecord(rec.result)?.details), "asyncId");
        if (run) {
          live.helperRows.set(run, { callId: tool.id, title: stringField(tool.input, "description") ?? stringField(tool.input, "task") ?? tool.title });
          showHelper(live, run);
        }
      }
    }
  }

  if (isAgentSettled(rec)) {
    flushTurnError(flavor, live);
    settleOrRest(live);
    return;
  }
  const willRetry = agentEndWillRetry(rec);
  // The retry carries the real answer, so the attempt it replaces stays quiet.
  if (willRetry === true) live.turnError = null;
  if (willRetry === false && !live.compacting && !live.retrying) {
    flushTurnError(flavor, live);
    void settleWhenIdle(live);
  }
}

/** How often Pi is asked whether it goes on after all. */
const IDLE_POLL_MS = 500;

/**
 * `agent_end` is not the end when a plugin has Pi go on, or keeps the run open
 * for a command in the background (Pi docs, extensions.md, "Agent events").
 * `agent_settled` is, but an older Pi and omp do not send it, so Pi is asked.
 */
async function settleWhenIdle(live: Live): Promise<void> {
  const token = live.settleToken;
  let said = false;
  while (live.settleToken === token && !live.cancelled && (live.activeTurn || live.turnDone)) {
    const state = await live.rpc.request({ type: "get_state" }).catch(() => undefined);
    if (asRecord(state?.data)?.isStreaming !== true) break;
    if (!said) {
      said = true;
      // What it said is whole, so the line under the chat can say that it works on.
      live.onEvent({ type: "message.completed" });
      live.onEvent({ type: "reasoning.completed" });
    }
    await new Promise((resolve) => setTimeout(resolve, IDLE_POLL_MS));
  }
  if (live.settleToken === token) settleOrRest(live);
}

/** Ends the turn, unless helpers work on: Pi starts again by itself once one has ended. */
function settleOrRest(live: Live): void {
  if (live.settling || live.cancelled || live.muteUpdates) return;
  if (!live.activeTurn && !live.turnDone) return;
  const wait = live.background.wait();
  clearTimeout(live.restTimer);
  if (!wait) {
    leaveRest(live);
    void settleTurn(live);
    return;
  }
  if (!live.resting) {
    live.resting = true;
    live.onEvent({ type: "message.completed" });
    live.onEvent({ type: "reasoning.completed" });
  }
  showBackground(live);
  if (Number.isFinite(wait)) live.restTimer = setTimeout(() => settleOrRest(live), wait);
}

function leaveRest(live: Live): void {
  clearTimeout(live.restTimer);
  if (!live.resting) return;
  live.resting = false;
  showBackground(live);
}

function showBackground(live: Live): void {
  if (live.muteUpdates) return;
  const tasks = [...(live.inBackground ? [live.inBackground] : []), ...(live.resting ? live.background.names() : [])];
  live.onEvent({ type: "background.updated", tasks });
}

function noteHelpers(live: Live, lines: unknown): void {
  const changed = live.background.list(lines);
  if (!changed.length || live.muteUpdates) return;
  for (const { id } of changed) showHelper(live, id);
  if (live.resting) settleOrRest(live);
}

/** A helper's row says that it works until its run has ended, not until it was sent off. */
function showHelper(live: Live, run: string): void {
  const row = live.helperRows.get(run);
  const state = live.background.state(run);
  if (!row || !state) return;
  live.onEvent({
    type: "tool.updated",
    callId: row.callId,
    kind: "agent",
    title: row.title,
    status: state === "queued" || state === "running" ? "in_progress" : state === "complete" ? "completed" : "failed",
  });
}

function flushTurnError(flavor: PiFlavor, live: Live): void {
  const message = live.turnError;
  if (message === null) return;
  live.turnError = null;
  live.onEvent({
    type: "session.error",
    message: message || `${flavor.label} turn failed`,
  });
}

async function settleTurn(live: Live): Promise<void> {
  if (live.settling || live.cancelled || live.muteUpdates) return;
  if (!live.activeTurn && !live.turnDone) return;
  live.settling = true;
  const token = live.settleToken;
  try {
    const stats = await live.rpc.request(
      { type: "get_session_stats" },
      STATS_TIMEOUT_MS,
    );
    if (live.settleToken === token && !live.cancelled) {
      const context = contextFromSessionStats(stats.data);
      if (context) live.onEvent({ type: "context", ...context });
    }
  } catch {
    // meter stays on the last streamed usage
  }
  if (live.settleToken === token && !live.cancelled) {
    finishActiveTurn(live, [
      { type: "message.completed" },
      { type: "reasoning.completed" },
    ]);
  }
  if (live.settleToken === token) live.settling = false;
}

async function handleExtensionUi(
  flavor: PiFlavor,
  sessionId: string,
  live: Live,
  request: PiExtensionUiRequest,
): Promise<void> {
  if (!needsExtensionUiReply(request)) {
    const text = request.title ? extensionUiTitle(request) : "";
    if (request.method === "setStatus" && request.statusKey === "mid-task") {
      live.inBackground = text;
      showBackground(live);
      return;
    }
    if (request.method === "setStatus" && request.statusKey)
      live.onEvent({ type: "status", key: request.statusKey, text });
    else if (text.trim()) live.onEvent({ type: "status", text });
    return;
  }

  if (live.cancelled || live.muteUpdates) {
    await writeChild(
      sessionId,
      JSON.stringify(extensionUiResponse(request, "deny")),
    ).catch(() => undefined);
    return;
  }

  if (
    flavor.id === "omp" &&
    (request.method === "select" ||
      request.method === "input" ||
      request.method === "editor")
  ) {
    const uiId = live.nextApprovalUiId++;
    const replyPromise = new Promise<UserQuestionReply>((resolve) => {
      live.questions.set(uiId, { id: request.id, resolve });
    });
    live.onEvent({
      type: "question.asked",
      requestId: uiId,
      title: extensionUiTitle(request),
      questions: [
        {
          id: request.id,
          prompt: extensionUiTitle(request),
          multiSelect: false,
          allowCustom: request.method !== "select",
          options:
            request.method === "select"
              ? request.options.map((label, index) => ({
                  id: String(index),
                  label: extensionUiTitle({
                    id: request.id,
                    method: "notify",
                    title: label,
                  }),
                }))
              : [],
        },
      ],
    });
    const reply = await replyPromise;
    live.questions.delete(uiId);
    let value: string | undefined;
    if (reply.kind === "answered") {
      if (request.method === "select") {
        const selected = reply.answers[request.id]?.[0];
        if (selected !== undefined && /^\d+$/.test(selected))
          value = request.options[Number(selected)];
      } else {
        value = reply.custom?.[request.id];
      }
    }
    live.onEvent({
      type: "question.resolved",
      requestId: uiId,
      decision: value === undefined ? "skipped" : "answered",
    });
    await writeChild(
      sessionId,
      JSON.stringify({
        type: "extension_ui_response",
        id: request.id,
        ...(value === undefined ? { cancelled: true } : { value }),
      }),
    ).catch(() => undefined);
    return;
  }

  const call = flavor.id === "pi" ? toolCallFromConfirm(request) : null;
  const answer = call && (await answerToolCall(call, live));
  if (answer) {
    await writeChild(
      sessionId,
      JSON.stringify(extensionUiResponse(request, answer)),
    ).catch(() => undefined);
    return;
  }

  const uiId = live.nextApprovalUiId++;
  live.onEvent({
    type: "approval.requested",
    requestId: uiId,
    title: call
      ? toolTitle(call.tool, call.input)
      : extensionUiTitle(request),
    kind: call?.kind ?? "other",
    ...(call
      ? {
          ...(call.callId ? { callId: call.callId } : {}),
          preview: previewFromTool(call.tool, call.input),
          ...rawCommand(call.tool, call.input),
          tool: approvalTool(call),
        }
      : {}),
  });
  const decision = await new Promise<ApprovalDecision>((resolve) => {
    live.approvals.set(uiId, { request, resolve });
  });
  live.approvals.delete(uiId);
  live.onEvent({ type: "approval.resolved", requestId: uiId, decision });
  await writeChild(
    sessionId,
    JSON.stringify(extensionUiResponse(request, decision)),
  ).catch(() => undefined);
}

async function applyModel(
  flavor: PiFlavor,
  live: Live,
  input: HarnessSessionInput,
): Promise<void> {
  const native = nativeModelId(input.model);
  const ref = parsePiModelRef(native);
  if (ref && native !== live.nativeModel) {
    const result = await live.rpc.request({
      type: "set_model",
      provider: ref.provider,
      modelId: ref.modelId,
    });
    live.nativeModel = native;
    const model = asRecord(result.data);
    const window =
      model && typeof model.contextWindow === "number"
        ? model.contextWindow
        : undefined;
    if (window && window > 0) live.contextWindow = window;
  } else if (ref) {
    live.nativeModel = native;
  }

  const thinking = input.modelSettings?.thinking;
  if (isPiThinkingLevel(thinking) && thinking !== live.thinking) {
    await live.rpc
      .request({ type: "set_thinking_level", level: thinking })
      .catch(() => undefined);
    live.thinking = thinking;
  }

  const fast = input.modelSettings?.fast;
  if (
    flavor.id === "omp" &&
    (fast === "true" || fast === "false") &&
    (fast === "true") !== live.fastModeRequested
  ) {
    const enabled = fast === "true";
    live.fastModeRequested = enabled;
    try {
      const response = await live.rpc.request({
        type: "set_fast_mode",
        enabled,
      });
      const data = asRecord(response.data);
      live.fastModeEnabled =
        typeof data?.enabled === "boolean" ? data.enabled : enabled;
    } catch (error) {
      if (enabled) {
        live.fastModeEnabled = false;
        live.onEvent({
          type: "session.configChanged",
          modelSettings: { fast: "false" },
        });
        live.onEvent({
          type: "status",
          text:
            error instanceof Error
              ? error.message
              : "Fast mode is unavailable for the current model.",
        });
      }
    }
  }

  if (
    flavor.id === "pi" &&
    parsePiModelRef(live.nativeModel) &&
    input.model !== `pi:${live.nativeModel}` &&
    stateFor(flavor).liveByThread.get(input.sessionId) === live &&
    !live.muteUpdates
  ) {
    live.onEvent({
      type: "session.configChanged",
      model: `pi:${live.nativeModel}`,
    });
  }
}

function bindState(
  flavor: PiFlavor,
  sessionId: string,
  live: Live,
  data: unknown,
): void {
  const state = sessionFromState(data);
  const providerSessionId = providerSessionIdFromState(data);
  if (state.contextWindow) live.contextWindow = state.contextWindow;
  if (providerSessionId) {
    live.providerSessionId = providerSessionId;
    stateFor(flavor).resumeByThread.set(sessionId, {
      sessionId: providerSessionId,
      cwd: live.cwd,
    });
  }
  const model = asRecord(asRecord(data)?.model);
  const provider = stringField(model, "provider");
  const modelId = stringField(model, "id");
  if (provider && modelId && (flavor.id === "pi" || !live.nativeModel)) {
    live.nativeModel = piNativeId(provider, modelId);
  }
  const fastModeEnabled = asRecord(data)?.fastModeEnabled;
  if (flavor.id === "omp" && typeof fastModeEnabled === "boolean") {
    live.fastModeEnabled = fastModeEnabled;
    live.fastModeRequested = fastModeEnabled;
  }
}

function upsertTool(
  live: Live,
  id: string,
  name: string,
  input: Record<string, unknown>,
  index?: number,
): void {
  let tool = live.toolsById.get(id);
  if (!tool) {
    const called = { name, input };
    const step = throughAdapter(name, input);
    tool = {
      id,
      called,
      ...step,
      partialJson: "",
      title: toolTitle(step.name, step.input),
    };
    live.toolsById.set(id, tool);
    live.onEvent({
      type: "tool.started",
      callId: id,
      title: tool.title,
      kind: toolKindFromName(tool.name),
      status: "pending",
      preview: previewFromTool(tool.name, tool.input),
      ...rawCommand(tool.name, tool.input),
    });
    emitTaskListIfNeeded(live, tool);
  } else if (Object.keys(input).length > 0) {
    updateTool(live, tool, input);
  }
  if (index != null && index >= 0) live.toolsByIndex.set(index, tool);
}

function takeInput(tool: InFlightTool, input: Record<string, unknown>): void {
  tool.called.input = mergeToolInput(tool.called.input, input);
  Object.assign(tool, throughAdapter(tool.called.name, tool.called.input));
  tool.title = toolTitle(tool.name, tool.input);
}

function updateTool(
  live: Live,
  tool: InFlightTool,
  input: Record<string, unknown>,
): void {
  takeInput(tool, input);
  live.onEvent({
    type: "tool.updated",
    callId: tool.id,
    title: tool.title,
    kind: toolKindFromName(tool.name),
    status: "pending",
    detail: summarizeToolRequest(tool.name, tool.input),
    preview: previewFromTool(tool.name, tool.input),
    ...rawCommand(tool.name, tool.input),
  });
  emitTaskListIfNeeded(live, tool);
}

/** Pi's own shell tool gets the exact command it was given, not a label for it. */
function rawCommand(name: string, input: Record<string, unknown>): { command?: string } {
  return name === "bash" && typeof input.command === "string" && input.command
    ? { command: input.command }
    : {};
}

function emitTaskListIfNeeded(live: Live, tool: InFlightTool): void {
  const items = taskListFromToolInput(tool.name, tool.input);
  if (items) live.onEvent({ type: "tasks.updated", items });
}

function finishActiveTurn(live: Live, extraEvents: HarnessEvent[] = []): void {
  if (!live.activeTurn && !live.turnDone) return;
  live.turnEndPending = false;
  live.activeTurn = false;
  for (const event of extraEvents) live.onEvent(event);
  const done = live.turnDone;
  const failed = live.turnFailed;
  live.turnDone = null;
  live.turnFailed = null;
  if (done) {
    done();
    return;
  }
  if (!failed) live.turnEndPending = true;
}

function settlePendingTurn(live: Live): void {
  if (!live.turnEndPending || !live.turnDone) return;
  finishActiveTurn(live);
}
