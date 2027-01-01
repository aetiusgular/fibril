// @vitest-environment happy-dom
// Third review: tasks on a machine in the page "Examples and events". The machine here refuses as host/tasks.ts does. A failing test under "fault" is a fault.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostTask } from "../../connections/model/protocol";
import type { Automation } from "../model/automations";

const local = vi.hoisted(() => ({
  tasks: [] as unknown[], save: vi.fn(), remove: vi.fn(async () => undefined), enable: vi.fn(async () => undefined), run: vi.fn(async () => ({ id: "run" })),
}));
vi.mock("../model/automations", async (original) => ({
  ...(await original<typeof import("../model/automations")>()),
  peekAutomations: () => local.tasks, listAutomations: async () => local.tasks, listAutomationRuns: async () => [], subscribeAutomations: () => () => undefined,
  saveAutomation: local.save, deleteAutomation: local.remove, setAutomationEnabled: local.enable, createManualAutomationRun: local.run,
}));
type Kept = HostTask & { cwd: string };
const rig = vi.hoisted(() => ({ tasks: [] as unknown[], ask: vi.fn(), known: true, before: undefined as undefined | ((method: string) => void | Promise<void>) }));
vi.mock("../../connections/model/connections", async (original) => {
  const machine = { id: "m", environmentId: "rig", name: "Big rig" };
  return {
    ...(await original<typeof import("../../connections/model/connections")>()),
    knownRemoteMachines: () => (rig.known ? [machine] : []), knownRemoteMachine: () => (rig.known ? machine : undefined), remoteMachineFor: async () => machine, remoteRequest: rig.ask,
  };
});
vi.mock("../../connections/model/machineModels", () => {
  const all = [{ id: "pi:opus", harness: "pi", name: "Opus there", nativeId: "opus", settings: [] }, { id: "pi:qwen", harness: "pi", name: "Qwen there", nativeId: "qwen", settings: [] }];
  const source = { id: "remote:rig", machine: "Big rig", modelsFor: (id: string) => (id === "pi" ? all : []), resolve: (_: string, id: string) => all.find((one) => one.id === id) ?? all[0], find: (id: string) => all.find((one) => one.id === id), available: () => true, probed: () => true, refresh: () => undefined };
  return { useMachineModels: (machine: unknown) => (machine ? { source, harnesses: ["pi"] } : { harnesses: [] }) };
});
vi.mock("../../session-preamble/model/sessionPreamble", () => ({ machinePreamble: async () => undefined }));
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke: async () => [] }));
const { AutomationsView } = await import("./AutomationsView");
const { newAutomationDraft } = await import("../model/automations");
const { refreshMachineTasks } = await import("../../connections/model/machineTasks");
const { rememberRemoteProjects } = await import("../../connections/model/remoteProjects");

const FOLDER = "/home/ada/kit";
const PATH = `remote://rig${FOLDER}`;
const trigger = (time: string, more = {}) => ({ id: time, kind: "time" as const, event: "", scheduleKind: "daily" as const, time, minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "", ...more });
const task: Kept = {
  id: "d", projectId: "p-kit", cwd: FOLDER, name: "Read the log", prompt: "Read the log", line: "every day at 5:40, read the log",
  harness: "pi", model: "pi:opus", modelSettings: { thinking: "low" }, runtimeMode: "supervised", ownWorktree: true, trigger: trigger("05:40"), timeZone: "Pacific/Chatham",
  enabled: false, nextRunAt: 5, createdAt: 1, updatedAt: 2,
};
const mine = { ...newAutomationDraft("/code/kit", "codex", "model"), id: "here", name: "Local review", prompt: "Look", nextRunAt: 0, createdAt: 1, updatedAt: 1 } as Automation;

