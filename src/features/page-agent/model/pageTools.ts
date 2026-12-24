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
 * Whether a harness asks about one of the browser's own tools. The app says
 * yes to those by itself, since it asks the person once for each site. Only the
 * whole name counts: a command that merely mentions it is still a command.
 */
export function isPageTool(name: string | undefined): boolean {
  return /^(?:mcp__)?fibril_browser(?:__|_|\/|\.|: ?| )browser_[a-z_]+$/.test(name ?? "") || /^browser_[a-z_]+ \(fibril_browser(?: MCP Server)?\)$/.test(name ?? "");
}
