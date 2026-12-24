// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const remoteRequest = vi.hoisted(() => vi.fn());
const app = vi.hoisted(() => ({ knows: true }));
vi.mock("./connections", () => ({
  REMOTE_HISTORY_CHANGE: "history",
  knownRemoteMachine: () => undefined,
  remoteMachineFor: async (environmentId: string) => (app.knows && environmentId === "tower" ? { id: "m1", environmentId, name: "tower", endpoint: "" } : undefined),
  refreshRemoteProjectSessions: () => undefined,
  remoteRequest,
  reportRemoteMachineStatus: () => undefined,
  useRemoteMachines: () => ({ machines: [], loaded: true }),
}));
const { deleteMachineProject } = await import("./machineProjects");
const { rememberRemoteProjects } = await import("./remoteProjects");

const PATH = "remote://tower/home/ada/kit";
const machine = {
  chats: [] as { id: string; status: string; runId?: string; archived?: boolean }[],
  tasks: [] as { id: string; projectId: string }[],
};
let did: string[];
beforeEach(() => {
  localStorage.clear();
  app.knows = true;
  did = [];
  rememberRemoteProjects("tower", [{ id: "p", cwd: "/home/ada/kit", name: "kit" }, { id: "q", cwd: "/home/ada/other", name: "other" }]);
  machine.chats = [{ id: "a", status: "idle" }, { id: "b", status: "running", runId: "run-b" }, { id: "c", status: "idle", archived: true }];
  machine.tasks = [{ id: "daily", projectId: "p" }, { id: "elsewhere", projectId: "q" }];
  remoteRequest.mockReset();
  remoteRequest.mockImplementation(async (_id: string, method: string, params: Record<string, string>) => {
    if (method === "sessions.list") return params.projectId === "p" ? machine.chats : [];
    if (method === "tasks.list") return { tasks: machine.tasks, runs: [] };
    if (method === "commands.dispatch") {
      did.push(`${params.type} ${params.sessionId}`);
      for (const chat of machine.chats) if (chat.id === params.sessionId) chat.status = "interrupted";
    } else if (method === "tasks.delete") did.push(`task ${params.id}`);
    else if (method === "sessions.delete") {
      if (machine.chats.find((chat) => chat.id === params.sessionId)?.status === "running") throw new Error("Host rejected request: Stop this session before deleting it");
      did.push(`chat ${params.sessionId}`);
    }
    return {};
  });
});

it("deletes what the machine keeps of a project: its tasks first, then every chat", async () => {
  await deleteMachineProject(PATH);
  // A task that came due in between would start a chat nobody deletes.
  expect(did).toEqual(["task daily", "chat a", "cancel b", "chat b", "chat c"]);
});

it("does nothing for a project on this computer", async () => {
  await deleteMachineProject("/home/ada/kit");
  expect(remoteRequest).not.toHaveBeenCalled();
});

it("says so when the machine does not answer, and deletes nothing", async () => {
  remoteRequest.mockRejectedValue(new Error("SSH connection failed: Connection refused."));
  await expect(deleteMachineProject(PATH)).rejects.toThrow("tower does not answer, so nothing was deleted");
});

it("lets go of a project whose machine was taken out of the app", async () => {
  app.knows = false;
  await deleteMachineProject(PATH);
  expect(remoteRequest).not.toHaveBeenCalled();
});

it("passes on what the machine says when it refuses", async () => {
  const answer = remoteRequest.getMockImplementation()!;
  remoteRequest.mockImplementation(async (id: string, method: string, params: Record<string, string>) => {
    if (method === "sessions.delete" && params.sessionId === "a") throw new Error("Host rejected request: The disk is full");
    return answer(id, method, params);
  });
  await expect(deleteMachineProject(PATH)).rejects.toThrow(/^The disk is full$/);
});

it("works with a program that knows no tasks yet", async () => {
  const answer = remoteRequest.getMockImplementation()!;
  remoteRequest.mockImplementation(async (id: string, method: string, params: Record<string, string>) => {
    if (method.startsWith("tasks.")) throw new Error("Unsupported host method: tasks.list");
    return answer(id, method, params);
  });
  await deleteMachineProject(PATH);
  expect(did).toEqual(["chat a", "cancel b", "chat b", "chat c"]);
});
