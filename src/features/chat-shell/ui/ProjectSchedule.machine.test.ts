// @vitest-environment happy-dom
// Changing a task that another machine keeps, down to what that machine is told.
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
const rig = vi.hoisted(() => ({ tasks: [] as unknown[], ask: vi.fn(), down: false, can: [] as string[] }));
vi.mock("../../connections/model/connections", async (original) => {
  const machine = { id: "m", environmentId: "rig", name: "rig" };
  return {
    ...(await original<typeof import("../../connections/model/connections")>()),
    knownRemoteMachines: () => [machine], knownRemoteMachine: () => machine, remoteMachineFor: async () => machine, remoteRequest: rig.ask,
    useRemoteMachines: () => ({ machines: [machine], loaded: true }),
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
const { replaceProjectPath } = await import("../../projects/model/recents");
const { saveBots } = await import("../../bots/model/bots");

const FOLDER = "/home/ada/Fibril/Bots/driver";
const PATH = `remote://rig${FOLDER}`;
const trigger = (time: string) => ({ id: time, kind: "time" as const, event: "", scheduleKind: "daily" as const, time, minute: 0, dayOfWeek: 1, repos: [], repo: "", branch: "", actor: "" });
/** The driver: paused, in its one lasting chat, never a second lead. */
const driver: HostTask & { cwd: string } = {
  id: "d", projectId: "p-driver", cwd: FOLDER, name: "derm driver", prompt: "Read DRIVER.md", line: "every day at 5:40 and 11:40, read DRIVER.md",
  harness: "pi", model: "pi:opus", modelSettings: { thinking: "high" }, runtimeMode: "auto-accept-edits", ownWorktree: false, sessionId: "chat-lead", ifBusy: "skip",
  byItself: { limit: true, restart: true, later: true }, trigger: trigger("05:40"), triggers: [trigger("05:40"), trigger("11:40")], timeZone: "America/Los_Angeles",
  enabled: false, nextRunAt: 5, createdAt: 1, updatedAt: 2,
};
const here: ShellProject = { path: "/code/kit", key: "/code/kit", name: "kit", color: "#e06", repo: true };
const there: ShellProject = { path: PATH, key: PATH, name: "driver", color: "#06e", repo: true, machine: "rig" };

let box: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  saveBots([]);
  local.save.mockClear();
  rig.tasks = [driver];
  rig.down = false;
  rig.can = ["tasks.chat", "tasks.times", "tasks.agent"];
  rig.ask.mockReset().mockImplementation(async (_machine: string, method: string, input: Record<string, unknown>) => {
    if (rig.down) throw new Error("Machine is unreachable.");
    if (method === "tasks.list") return { tasks: rig.tasks, runs: [] };
    if (method === "environment.describe") return { capabilities: rig.can };
    return input;
  });
  rememberRemoteProjects("rig", [{ id: "p-driver", cwd: FOLDER, repo: true }] as never);
  await refreshMachineTasks();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

const draw = (projects: ShellProject[], path?: string) => act(async () => root.render(createElement(ProjectSchedule, {
  path, projects, projectOf: (cwd: string) => projects.find((entry) => entry.path === cwd) ?? null,
  sayOf: () => "", needsYou: () => false, onLaunch: () => undefined, onOpenChat: () => undefined, onEdit: () => undefined,
})));
const open = () => act(async () => box.querySelector<HTMLElement>('[data-scheduled-task="rig:d"] button')!.click());
const field = () => box.querySelector<HTMLInputElement>('input[aria-label="Schedule a task"]');
const type = (text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field()!, text);
  field()!.dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const saved = () => rig.ask.mock.calls.filter(([, method]) => method === "tasks.save").map(([, , input]) => input);

const form = () => document.querySelector<HTMLElement>("[data-task-dialog]");
const inForm = <T extends HTMLElement>(label: string) => form()!.querySelector<T>(`[aria-label="${label}"]`)!;
const fill = (label: string, value: string) => act(() => {
  const input = inForm<HTMLInputElement>(label);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
  input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});
const press = (text: string) => act(async () => {
  const button = [...(form() ?? box).querySelectorAll<HTMLButtonElement>("button")].find((one) => one.textContent === text)!;
  if (button.type === "submit") button.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  else button.click();
});
const labels = () => [...box.querySelectorAll("[data-scheduled-task]")].map((row) => row.textContent!);
const item = (name: string) => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((entry) => entry.textContent === name)!;
const showIn = async (name: string) => {
  await act(async () => box.querySelector<HTMLElement>('[aria-label="derm driver actions"]')!.click());
  await act(async () => item("Show in project").click());
  await act(async () => item(name).click());
};

it("lists a machine's task under a project here, and changes nothing on the machine", async () => {
  await draw([here], here.path);
  expect(labels()).toEqual([]);
  await draw([here]);
  await showIn("kit");
  expect(labels()[0]).toContain("kit on ");
  await draw([here], here.path);
  expect(labels()).toHaveLength(1);
  expect(labels()[0]).toMatch(/, on rig/);
  // It is in one place only.
  await draw([here, there], PATH);
  expect(labels()).toEqual([]);
  expect(rig.ask.mock.calls.every(([, method]) => method === "tasks.list")).toBe(true);
  await draw([here], here.path);
  await showIn("Its own folder on rig");
  expect(labels()).toEqual([]);
  await draw([here, there], PATH);
  expect(labels()).toHaveLength(1);
});

it("shows the task in its own folder again when the project it stood under is gone", async () => {
  await draw([here, there]);
  await showIn("kit");
  await draw([there], PATH);
  expect(labels()).toHaveLength(1);
});

it("goes along when the project's folder is renamed", async () => {
  await draw([here]);
  await showIn("kit");
  await act(async () => void replaceProjectPath("/code/kit", "/code/kit-2"));
  await draw([{ ...here, path: "/code/kit-2", key: "/code/kit-2" }], "/code/kit-2");
  expect(labels()).toHaveLength(1);
});

it("changes the task under the project it is shown in", async () => {
  await draw([here]);
  await showIn("kit");
  await draw([here], here.path);
  await open();
  await type("every day at 6:10 and 11:40, read DRIVER.md");
  await submit();
  expect(saved()[0]).toMatchObject({ id: "d", projectId: "p-driver", sessionId: "chat-lead", enabled: false });
});

it("keeps everything of the task but what was typed", async () => {
  await draw([here, there]);
  await open();
  expect(field()!.value).toBe(driver.line);
  expect(box.querySelector("[data-model-name]")!.textContent).toBe("Opus there");
  expect(box.textContent).toContain("started by");
  expect(box.textContent).not.toContain("in its own worktree");
  await type("every day at 6:10 and 11:40, read DRIVER.md first");
  await submit();
  expect(local.save).not.toHaveBeenCalled();
  expect(saved()).toHaveLength(1);
  expect(saved()[0]).toMatchObject({
    id: "d", projectId: "p-driver", harness: "pi", model: "pi:opus", modelSettings: { thinking: "high" }, runtimeMode: "auto-accept-edits", ownWorktree: false,
    sessionId: "chat-lead", ifBusy: "skip", byItself: { limit: true, restart: true, later: true }, enabled: false,
    line: "every day at 6:10 and 11:40, read DRIVER.md first", triggers: [expect.objectContaining({ time: "06:10" }), expect.objectContaining({ time: "11:40" })],
  });
});

it("opens the form for a task that was not made from a line, and keeps what is not touched", async () => {
  rig.tasks = [{ ...driver, line: "", prompt: "Read DRIVER.md.\nThen go on." }];
  await act(async () => refreshMachineTasks());
  await draw([here, there]);
  await open();
  expect(field()!.value).toBe("");
  expect(inForm<HTMLTextAreaElement>("Instructions").value).toBe("Read DRIVER.md.\nThen go on.");
  fill("Time", "06:10");
  await press("Save");
  expect(saved()[0]).toMatchObject({
    id: "d", projectId: "p-driver", name: "derm driver", prompt: "Read DRIVER.md.\nThen go on.", line: "", sessionId: "chat-lead", enabled: false, runtimeMode: "auto-accept-edits",
    byItself: { limit: true, restart: true, later: true }, triggers: [expect.objectContaining({ time: "06:10" }), expect.objectContaining({ time: "11:40" })],
  });
  expect(form()).toBeNull();
});

it("opens the form for a line that is too long for the field", async () => {
  const words = `Read DRIVER.md. ${"Then go on with the next step. ".repeat(12)}`.trim();
  rig.tasks = [{ ...driver, prompt: words, line: `every day at 5:40 and 11:40, ${words}` }];
  await act(async () => refreshMachineTasks());
  await draw([here, there]);
  await open();
  expect(inForm<HTMLTextAreaElement>("Instructions").value).toBe(words);
  // Nothing was changed, so the machine is told nothing.
  await press("Save");
  expect(saved()).toEqual([]);
});

it("saves nothing of a task that was deleted while its form was open", async () => {
  rig.tasks = [{ ...driver, line: "" }];
  await act(async () => refreshMachineTasks());
  await draw([here, there]);
  await open();
  rig.tasks = [];
  await act(async () => refreshMachineTasks());
  fill("Time", "06:10");
  await press("Save");
  expect(form()!.querySelector("[role=alert]")!.textContent).toContain("was deleted");
  expect(saved()).toEqual([]);
});

describe("a new task in the form", () => {
  it("opens from the button while the field is empty, and says what is missing", async () => {
    await draw([here], here.path);
    await press("New task");
    expect(form()).not.toBeNull();
    await press("Create");
    expect(form()!.querySelector("[role=alert]")!.textContent).toContain("Instructions");
    expect(local.save).not.toHaveBeenCalled();
  });

  it("makes one on this computer, named after its words", async () => {
    await draw([here], here.path);
    await press("New task");
    fill("Instructions", "Check that main is green.\nTell me what broke.");
    fill("How often", "weekly");
    fill("Day", "5");
    fill("Time", "08:40");
    await press("Add another time");
    await press("Create");
    expect(form()!.querySelector("[role=alert]")!.textContent).toContain("the same");
    fill("Time 2", "17:00");
    await press("Create");
    expect(local.save).toHaveBeenCalledWith(expect.objectContaining({
      cwd: here.path, name: "Check that main is green", prompt: "Check that main is green.\nTell me what broke.", workspaceMode: "worktree", runtimeMode: "supervised",
      triggers: [expect.objectContaining({ scheduleKind: "weekly", dayOfWeek: 5, time: "08:40" }), expect.objectContaining({ scheduleKind: "weekly", dayOfWeek: 5, time: "17:00" })],
    }));
    expect(form()).toBeNull();
  });

  it("makes one on a machine for a project here, and lists it there", async () => {
    await draw([here], here.path);
    await press("New task");
    fill("Instructions", "Look around");
    await press("rig");
    // The one folder that is known there.
    expect(inForm<HTMLInputElement>("Folder on rig").value).toBe(FOLDER);
    await press("Auto");
    rig.ask.mockImplementation(async (_machine: string, method: string, input: Record<string, unknown>) => {
      if (method === "tasks.list") return { tasks: rig.tasks, runs: [] };
      if (method === "projects.open") return { id: "p-driver", cwd: input.cwd, repo: true };
      if (method !== "tasks.save") return { capabilities: rig.can };
      const made = { ...driver, ...input, id: "new", sessionId: undefined };
      rig.tasks = [driver, made];
      return made;
    });
    await press("Create");
    expect(local.save).not.toHaveBeenCalled();
    expect(saved()[0]).toMatchObject({ projectId: "p-driver", prompt: "Look around", line: "", model: "pi:opus", runtimeMode: "auto", ownWorktree: true, enabled: true, trigger: { scheduleKind: "daily", time: "09:00" } });
    expect(form()).toBeNull();
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toContain("Look around");
  });

  it("makes one on a machine with no project at all, and changes it there", async () => {
    const own = "/home/ada/.fibril-host/chats/m1-abcd";
    rig.ask.mockImplementation(async (_machine: string, method: string, input: Record<string, unknown>) => {
      if (method === "tasks.list") return { tasks: rig.tasks, runs: [] };
      if (method === "projects.chat") return { id: "p-chat", cwd: own, chat: true };
      if (method !== "tasks.save") return { capabilities: rig.can };
      const made = { ...driver, ...input, id: "d", cwd: own, sessionId: undefined };
      rig.tasks = [made];
      return made;
    });
    rig.tasks = [];
    await act(async () => refreshMachineTasks());
    await draw([here]);
    await press("New task");
    fill("Instructions", "Read the news");
    await press("rig");
    expect(inForm("Folder on rig")).toBeNull();
    await press("Create");
    // An older program there would lose the folder while it is empty.
    expect(form()!.querySelector("[role=alert]")!.textContent).toContain("Update it under Settings, Machines");
    rig.can = [...rig.can, "tasks.noProject"];
    await press("Create");
    expect(saved()).toEqual([expect.objectContaining({ projectId: "p-chat", prompt: "Read the news", ownWorktree: false })]);
    expect(labels()[0]).toContain("On rig, every day");
    await open();
    fill("Time", "06:10");
    await press("Save");
    expect(saved()[1]).toMatchObject({ id: "d", projectId: "p-chat", trigger: { time: "06:10" } });
  });

  it("keeps the form and its words when the machine refuses", async () => {
    await draw([here], here.path);
    await press("New task");
    fill("Instructions", "Look around");
    await press("rig");
    rig.down = true;
    await press("Create");
    expect(form()!.querySelector("[role=alert]")!.textContent).toContain("unreachable");
    expect(inForm<HTMLTextAreaElement>("Instructions").value).toBe("Look around");
  });

  it("takes along what could not be read as a line", async () => {
    await draw([here], here.path);
    await type("check the logs each morning");
    await press("Use the form");
    expect(inForm<HTMLTextAreaElement>("Instructions").value).toBe("check the logs each morning");
  });
});

it("takes another model when one is picked, and keeps the rest", async () => {
  await draw([here, there]);
  await open();
  await act(async () => box.querySelector<HTMLElement>("[data-model-name]")!.closest("button")!.click());
  const qwen = [...document.querySelectorAll<HTMLElement>("button, [role^=menuitem], [role=option]")].find((one) => one.textContent?.includes("Qwen there"))!;
  await act(async () => qwen.click());
  await submit();
  expect(saved()[0]).toMatchObject({ harness: "pi", model: "pi:qwen", sessionId: "chat-lead", runtimeMode: "auto-accept-edits", enabled: false });
});

it("saves nothing, here or there, when the task's folder is no project here", async () => {
  await draw([here]);
  await open();
  expect(box.querySelector('[role="alert"]')!.textContent).toMatch(/driver.*not.*project/i);
  // The line above still makes a new task in the project picked there, and has none of the driver's words.
  expect(field()!.value).toBe("");
  await submit();
  expect(local.save).not.toHaveBeenCalled();
  expect(saved()).toEqual([]);
});

it("saves nothing when the project is taken out of the list in the middle", async () => {
  await draw([here, there]);
  await open();
  await draw([here]);
  await submit();
  expect(local.save).not.toHaveBeenCalled();
  expect(saved()).toEqual([]);
  expect(box.querySelector('[role="alert"]')!.textContent).toMatch(/not.*project/i);
});

it("does the same where this computer has no project at all", async () => {
  await draw([]);
  await open();
  expect(box.querySelector('[role="alert"]')!.textContent).toMatch(/not.*project/i);
  expect(saved()).toEqual([]);
});

it("changes what another computer has saved meanwhile, not what is on the screen", async () => {
  await draw([here, there]);
  await open();
  rig.tasks = [{ ...driver, sessionId: "chat-new", runtimeMode: "supervised", enabled: true, updatedAt: 3 }];
  await type("every day at 6:10, read DRIVER.md");
  await submit();
  expect(saved()[0]).toMatchObject({ sessionId: "chat-new", runtimeMode: "supervised", enabled: true });
});

it("saves nothing when the machine does not answer", async () => {
  await draw([here, there]);
  await open();
  rig.down = true;
  await submit();
  expect(saved()).toEqual([]);
  expect(local.save).not.toHaveBeenCalled();
  expect(box.querySelector('[role="alert"]')).not.toBeNull();
  // The words are still there to try again.
  expect(field()!.value).toBe(driver.line);
});

it("changes a bot's task from the page of all projects, in the bot's chat", async () => {
  saveBots([{ id: "b", name: "Driver", color: "#0066ee", harness: "pi", model: "pi:qwen", access: "supervised", home: PATH, chatId: "chat-bot", createdAt: 1 }] as never);
  await draw([here]);
  await open();
  await type("every day at 6:10, read DRIVER.md");
  await submit();
  expect(local.save).not.toHaveBeenCalled();
  // The task's own chat, agent and access, not what the bot has got since.
  expect(saved()[0]).toMatchObject({ id: "d", sessionId: "chat-lead", model: "pi:opus", runtimeMode: "auto-accept-edits", enabled: false, prompt: expect.stringContaining("ead DRIVER.md") });
});

it("says that another agent goes on in a new chat, and saves nothing where the machine can't do that", async () => {
  const pick = async () => {
    await open();
    await act(async () => box.querySelector<HTMLElement>("[data-harness-menu]")!.click());
    await act(async () => document.querySelector<HTMLElement>('[data-model-row="pi:qwen"]')!.click());
  };
  rig.can = ["tasks.chat", "tasks.times"];
  await draw([here, there]);
  await pick();
  // The same agent, so the chat stays.
  expect(box.textContent).not.toContain("in a new chat");
  await submit();
  expect(saved()).toEqual([]);
  expect(box.querySelector('[role="alert"]')!.textContent).toContain("Nothing was saved");
  rig.can = [...rig.can, "tasks.agent"];
  await submit();
  expect(saved()[0]).toMatchObject({ id: "d", model: "pi:qwen", sessionId: "chat-lead" });
});
