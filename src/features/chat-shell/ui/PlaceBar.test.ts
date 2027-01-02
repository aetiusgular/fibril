// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rig = { id: "m1", environmentId: "rig", name: "The rig", endpoint: "" };
const state = vi.hoisted(() => ({ machines: [] as unknown[], away: "", branch: "main" as string | null }));
vi.mock("../../connections/model/connections", async (original) => ({
  ...(await original<typeof import("../../connections/model/connections")>()),
  useRemoteMachines: () => ({ machines: state.machines, loaded: true }),
  knownRemoteMachine: (id: string) => (id === "rig" ? rig : undefined),
  useMachineAway: (id: string) => id === state.away,
}));
vi.mock("../../source-control/hooks/useProjectBranches", () => ({ useProjectBranchesState: () => ({ branches: state.branch ? { current: state.branch, branches: [state.branch] } : null }) }));

import type { ShellProject } from "./ChatSidebar";
import { PlaceBar } from "./PlaceBar";
import { ShellContext, type ShellContextValue } from "./ShellContext";

const project = (path: string, more: Partial<ShellProject> = {}): ShellProject => ({ path, key: path, name: path.split("/").pop()!, color: "#e06", repo: false, ...more });
const here = project("/code/kit");
const there = project("remote://rig/home/node/kit", { machine: "rig" });

let host: HTMLDivElement;
let root: Root;
const shell = { projects: [] as ShellProject[], projectOf: (cwd: string) => [here, there].find((entry) => entry.path === cwd) ?? null, listedIn: vi.fn((cwd: string): ShellProject | null => shell.projectOf(cwd)), moveChat: vi.fn(), runChatOn: vi.fn(), addProject: vi.fn() };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const mock of [shell.moveChat, shell.runChatOn, shell.addProject]) mock.mockClear();
  state.machines = [rig];
  state.away = "";
  state.branch = "main";
  shell.projects = [here];
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const show = (cwd: string, started = false) => act(async () => root.render(createElement(ShellContext.Provider, { value: shell as unknown as ShellContextValue },
  createElement(PlaceBar, { sessionId: "s", cwd, workCwd: cwd, started, enabled: true, onClose: () => undefined }))));
const chip = () => host.querySelector<HTMLButtonElement>("[data-place-machine]");
const press = (text: string) => act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.startsWith(text))!.click());
const choose = async (place: string) => {
  await act(async () => chip()!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>("[role=option]")].find((option) => option.textContent?.startsWith(place))!.click());
};

it("shows no machine where there is none to choose", async () => {
  state.machines = [];
  await show(here.path);
  expect(chip()).toBeNull();
});

it("moves a chat without a project to the machine", async () => {
  await show("");
  expect(chip()!.textContent).toBe("This computer");
  await choose("The rig");
  expect(shell.runChatOn).toHaveBeenCalledWith("s", "rig");
});

it("moves a chat to the copy of its project there", async () => {
  shell.projects = [here, there];
  await show(here.path);
  await choose("The rig");
  expect(shell.moveChat).toHaveBeenCalledWith("s", there.path);
  await show(there.path);
  expect(chip()!.textContent).toBe("The rig");
  await choose("This computer");
  expect(shell.moveChat).toHaveBeenLastCalledWith("s", here.path);
});

it("offers to bring a project that is not there yet, and moves nothing until then", async () => {
  await show(here.path);
  await choose("The rig");
  expect(document.body.textContent).toContain("Bring the project to The rig first.");
  expect(shell.moveChat).not.toHaveBeenCalled();
  expect(shell.runChatOn).not.toHaveBeenCalled();
  await press("Bring it there");
  expect(shell.addProject).toHaveBeenCalledWith({ on: "rig", from: here });
});

it("keeps the place of a chat that has started, and still says which it is", async () => {
  await show(there.path, true);
  expect(chip()!.textContent).toBe("The rig");
  expect(chip()!.disabled).toBe(true);
  // One that runs here says nothing about it.
  await show(here.path, true);
  expect(chip()).toBeNull();
});

it("marks a machine that can’t be reached, and names no branch it can’t know", async () => {
  const repo = { ...there, repo: true };
  shell.projectOf = () => repo;
  await show(there.path, true);
  expect(chip()!.title).toBe("Runs on The rig. It goes on when this computer is off.");
  state.away = "rig";
  state.branch = null;
  await show(there.path, true);
  await act(async () => root.render(null));
  await show(there.path, true);
  expect(chip()!.title).toBe("The rig can’t be reached right now");
  expect(host.querySelector("[data-place-branch]")).toBeNull();
  shell.projectOf = (cwd: string) => [here, there].find((entry) => entry.path === cwd) ?? null;
});

const label = () => host.querySelector<HTMLButtonElement>("[data-place-project]")!;

it("names the project a chat is listed under before the folder it works in", async () => {
  shell.listedIn.mockReturnValue(project("/code/derm"));
  await show(there.path, true);
  expect(shell.listedIn).toHaveBeenCalledWith(there.path, "s");
  expect(label().textContent).toBe("derm›kit");
  expect(label().title).toMatch(/^Listed in derm\. Works in .*~\/kit$/);
});

it("names the folder alone when the chat stands under its own project, or under none", async () => {
  shell.listedIn.mockReturnValue(there);
  await show(there.path, true);
  expect(label().textContent).toBe("kit");
  shell.listedIn.mockReturnValue(null);
  await show(there.path, true);
  expect(label().textContent).toBe("kit");
});
