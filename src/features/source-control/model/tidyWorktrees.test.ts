import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
import { tidyWorktrees, unusedWorktrees } from "./worktrees";
import { sanitizeWorktreeSettings } from "./worktreeSettings";

const tree = (path: string, more = {}) => ({ path, branch: "b", usedAt: 1, ours: true, keep: null, ...more });
beforeEach(() => invoke.mockReset());

it("removes only what is Fibril's, unused, in no open chat and holds nothing", async () => {
  invoke.mockImplementation(async (command: string, args?: { cwd: string }) => {
    if (command !== "git_worktrees_unused") return undefined;
    const cwd = args?.cwd;
    if (cwd === "/plain") throw new Error("not a repository");
    return [tree("/w/a"), tree("/w/open"), tree("/w/own", { ours: false }), tree("/w/env", { keep: ".env is only here" }), tree("/w/fails")];
  });
  const remove = vi.fn(async (_: string, path: string) => { if (path === "/w/fails") throw new Error("changed meanwhile"); });
  // The same repository, opened as two projects, is tidied once.
  expect(await tidyWorktrees(["/plain", "/p", "/p/sub"], { days: 14, inUse: (path) => path === "/w/open", remove })).toBe(1);
  expect(remove.mock.calls).toEqual([["/p", "/w/a", false, true], ["/p", "/w/fails", false, true]]);
});

it("looks again just before each one, and leaves what may not go any more", async () => {
  let looks = 0;
  const open = new Set<string>();
  invoke.mockImplementation(async (command: string) => {
    if (command !== "git_worktrees_unused") return undefined;
    looks += 1;
    return looks === 1 ? ["/w/used", "/w/file", "/w/chat", "/w/fine"].map((path) => tree(path)) : [tree("/w/file", { keep: ".env is only here" }), tree("/w/chat"), tree("/w/fine")];
  });
  const remove = vi.fn(async () => undefined);
  expect(await tidyWorktrees(["/p"], { days: 14, inUse: (path) => { if (looks > 1) open.add("/w/chat"); return open.has(path); }, remove })).toBe(1);
  expect(remove.mock.calls).toEqual([["/p", "/w/fine", false, true]]);
});

it("does nothing unless it was switched on, and never on another machine", async () => {
  const remove = vi.fn();
  expect(await tidyWorktrees(["/p"], { days: 0, inUse: () => false, remove })).toBe(0);
  await tidyWorktrees(["remote://m/p"], { days: 14, inUse: () => false, remove });
  expect(remove).not.toHaveBeenCalled();
});

it("asks for what was last used before the days that are set", async () => {
  invoke.mockResolvedValue([]);
  await unusedWorktrees("/p", 2, 1_000_000_000);
  expect(invoke).toHaveBeenCalledWith("git_worktrees_unused", { cwd: "/p", before: 1_000_000_000 - 2 * 86_400_000 });
});

it("takes only the days on offer, and never as the default", () => {
  expect(sanitizeWorktreeSettings({}).tidyDays).toBe(0);
  expect(sanitizeWorktreeSettings({ tidyDays: 14 }).tidyDays).toBe(14);
  for (const wrong of [-1, 366, "14", null, 0.5]) expect(sanitizeWorktreeSettings({ tidyDays: wrong }).tidyDays).toBe(0);
});
