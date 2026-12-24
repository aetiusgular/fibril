import type { ApprovalTool, RuntimeMode } from "../../../../features/sessions/model/session";
import type { HarnessToolAccess } from "../../core/types";
import { isPageTool } from "../../../../features/page-agent/model/pageTools";
import { chatFolders, pathsInsideChatFolders } from "../../../../features/tool-access/model/chatFolders";
import type { PiExtensionUiRequest } from "./piProtocol";
import { asRecord, connectionTool, stringField, throughAdapter, toolKindFromName } from "./piProtocol";

/** The title our extension (src-tauri/resources/pi/ask-first.ts) asks under. */
export const TOOL_CALL_TITLE = "fibril:tool-call";

export type PiToolCall = { tool: string; callId?: string; input: Record<string, unknown>; kind: string };

/** The tool call behind a confirm dialog, when it is our extension asking. */
export function toolCallFromConfirm(request: PiExtensionUiRequest): PiToolCall | null {
  if (request.method !== "confirm" || request.title !== TOOL_CALL_TITLE) return null;
  try {
    const body = asRecord(JSON.parse(request.message));
    const called = stringField(body, "tool");
    if (!called) return null;
    const { name: tool, input } = throughAdapter(called, asRecord(body?.input) ?? {});
    return { tool, callId: stringField(body, "callId") ?? undefined, input, kind: toolKindFromName(tool) };
  } catch {
    return null;
  }
}

/** Pi's own edit tools. A tool that only sounds like one is asked about. */
const EDITS = new Set(["edit", "write"]);
/** Pi reads `~` and addresses such as `file:` as places of their own, so they are not names in the folder. */
const ELSEWHERE = /^\s*(~|[a-z][a-z\d+.-]*:)/i;

/**
 * What the chat's setting and rules answer by themselves, or null to ask.
 * "Never" wins over the mode. A yes does not count while the chat is only
 * planning, and one for a file change holds inside the chat's folder. Only
 * "Never ask" reaches further.
 */
export async function answerToolCall(
  call: PiToolCall,
  chat: { runtimeMode: RuntimeMode; toolAccess?: HarnessToolAccess; planning: boolean; cwd: string },
): Promise<"allow" | "deny" | null> {
  const { runtimeMode, toolAccess } = chat;
  if (toolAccess?.never?.includes(call.tool)) return "deny";
  // The app's own browser asks the person itself, once for each site.
  if (isPageTool(call.tool)) return "allow";
  if (chat.planning) return null;
  if (runtimeMode === "full-access") return "allow";
  const edits = EDITS.has(call.tool);
  if (!toolAccess?.always?.includes(call.tool) && !(edits && runtimeMode === "auto-accept-edits")) return null;
  if (!edits) return "allow";
  const path = stringField(call.input, "path");
  if (!path || ELSEWHERE.test(path)) return null;
  return (await pathsInsideChatFolders([path], chatFolders(chat.cwd))) ? "allow" : null;
}

const LABEL: Record<string, string> = { bash: "Commands", edit: "File edits", write: "New files" };
export const approvalTool = (call: PiToolCall): ApprovalTool => ({ key: call.tool, label: LABEL[call.tool] ?? connectionTool(call.tool) ?? call.tool });
