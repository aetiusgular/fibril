import type { RuntimeMode } from "../../../../features/sessions/model/session";
import {
  AcpClient,
  acpMcpKey,
  acpMcpServers,
  type AcpHandlers,
} from "../../core/acp";
import { AcpSubagents } from "../../core/acpSubagents";
import { promptBlocks } from "../../../../features/sessions/model/attachments";
import { killChild, spawnChild, unwatchChild, watchChild } from "../../core/child";
import { agentFor, resolveAgent, sessionIdFrom, startupError } from "./acpAgents";
import {
  eventsFromAcpUpdate,
  permissionOptionId,
  permissionRequestFromAcp,
  pickAutoOption,
} from "../grok/grokProtocol";
import { isPageTool } from "../../../../features/page-agent/model/pageTools";
import type {
  ApprovalDecision,
  HarnessEvent,
  HarnessSessionInput,
  SendTurnInput,
} from "../../core/types";

type Live = {
  /** Change 8: the gateway connectors this session was started with. */
  mcpKey: string;
  subagents: AcpSubagents;
  acp: AcpClient;
  acpSessionId: string;
  cwd: string;
  /** The added agent this process is. */
  agentId: string;
  name: string;
  muteUpdates: boolean;
  cancelled: boolean;
  runtimeMode: RuntimeMode;
  planning: boolean;
  onEvent: (event: HarnessEvent) => void;
  approvals: Map<number, (decision: ApprovalDecision) => void>;
  turns: Promise<void>;
};

type Resume = { acpSessionId: string; cwd: string };


const INIT_TIMEOUT_MS = 20_000;
const SESSION_TIMEOUT_MS = 45_000;
const PROMPT_TIMEOUT_MS = 30 * 60_000;

const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
};

const liveByThread = new Map<string, Live>();
const resumeByThread = new Map<string, Resume>();
const cancelledThreads = new Set<string>();

/** An agent you added by its own command, over standard ACP. */
export async function sendAcpAgentTurn(input: SendTurnInput): Promise<void> {
  let live: Live;
  try {
    live = await ensureLive(input);
  } catch (error) {
    cancelledThreads.delete(input.sessionId);
    throw error;
  }
  if (cancelledThreads.delete(input.sessionId)) return;

  live.onEvent = input.onEvent;
  live.runtimeMode = input.runtimeMode;
  live.planning = input.intent === "plan";
  live.turns = live.turns
    .catch(() => undefined)
    .then(async () => {
      live.cancelled = false;
      live.muteUpdates = false;
      try {
        await prompt(live, input);
      } catch (error) {
        if (live.cancelled) return;
        throw error;
      }
    });

  try {
    await live.turns;
  } catch (error) {
    if (liveByThread.get(input.sessionId) === live) {
      await stopAcpAgentSession(input.sessionId);
    }
    throw error;
  }
}

/** ACP has no steer of its own; an agent queues or refuses a second prompt. */
export function respondAcpAgentApproval(
  sessionId: string,
  requestId: number,
  decision: ApprovalDecision,
): void {
  liveByThread.get(sessionId)?.approvals.get(requestId)?.(decision);
}

export async function cancelAcpAgentTurn(sessionId: string): Promise<void> {
  const live = liveByThread.get(sessionId);
  if (!live) {
    cancelledThreads.add(sessionId);
    return;
  }
  live.cancelled = true;
  live.muteUpdates = true;
  resolveApprovals(live);
  await live.acp
    .notify("session/cancel", { sessionId: live.acpSessionId })
    .catch(() => undefined);
  live.acp.rejectPending(new Error("cancelled"));
}

export async function stopAcpAgentSession(sessionId: string): Promise<void> {
  cancelledThreads.delete(sessionId);
  const live = liveByThread.get(sessionId);
  liveByThread.delete(sessionId);
  if (live) {
    live.muteUpdates = true;
    live.cancelled = true;
      resolveApprovals(live);
  }
  live?.acp.close();
  unwatchChild(sessionId);
  await killChild(sessionId).catch(() => undefined);
}

export async function forgetAcpAgentSession(sessionId: string): Promise<void> {
  resumeByThread.delete(sessionId);
  await stopAcpAgentSession(sessionId);
}

