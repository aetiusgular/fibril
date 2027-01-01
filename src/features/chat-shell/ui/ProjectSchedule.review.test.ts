// @vitest-environment happy-dom
// Review of changing a machine's task, and of where an automatic message reads as the person's. A failing test is a fault.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostTask } from "../../connections/model/protocol";
import type { Block, Session } from "../../sessions/model/session";
import type { ShellProject } from "./ChatSidebar";

const local = vi.hoisted(() => ({ save: vi.fn(async (draft: unknown) => draft) }));
vi.mock("../../automations/model/automations", async (original) => ({
  ...(await original<typeof import("../../automations/model/automations")>()),
  peekAutomations: () => [], listAutomations: async () => [], listAutomationRuns: async () => [], subscribeAutomations: () => () => undefined,
  saveAutomation: local.save,
}));
const rig = vi.hoisted(() => ({ tasks: [] as unknown[], ask: vi.fn(), before: undefined as undefined | ((method: string) => void | Promise<void>) }));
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
vi.mock("../../session-preamble/model/sessionPreamble", () => ({ machinePreamble: async () => undefined }));
const { ProjectSchedule } = await import("./ProjectSchedule");
const { refreshMachineTasks } = await import("../../connections/model/machineTasks");
const { rememberRemoteProjects } = await import("../../connections/model/remoteProjects");
const { saveBots } = await import("../../bots/model/bots");
const { transcriptExcerpt } = await import("../../project-memory/model/suggest");
const { mobileMessages } = await import("../../mobile/model/mobileWorkspace");
const { promptLabel } = await import("../../sessions/model/promptOutline");
const { historyEntries, buildHistory } = await import("../../handoff/model/history");
const { serializeBtwBlock } = await import("../../sessions/model/btw");
const { sessionConversationPage } = await import("../../agent-app/model/sessionConversation");

const FOLDER = "/home/ada/kit";
const PATH = `remote://rig${FOLDER}`;
const trigger = (time: string) => ({ id: time, kind: "time" as const, event: "", scheduleKind: "daily" as const, time, minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "" });
const task: HostTask & { cwd: string } = {
  id: "d", projectId: "p-kit", cwd: FOLDER, name: "Read the log", prompt: "Read the log", line: "every day at 5:40, read the log",
  harness: "pi", model: "pi:opus", modelSettings: {}, runtimeMode: "supervised", ownWorktree: false, sessionId: "chat", ifBusy: "skip",
  byItself: { limit: true, restart: true, later: true }, trigger: trigger("05:40"), timeZone: "America/Los_Angeles",
  enabled: true, nextRunAt: 5, createdAt: 1, updatedAt: 2,
};
const here: ShellProject = { path: "/code/here", key: "/code/here", name: "here", color: "#e06", repo: true };
const there: ShellProject = { path: PATH, key: PATH, name: "kit", color: "#06e", repo: true, machine: "rig" };

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  saveBots([]);
  local.save.mockClear();
  rig.before = undefined;
  rig.ask.mockReset().mockImplementation(async (_machine: string, method: string, input: Record<string, unknown>) => {
    await rig.before?.(method);
    if (method === "tasks.list") return { tasks: rig.tasks, runs: [] };
    if (method === "environment.describe") return { capabilities: ["tasks.chat", "tasks.times", "tasks.agent"] };
    return input;
  });
  rememberRemoteProjects("rig", [{ id: "p-kit", cwd: FOLDER, repo: true }] as never);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

const start = async (...tasks: object[]) => {
  rig.tasks = tasks;
  await refreshMachineTasks();
  const projects = [here, there];
  await act(async () => root.render(createElement(ProjectSchedule, {
    projects, projectOf: (cwd: string) => projects.find((entry) => entry.path === cwd) ?? null,
    sayOf: () => "", needsYou: () => false, onLaunch: () => undefined, onOpenChat: () => undefined, onEdit: () => undefined, onAddProject: () => undefined,
  })));
};
const open = (id = "d") => act(async () => box.querySelector<HTMLElement>(`[data-scheduled-task="rig:${id}"] button`)!.click());
const field = () => box.querySelector<HTMLInputElement>('input[aria-label="Schedule a task"]')!;
const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
const cutOff = () => box.querySelector<HTMLSelectElement>('select[aria-label="After a usage limit or a restart"]')!;
const choose = (value: string) => act(() => { cutOff().value = value; cutOff().dispatchEvent(new Event("change", { bubbles: true })); });
const qwen = async () => {
  await act(async () => box.querySelector<HTMLElement>("[data-model-name]")!.closest("button")!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>("button, [role^=menuitem], [role=option]")].find((one) => one.textContent?.includes("Qwen there"))!.click());
};
const submit = () => act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const saved = () => rig.ask.mock.calls.filter(([, method]) => method === "tasks.save").map(([, , input]) => input);

describe("fault: the switches for going on by itself", () => {
  it("keeps the later look when only 'Cut off' is switched", async () => {
    await start(task);
    await open();
    await choose("stop");
    await submit();
    expect(saved()[0].byItself?.later).toBe(true);
    expect(saved()[0].byItself?.limit || saved()[0].byItself?.restart).toBeFalsy();
  });

  it("does not show 'go on by itself' for a task that only may look later", async () => {
    await start({ ...task, byItself: { later: true } });
    await open();
    expect(cutOff().value).toBe("stop");
  });
});

