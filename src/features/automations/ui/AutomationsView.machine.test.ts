// @vitest-environment happy-dom
// Tasks that another machine keeps, on the page with the form, down to what that machine is told.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HostTask, HostTaskRun } from "../../connections/model/protocol";
import type { Automation } from "../model/automations";

const local = vi.hoisted(() => ({
  tasks: [] as unknown[], runsOf: vi.fn(async (_id: string) => [] as unknown[]),
  save: vi.fn(async (draft: { id?: string }) => ({ ...draft, id: draft.id ?? "new" })), remove: vi.fn(async () => undefined),
  enable: vi.fn(async () => undefined), run: vi.fn(async () => ({ id: "run" })), cancel: vi.fn(async () => true),
}));
vi.mock("../model/automations", async (original) => ({
  ...(await original<typeof import("../model/automations")>()),
  peekAutomations: () => local.tasks, listAutomations: async () => local.tasks, listAutomationRuns: local.runsOf, subscribeAutomations: () => () => undefined,
  saveAutomation: local.save, deleteAutomation: local.remove, setAutomationEnabled: local.enable, createManualAutomationRun: local.run, cancelAutomationRun: local.cancel,
}));
const rig = vi.hoisted(() => ({ tasks: [] as unknown[], runs: [] as unknown[], ask: vi.fn(), trouble: "", can: ["tasks.chat", "tasks.times", "tasks.agent"] }));
vi.mock("../../connections/model/connections", async (original) => {
  const machine = { id: "m", environmentId: "rig", name: "Big rig" };
  return {
    ...(await original<typeof import("../../connections/model/connections")>()),
    knownRemoteMachines: () => [machine], knownRemoteMachine: () => machine, remoteMachineFor: async () => machine, remoteRequest: rig.ask,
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
const { readSchedule } = await import("../../chat-shell/model/scheduleText");

const FOLDER = "/home/ada/Fibril/Bots/driver";
const PATH = `remote://rig${FOLDER}`;
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const trigger = (time: string, more = {}) => ({ id: time, kind: "time" as const, event: "", scheduleKind: "daily" as const, time, minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "", ...more });
/** Paused, in its one lasting chat, never a second lead. */
const driver: HostTask & { cwd: string } = {
  id: "d", projectId: "p-driver", cwd: FOLDER, name: "derm driver", prompt: "Read DRIVER.md", line: "every day at 5:40 and 11:40, read DRIVER.md",
  harness: "pi", model: "pi:opus", modelSettings: { thinking: "high" }, runtimeMode: "auto-accept-edits", ownWorktree: false, sessionId: "chat-lead", ifBusy: "skip",
  byItself: { limit: true, restart: true, later: true }, trigger: trigger("05:40"), triggers: [trigger("05:40"), trigger("11:40")], timeZone: zone,
  enabled: false, nextRunAt: 5, createdAt: 1, updatedAt: 2,
};
const run = (more: Partial<HostTaskRun> = {}): HostTaskRun => ({ id: "r", taskId: "d", trigger: "scheduled", scheduledFor: 40, createdAt: 40, startedAt: 41, completedAt: 44, status: "failed", error: "It fell over.", sessionId: "chat-1", ...more });
const mine = { ...newAutomationDraft("/code/kit", "codex", "model"), id: "here", name: "Local review", prompt: "Look", nextRunAt: 0, createdAt: 1, updatedAt: 1 } as Automation;

let box: HTMLDivElement;
let root: Root;
const opened = vi.fn();
const launched = vi.fn();
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", () => true);
  localStorage.clear();
  for (const spy of [local.save, local.remove, local.enable, local.run, local.cancel, local.runsOf, opened, launched]) spy.mockClear();
  local.tasks = [mine];
  Object.assign(rig, { tasks: [driver], runs: [run()], trouble: "", can: ["tasks.chat", "tasks.times", "tasks.agent"] });
  rig.ask.mockReset().mockImplementation(async (_machine: string, method: string, input: Record<string, unknown>) => {
    if (rig.trouble) throw new Error(rig.trouble);
    if (method === "tasks.list") return { tasks: rig.tasks, runs: rig.runs };
    if (method === "environment.describe") return { capabilities: rig.can };
    return input;
  });
  rememberRemoteProjects("rig", [{ id: "p-driver", cwd: FOLDER, repo: true }] as never);
  await refreshMachineTasks();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  // Nothing of a machine's task may get to where this computer keeps its own.
  for (const spy of [local.save, local.remove, local.enable, local.run, local.cancel, local.runsOf]) expect(JSON.stringify(spy.mock.calls)).not.toContain("rig:");
  vi.unstubAllGlobals();
});

const draw = (projects: string[] = ["/code/kit", PATH], scopeProject?: string) => act(async () => root.render(createElement(AutomationsView, {
  cwd: "/code/kit", scopeProject, recents: projects.map((path) => ({ path, openedAt: 1 })), onClose: vi.fn(), onLaunch: launched, onOpenSession: opened,
})));
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const labelled = (start: string) => all("[aria-label]").find((one) => one.getAttribute("aria-label")!.startsWith(start));
const button = (text: string) => all("button").find((one) => one.textContent?.trim() === text) as HTMLButtonElement | undefined;
const press = (element?: HTMLElement) => { expect(element).toBeTruthy(); return act(async () => element!.click()); };
const open = (name = "derm driver") => press(labelled(`Open ${name}`));
const type = (label: string, text: string) => act(async () => {
  const field = labelled(label) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const pick = async (label: string, option: string) => {
  await press(labelled(label));
  await press(all("[role=option]").find((one) => one.textContent?.trim() === option));
};
const submit = () => act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const told = (method: string) => rig.ask.mock.calls.filter(([, name]) => name === method).map(([, , input]) => input);
const saved = () => told("tasks.save");
const again = () => act(async () => refreshMachineTasks());
const value = (label: string) => (labelled(label) as HTMLInputElement).value;
/** What the other page makes of the line that was kept. */
const read = (line: string) => { const found = readSchedule(line); return found && [found.triggers.map((one) => `${one.scheduleKind} ${one.time}`), found.prompt]; };

it("lists a machine's task with the others, with the machine's name, and finds it by that", async () => {
  await draw();
  expect(labelled("Open Local review")).toBeTruthy();
  expect(labelled("Open derm driver")!.textContent).toContain("on Big rig");
  expect(labelled("Open derm driver")!.textContent).toContain("opus");
  expect(labelled("Open Local review")!.textContent).not.toContain("Big rig");
  const field = box.querySelector<HTMLInputElement>("aside input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "big RIG");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(labelled("Open derm driver")).toBeTruthy();
  expect(labelled("Open Local review")).toBeUndefined();
});

it("pauses, starts and deletes it where it is", async () => {
  await draw();
  await press(labelled("Enable derm driver"));
  expect(told("tasks.enable")).toEqual([{ id: "d", enabled: true }]);
  await open();
  await press(labelled("Enable automation"));
  expect(told("tasks.enable")).toHaveLength(2);
  expect(saved()).toEqual([]);
  await press(button("Run now"));
  expect(told("tasks.run")).toEqual([{ id: "d" }]);
  expect(launched).not.toHaveBeenCalled();
  await press(labelled("Automation actions"));
  await press(button("Delete automation"));
  expect(told("tasks.delete")).toEqual([{ id: "d" }]);
});

it("shows its runs, and offers nothing for them that this computer can't do", async () => {
  rig.runs = [run(), run({ id: "r2", status: "pending", sessionId: undefined }), run({ id: "r3", taskId: "other", error: "Not mine." })];
  await again();
  await draw();
  await open();
  await press(button("Run history"));
  expect(box.textContent).toContain("It fell over.");
  expect(box.textContent).not.toContain("Not mine.");
  expect(box.querySelector("[data-automation-run-cancel]")).toBeNull();
  await press(all("button").find((one) => one.title === "Open session"));
  expect(opened).toHaveBeenCalledWith("chat-1");
});

it("opens the form with its own values, and only with what the machine can do", async () => {
  await draw();
  await open();
  expect(value("Automation name")).toBe("derm driver");
  expect(value("Instructions")).toBe("Read DRIVER.md");
  expect(labelled("Time: 05:40")).toBeTruthy();
  expect(labelled("Time: 11:40")).toBeTruthy();
  expect(box.textContent).toContain(`${FOLDER} on Big rig`);
  expect(labelled("If that chat is busy: Skip this run")).toBeTruthy();
  expect(labelled("Go on by itself")!.getAttribute("aria-checked")).toBe("true");
  for (const label of ["Working copy", "Conversation"]) expect((labelled(label) as HTMLButtonElement).disabled, label).toBe(true);
  expect(labelled("Conversation")!.getAttribute("aria-label")).toBe("Conversation: One lasting chat");
  expect(box.querySelector("[data-access-picker-trigger]")!.closest("fieldset")!.disabled).toBe(true);
  for (const label of ["Session folder", "Use my Chrome", "Missed-run grace", "Keep the Mac awake", "Switch project"]) expect(labelled(label), label).toBeUndefined();
  await press(button("Add Trigger"));
  expect(all("[role=menuitem]").map((one) => one.textContent)).toEqual(["Scheduled"]);
  await press(all("[role=menuitem]")[0]);
  // "Once" can't stand beside other times there.
  expect(button("Daily")).toBeTruthy();
  expect(button("Once")).toBeUndefined();
});

it("says so where it has no lasting chat, and asks nothing about a busy one", async () => {
  rig.tasks = [{ ...driver, sessionId: undefined, ifBusy: undefined, byItself: undefined }];
  await again();
  await draw();
  await open();
  expect(labelled("Conversation: Start fresh")).toBeTruthy();
  expect(labelled("If that chat is busy")).toBeUndefined();
  await press(labelled("Go on by itself"));
  await submit();
  expect(saved()[0]).toMatchObject({ byItself: { limit: true, restart: true } });
});

it("knows a lasting chat that has no rule for when it is busy", async () => {
  rig.tasks = [{ ...driver, ifBusy: undefined }];
  await again();
  await draw();
  await open();
  await pick("If that chat is busy", "Skip this run");
  await submit();
  expect(saved()).toEqual([expect.objectContaining({ ifBusy: "skip", sessionId: "chat-lead" })]);
});

it("saves only what was changed, with a line that fits", async () => {
  await draw();
  await open();
  await pick("Time: 05:40", "06:30");
  await submit();
  expect(saved()).toHaveLength(1);
  expect(saved()[0]).toMatchObject({
    id: "d", projectId: "p-driver", name: "derm driver", prompt: "Read DRIVER.md", harness: "pi", model: "pi:opus", modelSettings: { thinking: "high" }, runtimeMode: "auto-accept-edits",
    ownWorktree: false, sessionId: "chat-lead", ifBusy: "skip", byItself: { limit: true, restart: true, later: true }, enabled: false,
    triggers: [expect.objectContaining({ time: "06:30" }), expect.objectContaining({ time: "11:40" })],
  });
  expect(read(saved()[0].line)).toEqual([["daily 06:30", "daily 11:40"], "Read DRIVER.md"]);
  expect(button("Reset")).toBeUndefined();
});

it("keeps the line when neither times nor words changed", async () => {
  await draw();
  await open();
  await type("Automation name", "night driver");
  await submit();
  expect(saved()[0]).toMatchObject({ name: "night driver", line: driver.line, prompt: driver.prompt });
});

it("keeps what another computer changed meanwhile, also when this page has seen it", async () => {
  await draw();
  await open();
  await type("Instructions", "Read DRIVER.md twice");
  rig.tasks = [{ ...driver, name: "renamed", sessionId: "chat-new", runtimeMode: "supervised", enabled: true, trigger: trigger("08:00"), triggers: undefined, byItself: undefined, updatedAt: 3 }];
  await again();
  expect(value("Instructions")).toBe("Read DRIVER.md twice");
  await submit();
  expect(saved()).toEqual([expect.objectContaining({ name: "renamed", prompt: "Read DRIVER.md twice", sessionId: "chat-new", runtimeMode: "supervised", enabled: true, trigger: expect.objectContaining({ time: "08:00" }) })]);
  expect(saved()[0].byItself).toBeUndefined();
  expect(read(saved()[0].line)).toEqual([["daily 08:00"], "Read DRIVER.md twice"]);
});

it("saves nothing when what was typed was taken back", async () => {
  await draw();
  await open();
  await type("Automation name", "x");
  await type("Automation name", "derm driver");
  await submit();
  expect(saved()).toEqual([]);
  expect(button("Reset")).toBeUndefined();
});

it("takes another model without the settings of the one before, and switches going on off", async () => {
  await draw();
  await open();
  await press(all("button[aria-keyshortcuts]")[0]);
  await press(all("[data-model-control-index]").find((one) => one.textContent?.includes("Opus there")));
  await press(all("button").reverse().find((one) => one.textContent?.trim().startsWith("Qwen there")));
  await press(labelled("Go on by itself"));
  await submit();
  expect(saved()).toEqual([expect.objectContaining({ harness: "pi", model: "pi:qwen", modelSettings: {}, byItself: { later: true }, sessionId: "chat-lead", line: driver.line })]);
});

it.each([
  ["away", "Machine is unreachable.", /Big rig does not answer/],
  ["too old", "Host rejected request: Unsupported host method", /Big rig is from an earlier Fibril/],
])("says that a machine is %s, saves nothing and keeps what was typed", async (_, trouble, says) => {
  await draw();
  await open();
  await type("Automation name", "typed");
  rig.trouble = trouble;
  await submit();
  expect(box.querySelector("main")!.textContent).toMatch(says);
  expect(all("main [role=alert]")).toHaveLength(1);
  expect(value("Automation name")).toBe("typed");
  expect(button("Save")!.disabled).toBe(true);
  await submit();
  expect(saved()).toEqual([]);
  // Back again, it can be saved.
  rig.trouble = "";
  await again();
  expect(all("main [role=alert]")).toEqual([]);
  await submit();
  expect(saved()).toEqual([expect.objectContaining({ name: "typed" })]);
});

it("says the same from the list, without the words of the program", async () => {
  await draw();
  rig.trouble = "Host rejected request: Unsupported host method";
  await press(labelled("Enable derm driver"));
  expect(box.querySelector("main [role=alert]")!.textContent).toMatch(/earlier Fibril/);
});

it("says that its folder is no project here, and saves nothing", async () => {
  await draw(["/code/kit"]);
  await open();
  await type("Automation name", "typed");
  expect(box.querySelector("main [role=alert]")!.textContent).toMatch(/not among your projects/);
  await submit();
  expect(saved()).toEqual([]);
  expect(value("Automation name")).toBe("typed");
});

it.each([true, false])("says that it was deleted elsewhere, and saves nothing (typed: %s)", async (typed) => {
  await draw();
  await open();
  if (typed) await type("Automation name", "typed");
  rig.tasks = [];
  await again();
  expect(box.querySelector("main [role=alert]")!.textContent).toMatch(/deleted/);
  expect(value("Automation name")).toBe(typed ? "typed" : "derm driver");
  expect(button("Run now")).toBeUndefined();
  await submit();
  expect(saved()).toEqual([]);
  // This computer's own can still be opened.
  await open("Local review");
  expect(box.querySelector("main [role=alert]")).toBeNull();
});

it("saves nothing when it was deleted a moment before", async () => {
  await draw();
  await open();
  await type("Automation name", "typed");
  rig.tasks = [];
  await submit();
  expect(saved()).toEqual([]);
  expect(all("main [role=alert]").map((one) => one.textContent)).toEqual([expect.stringMatching(/deleted/)]);
  expect(value("Automation name")).toBe("typed");
});

it("needs a time, a name and words", async () => {
  await draw();
  await open();
  await press(labelled("Remove trigger"));
  await press(labelled("Remove trigger"));
  expect(button("Save")!.disabled).toBe(true);
  await submit();
  expect(saved()).toEqual([]);
  expect(box.querySelector("main [role=alert]")).not.toBeNull();
});

it("lets one that runs once stand alone, without a line", async () => {
  await draw();
  await open();
  await press(labelled("Remove trigger"));
  await press(labelled("Remove trigger"));
  await press(button("Add Trigger"));
  await press(all("[role=menuitem]")[0]);
  await press(button("Once"));
  expect(button("Add Trigger")!.disabled).toBe(true);
  await submit();
  expect(saved()).toEqual([expect.objectContaining({ id: "d", line: "", trigger: expect.objectContaining({ scheduleKind: "once", at: expect.any(Number) }) })]);
  expect(saved()[0].triggers).toBeUndefined();
});

it("refuses instructions that the machine would not take", async () => {
  await draw();
  await open();
  await type("Instructions", "x".repeat(100_001));
  await submit();
  expect(saved()).toEqual([]);
  expect(box.querySelector("main [role=alert]")!.textContent).toMatch(/too long/);
});

it("leaves the form of a deleted one with Reset, and has no draft left after Delete", async () => {
  await draw();
  await open();
  await type("Automation name", "typed");
  await press(labelled("Automation actions"));
  rig.ask.mockImplementation(async (_machine: string, method: string) => {
    if (method === "tasks.delete") rig.tasks = [];
    return { tasks: rig.tasks, runs: [] };
  });
  await press(button("Delete automation"));
  expect(value("Automation name")).toBe("Local review");
  rig.tasks = [driver];
  await again();
  await open();
  await type("Automation name", "typed");
  rig.tasks = [];
  await again();
  await press(button("Reset"));
  expect(box.querySelector("main [role=alert]")).toBeNull();
  expect(box.textContent).toContain("Start from scratch");
});

it("says what an older program there would drop", async () => {
  rig.can = ["tasks.chat"];
  await draw();
  await open();
  await type("Automation name", "typed");
  await submit();
  expect(saved()).toEqual([]);
  expect(box.querySelector("main [role=alert]")!.textContent).toMatch(/would keep only a part/);
  expect(value("Automation name")).toBe("typed");
});

it("tells when its times are on another clock", async () => {
  rig.tasks = [{ ...driver, timeZone: "Pacific/Chatham" }];
  await again();
  await draw();
  await open();
  expect(box.textContent).toContain("Pacific/Chatham");
});

it("keeps this computer's tasks as they were", async () => {
  await draw();
  await open();
  await open("Local review");
  expect(labelled("Switch project")).toBeTruthy();
  expect(labelled("Session folder")).toBeTruthy();
  expect(labelled("Go on by itself")).toBeUndefined();
  await type("Automation name", "Other");
  await submit();
  expect(local.save).toHaveBeenCalledWith(expect.objectContaining({ id: "here", name: "Other" }));
  await press(button("Run now"));
  expect(local.run).toHaveBeenCalledWith("here");
  expect(saved()).toEqual([]);
});

it("starts a new task with a model of this computer, not of the machine", async () => {
  await draw();
  await open();
  await press(labelled("New automation"));
  await press(all("button").find((one) => one.textContent?.startsWith("Start from scratch")));
  await type("Automation name", "New");
  await submit();
  expect(local.save).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(local.save.mock.calls[0])).not.toMatch(/pi:opus|remote:/);
  expect(saved()).toEqual([]);
});
