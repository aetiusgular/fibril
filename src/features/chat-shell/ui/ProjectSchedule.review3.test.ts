// @vitest-environment happy-dom
// Third review: changing a machine's task in its line, and why a message waits. The machine here refuses as host/tasks.ts does. A failing test under "fault" is a fault.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../sessions/model/session";
import type { HostTask } from "../../connections/model/protocol";
import type { ShellProject } from "./ChatSidebar";

const local = vi.hoisted(() => ({ save: vi.fn(async (draft: unknown) => draft) }));
vi.mock("../../automations/model/automations", async (original) => ({
  ...(await original<typeof import("../../automations/model/automations")>()),
  peekAutomations: () => [], listAutomations: async () => [], listAutomationRuns: async () => [], subscribeAutomations: () => () => undefined,
  saveAutomation: local.save,
}));
type Kept = HostTask & { cwd: string };
const rig = vi.hoisted(() => ({ tasks: [] as unknown[], ask: vi.fn(), before: undefined as undefined | ((method: string) => void | Promise<void>), preamble: false }));
vi.mock("../../connections/model/connections", async (original) => {
  const machine = { id: "m", environmentId: "rig", name: "rig" };
  return {
    ...(await original<typeof import("../../connections/model/connections")>()),
    knownRemoteMachines: () => [machine], knownRemoteMachine: () => machine, remoteMachineFor: async () => machine, remoteRequest: rig.ask,
  };
});
vi.mock("../../connections/model/machineModels", () => {
  const all = [{ id: "pi:opus", harness: "pi", name: "Opus there", nativeId: "opus", settings: [] }, { id: "pi:qwen", harness: "pi", name: "Qwen there", nativeId: "qwen", settings: [] }];
  const source = { id: "remote:rig", machine: "rig", modelsFor: (id: string) => (id === "pi" ? all : []), resolve: () => all[0], find: (id: string) => all.find((one) => one.id === id), available: () => true, probed: () => true, refresh: () => undefined };
  return { useMachineModels: (machine: unknown) => (machine ? { source, harnesses: ["pi"] } : { harnesses: [] }) };
});
vi.mock("../../session-preamble/model/sessionPreamble", async (original) => {
  const real = await original<typeof import("../../session-preamble/model/sessionPreamble")>();
  return { ...real, machinePreamble: async (...given: Parameters<typeof real.machinePreamble>) => (rig.preamble ? real.machinePreamble(...given) : undefined) };
});
const disk = vi.hoisted(() => ({ broken: false }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: async (name: string) => {
    if (name !== "project_context_read") return [];
    if (disk.broken) throw new Error("Permission denied");
    return { text: "Always answer in German.", revision: "1" };
  },
}));
const { ProjectSchedule } = await import("./ProjectSchedule");
const { refreshMachineTasks } = await import("../../connections/model/machineTasks");
const { rememberRemoteProjects } = await import("../../connections/model/remoteProjects");
const { saveBots } = await import("../../bots/model/bots");
const { planWaits } = await import("../../sessions/model/automaticMessage");
const { WaitingBubbles } = await import("../../sessions/ui/WaitingBubbles");

const FOLDER = "/home/ada/kit";
const PATH = `remote://rig${FOLDER}`;
const trigger = (time: string, more = {}) => ({ id: time, kind: "time" as const, event: "", scheduleKind: "daily" as const, time, minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "", ...more });
const task: Kept = {
  id: "d", projectId: "p-kit", cwd: FOLDER, name: "Read the log", prompt: "Read the log", line: "every day at 5:40, read the log",
  harness: "pi", model: "pi:opus", modelSettings: {}, runtimeMode: "supervised", ownWorktree: false, sessionId: "chat", ifBusy: "skip",
  byItself: { limit: true, restart: true, later: true }, trigger: trigger("05:40"), timeZone: "Pacific/Chatham",
  enabled: true, nextRunAt: 5, createdAt: 1, updatedAt: 2,
};
/** Another task there. */
const mail: Kept = { ...task, id: "e", name: "Look at the mail", prompt: "Look at the mail", line: "every day at 7:00, look at the mail", trigger: trigger("07:00") };
const there: ShellProject = { path: PATH, key: PATH, name: "kit", color: "#06e", repo: true, machine: "rig" };

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  saveBots([]);
  local.save.mockClear();
  Object.assign(rig, { before: undefined, preamble: false });
  disk.broken = false;
  rig.ask.mockReset().mockImplementation(async (_machine: string, method: string, input: Record<string, unknown>) => {
    await rig.before?.(method);
    // As host/server.ts: the instructions stay there.
    if (method === "tasks.list") return { tasks: (rig.tasks as (Kept & { preamble?: unknown })[]).map(({ preamble: _told, ...one }) => one), runs: [] };
    if (method === "environment.describe") return { capabilities: ["tasks.chat", "tasks.times", "tasks.agent"] };
    if (method !== "tasks.save") return input;
    const old = (rig.tasks as Kept[]).find(({ id }) => id === input.id)!;
    if (input.madeFrom !== undefined && input.madeFrom !== old.updatedAt) throw new Error("Host rejected request: This task was changed meanwhile. Nothing was saved. Open it again.");
    const { madeFrom: _from, triggers, ...rest } = input;
    const next = { ...old, ...rest, triggers, updatedAt: old.updatedAt + 1 };
    rig.tasks = (rig.tasks as Kept[]).map((one) => (one === old ? next : one));
    return next;
  });
  rememberRemoteProjects("rig", [{ id: "p-kit", cwd: FOLDER, repo: true }] as never);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

