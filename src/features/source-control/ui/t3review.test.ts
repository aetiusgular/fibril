// @vitest-environment happy-dom
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
import { newSession } from "../../sessions/model/session";
import { tidyWorktrees } from "../model/worktrees";
import { UnusedWorktrees } from "./UnusedWorktrees";
import { WorktreesPage } from "./WorktreesPage";

let folder: string;
let main: string;
let container: HTMLDivElement;
let root: Root;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "-C", cwd, ...args], { encoding: "utf8" });
const tree = (name: string) => join(folder, "main-worktrees", name);
const row = (path: string, more = {}) => ({ path, branch: "b", head: "abc", isMain: false, locked: false, prunable: false, missing: false, dirty: false, unpushed: 0, sessionIds: [], ...more });
/** As worktrees.rs: what only_here finds, and remove without force after a plain status. */
const unused = () => ["a", "b"].map(tree).filter(existsSync).map((path) => ({ path, branch: "b", usedAt: 1, ours: true, keep: git(path, "status", "--porcelain", "--ignored") ? ".env is only here" : null }));
const remove = async (_cwd: string, path: string) => {
  if (git(path, "status", "--porcelain", "--untracked-files=normal")) throw new Error("This worktree has uncommitted or untracked changes.");
  git(main, "worktree", "remove", "--", path);
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  folder = realpathSync(mkdtempSync(join(tmpdir(), "fibril-t3review-")));
  main = join(folder, "main");
  git(folder, "init", "-q", "main");
  writeFileSync(join(main, ".gitignore"), ".env\n");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "start");
  for (const name of ["a", "b"]) git(main, "worktree", "add", "-q", "-b", name, tree(name));
  invoke.mockReset().mockImplementation(async (command: string) => (command === "git_worktrees_unused" ? unused() : command === "git_worktrees" ? { worktrees: [row(main, { isMain: true }), row(tree("a"))], defaultRoot: folder } : undefined));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  rmSync(folder, { recursive: true, force: true });
  vi.unstubAllGlobals();
});
const press = (words: string) => act(async () => { [...document.querySelectorAll("button")].find((one) => one.textContent!.startsWith(words))!.click(); await new Promise((done) => setTimeout(done, 300)); });

it("keeps an ignored file that came while the list of unused worktrees stood open", async () => {
  await act(async () => root.render(createElement(UnusedWorktrees, { cwd: main, onRemove: remove as never, onRemoved: () => undefined })));
  await press("Find unused");
  writeFileSync(join(tree("a"), ".env"), "KEY=only-here");
  await press("Delete 2");
  expect(existsSync(join(tree("a"), ".env"))).toBe(true);
});

it("keeps an ignored file that came while another worktree was tidied away", async () => {
  await tidyWorktrees([main], {
    days: 14,
    inUse: () => false,
    remove: async (cwd, path) => {
      await remove(cwd, path);
      if (path === tree("a")) writeFileSync(join(tree("b"), ".env"), "KEY=only-here");
    },
  });
  expect(existsSync(join(tree("b"), ".env"))).toBe(true);
});

it("does not offer to delete the worktree of an open chat", async () => {
  const open = { ...newSession("codex", main, "codex:test"), worktreeCwd: tree("a") };
  const onRemove = vi.fn(async () => undefined);
  await act(async () => root.render(createElement(WorktreesPage, { cwd: main, liveSessions: [open], onRemove })));
  await press("Find unused");
  await press("Delete 2");
  expect(onRemove.mock.calls.map((call) => (call as unknown[])[1])).toEqual([tree("b")]);
});

it("held: an untracked file that came meanwhile stops the removal", async () => {
  expect(await tidyWorktrees([main], { days: 14, inUse: () => false, remove: async (cwd, path) => { writeFileSync(join(path, "new.txt"), "x"); await remove(cwd, path); } })).toBe(0);
  expect(existsSync(join(tree("a"), "new.txt"))).toBe(true);
});
