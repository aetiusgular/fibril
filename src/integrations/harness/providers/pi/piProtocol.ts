import { browserStep, screenKind } from "../../core/browserStep";
import { acpMcpServers } from "../../core/acp";
import type { HarnessLaunchMcpServer } from "../../core/types";
import { connectionWords } from "../../../../shared/lib/connectionWords";
import type { ToolResultImage } from "../../../../features/tool-images/model/toolImages";
import { urlPlace } from "../../../../features/chat-shell/model/modelPlace";
import type { Attachment, ToolPreview, TurnMetrics } from "../../../../features/sessions/model/session";
import {
  attachmentPathText,
  promptText,
} from "../../../../features/sessions/model/attachments";
import type { AgentModel, ModelSetting } from "../../../../features/sessions/model/models";
import { isTaskListToolName } from "../../../../features/sessions/model/taskList";
import type { PiFlavor } from "./piFlavor";
import { extractToolPreview, formatAgentType, titleFromToolInput } from "../../core/preview";
import { upstreamProviderName } from "../../core/providerNames";
import { streamTextDelta } from "../../core/streamText";

/** Images Pi RPC accepts on `prompt` / `steer`. */
export const SUPPORTED_PI_IMAGE_MIME_TYPES = new Set([
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const PI_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type PiThinkingLevel = (typeof PI_THINKING_LEVELS)[number];

export type PiModelRef = {
  provider: string;
  modelId: string;
};

export type PiImage = {
  type: "image";
  data: string;
  mimeType: string;
};

export type PiExtensionUiRequest =
  | {
      id: string;
      method: "select";
      title: string;
      options: string[];
    }
  | {
      id: string;
      method: "confirm";
      title: string;
      message: string;
    }
  | {
      id: string;
      method: "input" | "editor";
      title: string;
    }
  | {
      id: string;
      method:
        "notify" | "setStatus" | "setWidget" | "setTitle" | "set_editor_text";
      title?: string;
      statusKey?: string;
    };

export type PiRpcResponse = {
  id?: string;
  command: string;
  success: boolean;
  error?: string;
  data?: unknown;
};

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function stringField(
  rec: Record<string, unknown> | null | undefined,
  key: string,
): string | undefined {
  if (!rec) return undefined;
  const value = rec[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

function toolArgsFromEvent(
  rec: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  return (
    parseArgBag(rec?.args) ??
    parseArgBag(rec?.arguments) ??
    parseArgBag(rec?.input) ??
    {}
  );
}

function parseArgBag(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string" && value.trim()) {
    return tryParseJsonRecord(value);
  }
  return asRecord(value);
}

/** Later execution updates can be partial; keep keys we already have. */
export function mergeToolInput(
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  if (Object.keys(next).length === 0) return current;
  return { ...current, ...next };
}

export function parseJsonLine(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    return asRecord(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

export function parsePiVersion(output: string): string | null {
  const match = output.match(/\d+\.\d+\.\d+/);
  return match?.[0] ?? null;
}

/** Connections and skills switched off for a chat, and the folders added to it. */
export type PiChatSettings = { connectors?: readonly string[]; skills?: readonly string[]; folders?: readonly string[] };

/** As the extension takes them, or "" when the chat is like any other. A change starts Pi anew. */
export function piChatKey({ connectors, skills, folders }: PiChatSettings): string {
  const settings = {
    ...(connectors?.length ? { connectors: [...connectors].sort() } : {}),
    ...(skills?.length ? { skills: [...skills].sort() } : {}),
    ...(folders?.length ? { folders } : {}),
  };
  return Object.keys(settings).length ? JSON.stringify(settings) : "";
}

/**
 * Spawn args for a live session. Intentionally omits `--no-extensions` so the
 * user's global Pi packages (todos, subagents, custom tools) still load.
 * Project-local `.pi` resources follow Pi's saved trust.json; RPC never prompts.
 */
export function buildPiSpawnArgs(
  flavor: PiFlavor,
  input: {
    model?: string;
    resume?: string;
    /** Catalog probes and isolated jobs: do not write a session file. */
    noSession?: boolean;
    /** Throwaway text jobs — never for live chat or catalog probes. */
    noExtensions?: boolean;
    /** Titles and other one-shot prompts: no tools, skills, or project context. */
    isolated?: boolean;
    plan?: boolean;
    /** The extension that asks before a tool changes something. */
    askFirst?: string;
    /** A file added to the system prompt. Given on every start, since Pi builds that prompt anew. */
    instructions?: string;
    /** What this chat leaves out or adds. The same extension keeps to it. */
    chat?: PiChatSettings;
    /** Connections set up in the app. The same extension registers them. */
    connections?: readonly HarnessLaunchMcpServer[];
  },
): string[] {
  const args = ["--mode", "rpc"];
  if (input.isolated || input.noSession) args.push("--no-session");
  if (input.isolated || input.noExtensions) args.push("--no-extensions");
  if (input.isolated) {
    args.push(...flavor.isolateFlags);
  } else if (input.plan) {
    args.push("--tools", flavor.planTools.join(","));
  }
  if (input.askFirst) args.push("--extension", input.askFirst);
  if (input.instructions) args.push("--append-system-prompt", input.instructions);
  const connections = acpMcpServers(input.connections).map(({ name, command, args }) => ({ name, command, args }));
  if (input.askFirst && connections.length) args.push("--fibril-mcp", JSON.stringify(connections));
  if (input.askFirst && input.chat && piChatKey(input.chat)) args.push("--fibril-chat", piChatKey(input.chat));
  if (input.resume?.trim()) {
    args.push(flavor.resumeFlag, input.resume.trim());
  }
  const model = input.model?.trim();
  if (model) args.push("--model", model);
  return args;
}

export function parsePiModelRef(
  nativeId: string | undefined,
): PiModelRef | null {
  if (!nativeId) return null;
  const trimmed = nativeId.trim();
  if (!trimmed) return null;
  const separator = trimmed.indexOf("/");
  if (separator <= 0 || separator === trimmed.length - 1) return null;
  return {
    provider: trimmed.slice(0, separator),
    modelId: trimmed.slice(separator + 1),
  };
}

export function piNativeId(provider: string, modelId: string): string {
  return `${provider}/${modelId}`;
}

function piPromptContent(text: string, attachments: Attachment[] = []) {
  const images: PiImage[] = [];
  const body = promptText(text, attachments);
  const parts = body ? [body] : [];
  for (const attachment of attachments) {
    const mimeType = attachment.mimeType.trim().toLowerCase();
    if (
      attachment.kind === "image" &&
      attachment.data &&
      SUPPORTED_PI_IMAGE_MIME_TYPES.has(mimeType)
    ) {
      images.push({ type: "image", data: attachment.data, mimeType });
    } else {
      parts.push(attachmentPathText(attachment));
    }
  }
  return {
    message: parts.join("\n\n"),
    ...(images.length > 0 ? { images } : {}),
  };
}

export function buildPiPrompt(input: {
  text: string;
  attachments?: Attachment[];
  streaming?: boolean;
}): Record<string, unknown> {
  const command: Record<string, unknown> = {
    type: "prompt",
    ...piPromptContent(input.text, input.attachments),
  };
  if (input.streaming) command.streamingBehavior = "steer";
  return command;
}

export type PiForkMessage = {
  entryId: string;
  text: string;
};

export function forkMessagesFromRpcData(data: unknown): PiForkMessage[] {
  const rec = asRecord(data);
  const messages = Array.isArray(rec?.messages) ? rec.messages : [];
  const parsed: PiForkMessage[] = [];
  for (const item of messages) {
    const row = asRecord(item);
    const entryId = stringField(row, "entryId");
    const text = stringField(row, "text") ?? "";
    if (entryId) parsed.push({ entryId, text });
  }
  return parsed;
}

/**
 * Pi gives its model the bare text, with nothing that says it came in the
 * middle of a task. Qwen4 then dropped the rest of the task in 6 of 14 runs,
 * and in 0 of 8 with these words (28 Dec 2026). A command goes as it is.
 */
export const midTask = (text: string) =>
  !text || text.startsWith("/")
    ? text
    : `<system-reminder>\nThe user sent this message while you were working:\n${text}\n\nAnswer it briefly now, then go on with the task you were doing until it is finished. It does not replace that task unless it says so.\n</system-reminder>`;

export function buildPiSteer(input: {
  text: string;
  attachments?: Attachment[];
}): Record<string, unknown> {
  return {
    type: "steer",
    ...piPromptContent(input.text, input.attachments),
  };
}

export function parseRpcResponse(
  rec: Record<string, unknown>,
): PiRpcResponse | null {
  if (stringField(rec, "type") !== "response") return null;
  const command = stringField(rec, "command") ?? "unknown";
  const id = stringField(rec, "id");
  const success = rec.success === true;
  const error = stringField(rec, "error");
  return {
    ...(id ? { id } : {}),
    command,
    success,
    ...(error ? { error } : {}),
    data: rec.data,
  };
}

export function parseExtensionUiRequest(
  rec: Record<string, unknown>,
): PiExtensionUiRequest | null {
  if (stringField(rec, "type") !== "extension_ui_request") return null;
  const id = stringField(rec, "id");
  const method = stringField(rec, "method");
  if (!id || !method) return null;
  if (method === "select") {
    const options = Array.isArray(rec.options)
      ? rec.options.filter((item): item is string => typeof item === "string")
      : [];
    return {
      id,
      method,
      title: stringField(rec, "title") ?? "Choose an option",
      options,
    };
  }
  if (method === "confirm") {
    return {
      id,
      method,
      title: stringField(rec, "title") ?? "Confirm",
      message: stringField(rec, "message") ?? "",
    };
  }
  if (method === "input" || method === "editor") {
    return { id, method, title: stringField(rec, "title") ?? method };
  }
  if (
    method === "notify" ||
    method === "setStatus" ||
    method === "setWidget" ||
    method === "setTitle" ||
    method === "set_editor_text"
  ) {
    const statusKey =
      method === "setStatus" ? stringField(rec, "statusKey") : undefined;
    return {
      id,
      method,
      title:
        stringField(rec, "message") ??
        stringField(rec, "statusText") ??
        stringField(rec, "title") ??
        stringField(rec, "text"),
      ...(statusKey ? { statusKey } : {}),
    };
  }
  return null;
}

export function extensionUiResponse(
  request: PiExtensionUiRequest,
  decision: "allow" | "deny",
): Record<string, unknown> {
  if (decision === "deny") {
    return { type: "extension_ui_response", id: request.id, cancelled: true };
  }
  if (request.method === "confirm") {
    return { type: "extension_ui_response", id: request.id, confirmed: true };
  }
  if (request.method === "select") {
    const value = request.options[0] ?? "";
    return { type: "extension_ui_response", id: request.id, value };
  }
  return { type: "extension_ui_response", id: request.id, cancelled: true };
}

export function extensionUiTitle(request: PiExtensionUiRequest): string {
  const text =
    request.method === "confirm"
      ? [request.title, request.message].filter(Boolean).join(" — ")
      : (request.title ?? "Pi extension");
  // Pi's theme helpers emit ANSI even in RPC mode (e.g. Ponytail setStatus).
  // These labels use native UI styling. Strip CSI and OSC sequences only at
  // the display boundary: select replies must retain the original option.
  return text
    .replace(
      /(?:\u001b\]|\u009d)[^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)/g,
      "",
    )
    .replace(/(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g, "");
}

export function needsExtensionUiReply(request: PiExtensionUiRequest): boolean {
  return (
    request.method === "confirm" ||
    request.method === "select" ||
    request.method === "input" ||
    request.method === "editor"
  );
}

export function sessionFromState(data: unknown): {
  sessionId?: string;
  sessionFile?: string;
  contextWindow?: number;
} {
  const rec = asRecord(data);
  const model = asRecord(rec?.model);
  const window = numberField(model, "contextWindow");
  return {
    sessionId: stringField(rec, "sessionId"),
    sessionFile: stringField(rec, "sessionFile"),
    ...(window && window > 0 ? { contextWindow: window } : {}),
  };
}

/**
 * Session-store ids may only be ASCII letters, digits, `-`, and `_`.
 * Pi's `sessionFile` is a filesystem path, so persist would reject the whole
 * upsert (and the sidebar would never get a git snapshot). `--session` accepts
 * the UUID `sessionId` as well, so that's what we bind.
 */
export function providerSessionIdFromState(data: unknown): string | undefined {
  const sessionId = sessionFromState(data).sessionId?.trim();
  if (!sessionId || !/^[A-Za-z0-9_-]+$/.test(sessionId)) return undefined;
  return sessionId;
}

/**
 * Current Pi puts streaming usage on the frame. 0.80.x put a finished
 * assistant total on `message` and a live total on `assistantMessageEvent.partial`.
 * Tool-result messages can carry nested LLM usage for a sub-call; that is not
 * the context-window level, so only assistant `message.usage` counts.
 */
export function contextFromUsage(
  rec: Record<string, unknown>,
  window?: number,
): { used?: number; window?: number } | null {
  const usage = frameUsage(rec);
  if (!usage) return null;
  const used =
    numberField(usage, "totalTokens") ||
    (numberField(usage, "input") ?? 0) +
      (numberField(usage, "output") ?? 0) +
      (numberField(usage, "cacheRead") ?? 0) +
      (numberField(usage, "cacheWrite") ?? 0);
  if (!used) return window && window > 0 ? { window } : null;
  return window && window > 0 ? { used, window } : { used };
}

export function turnMetricsFromUsage(
  rec: Record<string, unknown>,
): TurnMetrics | null {
  const usage = frameUsage(rec);
  if (!usage) return null;
  const inputTokens = numberField(usage, "input") ?? 0;
  const outputTokens = numberField(usage, "output") ?? 0;
  const cacheReadTokens = numberField(usage, "cacheRead") ?? 0;
  const cacheWriteTokens = numberField(usage, "cacheWrite") ?? 0;
  const cacheReported = "cacheRead" in usage || "cacheWrite" in usage;
  const cacheableInput = inputTokens + cacheReadTokens + cacheWriteTokens;
  if (!inputTokens && !outputTokens && !cacheableInput) return null;
  return {
    ...(inputTokens ? { inputTokens } : {}),
    ...(outputTokens ? { outputTokens } : {}),
    ...(cacheReadTokens ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens ? { cacheWriteTokens } : {}),
    ...(cacheReported && cacheableInput
      ? { cacheHitPercent: (cacheReadTokens / cacheableInput) * 100 }
      : {}),
  };
}

/** What the current Pi turn has spent, summed response by response. */
export type PiTurnUsage = {
  done: Record<string, number>;
  open: Record<string, number>;
};

const PI_USAGE_KEYS = ["input", "output", "cacheRead", "cacheWrite"] as const;

/**
 * Pi reports usage per assistant response: streaming frames restate that
 * response's running count, `message_end` settles it, and `turn_end` repeats
 * it. A turn with tool calls makes several responses, so add each settled one
 * to the turn instead of letting the latest replace it.
 */
export function addPiTurnUsage(
  spent: PiTurnUsage,
  rec: Record<string, unknown>,
): TurnMetrics | null {
  if (stringField(rec, "type") === "turn_end") return null;
  const usage = frameUsage(rec);
  if (!usage) return null;
  const response: Record<string, number> = {};
  for (const key of PI_USAGE_KEYS) {
    if (key in usage) response[key] = numberField(usage, key) ?? 0;
  }
  if (stringField(rec, "type") === "message_end") {
    spent.done = sumUsage(spent.done, response);
    spent.open = {};
  } else {
    spent.open = response;
  }
  return turnMetricsFromUsage({ usage: sumUsage(spent.done, spent.open) });
}

function sumUsage(
  a: Record<string, number>,
  b: Record<string, number>,
): Record<string, number> {
  const sum = { ...a };
  for (const [key, value] of Object.entries(b)) {
    sum[key] = (sum[key] ?? 0) + value;
  }
  return sum;
}

export function contextFromSessionStats(data: unknown): {
  used?: number;
  window?: number;
} | null {
  const rec = asRecord(data);
  const usage = asRecord(rec?.contextUsage);
  if (!usage) return null;
  const used = numberField(usage, "tokens");
  const window = numberField(usage, "contextWindow");
  if (!used && !window) return null;
  return {
    ...(used ? { used } : {}),
    ...(window && window > 0 ? { window } : {}),
  };
}

export function assistantDeltaFromEvent(
  rec: Record<string, unknown>,
): { kind: "text" | "thinking"; text: string } | null {
  if (stringField(rec, "type") !== "message_update") return null;
  const event = asRecord(rec.assistantMessageEvent);
  const type = stringField(event, "type");
  const delta = streamTextDelta(event?.delta);
  if (!delta) return null;
  if (type === "text_delta") return { kind: "text", text: delta };
  if (type === "thinking_delta") return { kind: "thinking", text: delta };
  return null;
}

export function toolCallStartFromEvent(
  rec: Record<string, unknown>,
): { id: string; name: string; index: number } | null {
  if (stringField(rec, "type") !== "message_update") return null;
  const event = asRecord(rec.assistantMessageEvent);
  if (stringField(event, "type") !== "toolcall_start") return null;
  const id = stringField(event, "id");
  const name = stringField(event, "toolName") ?? stringField(event, "name");
  if (!id || !name) return null;
  const index = numberField(event, "contentIndex") ?? -1;
  return { id, name, index };
}

export function toolCallDeltaFromEvent(
  rec: Record<string, unknown>,
): { index: number; delta: string } | null {
  if (stringField(rec, "type") !== "message_update") return null;
  const event = asRecord(rec.assistantMessageEvent);
  if (stringField(event, "type") !== "toolcall_delta") return null;
  const delta = streamTextDelta(event?.delta);
  if (!delta) return null;
  return {
    index: numberField(event, "contentIndex") ?? -1,
    delta,
  };
}

export function toolCallEndFromEvent(
  rec: Record<string, unknown>,
): { id: string; name: string; input: Record<string, unknown> } | null {
  if (stringField(rec, "type") !== "message_update") return null;
  const event = asRecord(rec.assistantMessageEvent);
  if (stringField(event, "type") !== "toolcall_end") return null;
  const call = asRecord(event?.toolCall) ?? event;
  const id = stringField(call, "id") ?? stringField(event, "id");
  const name =
    stringField(call, "name") ??
    stringField(call, "toolName") ??
    stringField(event, "toolName");
  if (!id || !name) return null;
  const input =
    parseArgBag(call?.arguments) ??
    parseArgBag(call?.args) ??
    parseArgBag(event?.arguments) ??
    toolArgsFromEvent(call);
  return { id, name, input };
}

export function toolExecutionStartFromEvent(
  rec: Record<string, unknown>,
): { id: string; name: string; input: Record<string, unknown> } | null {
  if (stringField(rec, "type") !== "tool_execution_start") return null;
  const id = stringField(rec, "toolCallId");
  const name = stringField(rec, "toolName") ?? "tool";
  if (!id) return null;
  return { id, name, input: toolArgsFromEvent(rec) };
}

export function toolExecutionUpdateFromEvent(rec: Record<string, unknown>): {
  id: string;
  name?: string;
  detail?: string;
  input: Record<string, unknown>;
} | null {
  if (stringField(rec, "type") !== "tool_execution_update") return null;
  const id = stringField(rec, "toolCallId");
  if (!id) return null;
  const partial = asRecord(rec.partialResult);
  return {
    id,
    name: stringField(rec, "toolName"),
    detail: textFromContent(partial?.content) || undefined,
    input: toolArgsFromEvent(rec),
  };
}

export function toolExecutionEndFromEvent(rec: Record<string, unknown>): {
  id: string;
  name?: string;
  detail?: string;
  images?: ToolResultImage[];
  isError: boolean;
} | null {
  if (stringField(rec, "type") !== "tool_execution_end") return null;
  const id = stringField(rec, "toolCallId");
  if (!id) return null;
  const result = asRecord(rec.result);
  const images = imagesFromContent(result?.content);
  return {
    id,
    name: stringField(rec, "toolName"),
    detail: textFromContent(result?.content) || undefined,
    ...(images.length > 0 ? { images } : {}),
    isError: rec.isError === true,
  };
}

/** Pictures a tool returned: `{type: "image", data, mimeType}` (Pi's ImageContent). */
function imagesFromContent(content: unknown): ToolResultImage[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((entry) => {
    const image = asRecord(entry);
    const data = image?.type === "image" ? stringField(image, "data") : null;
    const mimeType = stringField(image, "mimeType")?.toLowerCase();
    // Bitmaps only: an SVG is a document, not a picture to keep.
    return data && mimeType && /^image\/(png|jpeg|webp|gif)$/.test(mimeType)
      ? [{ data, mimeType }]
      : [];
  });
}

/**
 * A failed turn is reported inside the assistant message, not as an error
 * frame: `stopReason: "error"` with the reason in `errorMessage`. Empty string
 * means "failed, no reason".
 */
export function turnErrorFromEvent(
  rec: Record<string, unknown>,
): string | null {
  if (stringField(rec, "type") !== "message_end") return null;
  const message = asRecord(rec.message);
  if (stringField(message, "role") !== "assistant") return null;
  if (stringField(message, "stopReason") !== "error") return null;
  return stringField(message, "errorMessage") ?? "";
}

export function isAgentSettled(rec: Record<string, unknown>): boolean {
  return stringField(rec, "type") === "agent_settled";
}

export function agentEndWillRetry(
  rec: Record<string, unknown>,
): boolean | null {
  if (stringField(rec, "type") !== "agent_end") return null;
  return rec.willRetry === true;
}

/** A line with a key takes the place of the last one, and an empty text ends it. */
export function statusFromPiEvent(
  rec: Record<string, unknown>,
): { text: string; key?: string } | null {
  const type = stringField(rec, "type");
  if (type === "compaction_start") return { text: "Compacting context…" };
  if (type === "auto_retry_start") {
    const attempt = numberField(rec, "attempt");
    const max = numberField(rec, "maxAttempts");
    const said = stringField(rec, "errorMessage")?.trim();
    const reason = said && (connectionWords(said) ?? said.split("\n")[0]);
    return {
      key: "pi-retry",
      text: `Trying again${attempt && max ? ` (${attempt} of ${max})` : ""}${reason ? `: ${reason.length > 200 ? `${reason.slice(0, 200)}…` : reason}` : "…"}`,
    };
  }
  if (type === "auto_retry_end") return { key: "pi-retry", text: "" };
  if (type === "extension_error") {
    return { text: stringField(rec, "error") ?? "Pi extension error" };
  }
  return null;
}

export function tryParseJsonRecord(
  partial: string,
): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(partial));
  } catch {
    return null;
  }
}

export function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === "string") {
      parts.push(item);
      continue;
    }
    const rec = asRecord(item);
    const text = stringField(rec, "text");
    if (text) parts.push(text);
  }
  return parts.join("");
}

