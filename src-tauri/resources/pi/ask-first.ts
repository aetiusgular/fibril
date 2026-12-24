/**
 * Asks the app before Pi runs a tool that changes something or reaches out.
 *
 * The app starts Pi with `--extension <this file>`. Every tool call that is
 * not plainly reading goes to the app as a confirm dialog, and the app answers
 * from the chat's access setting, its rules, or the person. No answer, an
 * error, or no way to ask blocks the tool (Pi docs, extensions.md: "tool_call
 * errors block the tool").
 *
 * It also hands Pi the connections set up in the app (`--fibril-mcp`), through
 * Pi's own MCP support. Their tools are asked about like any other.
 *
 * Handlers run in load order, so another extension that rewrites a call after
 * this one runs unchecked. An extension already runs with your full rights.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const READS = new Set(["read", "grep", "find", "ls", "tool_search"]);
// Runs in a sandbox that reaches things only through other tools, which are asked
// about one by one, and through `models`, which can spend money.
const harmlessScript = (name: string, input: unknown) => name === "codemode" && !/\bmodels\b/.test(JSON.stringify(input ?? ""));

const SCREEN = "fibril_computer_use";
// Pi shows a server's tools only to its scripts unless told otherwise. The app's own are used step by step.
const DIRECT = new Set(["fibril_browser", SCREEN]);

export default function (pi: ExtensionAPI) {
  // Where computer use answers this chat. Taken out of the environment, so that the commands Pi runs do not get it.
  const screen: Record<string, string> = {};
  for (const key of ["FIBRIL_CU_ENDPOINT", "FIBRIL_CU_TOKEN"]) {
    const value = process.env[key];
    if (value) screen[key] = value;
    delete process.env[key];
  }
  const builtin = (name: string) => {
    const tool = pi.getAllTools().find((entry: { name: string }) => entry.name === name) as
      | { sourceInfo?: { source?: string } }
      | undefined;
    // An extension can replace `read` with a tool of its own.
    return tool?.sourceInfo?.source === "builtin";
  };
  pi.registerFlag("fibril-mcp", { description: "Connections set up in the app, as JSON", type: "string" });
  pi.on("session_start", (_event, ctx) => {
    const raw = pi.getFlag("fibril-mcp");
    if (typeof raw !== "string" || !raw) return;
    for (const { name, command, args } of JSON.parse(raw) as { name: string; command: string; args: string[] }[]) {
      try {
        pi.registerMcpServer(name, {
          command,
          args,
          ...(DIRECT.has(name) ? { exposure: "direct" as const } : {}),
          ...(name === SCREEN ? { env: screen } : {}),
        });
      } catch (error) {
        ctx.ui.notify(`${name} could not be connected: ${error instanceof Error ? error.message : String(error)}`, "warning");
      }
    }
  });
  pi.on("tool_call", async (event, ctx) => {
    if ((READS.has(event.toolName) || harmlessScript(event.toolName, event.input)) && builtin(event.toolName)) return undefined;
    if (!ctx.hasUI) return { block: true, reason: "This chat cannot ask, so the tool did not run." };
    const ok = await ctx.ui.confirm(
      "fibril:tool-call",
      JSON.stringify({ tool: event.toolName, callId: event.toolCallId, input: event.input }),
    );
    return ok ? undefined : { block: true, reason: "The user declined this. Do not try another way to do the same thing; ask them first." };
  });
}
