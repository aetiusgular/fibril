// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({ calls: [] as [string, Record<string, unknown>][], capabilities: ["tasks", "tasks.chat", "tasks.times"], sessions: new Set<string>(), tasks: [] as Record<string, unknown>[], fail: "" }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => "hash") }));
vi.mock("../../../platform/tauri/fs", () => ({ homeDir: async () => "/home/ada" }));
vi.mock("../../session-preamble/model/sessionPreamble", () => ({ machinePreamble: async () => ({ message: "You are Scout" }) }));
vi.mock("../../connections/model/connections", () => {
  const machine = { id: "m1", environmentId: "oslo", name: "oslo" };
  return {
    REMOTE_HISTORY_CHANGE: "history", refreshRemoteProjectSessions: () => undefined, knownRemoteMachines: () => [machine], knownRemoteMachine: () => machine, remoteMachineFor: async (id: string) => (id === "oslo" ? machine : undefined),
    reportRemoteMachineStatus: () => undefined, useRemoteMachines: () => ({ machines: [machine], loaded: true }),
    remoteRequest: async (_id: string, method: string, params: Record<string, unknown>) => {
      probe.calls.push([method, params]);
      if (method === probe.fail) throw new Error("Host rejected request: Machine is unreachable.");
      if (method === "environment.describe") return { capabilities: probe.capabilities };
      if (method === "projects.create") return { id: "p1", name: params.name, cwd: `/srv/ada/Fibril/Bots/${params.name}` };
      if (method === "commands.dispatch") { probe.sessions.add(String(params.sessionId)); return { sessionId: params.sessionId }; }
      if (method === "sessions.get") { if (!probe.sessions.has(String(params.sessionId))) throw new Error("Host rejected request: Session not found on this machine"); return {}; }
      if (method === "tasks.save") { probe.tasks = [...probe.tasks.filter((task) => task.id !== params.id), { enabled: true, ...params, id: params.id ?? "t1", cwd: "/srv/ada/Fibril/Bots/scout" }]; return {}; }
      if (method === "tasks.enable") { probe.tasks = probe.tasks.map((task) => ({ ...task, enabled: params.enabled })); return {}; }
      if (method === "tasks.list") return { tasks: probe.tasks, runs: [] };
      return {};
    },
  };
});
import { loadBots, type Bot } from "./bots";
import { createBot, machineChatIsThere, saveMachineBotTask, startMachineChat, stopMachineTasks } from "./createBot";

const draft = { name: "Scout", job: "Watch the shop.", color: "#5b8def", harness: "pi" as const, model: "pi:m", access: "full-access" as const };
const read = { name: "Look", prompt: "Look around.", triggers: [{ id: "t", kind: "time" as const, event: "", scheduleKind: "daily" as const, time: "08:40", minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "" }] };
const sent = (method: string) => probe.calls.filter(([name]) => name === method).map(([, params]) => params);
const now = (bot: Bot) => loadBots().find(({ id }) => id === bot.id)!;
beforeEach(() => { localStorage.clear(); Object.assign(probe, { calls: [], capabilities: ["tasks", "tasks.chat", "tasks.times"], sessions: new Set(), tasks: [], fail: "" }); });

it("lives on the machine: its folder, its chat and its tasks", async () => {
  const bot = await createBot(draft, "oslo");
  expect(bot.home).toBe("remote://oslo/srv/ada/Fibril/Bots/scout");
  expect(sent("projects.create")).toEqual([{ parent: "~/Fibril/Bots", name: "scout" }]);
  await saveMachineBotTask(bot, "every day at 8:40, look around", read);
  const [made] = sent("commands.dispatch");
  expect(made).toMatchObject({ type: "create", projectId: "p1", harness: "pi", model: "pi:m", runtimeMode: "full-access", preamble: { message: "You are Scout" } });
  expect(sent("sessions.update")).toEqual([{ projectId: "p1", sessionId: made.sessionId, title: "Scout" }]);
  expect(now(bot).chatId).toBe(made.sessionId);
  expect(sent("tasks.save")[0]).toMatchObject({ sessionId: made.sessionId, line: "every day at 8:40, look around", ownWorktree: false, runtimeMode: "full-access" });
  expect(String(sent("tasks.save")[0].prompt)).toMatch(/^Look around\.[^]*Nothing to report\./);
  // A second task goes to the same chat.
  await saveMachineBotTask(bot, "", read, "oslo:t1", "skip");
  expect(sent("commands.dispatch")).toHaveLength(1);
  expect(sent("tasks.save").map(({ ifBusy }) => ifBusy)).toEqual([undefined, "skip"]);
});

it("moves its tasks to a new chat, and leaves a paused one paused", async () => {
  const bot = await createBot(draft, "oslo");
  await saveMachineBotTask(bot, "", read, undefined, "skip");
  await stopMachineTasks(bot);
  expect(probe.tasks[0].enabled).toBe(false);
  const chat = await startMachineChat(bot);
  expect(probe.tasks).toHaveLength(1);
  expect(probe.tasks[0]).toMatchObject({ id: "t1", sessionId: chat, enabled: false, name: "Look", ifBusy: "skip" });
});

it("asks for an update of a machine that knows no bots, and makes nothing", async () => {
  probe.capabilities = ["tasks"];
  await expect(createBot(draft, "oslo")).rejects.toThrow("Update it under Settings, Machines");
  expect(sent("projects.create")).toEqual([]);
  expect(loadBots()).toEqual([]);
});

it("starts a new chat only when the machine says that the old one is gone", async () => {
  const bot = await createBot(draft, "oslo");
  expect(await machineChatIsThere(bot, await startMachineChat(bot))).toBe(true);
  expect(await machineChatIsThere(bot, "gone")).toBe(false);
  probe.fail = "sessions.get";
  expect(await machineChatIsThere(bot, "gone")).toBe(true);
});

it("does not say that tasks have stopped when the machine is away", async () => {
  const bot = await createBot(draft, "oslo");
  await saveMachineBotTask(bot, "", read);
  probe.fail = "tasks.list";
  await expect(stopMachineTasks(bot)).rejects.toThrow("does not answer");
});
