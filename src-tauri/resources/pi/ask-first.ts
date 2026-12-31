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

const KEPT_TOOLS = "fibril-tools";
const SCREEN = "fibril_computer_use";
// Pi shows a server's tools only to its scripts unless told otherwise. The app's own are used step by step.
const DIRECT = new Set(["fibril_browser", "fibril_history", SCREEN]);

// The extension pi-mcp-adapter takes the place of Pi's own MCP support, with one tool for every connection.
const ADAPTER = "npm:pi-mcp-adapter";
const LOOKS = new Set(["search", "describe", "instructions", "server", "searchMode", "regex", "includeSchemas", "limit", "offset"]);
// The adapter shows a model the names of connections only, so what the app's own are for is said here.
const PURPOSE: Record<string, string> = {
  fibril_browser: "the browser tab the person sees next to this chat: open pages, read them, click and type",
  fibril_history: "what happened in this chat before you took it over: read_history gives any entry by number, or searches",
  [SCREEN]: "computer use, apps on this computer: open one, look at its window, click and type",
};
/** Only looking for a connection's tool. A search by meaning asks a model, which can spend money. */
const onlyLooks = (input: unknown) => Object.entries((input ?? {}) as object).every(([key, value]) => LOOKS.has(key) && !(key === "searchMode" && value !== "lexical"));

/** The adapter's tool for one connection, `mcp__exa`. Its steps are `mcp__exa__search`. */
const forConnection = (name: string) => /^mcp__(?:(?!__).)+$/.test(name);
/** `exa_search` for a call of `mcp__exa__search`, of `mcp__exa` with a tool, or of `mcp` with one. */
function stepOf(name: string, input: unknown): { names: string[]; input: string } | null {
  const plain = (text: string) => text.replace(/[^A-Za-z0-9]+/g, "_");
  if (name !== "mcp" && !forConnection(name)) return { names: [plain(name.replace(/^mcp__/, ""))], input: JSON.stringify(input ?? {}) };
  const { tool, args, server } = (input ?? {}) as { tool?: unknown; args?: unknown; server?: unknown };
  if (typeof tool !== "string") return null;
  const connection = name === "mcp" ? (typeof server === "string" ? plain(server) : "") : plain(name.slice(5));
  const step = plain(tool);
  try {
    return {
      // With or without the connection's name in front. A tool of AWS is called `aws___find` by AWS itself.
      names: connection ? [...(step.startsWith(`${connection}_`) ? [step] : []), `${connection}_${step}`] : [step],
      input: JSON.stringify((typeof args === "string" ? JSON.parse(args) : args) ?? {}),
    };
  } catch {
    return null;
  }
}

