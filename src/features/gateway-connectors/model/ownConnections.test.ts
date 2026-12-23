// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const child = vi.hoisted(() => ({ line: (_: string) => {}, exit: () => {}, reply: true, spawned: [] as unknown[][] }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (_: string, input: { program: string }) => `/bin/${input.program}`) }));
vi.mock("../../../platform/tauri/fs", () => ({ homeDir: async () => "/home/me" }));
vi.mock("../../../integrations/harness/core/child", () => ({
  watchChild: (_: string, line: typeof child.line, exit: typeof child.exit) => Object.assign(child, { line, exit }),
  unwatchChild: vi.fn(), killChild: vi.fn(async () => undefined),
  spawnChild: vi.fn(async (...args: unknown[]) => void child.spawned.push(args)),
  writeChild: vi.fn(async (_: string, line: string) => {
    const message = JSON.parse(line);
    if (message.id === undefined) return;
    if (!child.reply) return child.exit();
    child.line(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: message.method === "tools/list" ? { tools: [{ name: "search" }, { name: "read" }] } : {} }));
  }),
}));
import { saveShellSettings, setConnection } from "../../chat-shell/model/shellSettings";
import { installedState } from "./installed";
import { addOwnConnection, ownConnections, parseOwnConnections, readConnectionLine, removeOwnConnection } from "./ownConnections";
import { gatewaySessionInput } from "./sessionGateway";

beforeEach(() => {
  localStorage.clear();
  saveShellSettings({ connectionsOff: [] });
  child.reply = true;
});

it("reads an address or a command", () => {
  expect(readConnectionLine("https://mcp.context7.com/mcp")).toEqual({ command: ["npx", "-y", "mcp-remote", "https://mcp.context7.com/mcp"], url: "https://mcp.context7.com/mcp", title: "Context7" });
  expect(readConnectionLine("npx -y @upstash/context7-mcp@1.2.3")).toMatchObject({ title: "Context7", command: ["npx", "-y", "@upstash/context7-mcp@1.2.3"] });
  expect(readConnectionLine("node /work/clock.mjs")).toMatchObject({ title: "Clock" });
  expect(readConnectionLine("http://localhost:3000/mcp")).toMatchObject({ title: "Local server" });
  for (const bad of ["http://example.com/mcp", "https://me:secret@example.com", "a | b", ""]) expect(typeof readConnectionLine(bad), bad).toBe("string");
});

it("starts it, keeps its tools, and gives it to chats without Docker", async () => {
  const added = await addOwnConnection("node /work/clock.mjs", []);
  expect(added).toMatchObject({ ok: true, connection: { name: "clock", command: ["/bin/node", "/work/clock.mjs"], tools: ["search", "read"] } });
  expect(child.spawned.at(-1)?.slice(1, 4)).toEqual(["/bin/node", ["/work/clock.mjs"], "/home/me"]);
  expect((await addOwnConnection("node /work/clock.mjs", [])) as object).toMatchObject({ connection: { name: "clock-2" } });
  expect(installedState().connectors.map((entry) => entry.sessionName)).toEqual(["clock", "clock-2"]);
  const servers = (harness: "pi" | "cursor", disabledMcpServers?: string[]) => gatewaySessionInput({ harness, disabledMcpServers }, "/work", installedState(), []).servers.map((server) => server.name);
  expect(servers("pi")).toEqual(["clock", "clock-2"]);
  expect(servers("cursor")).toEqual([]);
  expect(servers("pi", ["clock"])).toEqual(["clock-2"]);
  setConnection("clock-2", false);
  expect(servers("pi")).toEqual(["clock"]);
  removeOwnConnection("clock");
  expect(ownConnections().map((entry) => entry.name)).toEqual(["clock-2"]);
});

it("keeps nothing that did not answer or could not be started", async () => {
  child.reply = false;
  expect(await addOwnConnection("node x.mjs", [])).toMatchObject({ ok: false });
  expect(ownConnections()).toEqual([]);
  expect(parseOwnConnections(JSON.stringify([{ name: "a", command: ["node"] }, { name: "a b", command: ["/x"] }, { name: "ok", command: ["/x"] }]))).toEqual([{ name: "ok", title: "ok", command: ["/x"], tools: [] }]);
});
