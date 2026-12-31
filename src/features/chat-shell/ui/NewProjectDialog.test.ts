// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rig = { id: "m1", environmentId: "rig", name: "The rig", endpoint: "" };
const state = vi.hoisted(() => ({ machines: [] as unknown[] }));
vi.mock("../../connections/model/connections", async (original) => ({
  ...(await original<typeof import("../../connections/model/connections")>()),
  useRemoteMachines: () => ({ machines: state.machines, loaded: true }),
  knownRemoteMachine: (id: string) => (state.machines as { environmentId: string }[]).find((entry) => entry.environmentId === id),
}));
const projectOn = vi.hoisted(() => vi.fn(async () => "remote://rig/home/node/kit"));
vi.mock("../../connections/model/runsOn", async (original) => ({ ...(await original<typeof import("../../connections/model/runsOn")>()), projectOn }));
const open = vi.hoisted(() => vi.fn(async (_options: unknown): Promise<string | null> => null));
vi.mock("../../../platform/tauri/dialogs", async (original) => ({ ...(await original<typeof import("../../../platform/tauri/dialogs")>()), open }));
vi.mock("../../../platform/tauri/fs", async (original) => ({
  ...(await original<typeof import("../../../platform/tauri/fs")>()),
  homeDir: async () => "/home/me",
  gitBranches: async () => ({ current: "main", branches: ["main"], detached: false }),
  gitOrigin: async () => "https://github.com/me/kit.git",
}));

import { loadRunsOn, saveRunsOn } from "../../connections/model/runsOn";
import { folderName, NewProjectDialog, repoUrl, type NewProjectStart } from "./NewProjectDialog";

let host: HTMLDivElement;
let root: Root;
const created = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  for (const mock of [projectOn, open, created]) mock.mockClear();
  state.machines = [rig];
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const show = (given?: NewProjectStart) => act(async () => root.render(createElement(NewProjectDialog, { given, onCreate: created, onClose: () => undefined, onAddMachine: () => undefined })));
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const press = (name: string) => act(async () => buttons().find((button) => (button.getAttribute("aria-label") ?? button.textContent) === name)!.click());
const chosen = (group: string) => document.querySelector(`[aria-label="${group}"] [aria-checked="true"]`)?.textContent;
const field = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
const offer = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]');

it("reads a repo's address, and makes a folder name of a title", () => {
  expect([repoUrl("me/kit"), repoUrl("git@github.com:me/kit.git"), repoUrl("../kit"), repoUrl("just words")]).toEqual(["https://github.com/me/kit", "git@github.com:me/kit.git", null, null]);
  expect(folderName("  My Résumé site! ")).toBe("my-résumé-site");
});

it("opens a folder on the machine new things run on, and looks for it there", async () => {
  saveRunsOn("rig");
  await show();
  expect(chosen("Runs on")).toBe("The rig");
  open.mockResolvedValueOnce("/home/node/kit");
  await press("Choose");
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ directory: true, machine: rig }));
  await press("Create project");
  expect(projectOn).toHaveBeenCalledWith("rig", { folder: "/home/node/kit" });
  expect(created).toHaveBeenCalledWith("remote://rig/home/node/kit");
  // It is the usual place already, so there was nothing to offer.
  expect(loadRunsOn()).toBe("rig");
});

it("offers to use another place for everything new, and only does it when asked to", async () => {
  await show();
  expect(chosen("Runs on")).toBe("This computer");
  expect(offer()).toBeNull();
  await press("The rig");
  expect(offer()!.checked).toBe(false);
  open.mockResolvedValueOnce("/home/node/kit");
  await press("Choose");
  await press("Create project");
  expect(loadRunsOn()).toBe("");

  await act(async () => root.render(null));
  await show({ on: "rig", from: { path: "/code/kit", name: "kit" } });
  await act(async () => offer()!.click());
  await press("Create project");
  expect(loadRunsOn()).toBe("rig");
});

it("asks nothing about machines on one computer, also when the usual one was removed", async () => {
  saveRunsOn("rig");
  state.machines = [];
  await show();
  expect(document.body.textContent).not.toMatch(/Runs on|machine|This computer/i);
  open.mockResolvedValueOnce("/code/kit");
  await press("Choose");
  expect(open.mock.calls[0][0]).not.toHaveProperty("machine.id");
  await press("Create project");
  expect(created).toHaveBeenCalledWith("/code/kit");
  expect(projectOn).not.toHaveBeenCalled();
});

it("brings a project to a machine from where its repo came from", async () => {
  await show({ on: "rig", from: { path: "/code/kit", name: "kit" } });
  expect(chosen("Start from")).toContain("A repo from GitHub");
  expect(field("Repo").value).toBe("https://github.com/me/kit.git");
  expect(field("Name").value).toBe("kit");
  await press("Create project");
  expect(projectOn).toHaveBeenCalledWith("rig", { url: "https://github.com/me/kit.git", parent: "~/Projects" });
});

it("goes to the name when there is no folder or repo to take one from", async () => {
  await show();
  expect(document.activeElement).not.toBe(field("Name"));
  await press("Nothing yetOnly chats, instructions and files.");
  expect(document.activeElement).toBe(field("Name"));
  await press("A repo from GitHubCloned to a folder you choose.");
  expect(document.activeElement).toBe(field("Repo"));
});

it("keeps the window open and says why it could not", async () => {
  await show({ on: "rig", from: { path: "/code/kit", name: "kit" } });
  projectOn.mockRejectedValueOnce(new Error("This folder is already there."));
  await press("Create project");
  expect(document.querySelector("[role=alert]")?.textContent).toBe("This folder is already there.");
  expect(created).not.toHaveBeenCalled();
  expect(buttons().find((button) => button.textContent === "Create project")!.disabled).toBe(false);
});