export default function (pi: ExtensionAPI) {
  // The adapter hands a step on to the connection's own tool, a second call with the first as its parent.
  const answered = new Map<string, { names: string[]; input: string }>();
  // Where computer use answers this chat. Taken out of the environment, so that the commands Pi runs do not get it.
  const screen: Record<string, string> = {};
  for (const key of ["FIBRIL_CU_ENDPOINT", "FIBRIL_CU_TOKEN"]) {
    const value = process.env[key];
    if (value) screen[key] = value;
    delete process.env[key];
  }
  const from = (name: string) => {
    const tool = pi.getAllTools().find((entry: { name: string }) => entry.name === name) as
      | { sourceInfo?: { source?: string } }
      | undefined;
    return tool?.sourceInfo?.source;
  };
  // An extension can replace `read` with a tool of its own.
  const builtin = (name: string) => from(name) === "builtin";
  let told = "";
  // Switched off or added for this chat alone, in the plus menu.
  let chat: { connectors?: string[]; skills?: string[]; folders?: string[] } = {};
  const offConnector = (toolName: string, input: unknown): string | undefined => {
    const plain = (text: string) => text.replace(/[^A-Za-z0-9]+/g, "_");
    const names = [toolName.startsWith("mcp__") ? toolName.slice(5) : ""];
    if (toolName === "mcp") for (const value of Object.values((input ?? {}) as object)) if (typeof value === "string") names.push(value);
    return chat.connectors?.find((off) => names.some((name) => `${plain(name)}_`.startsWith(`${plain(off)}_`)));
  };
  pi.registerFlag("fibril-mcp", { description: "Connections set up in the app, as JSON", type: "string" });
  pi.registerFlag("fibril-chat", { description: "Connections, skills and folders of this chat, as JSON", type: "string" });
  /**
   * From 1.3.0 on Pi gives a conversation it resumes the tools it had (its
   * changelog, #10785). A plan is made with tools that only read, so without
   * this nobody could carry it out in the same conversation.
   */
  const toolsAfterPlan = (ctx: { sessionManager?: { getBranch(): unknown[] } }) => {
    if (typeof pi.getActiveTools !== "function" || !ctx.sessionManager) return;
    const notes = ctx.sessionManager.getBranch().filter((entry) => (entry as { customType?: string }).customType === KEPT_TOOLS) as { data?: { plan?: boolean; tools?: string[] } }[];
    const planned = !!notes.at(-1)?.data?.plan;
    // Fibril names tools only for a plan.
    if (process.argv.includes("--tools")) {
      if (!planned) pi.appendEntry(KEPT_TOOLS, { plan: true });
      return;
    }
    const before = notes.findLast(({ data }) => data?.tools)?.data?.tools;
    const active = pi.getActiveTools();
    if (planned) pi.setActiveTools([...new Set([...active, ...(before ?? ["bash", "edit", "write"])])]);
    const now = pi.getActiveTools();
    if (planned || JSON.stringify(now) !== JSON.stringify(before)) pi.appendEntry(KEPT_TOOLS, { tools: now });
  };
  pi.on("session_start", (_event, ctx) => {
    const settings = pi.getFlag("fibril-chat");
    if (typeof settings === "string" && settings) chat = JSON.parse(settings) as typeof chat;
    toolsAfterPlan(ctx);
    const raw = pi.getFlag("fibril-mcp");
    if (typeof raw !== "string" || !raw) return;
    // The adapter has no use for the setting, and would say so in the chat.
    const adapter = from("mcp") === ADAPTER;
    const servers = JSON.parse(raw) as { name: string; command: string; args: string[] }[];
    const own = adapter ? servers.filter(({ name }) => name in PURPOSE) : [];
    told = own.length === 0 ? "" : [
      "The app this chat runs in has tools of its own, reached through the `mcp` tool. For these jobs use them before any skill or command that does the same.",
      ...own.map(({ name }) => `- ${name}: ${PURPOSE[name]}. mcp({ server: "${name}" }) lists its tools.`),
    ].join("\n");
    for (const { name, command, args } of servers) {
      try {
        pi.registerMcpServer(name, {
          command,
          args,
          ...(DIRECT.has(name) && !adapter ? { exposure: "direct" as const } : {}),
          ...(name === SCREEN ? { env: screen } : {}),
        });
      } catch (error) {
        ctx.ui.notify(`${name} could not be connected: ${error instanceof Error ? error.message : String(error)}`, "warning");
      }
    }
  });
  pi.on("before_agent_start", (event) => {
    const options = event.systemPromptOptions as { sections?: Record<string, string>; skills?: { name: string }[] };
    if (chat.skills) options.skills = options.skills?.filter(({ name }) => !chat.skills?.includes(name));
    const off = chat.connectors?.length ? `Switched off for this chat, so do not use them: ${chat.connectors.join(", ")}.` : "";
    const added = chat.folders?.length ? `The person added these folders to this chat, besides the working directory:\n${chat.folders.map((dir) => `- ${dir}`).join("\n")}` : "";
    if (told || off || added) options.sections = {
      ...options.sections,
      ...(told ? { fibril_tools: told } : {}),
      ...(off ? { fibril_connections: off } : {}),
      ...(added ? { fibril_folders: added } : {}),
    };
  });
  pi.on("tool_call", async (event, ctx) => {
    const off = offConnector(event.toolName, event.input);
    if (off) return { block: true, reason: `The person switched ${off} off for this chat.` };
    if ((READS.has(event.toolName) || harmlessScript(event.toolName, event.input)) && builtin(event.toolName)) return undefined;
    const adapter = (event.toolName === "mcp" || forConnection(event.toolName)) && from(event.toolName) === ADAPTER;
    if (adapter && onlyLooks(event.input)) return undefined;
    if (!ctx.hasUI) return { block: true, reason: "This chat cannot ask, so the tool did not run." };
    const step = stepOf(event.toolName, event.input);
    const parent = (event as { parentToolCallId?: string }).parentToolCallId ?? "";
    const yes = answered.get(parent);
    const again = !!yes && !!step && yes.names.includes(step.names[0]) && yes.input === step.input;
    if (again) answered.delete(parent);
    const ok = await ctx.ui.confirm(
      "fibril:tool-call",
      JSON.stringify({ tool: event.toolName, callId: event.toolCallId, input: event.input, ...(again ? { answered: true } : {}) }),
    );
    if (ok && adapter && step) answered.set(event.toolCallId, step);
    return ok ? undefined : { block: true, reason: "The user declined this. Do not try another way to do the same thing; ask them first." };
  });
}