export function bindAcpAgentSession(
  threadId: string,
  acpSessionId: string,
  cwd: string,
): void {
  const sessionId = acpSessionId.trim();
  if (!threadId || !sessionId || !cwd.trim()) return;
  resumeByThread.set(threadId, { acpSessionId: sessionId, cwd });
}

async function ensureLive(input: HarnessSessionInput): Promise<Live> {
  const existing = liveByThread.get(input.sessionId);
  const agent = agentFor(input.model);
  const mcpKey = acpMcpKey(input.gatewayConnectors);
  if (
    existing &&
    existing.cwd === input.cwd &&
    existing.mcpKey === mcpKey &&
    existing.agentId === agent.id
  ) {
    existing.onEvent = input.onEvent;
    existing.runtimeMode = input.runtimeMode;
    existing.planning = input.intent === "plan";
    return existing;
  }
  if (existing) {
    // Another set of connectors loads the same conversation again.
    if (existing.cwd !== input.cwd || existing.agentId !== agent.id)
      resumeByThread.delete(input.sessionId);
    await stopAcpAgentSession(input.sessionId);
  }

  const resume = resumeByThread.get(input.sessionId);
  const canLoad = resume != null && resume.cwd === input.cwd;
  if (resume && resume.cwd !== input.cwd)
    resumeByThread.delete(input.sessionId);

  const { path, args } = await resolveAgent(agent);
  const handlers: AcpHandlers = {};
  const acp = new AcpClient(input.sessionId, handlers);
  const liveRef: { current: Live | null } = { current: null };
  const muteGate = { current: false };

  handlers.onNotification = (method, params) => {
    if (muteGate.current) return;
    const live = liveRef.current;
    if (!live || live.muteUpdates) return;
    handleNotification(live, method, params);
  };
  handlers.onRequest = (id, method, params) => {
    const live = liveRef.current;
    if (!live) {
      void acp
        .respondError(id, {
          code: -32601,
          message: `Method not found: ${method}`,
        })
        .catch(() => undefined);
      return;
    }
    void handleRequest(live, id, method, params);
  };

  const emit = (event: HarnessEvent) => {
    (liveRef.current?.onEvent ?? input.onEvent)(event);
  };
  // The last thing it printed, which is often why it would not start.
  let stderr = "";
  watchChild(
    input.sessionId,
    (line) => acp.pushLine(line),
    (code) => {
      const live = liveRef.current;
      if (live) {
        live.cancelled = true;
            }
      acp.close(new Error(`${agent.name} stopped${stderr ? `: ${stderr}` : ""}`));
      liveByThread.delete(input.sessionId);
      emit({ type: "session.ended", code });
    },
    (line) => {
      stderr = line.trim() || stderr;
    },
  );

  await spawnChild(
    input.sessionId,
    path,
    args,
    input.cwd,
    undefined,
    "acp",
    undefined,
    undefined,
    agent.command[0],
  );

  try {
    try {
      await acp.request(
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: CLIENT_CAPABILITIES,
          clientInfo: { name: "fibril", version: "0.1.0" },
        },
        INIT_TIMEOUT_MS,
      );
    } catch (error) {
      throw startupError(agent, error);
    }

    let setup: unknown;
    let acpSessionId: string | undefined;
    let didLoad = false;
    if (canLoad && resume) {
      muteGate.current = true;
      try {
        setup = await acp.request(
          "session/load",
          {
            sessionId: resume.acpSessionId,
            cwd: input.cwd,
            mcpServers: acpMcpServers(input.gatewayConnectors),
          },
          SESSION_TIMEOUT_MS,
        );
        acpSessionId = sessionIdFrom(setup) ?? resume.acpSessionId;
        didLoad = true;
      } catch {
        setup = undefined;
        acpSessionId = undefined;
      } finally {
        muteGate.current = false;
      }
    }

    if (!acpSessionId) {
      try {
        setup = await acp.request(
          "session/new",
          { cwd: input.cwd, mcpServers: acpMcpServers(input.gatewayConnectors) },
          SESSION_TIMEOUT_MS,
        );
      } catch (error) {
        throw startupError(agent, error);
      }
      acpSessionId = sessionIdFrom(setup);
    }
    if (!acpSessionId)
      throw new Error(`${agent.name} did not return a session id`);

    const live: Live = {
      mcpKey,
      subagents: new AcpSubagents(),
      acp,
      acpSessionId,
      cwd: input.cwd,
      agentId: agent.id,
      name: agent.name,
      muteUpdates: didLoad,
      cancelled: false,
      runtimeMode: input.runtimeMode,
      planning: input.intent === "plan",
      onEvent: input.onEvent,
      approvals: new Map(),
      turns: Promise.resolve(),
    };
    liveRef.current = live;
    liveByThread.set(input.sessionId, live);
    resumeByThread.set(input.sessionId, { acpSessionId, cwd: input.cwd });
    live.onEvent({
      type: "session.providerBound",
      providerSessionId: acpSessionId,
    });
    live.onEvent({ type: "session.started" });
    return live;
  } catch (error) {
    acp.close(error instanceof Error ? error : new Error(String(error)));
    await stopAcpAgentSession(input.sessionId);
    throw error;
  }
}

