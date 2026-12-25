import type { ApprovalTool, RuntimeMode } from "../../../../features/sessions/model/session";
import type { HarnessToolAccess } from "../../core/types";
import { isPageTool } from "../../../../features/page-agent/model/pageTools";
import { chatFolders, pathsInsideChatFolders } from "../../../../features/tool-access/model/chatFolders";
import type { PiExtensionUiRequest } from "./piProtocol";
import { asRecord, connectionTool, stringField, throughAdapter, toolKindFromName } from "./piProtocol";

/** The title our extension (src-tauri/resources/pi/ask-first.ts) asks under. */
export const TOOL_CALL_TITLE = "fibril:tool-call";

export type PiToolCall = { tool: string; callId?: string; input: Record<string, unknown>; kind: string; /** The person said yes to this very step a moment ago. */ answered?: boolean };

/** The tool call behind a confirm dialog, when it is our extension asking. */
export function toolCallFromConfirm(request: PiExtensionUiRequest): PiToolCall | null {
  if (request.method !== "confirm" || request.title !== TOOL_CALL_TITLE) return null;
  try {
    const body = asRecord(JSON.parse(request.message));
    const called = stringField(body, "tool");
    if (!called) return null;
    const { name: tool, input } = throughAdapter(called, asRecord(body?.input) ?? {});
    return { tool, callId: stringField(body, "callId") ?? undefined, input, kind: toolKindFromName(tool), ...(body?.answered === true ? { answered: true } : {}) };
  } catch {
    return null;
  }
}

/** Pi's own edit tools. A tool that only sounds like one is asked about. */
const EDITS = new Set(["edit", "write"]);
/** Pi reads `~` and addresses such as `file:` as places of their own, so they are not names in the folder. */
const ELSEWHERE = /^\s*(~|[a-z][a-z\d+.-]*:)/i;

/** Steps in the person's own Chrome that only look. A tool Anthropic adds later is asked about. */
const CHROME_LOOKS = new Set(["tabs_context_mcp", "tabs_create_mcp", "tabs_close_mcp", "read_page", "get_page_text", "find"]);
const SCREEN_LOOKS = new Set(["screenshot", "zoom", "scroll", "scroll_to", "wait"]);
const WEB_SEARCH = new Set(["mcp__exa__web_search_exa", "mcp__exa__web_fetch_exa"]);

function onlyLooksInChrome(step: string, input: Record<string, unknown>): boolean {
  if (CHROME_LOOKS.has(step)) return true;
  if (step === "computer") return SCREEN_LOOKS.has(stringField(input, "action") ?? "");
  if (step === "navigate") {
    const url = stringField(input, "url")?.trim();
    // `x.com/home` is an address too. Anything with a scheme has to be a web page.
    return !!url && (/^https?:\/\//i.test(url) || !/^[^/?#]*:/.test(url));
  }
  if (step !== "browser_batch" || !Array.isArray(input.actions) || input.actions.length === 0) return false;
  return input.actions.every((entry) => {
    const action = asRecord(entry);
    const name = stringField(action, "name");
    return !!name && name !== "browser_batch" && onlyLooksInChrome(name, asRecord(action?.input) ?? {});
  });
}

/** With "Use my Chrome" on, looking there and searching the web needs no answer, so a scheduled run gets through. */
function looksAround(call: PiToolCall): boolean {
  if (call.tool === "mcp") {
    const { connect, server = connect, ...rest } = call.input;
    return (connect === "claude-in-chrome" || connect === "exa") && server === connect && Object.keys(rest).length === 0;
  }
  const step = /^(?:mcp__claude_in_chrome__|mcp\/claude[-_]in[-_]chrome_)(.+)$/.exec(call.tool)?.[1];
  return step ? onlyLooksInChrome(step, call.input) : WEB_SEARCH.has(call.tool.replace(/^mcp\/exa_/, "mcp__exa__"));
}

/**
 * What the chat's setting and rules answer by themselves, or null to ask.
 * "Never" wins over the mode. A yes does not count while the chat is only
 * planning, and one for a file change holds inside the chat's folder. Only
 * "Never ask" reaches further.
 */
export async function answerToolCall(
  call: PiToolCall,
  chat: { runtimeMode: RuntimeMode; toolAccess?: HarnessToolAccess; planning: boolean; cwd: string; extraDirs?: string[]; ownChrome?: boolean },
): Promise<"allow" | "deny" | null> {
  const { runtimeMode, toolAccess } = chat;
  if (toolAccess?.never?.includes(call.tool)) return "deny";
  if (call.answered) return "allow";
  // The app's own browser asks the person itself, once for each site.
  if (isPageTool(call.tool)) return "allow";
  if (chat.planning) return null;
  if (runtimeMode === "full-access") return "allow";
  if (chat.ownChrome && looksAround(call)) return "allow";
  const edits = EDITS.has(call.tool);
  if (!toolAccess?.always?.includes(call.tool) && !(edits && runtimeMode === "auto-accept-edits")) return null;
  if (!edits) return "allow";
  const path = stringField(call.input, "path");
  if (!path || ELSEWHERE.test(path)) return null;
  return (await pathsInsideChatFolders([path], chatFolders(chat.cwd, chat.extraDirs))) ? "allow" : null;
}

// An agent Pi starts has no one to ask: pi-subagents lets its commands and edits through (its docs, watchdog.md).
const AGENTS = "agents of its own, which run commands and change files without asking you";
const LABEL: Record<string, string> = { bash: "Commands", edit: "File edits", write: "New files", subagent: AGENTS, subagent_launch: AGENTS };
export const approvalTool = (call: PiToolCall): ApprovalTool => ({ key: call.tool, label: LABEL[call.tool] ?? connectionTool(call.tool) ?? call.tool });