export function toolKindFromName(toolName: string): string {
  const screen = screenKind(toolName);
  if (screen) return screen;
  // A connection's search is no search of the project, nor its writing an edit here.
  if (connectionTool(toolName)) return "mcp";
  const normalized = toolName.toLowerCase();
  if (isTaskListToolName(toolName)) return "tasks";
  if (
    normalized.includes("bash") ||
    normalized.includes("command") ||
    normalized.includes("shell")
  ) {
    return "execute";
  }
  if (
    normalized.includes("edit") ||
    normalized.includes("write") ||
    normalized.includes("patch") ||
    normalized.includes("replace")
  ) {
    return "edit";
  }
  if (normalized === "read" || normalized.includes("read")) return "read";
  if (
    normalized.includes("grep") ||
    normalized.includes("glob") ||
    normalized.includes("search") ||
    normalized.includes("find") ||
    normalized === "ls"
  ) {
    return "search";
  }
  if (normalized === "skill" || normalized === "skills") return "skill";
  if (
    normalized === "agent" ||
    normalized === "task" ||
    normalized === "subagent"
  ) {
    return "agent";
  }
  return toolName;
}

/**
 * The extension pi-mcp-adapter puts one tool, `mcp`, in front of every
 * connection: `mcp({ tool: "fibril_browser_browser_click", args })`. This is
 * the step behind such a call. The adapter looks at some of its other fields
 * before `tool`, `action: "install"` for one, so a call with any of those is
 * not taken apart.
 */
