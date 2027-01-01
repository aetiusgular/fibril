// @vitest-environment happy-dom
// Second review: tasks on a machine in the page "Examples and events". The machine here refuses as host/tasks.ts does. A failing test under "fault" is a fault.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostTask } from "../../connections/model/protocol";
import type { Automation, AutomationTrigger } from "../model/automations";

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
const { createAutomationTrigger, newAutomationDraft } = await import("../model/automations");
const { refreshMachineTasks } = await import("../../connections/model/machineTasks");
const { rememberRemoteProjects } = await import("../../connections/model/remoteProjects");
const { readSchedule } = await import("../../chat-shell/model/scheduleText");
const { lineFor, machineChange } = await import("./machineTaskForm");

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

describe("fault: something else happens while the machine is slow", () => {
  it("saves what was typed back to the first words while the save was on its way", async () => {
    await open();
    await type("Instructions", "Read both logs");
    const answer = slow("tasks.save");
    await submit();
    await type("Instructions", "Read the log");
    await answer();
    expect((rig.tasks[0] as Kept).prompt).toBe("Read both logs");
    await submit();
    expect((rig.tasks[0] as Kept).prompt).toBe("Read the log");
  });

  it("keeps what was typed in another task when a delete ends", async () => {
    await open();
    const answer = slow("tasks.delete");
    await press(labelled("Automation actions"));
    await press(button("Delete automation"));
    await open("Local review");
    await type("Automation name", "typed");
    await answer();
    expect(value("Automation name")).toBe("typed");
  });

  it("keeps what was typed in a machine's task when a save on this computer ends", async () => {
    let answer = () => {};
    local.save.mockImplementation(() => new Promise((next) => { answer = () => next(mine); }));
    await open("Local review");
    await type("Automation name", "Other");
    await submit();
    await open();
    await type("Automation name", "typed");
    await act(async () => answer());
    expect(value("Automation name")).toBe("typed");
  });

  it("does not show one task's refusal over another task without its name", async () => {
    await open();
    await type("Automation name", "typed");
    const answer = slow("tasks.save");
    await submit();
    await open("Local review");
    rig.tasks = [{ ...task, updatedAt: 3 }];
    await answer();
    expect(value("Automation name")).toBe("Local review");
    for (const text of alerts()) expect(text).toMatch(/Read the log|typed/);
  });
});

describe("fault: two edits at once", () => {
  // Either is right: the other's change is kept, or nothing is saved.
  it("does not wipe the instructions that another computer wrote meanwhile", async () => {
    await open();
    await type("Instructions", "Read the log twice");
    rig.tasks = [{ ...task, prompt: "Read the log. Never delete it.", updatedAt: 3 }];
    await submit();
    expect((rig.tasks[0] as Kept).prompt).toContain("Never delete it.");
  });

  it("does not put the old model back when only a setting of the model was changed", async () => {
    const was = { ...newAutomationDraft(PATH, "pi", "pi:opus"), modelSettings: { thinking: "low" } };
    const change = machineChange(was, { ...was, modelSettings: { thinking: "high" } })!;
    let model: string | undefined = "pi:qwen";
    try { model = change({ ...task, model: "pi:qwen", modelSettings: {} }).model ?? model; } catch { /* refused */ }
    expect(model).toBe("pi:qwen");
  });
});

describe("fault: a machine that was removed here", () => {
  it("does not say that the task was deleted there", async () => {
    await open();
    await type("Automation name", "typed");
    rig.known = false;
    await act(async () => refreshMachineTasks());
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).not.toMatch(/deleted/);
  });
});

describe("held", () => {
  it("a save that ends leaves another machine task, and what was typed further, alone", async () => {
    rig.tasks = [task, { ...task, id: "e", name: "Mail" }];
    await act(async () => refreshMachineTasks());
    await open();
    await type("Automation name", "First");
    let answer = slow("tasks.save");
    await submit();
    await type("Automation name", "First and more");
    await answer();
    expect(value("Automation name")).toBe("First and more");
    answer = slow("tasks.save");
    await submit();
    await open("Mail");
    await type("Automation name", "typed");
    await answer();
    expect(value("Automation name")).toBe("typed");
    expect((rig.tasks as Kept[]).map(({ name }) => name)).toEqual(["First and more", "Mail"]);
    expect(local.save).not.toHaveBeenCalled();
  });

  it.each(["tasks.list", "tasks.save"])("the machine goes away at %s: nothing is lost and it can be saved later", async (when) => {
    await open();
    await type("Instructions", "Read it all");
    let down = false;
    rig.before = (method) => { down ||= method === when; if (down) throw new Error("Machine is unreachable."); };
    await submit();
    expect(alerts()).toEqual([expect.stringMatching(/Big rig does not answer/)]);
    expect(value("Instructions")).toBe("Read it all");
    rig.before = undefined;
    await act(async () => refreshMachineTasks());
    await submit();
    expect(alerts()).toEqual([]);
    expect(rig.tasks[0]).toMatchObject({ prompt: "Read it all", enabled: false, timeZone: "Pacific/Chatham", ownWorktree: true, modelSettings: { thinking: "low" }, runtimeMode: "supervised" });
  });

  it("deleted between looking and saving: says so and keeps what was typed", async () => {
    await open();
    await type("Automation name", "typed");
    rig.before = (method) => { if (method === "environment.describe" || method === "tasks.save") rig.tasks = []; };
    await submit();
    expect(alerts()).toEqual([expect.stringMatching(/deleted/)]);
    expect(value("Automation name")).toBe("typed");
    expect(rig.tasks).toEqual([]);
  });

  it("only a new name: line, times and their clock go back as they were", async () => {
    await open();
    await type("Automation name", "Log");
    await submit();
    expect(saved()).toEqual([expect.objectContaining({ name: "Log", line: task.line, trigger: task.trigger, timeZone: "Pacific/Chatham", madeFrom: 2, enabled: false })]);
  });

  it("a line, when there is one, reads as the same times and words (2000 tries)", () => {
    let state = 7;
    const pick = (most: number) => (state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) % 65_521 % most;
    const words = ["Read the log", "at 9:00 look", "and friday too", "to do, every monday at 8:00 scan", "10 tests, then stop", "daily report", "- list\n- more", "Montag um 9 Uhr", "until it is green", "9, 10 and 11"];
    const key = (one: AutomationTrigger) => (one.scheduleKind === "interval" ? `i${one.intervalMinutes}` : `${one.scheduleKind} ${one.scheduleKind === "weekly" ? one.dayOfWeek : ""} ${one.time}`);
    const keys = (some: AutomationTrigger[]) => [...new Set(some.map(key))].sort();
    let said = 0;
    for (let i = 0; i < 2_000; i++) {
      const triggers = Array.from({ length: 1 + pick(5) }, () => {
        const kind = ["daily", "weekdays", "weekly", "weekly", "interval", "hourly", "once"][pick(20) || 6 - pick(3)] ?? "weekly";
        return createAutomationTrigger("time", kind, { time: `${String(pick(24)).padStart(2, "0")}:${String(pick(60)).padStart(2, "0")}`, dayOfWeek: pick(7), minute: pick(60), intervalMinutes: 5 + pick(3_000) });
      });
      const prompt = words[pick(words.length)];
      const line = lineFor(triggers, prompt);
      if (!line) continue;
      said++;
      const read = readSchedule(line)!;
      expect(keys(read.triggers), line).toEqual(keys(triggers));
      expect(read.prompt.toLowerCase(), line).toBe(prompt.replace(/\s+/g, " ").toLowerCase());
    }
    expect(said).toBeGreaterThan(300);
  });
});