const start = async (...tasks: object[]) => {
  rig.tasks = tasks;
  await refreshMachineTasks();
  await act(async () => root.render(createElement(ProjectSchedule, {
    projects: [there], projectOf: (cwd: string) => (cwd === PATH ? there : null),
    sayOf: () => "", needsYou: () => false, onLaunch: () => undefined, onOpenChat: () => undefined, onEdit: () => undefined, onAddProject: () => undefined,
  })));
};
const open = (id = "d") => act(async () => box.querySelector<HTMLElement>(`[data-scheduled-task="rig:${id}"] button`)!.click());
const field = () => box.querySelector<HTMLInputElement>('input[aria-label="Schedule a task"]')!;
const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
const send = () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
const submit = () => act(async () => send());
const settle = () => act(async () => { await new Promise((next) => setTimeout(next, 30)); });
const alert = () => box.querySelector("[role=alert]")?.textContent ?? "";
const saved = () => rig.ask.mock.calls.filter(([, method]) => method === "tasks.save").map(([, , input]) => input);

/** Holds the machine's next answer to this back. */
const slow = (what: string) => {
  const answers: Array<() => void> = [];
  rig.before = (method) => (method === what ? new Promise<void>((next) => void answers.push(next)) : undefined);
  return async () => { await act(async () => { rig.before = undefined; for (const answer of answers) answer(); }); await settle(); };
};
/** It is saved, or still in the field, or the page says that it is not saved. */
const notLost = (words: string) => rig.tasks.some((one) => (one as Kept).line === words) || field().value === words || alert() !== "";

describe("fault: typed while the first save is on its way", () => {
  it("does not lose a second change that was saved right after the first, without a word", async () => {
    await start(task);
    await open();
    const answer = slow("tasks.save");
    await type("every day at 6:10, read the log");
    await submit();
    await type("every day at 7:20, read the log");
    await submit();
    await answer();
    expect((rig.tasks[0] as Kept).trigger.time).toMatch(/06:10|07:20/);
    expect(notLost("every day at 7:20, read the log")).toBe(true);
  });

  it("does not clear words that were typed on after Save", async () => {
    await start(task);
    await open();
    const answer = slow("tasks.save");
    await type("every day at 6:10, read the log");
    await submit();
    await type("every day at 6:10, read the log and tell me what broke");
    await answer();
    expect(notLost("every day at 6:10, read the log and tell me what broke")).toBe(true);
  });
});

describe("held", () => {
  it("Save pressed twice, and a second task opened meanwhile: each change goes to its own task", async () => {
    await start(task, mail);
    await open("d");
    await type("every day at 6:10, read the log");
    const answer = slow("tasks.save");
    act(() => { send(); send(); });
    await open("e");
    await type("every day at 7:30, look at the mail");
    await answer();
    expect(alert()).toBe("");
    expect(field().value).toBe("every day at 7:30, look at the mail");
    await submit();
    expect((rig.tasks as Kept[]).map(({ id, trigger: { time } }) => [id, time])).toEqual([["d", "06:10"], ["e", "07:30"]]);
    expect(local.save).not.toHaveBeenCalled();
  });

  it("the bubble says why: a plan, a turn that stopped or failed, or nothing special", () => {
    const nothing = () => {};
    const blocks: Block[] = [
      { id: "1", role: "user", text: "Plan it", intent: "plan" }, { id: "2", role: "plan", text: "1. Build", plan: { status: "ready" } },
      { id: "3", role: "user", text: "Look", unasked: true }, { id: "4", role: "assistant", text: "Green." }, { id: "5", role: "user", text: "/compact" },
    ];
    const says = (shown: Block[], status: "active" | "paused") => {
      act(() => root.render(createElement(WaitingBubbles, {
        messages: [{ id: "n", text: "News", attachments: [], automatic: true }], status, planWaits: planWaits({ blocks: shown }),
        onDelete: nothing, onEdit: nothing, onEditingChange: nothing, onSendNow: nothing, onResume: nothing, onLeave: nothing,
      })));
      return box.textContent;
    };
    expect(says(blocks, "active")).toContain("Waits until you decide on the plan");
    expect(says(blocks, "paused")).toContain("the last turn was stopped or failed");
    expect(says([...blocks, { id: "6", role: "user", text: "Do it" }], "active")).not.toContain("plan");
  });
});