export function throughAdapter(name: string, input: Record<string, unknown>): { name: string; input: Record<string, unknown> } {
  // Its one tool for everything, or the one it adds for each connection.
  const of = /^mcp__((?:(?!__).)+)$/.exec(name)?.[1];
  const called = name === "mcp" || of ? stringField(input, "tool") : null;
  if (!called || Object.keys(input).some((key) => !["tool", "args", "server"].includes(key))) return { name, input };
  const args = parseArgBag(input.args) ?? {};
  const server = of ?? stringField(input, "server");
  for (const own of ["fibril_browser", "fibril_computer_use"]) {
    if (server && server !== own) continue;
    if (called.startsWith(`${own}_`)) return { name: `mcp__${own}__${called.slice(own.length + 1)}`, input: args };
    if (server) return { name: `mcp__${own}__${called}`, input: args };
  }
  const connection = of ?? server;
  if (!connection) return { name: `mcp/${called}`, input: args };
  const plain = (text: string) => text.replace(/[^A-Za-z0-9_]/g, "_");
  const own = `${plain(connection)}_`;
  const step = plain(called).startsWith(own) ? called.slice(own.length) : called;
  return { name: `mcp__${plain(connection)}__${step}`, input: args };
}

/** The adapter hands a step on to the connection's own tool, which Pi reports as a second call. */
export const handsOn = (name: string): boolean => name === "mcp" || /^mcp__(?:(?!__).)+$/.test(name);

