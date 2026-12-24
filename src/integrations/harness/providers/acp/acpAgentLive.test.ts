// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const sent: string[] = [];
let onLine: ((line: string) => void) | undefined;
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (_: string, input: { program: string }) => `/bin/${input.program}`), isTauri: () => false }));
vi.mock("../../core/child", () => ({
  spawnChild: async () => undefined,
  killChild: async () => undefined,
  unwatchChild: () => undefined,
  watchChild: (_id: string, line: (text: string) => void) => { onLine = line; },
  writeChild: async (_id: string, line: string) => { sent.push(line); },
}));

const { addAgent } = await import("./acpAgents");
const { respondAcpAgentApproval, sendAcpAgentTurn, stopAcpAgentSession } = await import("./acpAgent");
import type { HarnessEvent, HarnessLaunchMcpServer } from "../../core/types";

type Message = { id?: number; method?: string; params?: Record<string, unknown>; result?: { outcome?: { optionId?: string } } };
const messages = () => sent.map((line) => JSON.parse(line) as Message);
const until = async <T,>(find: () => T | undefined, what: string): Promise<T> => {
  for (let index = 0; index < 200; index += 1) {
    const found = find();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${what}`);
};
const asked = (method: string) => until(() => messages().find((one) => one.method === method), method);
const reply = (id: number | undefined, result: unknown) => onLine!(JSON.stringify({ jsonrpc: "2.0", id, result }));
const ask = (id: number, title: string) =>
  onLine!(JSON.stringify({ jsonrpc: "2.0", id, method: "session/request_permission", params: { sessionId: "S1", toolCall: { toolCallId: `c${id}`, title, kind: "other", rawInput: { target: "e3", element: "Work" } }, options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] } }));
const answered = (id: number) => until(() => messages().find((one) => one.id === id && one.result), `an answer to ${id}`);

beforeEach(() => { sent.length = 0; localStorage.clear(); });

it("starts an agent with the app's own browser and says yes to its tools, and only to those", async () => {
  addAgent("Tower", ["tower", "acp"]);
  const page: HarnessLaunchMcpServer = { name: "fibril_browser", command: "/opt/fibril", args: ["browser-mcp", "/data/page-links/a.json"] };
  const events: HarnessEvent[] = [];
  const turn = sendAcpAgentTurn({ sessionId: "a", cwd: "/repo", model: "acp:tower", runtimeMode: "supervised", text: "look", attachments: [], gatewayConnectors: [page], onEvent: (event) => events.push(event) });
  reply((await asked("initialize")).id, { protocolVersion: 1, agentCapabilities: {} });
  const begun = await asked("session/new");
  expect(begun.params?.mcpServers).toEqual([expect.objectContaining({ name: "fibril_browser", command: "/opt/fibril", args: page.args })]);
  reply(begun.id, { sessionId: "S1" });
  const prompt = await asked("session/prompt");

  ask(71, "browser_click (fibril_browser MCP Server)");
  expect((await answered(71)).result?.outcome?.optionId).toBe("yes");
  expect(events.some((event) => event.type === "approval.requested")).toBe(false);
  expect(events).toContainEqual(expect.objectContaining({ type: "tool.updated", callId: "c71", title: "Clicked Work", kind: "browser" }));

  ask(72, "browser_click (playwright MCP Server)");
  await until(() => events.find((event) => event.type === "approval.requested"), "a question");
  respondAcpAgentApproval("a", 72, "deny");
  expect((await answered(72)).result?.outcome?.optionId).toBe("no");

  reply(prompt.id, { stopReason: "end_turn" });
  await turn;
  await stopAcpAgentSession("a");
});