describe("fault: a save that is still on its way", () => {
  it("leaves the task that was opened meanwhile open, and makes no second one of it", async () => {
    await start(task, { ...task, id: "e", name: "Look at the mail", prompt: "Look at the mail", line: "every day at 7:00, look at the mail" });
    let answer = () => {};
    rig.before = (method) => (method === "tasks.save" ? new Promise<void>((next) => { answer = next; }) : undefined);
    await open("d");
    await type("every day at 6:10, read the log");
    await submit();
    await vi.waitFor(() => expect(saved()).toHaveLength(1));
    await open("e");
    expect(field().value).toBe("every day at 7:00, look at the mail");
    rig.before = undefined;
    await act(async () => answer());
    await type("every day at 8:00, look at the mail");
    await submit();
    expect(local.save).not.toHaveBeenCalled();
    expect(saved()[1]).toMatchObject({ id: "e", projectId: "p-kit" });
  });
});

describe("fault: two edits at once", () => {
  // Either is right: the other's change is kept, or nothing is saved.
  it("does not put back the words that another computer has changed, when only the time is changed here", async () => {
    await start(task);
    await open();
    rig.tasks = [{ ...task, name: "Read both logs", prompt: "Read both logs", line: "every day at 5:40, read both logs", updatedAt: 3 }];
    await type("every day at 6:10, read the log");
    await submit();
    for (const one of saved()) expect(one).toMatchObject({ trigger: { time: "06:10" }, prompt: "Read both logs" });
  });

  it("does not put back the time that another computer has changed, when only the model is changed here", async () => {
    await start(task);
    await open();
    rig.tasks = [{ ...task, trigger: trigger("09:00"), line: "every day at 9:00, read the log", updatedAt: 3 }];
    await qwen();
    await submit();
    for (const one of saved()) expect(one).toMatchObject({ model: "pi:qwen", trigger: { time: "09:00" } });
  });

  it("leaves a task paused that was paused while the save was on its way", async () => {
    await start(task);
    await open();
    rig.before = (method) => { if (method === "environment.describe") rig.tasks = [{ ...task, enabled: false, updatedAt: 3 }]; };
    await qwen();
    await submit();
    // Or it says which state of the task it was made from, so that the machine can refuse it.
    expect(saved()[0].enabled === false || Object.values(saved()[0]).includes(task.updatedAt)).toBe(true);
  });
});

describe("fault: a time that nobody touched", () => {
  it("does not move a task for tomorrow by a day when only its model is changed the day after", async () => {
    const at = Date.now() + 3_600_000;
    await start({ ...task, line: "tomorrow at 9:00, read the log", trigger: { ...trigger("09:00"), scheduleKind: "once", at } });
    await open();
    await qwen();
    await submit();
    expect(saved()[0]).toMatchObject({ model: "pi:qwen", trigger: { at } });
  });

  it("does not move a task to this computer's time zone when only its model is changed", async () => {
    await start(task);
    await open();
    await qwen();
    await submit();
    expect(saved()[0]).toMatchObject({ model: "pi:qwen", timeZone: "America/Los_Angeles" });
  });
});

const news: Block = { id: "news", role: "user", text: "Lane 2 is done", automatic: true };
const chat = { id: "c", title: "Driver", harness: "codex", model: "codex:m", cwd: "/kit", blocks: [news, { id: "a", role: "assistant", text: "Good." }] } as unknown as Session;

describe("fault: an automatic message that reads as the person's", () => {
  it("in what a model is asked to learn the person's preferences from", () => {
    expect(transcriptExcerpt(chat.blocks, 1_000)).not.toMatch(/^User: Lane 2/m);
  });
  it("in the plain messages that go to a phone", () => {
    expect(mobileMessages(chat)[0]).not.toEqual({ id: "news", role: "user", text: "Lane 2 is done" });
  });
  it("in the outline of the person's prompts", () => {
    expect(promptLabel(news)).toMatch(/automatic/i);
  });
  it("in the history for the next agent", () => {
    expect(buildHistory(historyEntries(chat.blocks), 10_000).text).not.toMatch(/Person: Lane 2/);
  });
  it("in what a side question is told", () => {
    expect(serializeBtwBlock(news)).not.toMatch(/^User:/);
  });
  it("in what another agent reads of the chat", () => {
    expect(JSON.stringify(sessionConversationPage(chat).turns[0])).toMatch(/automatic/i);
  });
});

describe("held", () => {
  it("pressing Save twice changes the one task twice and makes none", async () => {
    await start(task);
    await open();
    await type("every day at 6:10, read the log");
    act(() => { for (let i = 0; i < 2; i++) box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(saved()).not.toHaveLength(0));
    expect(saved().every((one) => one.id === "d" && one.projectId === "p-kit")).toBe(true);
    expect(local.save).not.toHaveBeenCalled();
  });

  it("a task that was deleted meanwhile is not made anew", async () => {
    await start(task);
    await open();
    rig.tasks = [];
    await type("every day at 6:10, read the log");
    await submit();
    expect(saved()).toEqual([]);
    expect(local.save).not.toHaveBeenCalled();
  });

  it("a picked model leaves the switches, the chat and 'skip if busy' alone", async () => {
    await start({ ...task, enabled: false });
    await open();
    await qwen();
    await submit();
    expect(saved()[0]).toMatchObject({ id: "d", sessionId: "chat", ifBusy: "skip", byItself: { limit: true, restart: true, later: true }, enabled: false, ownWorktree: false, runtimeMode: "supervised" });
  });
});
