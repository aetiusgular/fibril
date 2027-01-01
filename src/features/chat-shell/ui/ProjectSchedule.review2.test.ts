// @vitest-environment happy-dom
// Second review: changing a machine's task in its line. The machine here refuses as host/tasks.ts does. A failing test under "fault" is a fault.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const { changeMachineTask, moveMachineTasks, refreshMachineTasks } = await import("../../connections/model/machineTasks");
const { rememberRemoteProjects } = await import("../../connections/model/remoteProjects");
const { saveBots } = await import("../../bots/model/bots");
const { triggersLabel, readSchedule } = await import("../model/scheduleText");

const FOLDER = "/home/ada/kit";
const PATH = `remote://rig${FOLDER}`;
const trigger = (time: string, more = {}) => ({ id: time, kind: "time" as const, event: "", scheduleKind: "daily" as const, time, minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "", ...more });
const task: Kept = {
  id: "d", projectId: "p-kit", cwd: FOLDER, name: "Read the log", prompt: "Read the log", line: "every day at 5:40, read the log",
  harness: "pi", model: "pi:opus", modelSettings: {}, runtimeMode: "supervised", ownWorktree: false, sessionId: "chat", ifBusy: "skip",
  byItself: { limit: true, restart: true, later: true }, trigger: trigger("05:40"), timeZone: "Pacific/Chatham",
  enabled: true, nextRunAt: 5, createdAt: 1, updatedAt: 2,
};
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

describe("fault: refused by mistake", () => {
  it("saves the first task when a second one was opened before its machine answered", async () => {
    await start(task, mail);
    await open("d");
    await type("every day at 6:10, read the log");
    let answer = () => {};
    rig.before = (method) => (method === "tasks.list" ? new Promise<void>((next) => { answer = next; }) : undefined);
    await submit();
    await open("e");
    rig.before = undefined;
    await act(async () => answer());
    await settle();
    expect(alert()).toBe("");
    expect(saved()).toEqual([expect.objectContaining({ id: "d", trigger: expect.objectContaining({ time: "06:10" }) })]);
  });

  it("does not say that nothing was saved when Save was pressed twice and it was", async () => {
    await start(task);
    await open();
    await type("every day at 6:10, read the log");
    act(() => { send(); send(); });
    await settle();
    expect((rig.tasks[0] as Kept).trigger.time).toBe("06:10");
    expect(alert()).toBe("");
  });
});

describe("fault: what nobody changed", () => {
  it("keeps the clock of a bot's tasks when the bot begins a new chat", async () => {
    await start(task);
    await moveMachineTasks(PATH, "chat-new");
    expect(saved()[0]).toMatchObject({ sessionId: "chat-new", timeZone: "Pacific/Chatham" });
  });

  it("keeps the project's instructions when this computer can't read them now", async () => {
    rig.preamble = true;
    await start(task);
    await changeMachineTask("rig:d", () => ({ name: "Before" }));
    expect(JSON.stringify(saved()[0].preamble)).toContain("Always answer in German.");
    disk.broken = true;
    // Either is right: they are sent, or nothing is saved.
    await changeMachineTask("rig:d", () => ({ name: "After" })).catch(() => undefined);
    for (const one of saved()) expect(String(JSON.stringify(one.preamble)), one.name).toContain("Always answer in German.");
  });

  it("keeps the lines of the words when only a time with no words is replaced", async () => {
    const prompt = "Read the log.\n\n- errors\n- warnings";
    // As the other page saves "Hourly", with no line: it opens in the form.
    await start({ ...task, prompt, line: "", trigger: trigger("09:00", { scheduleKind: "hourly", minute: 15 }) });
    await open();
    const often = document.querySelector<HTMLSelectElement>('[data-task-dialog] select[aria-label="How often"]')!;
    expect(often.value).toBe("hourly");
    await act(async () => { often.value = "daily"; often.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => void document.querySelector("[data-task-dialog] form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(saved()[0]).toMatchObject({ trigger: { scheduleKind: "daily" }, prompt });
  });
});

describe("fault: a day that is not the one that is kept", () => {
  it("does not promise tomorrow for a task that stays today", async () => {
    const at = Date.now() + 3_600_000;
    const line = "tomorrow at 9:00, read the log";
    await start({ ...task, line, trigger: trigger("09:00", { scheduleKind: "once", at }) });
    await open();
    const promised = box.querySelector("[role=status]")!.textContent!.includes(triggersLabel(readSchedule(line)!.triggers));
    await submit();
    expect(promised && saved()[0].trigger.at === at).toBe(false);
  });
});

describe("held", () => {
  it("refuses, with the reason, when the words, the time or the line were changed elsewhere", async () => {
    for (const other of [{ prompt: "Read both" }, { trigger: trigger("09:00") }, { name: "Else" }, { line: "every day at 5:40, read both" }]) {
      await start(task);
      await open();
      rig.tasks = [{ ...task, ...other, updatedAt: 3 }];
      await type("every day at 6:10, read the log");
      await submit();
      expect(alert()).toMatch(/changed on another computer/);
      act(() => root.unmount());
      root = createRoot(box);
    }
    expect(saved()).toEqual([]);
  });

  it("takes a second change right after the first, and one after a pause elsewhere", async () => {
    await start(task);
    for (const time of ["6:10", "6:20"]) {
      await open();
      await type(`every day at ${time}, read the log`);
      await submit();
      expect(alert()).toBe("");
    }
    await open();
    rig.tasks = [{ ...(rig.tasks[0] as Kept), enabled: false, updatedAt: 9 }];
    await type("every day at 6:30, read the log");
    await submit();
    expect(alert()).toBe("");
    expect(rig.tasks[0]).toMatchObject({ enabled: false, trigger: { time: "06:30" }, byItself: { limit: true, restart: true, later: true }, sessionId: "chat", ifBusy: "skip" });
  });

  it("other words leave the times on their clock", async () => {
    await start(task);
    await open();
    await type("every day at 5:40, read both logs");
    await submit();
    expect(saved()[0]).toMatchObject({ timeZone: "Pacific/Chatham", prompt: "Read both logs", trigger: task.trigger });
  });
});
