import type { HarnessLaunchMcpServer } from "../../../integrations/harness/core/types";

/** The name under which an agent knows the lookup into what happened before it. */
export const HISTORY_SERVER = "fibril_history";
export const looksBack = (servers: readonly HarnessLaunchMcpServer[] | undefined) => !!servers?.some((server) => server.name === HISTORY_SERVER);

/** The lookup's one tool, which only reads this chat. Only the whole name counts. */
export const isHistoryTool = (name: string | undefined) => /^(?:mcp__)?fibril_history(?:__|_|\/|\.|: ?| )read_history$|^read_history \(fibril_history(?: MCP Server)?\)$/.test(name ?? "");
