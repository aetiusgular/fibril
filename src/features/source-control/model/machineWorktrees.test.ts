// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
import { newSession } from "../../sessions/model/session";
import { UnusedWorktrees } from "../ui/UnusedWorktrees";
import { tellMachineAboutTidy } from "./machineWorktrees";
import { rememberRemotePendingWorktree } from "../../connections/model/connections";
import { checkWorktreeRemoval, removeWorktree, unusedWorktrees } from "./worktrees";
import { saveWorktreeSettings } from "./worktreeSettings";

const HERE = "remote://oslo/srv/kit";
const oslo = { id: "m1", name: "Oslo", environmentId: "oslo", endpoint: "x" } as never;
/** One that was never asked what it can do. */
const bergen = { id: "m2", name: "Bergen", environmentId: "bergen", endpoint: "x" } as never;
let can: string[];
let calls: [string, unknown][];
beforeEach(() => {
  localStorage.clear();
  can = ["worktrees.care"];
  calls = [];
  invoke.mockReset().mockImplementation(async (command: string, args?: { method: string; params: unknown }) => {
    if (command === "remote_machines") return [oslo, bergen];
    if (command !== "remote_request") throw new Error(`${command} ran on this computer`);
    if (args!.method === "environment.describe") return { capabilities: can };
    calls.push([args!.method, args!.params]);
    if (args!.method === "worktrees.unused") return ["a", "b"].map((name) => ({ path: `/srv/kit-worktrees/${name}`, branch: name, usedAt: 1, ours: true, keep: null }));
    if (args!.method === "worktrees.remove") return { sessionIds: ["c1"], projectCwd: "/srv/kit" };
    return {};
  });
});

it("asks the machine, on its own clock, and gives back paths as the app writes them", async () => {
  can = [];
  await expect(unusedWorktrees(HERE, 14)).rejects.toThrow("Update it under Settings, Machines.");
  can = ["worktrees.care"];
  expect((await unusedWorktrees(HERE, 14)).map((one) => one.path)).toEqual(["remote://oslo/srv/kit-worktrees/a", "remote://oslo/srv/kit-worktrees/b"]);
  await checkWorktreeRemoval(HERE, "remote://oslo/srv/kit-worktrees/a", true);
  expect(await removeWorktree(HERE, "remote://oslo/srv/kit-worktrees/a", false, true)).toEqual({ sessionIds: ["c1"], projectCwd: HERE });
  expect(calls).toEqual([
    ["worktrees.unused", { cwd: "/srv/kit", days: 14 }],
    ["worktrees.check", { cwd: "/srv/kit", path: "/srv/kit-worktrees/a", force: true }],
    ["worktrees.remove", { cwd: "/srv/kit", path: "/srv/kit-worktrees/a", force: false, keepSessions: true }],
  ]);
  await expect(removeWorktree(HERE, "remote://bergen/srv/kit-worktrees/a")).rejects.toThrow("not on this project’s machine");
});

it("keeps one that a chat open here works in", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const chat = newSession("codex", HERE, "codex:test");
  rememberRemotePendingWorktree(chat.id, "/srv/kit-worktrees/a");
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(UnusedWorktrees, { cwd: HERE, liveSessions: [chat], onRemove: vi.fn(), onRemoved: () => undefined })));
  await act(async () => container.querySelector("button")!.click());
  const rows = [...container.querySelectorAll("li")].map((one) => one.textContent);
  expect(rows[0]).toContain("An open chat works in it");
  expect(rows[1]).not.toContain("open chat");
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("tells a machine to tidy by itself, once, and a computer that never set it switches nothing off", async () => {
  const told = () => calls.filter(([method]) => method === "worktrees.tidy").map(([, params]) => params);
  await tellMachineAboutTidy(bergen);
  expect(told()).toEqual([]);
  saveWorktreeSettings({ tidyDays: 14 });
  can = [];
  await tellMachineAboutTidy(bergen);
  expect(told()).toEqual([]);
  can = ["worktrees.care"];
  // Not on every look, only a while later.
  await tellMachineAboutTidy(bergen);
  expect(told()).toEqual([]);
  await tellMachineAboutTidy(bergen, Date.now() + 3_600_000);
  await tellMachineAboutTidy(bergen, Date.now() + 3_600_000);
  expect(told()).toEqual([{ days: 14 }]);
  saveWorktreeSettings({ tidyDays: 0 });
  await tellMachineAboutTidy(bergen, Date.now() + 3_600_000);
  expect(told()).toEqual([{ days: 14 }, { days: 0 }]);
});
