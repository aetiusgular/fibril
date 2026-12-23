// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (_: string, input: { program: string }) => `/bin/${input.program}`) }));
import { modelsFor } from "../../../../features/sessions/model/models";
import { addAgent, agentFor, loadAgents, parseAgents, removeAgent, resolveAgent, sessionIdFrom, splitCommand, startupError } from "./acpAgents";

beforeEach(() => localStorage.clear());

it("reads a command line without a shell", () => {
  expect(splitCommand("opencode acp")).toEqual(["opencode", "acp"]);
  expect(splitCommand(`  "/Apps/My Agent/bin" --name 'a b' x\\ y ""`)).toEqual(["/Apps/My Agent/bin", "--name", "a b", "x y", ""]);
  for (const bad of ["", "a | b", "a && b", "a; b", "$(rm x)", "a > f", "`x`", `"open`]) expect(splitCommand(bad), bad).toBeNull();
});

it("keeps added agents and offers each as a model", () => {
  const first = addAgent("OpenCode", ["opencode", "acp"]);
  const second = addAgent("opencode", ["other"]);
  expect([first.id, second.id]).toEqual(["opencode", "opencode-2"]);
  expect(modelsFor("acp").map((model) => [model.id, model.name])).toEqual([["acp:opencode", "OpenCode"], ["acp:opencode-2", "opencode"]]);
  expect(agentFor("acp:opencode-2").command).toEqual(["other"]);
  removeAgent("opencode");
  expect(loadAgents().map((agent) => agent.id)).toEqual(["opencode-2"]);
  expect(() => agentFor("acp:opencode")).toThrow(/no longer added/);
  removeAgent("opencode-2");
  expect(modelsFor("acp").map((model) => model.id)).toEqual(["acp:none"]);
});

it("drops entries that could not start anything", () => {
  expect(parseAgents("nope")).toEqual([]);
  expect(parseAgents(JSON.stringify([{ id: "a", name: "A", command: ["a"] }, { id: "a", name: "again", command: ["a"] }, { id: "../x", name: "B", command: ["b"] }, { id: "c", name: "C", command: [] }, null]))).toHaveLength(1);
});

it("resolves the program and says why one did not start", async () => {
  const agent = { id: "x", name: "X", command: ["x", "--acp"] };
  expect(await resolveAgent(agent)).toEqual({ path: "/bin/x", args: ["--acp"] });
  expect(sessionIdFrom({ sessionId: " s1 " })).toBe("s1");
  expect(sessionIdFrom({})).toBeUndefined();
  expect(startupError(agent, new Error("Authentication required")).message).toMatch(/sign in first/);
  expect(startupError(agent, new Error("boom")).message).toBe("X did not start. boom");
});
