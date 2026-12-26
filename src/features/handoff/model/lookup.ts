import { invoke, isTauri } from "@tauri-apps/api/core";
import { harnessCan } from "../../../integrations/harness/core/capabilities";
import type { HarnessLaunchMcpServer } from "../../../integrations/harness/core/types";
import { isRemoteProjectPath } from "../../projects/model/recents";
import type { HarnessId, Session } from "../../sessions/model/session";
import { HISTORY_SERVER } from "./historyTool";

type HistoryServer = { command: string; folder: string };
let found: HistoryServer | undefined;
const inApp = () => typeof isTauri === "function" && isTauri();
export async function findHistoryServer(): Promise<void> {
  if (found || !inApp()) return;
  const answer = await invoke<HistoryServer | undefined>("history_server").catch(() => undefined);
  if (answer?.command && answer.folder) found = answer;
}
/** For tests. */
export const setHistoryServer = (next: HistoryServer | undefined) => { found = next; };

/** Whether this agent can be given a tool by Fibril, for a chat on this computer. */
export const takesTools = (harness: HarnessId, cwd: string) => !isRemoteProjectPath(cwd) && (harnessCan(harness, "mcpInject") || harness === "opencode");

/** The lookup, for a chat that was handed over with one. */
export function historyLaunchServer(session: Pick<Session, "harness"> & Partial<Pick<Session, "id" | "blocks">>, cwd: string): HarnessLaunchMcpServer | null {
  if (!found || !session.id || !takesTools(session.harness, cwd) || !session.blocks?.some((block) => block.handoff?.lookup)) return null;
  const join = found.folder.includes("\\") ? "\\" : "/";
  return { name: HISTORY_SERVER, command: found.command, args: ["history-mcp", `${found.folder}${join}${session.id}.jsonl`] };
}

/** Keeps the entries where the lookup finds them. False when there is no lookup. */
export async function keepHistory(sessionId: string, text: string): Promise<boolean> {
  await findHistoryServer();
  if (!found) return false;
  return invoke("history_write", { sessionId, text }).then(() => true, () => false);
}
export async function forgetHistory(sessionId: string): Promise<void> {
  // The chat is gone either way.
  try {
    if (inApp()) await invoke("history_forget", { sessionId });
  } catch { /* a file left behind */ }
}
