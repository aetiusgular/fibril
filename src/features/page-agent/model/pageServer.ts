import { invoke, isTauri } from "@tauri-apps/api/core";
import { harnessCan } from "../../../integrations/harness/core/capabilities";
import type { HarnessLaunchMcpServer } from "../../../integrations/harness/core/types";
import { loadChatLayout } from "../../chat-shell/model/chatLayout";
import { capabilityOn } from "../../chat-shell/model/shellSettings";
import { isRemoteProjectPath } from "../../projects/model/recents";
import type { Session } from "../../sessions/model/session";
import { PAGE_SERVER } from "./pageTools";

/** This program, and the folder where each chat's server finds its way back to the app. */
type PageServer = { command: string; links: string };
let found: PageServer | undefined;
export async function findPageServer(): Promise<void> {
  if (found || !(typeof isTauri === "function" && isTauri())) return;
  const answer = await invoke<PageServer | undefined>("page_server").catch(() => undefined);
  if (answer?.command && answer.links) found = answer;
}
/** For tests. */
export const setPageServer = (next: PageServer | undefined) => { found = next; };

/**
 * How this chat's harness starts the server for the browser tab. Nothing for a
 * chat on another machine: the page would be on this one, and `localhost` in it
 * another one than the agent means.
 */
export function pageLaunchServer(session: Pick<Session, "harness"> & { id?: string }, cwd: string): HarnessLaunchMcpServer | null {
  if (!found || !session.id || !loadChatLayout() || !capabilityOn("browser") || isRemoteProjectPath(cwd)) return null;
  // OpenCode takes servers over its own API, and so far only this one.
  if (!harnessCan(session.harness, "mcpInject") && session.harness !== "opencode") return null;
  const join = found.links.includes("\\") ? "\\" : "/";
  return { name: PAGE_SERVER, command: found.command, args: ["browser-mcp", `${found.links}${join}${session.id}.json`] };
}
