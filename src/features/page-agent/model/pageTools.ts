import { isHistoryTool } from "../../handoff/model/historyTool";
import type { HarnessLaunchMcpServer } from "../../../integrations/harness/core/types";

/**
 * The name under which a chat's harness knows the app's own browser. No other
 * server gets into a chat under it.
 */
export const PAGE_SERVER = "fibril_browser";

export function withPageServer(servers: readonly HarnessLaunchMcpServer[], page: HarnessLaunchMcpServer | null): HarnessLaunchMcpServer[] {
  const others = servers.filter((server) => server.name !== PAGE_SERVER);
  return page ? [...others, page] : others;
}
export const usesPages = (servers: readonly HarnessLaunchMcpServer[] | undefined): boolean => !!servers?.some((server) => server.name === PAGE_SERVER);

/**
 * Whether a harness asks about a tool the app itself answers for: the
 * browser's, where the app asks the person once for each site, and computer
 * use, where it asks once for each app. The app says yes to those by itself.
 * Only the whole name counts: a command that merely mentions it is still a
 * command.
 */
export function isPageTool(name: string | undefined): boolean {
  // It shows a card in the app, where the person decides.
  if (/^(?:mcp__)?fibril_browser(?:__|_|\/|\.|: ?| )request_secret$/.test(name ?? "") || /^request_secret \(fibril_browser(?: MCP Server)?\)$/.test(name ?? "")) return true;
  // Looking into what this chat did before is the app's to answer too.
  return isHistoryTool(name) || /^(?:mcp__)?(?:fibril_browser(?:__|_|\/|\.|: ?| )browser|fibril_computer_use(?:__|_|\/|\.|: ?| )[a-z]+)_?[a-z_]*$/.test(name ?? "") || /^(?:browser_[a-z_]+ \(fibril_browser|[a-z_]+ \(fibril_computer_use)(?: MCP Server)?\)$/.test(name ?? "");
}