let box: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", () => true);
  localStorage.clear();
  for (const spy of [local.remove, local.enable, local.run]) spy.mockClear();
  local.save.mockReset().mockImplementation(async (draft: { id?: string }) => ({ ...draft, id: draft.id ?? "new" }));
  local.tasks = [mine];
  Object.assign(rig, { tasks: [task], known: true, before: undefined });
  rig.ask.mockReset().mockImplementation(async (_machine: string, method: string, input: Record<string, unknown>) => {
    await rig.before?.(method);
    if (method === "tasks.list") return { tasks: rig.tasks, runs: [] };
    if (method === "environment.describe") return { capabilities: ["tasks.chat", "tasks.times", "tasks.agent"] };
    if (method === "tasks.delete") { rig.tasks = (rig.tasks as Kept[]).filter(({ id }) => id !== input.id); return { deleted: true }; }
    if (method !== "tasks.save") return input;
    const old = (rig.tasks as Kept[]).find(({ id }) => id === input.id);
    if (!old) throw new Error("Host rejected request: This task is not on the machine any more");
    if (input.madeFrom !== undefined && input.madeFrom !== old.updatedAt) throw new Error("Host rejected request: This task was changed meanwhile. Nothing was saved. Open it again.");
    const { madeFrom: _from, triggers, ...rest } = input;
    const next = { ...old, ...rest, triggers, updatedAt: old.updatedAt + 1 };
    rig.tasks = (rig.tasks as Kept[]).map((one) => (one === old ? next : one));
    return next;
  });
  rememberRemoteProjects("rig", [{ id: "p-kit", cwd: FOLDER, repo: true }] as never);
  await refreshMachineTasks();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root.render(createElement(AutomationsView, {
    cwd: "/code/kit", recents: ["/code/kit", PATH].map((path) => ({ path, openedAt: 1 })), onClose: vi.fn(), onLaunch: vi.fn(), onOpenSession: vi.fn(),
  })));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  for (const spy of [local.save, local.remove, local.enable, local.run]) expect(JSON.stringify(spy.mock.calls)).not.toContain("rig:");
  vi.unstubAllGlobals();
});

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const labelled = (start: string) => all("[aria-label]").find((one) => one.getAttribute("aria-label")!.startsWith(start));
const button = (text: string) => all("button").find((one) => one.textContent?.trim() === text) as HTMLButtonElement | undefined;
const press = (element?: HTMLElement) => { expect(element).toBeTruthy(); return act(async () => element!.click()); };
const open = (name = "Read the log") => press(labelled(`Open ${name}`));
const type = (label: string, text: string) => act(async () => {
  const field = labelled(label) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const saved = () => rig.ask.mock.calls.filter(([, name]) => name === "tasks.save").map(([, , input]) => input);
const value = (label: string) => (labelled(label) as HTMLInputElement | undefined)?.value;
const alerts = () => all("main [role=alert]").map((one) => one.textContent);
/** Holds the machine's next answer to this back. */
const slow = (what: string) => {
  let answer = () => {};
  rig.before = (method) => (method === what ? new Promise<void>((next) => { answer = next; }) : undefined);
  return () => act(async () => { rig.before = undefined; answer(); await new Promise((next) => setTimeout(next, 20)); });
};

describe("fault: refused by mistake", () => {
  it("saves what was typed on when the first save ended in a space", async () => {
    await open();
    const answer = slow("tasks.save");
    await type("Automation name", "Log ");
    await submit();
    await type("Automation name", "Log of the night");
    await answer();
    expect((rig.tasks[0] as Kept).name).toBe("Log");
    await submit();
    expect(alerts()).toEqual([]);
    expect((rig.tasks[0] as Kept).name).toBe("Log of the night");
  });
});

describe("fault: typed on while a save is on its way", () => {
  it("keeps the words in a task of this computer", async () => {
    let answer = () => {};
    local.save.mockImplementation((draft: object) => new Promise((next) => { answer = () => next({ ...mine, ...draft }); }));
    await open("Local review");
    await type("Instructions", "Look twice");
    await submit();
    await type("Instructions", "Look twice, then tell me");
    await act(async () => answer());
    expect(value("Instructions")).toBe("Look twice, then tell me");
  });
});

describe("held", () => {
  it("three saves in a row with words typed on in between: one task, the last words, the rest as it was", async () => {
    await open();
    for (const text of ["Read a", "Read a b", "Read the log"]) {
      const answer = slow("tasks.save");
      await type("Instructions", text);
      await submit();
      await type("Instructions", `${text} and`);
      await answer();
      expect(value("Instructions")).toBe(`${text} and`);
    }
    await submit();
    expect(alerts()).toEqual([]);
    expect(rig.tasks).toEqual([expect.objectContaining({ id: "d", projectId: "p-kit", prompt: "Read the log and", trigger: task.trigger, timeZone: "Pacific/Chatham", enabled: false, ownWorktree: true, model: "pi:opus", modelSettings: { thinking: "low" } })]);
    expect(saved().every(({ id }) => id === "d")).toBe(true);
    expect(local.save).not.toHaveBeenCalled();
  });

  it("another thing that was changed elsewhere stays, the same thing is refused and what was typed stays", async () => {
    await open();
    await type("Automation name", "Mine");
    rig.tasks = [{ ...task, prompt: "Theirs", updatedAt: 3 }];
    await submit();
    expect(rig.tasks[0]).toMatchObject({ name: "Mine", prompt: "Theirs" });
    await type("Automation name", "Mine again");
    rig.tasks = [{ ...(rig.tasks[0] as Kept), name: "Theirs", updatedAt: 9 }];
    await submit();
    expect(alerts()).toEqual([expect.stringContaining("changed on another computer")]);
    expect(value("Automation name")).toBe("Mine again");
    expect((rig.tasks[0] as Kept).name).toBe("Theirs");
  });
});