async function prompt(live: Live, input: SendTurnInput): Promise<void> {
  const blocks = promptBlocks(input.text, input.attachments);
  if (blocks.length === 0) return;
  try {
    const pending = live.acp.request(
      "session/prompt",
      { sessionId: live.acpSessionId, prompt: blocks },
      PROMPT_TIMEOUT_MS,
    );
    input.onAccepted?.();
    await pending;
    if (live.cancelled) return;
    live.onEvent({ type: "message.completed" });
    live.onEvent({ type: "reasoning.completed" });
  } catch (error) {
    if (live.cancelled) return;
    live.onEvent({
      type: "session.error",
      message: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

function handleNotification(live: Live, method: string, params: unknown): void {
  if (method !== "session/update") return;
  for (const event of live.subagents.route(params, eventsFromAcpUpdate(params))) {
    live.onEvent(event);
  }
}

async function handleRequest(
  live: Live,
  id: number,
  method: string,
  params: unknown,
): Promise<void> {
  if (method === "session/request_permission") {
    await handlePermission(live, id, params);
    return;
  }
  await live.acp
    .respondError(id, { code: -32601, message: `Method not found: ${method}` })
    .catch(() => undefined);
}

async function handlePermission(
  live: Live,
  id: number,
  params: unknown,
): Promise<void> {
  const request = permissionRequestFromAcp(params);
  if (request.callId) {
    live.onEvent({
      type: "tool.updated",
      callId: request.callId,
      title: request.title,
      kind: request.kind,
      command: request.command,
      preview: request.preview,
    });
  }

  // The app's own browser asks the person itself, once for each site.
  if (isPageTool(request.label)) {
    await respondPermission(live, id, permissionOptionId("allow", request.optionIds, request.optionKinds));
    return;
  }

  if (live.planning) {
    const readOnly = request.kind === "read" || request.kind === "search";
    await respondPermission(
      live,
      id,
      permissionOptionId(readOnly ? "allow" : "deny", request.optionIds, request.optionKinds),
    );
    return;
  }

  const automatic = pickAutoOption(
    live.runtimeMode,
    request.kind,
    request.optionIds,
    request.optionKinds,
  );
  if (automatic) {
    await respondPermission(live, id, automatic);
    return;
  }

  live.onEvent({
    type: "approval.requested",
    requestId: id,
    title: request.title,
    kind: request.kind,
    callId: request.callId,
    command: request.command,
    preview: request.preview,
  });
  const decision = await new Promise<ApprovalDecision>((resolve) => {
    live.approvals.set(id, resolve);
  });
  live.approvals.delete(id);
  live.onEvent({ type: "approval.resolved", requestId: id, decision });
  const option = permissionOptionId(
    decision,
    request.optionIds,
    request.optionKinds,
  );
  if (decision !== "allow" && !request.optionIds.includes(option)) {
    // The agent offers no way to say no. Its question ends without a yes.
    await live.acp.respond(id, { outcome: { outcome: "cancelled" } });
    return;
  }
  await respondPermission(live, id, option);
}

async function respondPermission(
  live: Live,
  id: number,
  optionId: string,
): Promise<void> {
  await live.acp.respond(id, {
    outcome: { outcome: "selected", optionId },
  });
}

function resolveApprovals(live: Live): void {
  for (const resolve of live.approvals.values()) resolve("deny");
  live.approvals.clear();
}