/** `mcp__clock__weather` as a person says it: "weather from Clock". */
export function connectionTool(name: string): string | null {
  if (name.startsWith("mcp/")) return name.slice(4).replace(/_/g, " ");
  const parts = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!parts) return null;
  const server = parts[1].replace(/[_-]+/g, " ");
  return `${parts[2].replace(/_/g, " ")} from ${server[0].toUpperCase()}${server.slice(1)}`;
}

/** The agents a call of pi-subagents starts, wherever in its input they stand. */
function startedAgents(value: unknown, found: string[] = [], depth = 0): string[] {
  if (depth > 8 || found.length >= 8 || !value || typeof value !== "object") return found;
  const record = Array.isArray(value) ? null : (value as Record<string, unknown>);
  const agent = record && stringField(record, "agent");
  const task = record && stringField(record, "task");
  if (task) found.push(`${agent ? formatAgentType(agent) : "Subagent"}: ${task}`);
  else for (const part of Object.values(value)) startedAgents(part, found, depth + 1);
  return found;
}

export function toolTitle(
  name: string,
  input: Record<string, unknown>,
): string {
  const step = browserStep(name, input);
  if (step) return step;
  if (/^subagent(_launch)?$/.test(name) && Object.keys(input).length > 0) {
    const agents = startedAgents(input);
    const words = agents.length ? agents.join(" ") : `Subagents, ${Object.entries(input).map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`).join(", ")}`;
    // Longer than this it would not take the place of the name it started with (`preferLabel`).
    const line = words.replace(/\s+/g, " ");
    return line.length > 230 ? `${line.slice(0, 230)}…` : line;
  }
  if (name === "mcp") {
    const looked = stringField(input, "search") ?? stringField(input, "describe") ?? stringField(input, "server");
    // Of two names for a step the longer one stays (`preferLabel`), and this one is there before the input is.
    if (!input.tool && !input.action) return looked ? `Looked for a connection's tool, ${looked.replace(/_/g, " ")}` : "Connections";
  }
  const connected = connectionTool(name);
  if (connected) {
    // What is sent to the service, which leaves this app.
    const sent = Object.entries(input).map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`).join(", ");
    return sent ? `${connected}, ${sent.length > 160 ? `${sent.slice(0, 160)}…` : sent}` : connected;
  }
  const title = titleFromToolInput(name, toolKindFromName(name), input);
  // A browser tool's address says more than its name.
  const url = stringField(input, "url");
  return title === name && url && /^https?:\/\//i.test(url) ? `${name} ${url}` : title;
}

export function previewFromTool(
  name: string,
  input: Record<string, unknown>,
  output?: string,
): ToolPreview | undefined {
  const kind = toolKindFromName(name);
  // Its words such as `query` and `path` mean something of the service's. The title says what is sent.
  if (kind === "mcp") return undefined;
  return extractToolPreview(
    {
      title: name,
      name,
      kind,
      input,
      rawInput: input,
      content: output,
    },
    {
      title: name,
      name,
      kind,
      rawInput: input,
    },
  );
}

export function summarizeToolRequest(
  toolName: string,
  input: Record<string, unknown>,
): string {
  const command = stringField(input, "command") ?? stringField(input, "cmd");
  if (command) return `${toolName}: ${command.slice(0, 400)}`;
  const path =
    stringField(input, "path") ??
    stringField(input, "file_path") ??
    stringField(input, "filePath");
  if (path) return `${toolName}: ${path}`;
  try {
    const serialized = JSON.stringify(input);
    if (serialized.length <= 400) return `${toolName}: ${serialized}`;
    return `${toolName}: ${serialized.slice(0, 397)}...`;
  } catch {
    return toolName;
  }
}

/**
 * Copilot's /models endpoint also returns internal agents and dated legacy
 * snapshots that never appear in its own model picker. omp drops the
 * picker/policy flags, so hide those ids by name.
 */
const COPILOT_HIDDEN_MODELS = [
  /^(exec-agent|copilot-search)-/,
  /^trajectory-compaction$/,
  /^gpt-3\.5-turbo/,
  /^gpt-4(-0613|-o-preview)?$/,
  /^gpt-4o-mini/,
  /^gpt-4o-\d{4}-/,
  /^gpt-4\.1-\d{4}-/,
];

export function isHiddenCopilotModel(provider: string, modelId: string) {
  return (
    provider === "github-copilot" &&
    COPILOT_HIDDEN_MODELS.some((pattern) => pattern.test(modelId))
  );
}

/** Build the Pi/omp picker catalog with provider labels, sorted by model name. */
export function modelsFromRpcData(
  flavor: PiFlavor,
  data: unknown,
): AgentModel[] {
  const rec = asRecord(data);
  const list = Array.isArray(rec?.models)
    ? rec.models
    : Array.isArray(data)
      ? data
      : [];
  const models: AgentModel[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const model = asRecord(item);
    if (!model) continue;
    const modelId = stringField(model, "id");
    const provider = stringField(model, "provider");
    if (!modelId || !provider) continue;
    if (isHiddenCopilotModel(provider, modelId)) continue;
    const nativeId = piNativeId(provider, modelId);
    if (seen.has(nativeId)) continue;
    seen.add(nativeId);
    const name = stringField(model, "name") || modelId;
    const contextWindow = numberField(model, "contextWindow");
    const settings = [
      thinkingSetting(model.reasoning === true),
      flavor.id === "omp" ? fastModeSetting() : undefined,
    ].filter((setting): setting is ModelSetting => setting != null);
    models.push({
      id: `${flavor.id}:${nativeId}`,
      harness: flavor.id,
      name,
      nativeId,
      provider: { id: provider, name: upstreamProviderName(provider) },
      ...(settings.length > 0 ? { settings } : {}),
      ...(Array.isArray(model.input) ? { vision: model.input.includes("image") } : {}),
      ...(contextWindow && contextWindow > 0 ? { contextWindow } : {}),
      ...(stringField(model, "baseUrl")
        ? { place: urlPlace(stringField(model, "baseUrl")) }
        : {}),
    });
  }
  return models.sort((left, right) => left.name.localeCompare(right.name));
}

export function thinkingSetting(reasoning: boolean): ModelSetting | undefined {
  if (!reasoning) return undefined;
  return {
    id: "thinking",
    label: "Thinking",
    kind: "select",
    value: "medium",
    options: PI_THINKING_LEVELS.map((value) => ({
      value,
      label: thinkingLabel(value),
    })),
  };
}

export function fastModeSetting(): ModelSetting {
  return {
    id: "fast",
    label: "Fast",
    description: "Use priority processing when the current model supports it",
    kind: "toggle",
    value: "false",
    options: [
      { value: "true", label: "On" },
      { value: "false", label: "Off" },
    ],
  };
}

export function isPiThinkingLevel(
  value: string | undefined,
): value is PiThinkingLevel {
  return !!value && (PI_THINKING_LEVELS as readonly string[]).includes(value);
}

function thinkingLabel(level: PiThinkingLevel): string {
  if (level === "xhigh") return "Extra High";
  if (level === "off") return "Off";
  return level.slice(0, 1).toUpperCase() + level.slice(1);
}

function frameUsage(
  rec: Record<string, unknown>,
): Record<string, unknown> | null {
  return (
    asRecord(rec.usage) ??
    assistantMessageUsage(rec) ??
    asRecord(asRecord(asRecord(rec.assistantMessageEvent)?.partial)?.usage)
  );
}

function assistantMessageUsage(
  rec: Record<string, unknown>,
): Record<string, unknown> | null {
  const message = asRecord(rec.message);
  if (stringField(message, "role") !== "assistant") return null;
  return asRecord(message?.usage);
}

function numberField(
  rec: Record<string, unknown> | null | undefined,
  key: string,
): number | undefined {
  const value = rec?.[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}
