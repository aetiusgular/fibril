import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostEngine } from "./engine";
import { createHostWorktree } from "./git-worktrees";
import { HostOldWorktrees, worktreesWithState } from "./old-worktrees";
import type { HostProvider } from "./providers";
import { HostStore } from "./store";
import { HostTasks } from "./tasks";

const DAY = 24 * 3_600_000;
let directory: string;
let store: HostStore;
let engine: HostEngine;
let old: HostOldWorktrees;
let root: string;
let projectId: string;
let finish: (() => void)[];
/** So far on that everything here was unused for long. */
const later = () => Date.now() + 30 * DAY;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e", ...args], { cwd, encoding: "utf8" }).trim();
const tree = async (branch = "one") => (await createHostWorktree(root, branch, "HEAD", false)).path;
const unused = (now = later()) => old.unused(root, 14, now);
const chatIn = (cwd: string, id = "make") => engine.command({ type: "create", commandId: id, projectId, harness: "pi", model: "pi:q", runtimeMode: "supervised", worktreeCwd: cwd }).sessionId;
beforeEach(async () => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "fibril-old-test-")));
  root = join(directory, "kit");
  mkdirSync(root);
  git(root, "init", "-b", "main");
  writeFileSync(join(root, ".gitignore"), ".env\nnode_modules\nout\n");
  writeFileSync(join(root, "a.txt"), "a");
  git(root, "add", "-A");
  git(root, "commit", "-m", "first");
  store = new HostStore(join(directory, "host.db"));
  finish = [];
  const provider = { send: () => new Promise<void>((done) => finish.push(done)), stop: async () => finish.forEach((done) => done()), cancel: async () => undefined, bind: () => undefined, approve: () => undefined, answer: () => undefined };
  engine = new HostEngine(store, { pi: provider as unknown as HostProvider });
  projectId = (await engine.openProject(root)).id;
  old = new HostOldWorktrees(store);
});
afterEach(async () => { await engine.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });

it("finds what nobody used, and not what was used since", async () => {
  const path = await tree();
  expect(await unused(Date.now())).toEqual([]);
  expect(await unused()).toEqual([{ path, branch: "one", usedAt: expect.any(Number), ours: true, keep: null }]);
  const chat = chatIn(path);
  store.transaction(() => { const value = store.session(chat); store.save({ ...value, revision: value.revision + 1, updatedAt: later() }, {}); });
  expect(await unused(later() + DAY)).toEqual([]);
  await expect(old.unused(join(directory, "elsewhere"), 14)).rejects.toThrow("not registered");
});

it("keeps what is only there, and lets go of what a tool makes again or the main folder has too", async () => {
  const path = await tree();
  const keep = async () => (await unused())[0].keep;
  mkdirSync(join(path, "node_modules"));
  writeFileSync(join(path, "node_modules", "x"), "x");
  writeFileSync(join(root, ".env"), "A=1");
  writeFileSync(join(path, ".env"), "A=1");
  expect(await keep()).toBeNull();
  writeFileSync(join(path, ".env"), "A=2");
  expect(await keep()).toBe(".env is only here, and git ignores it");
  rmSync(join(path, ".env"));
  mkdirSync(join(path, "out"));
  writeFileSync(join(path, "out", "report"), "x");
  expect(await keep()).toBe("out is only here, and git ignores it");
  writeFileSync(join(path, "out", "CACHEDIR.TAG"), "x");
  expect(await keep()).toBeNull();
  git(path, "update-index", "--skip-worktree", "a.txt");
  expect(await keep()).toBe("Git was told not to look for changes in a.txt");
  git(path, "update-index", "--no-skip-worktree", "a.txt");
  writeFileSync(join(path, "new.txt"), "x");
  expect(await keep()).toBe("It has changes that are not committed");
  await expect(old.remove(root, path, false, true)).rejects.toThrow("not committed");
  expect(existsSync(path)).toBe(true);
});

it("runs nothing the repository names while it looks", async () => {
  const path = await tree();
  git(root, "config", "filter.bad.clean", `touch ${join(directory, "ran")}; cat`);
  git(root, "config", "filter.bad.required", "true");
  git(root, "config", "core.fsmonitor", `touch ${join(directory, "ran")}`);
  mkdirSync(join(root, ".git", "info"), { recursive: true });
  writeFileSync(join(root, ".git", "info", "attributes"), "*.txt filter=bad\n");
  writeFileSync(join(path, "a.txt"), "b");
  expect((await unused())[0].keep).toBe("It has changes that are not committed");
  expect(existsSync(join(directory, "ran"))).toBe(false);
});

it("keeps one that is locked, on no branch, that a task works in, or that a chat waits in", async () => {
  const [locked, loose, task, waits] = [await tree("locked"), await tree("loose"), await tree("task"), await tree("waits")];
  git(root, "worktree", "lock", locked);
  git(loose, "checkout", "--detach");
  const chat = chatIn(task);
  const tasks = new HostTasks(store, engine);
  tasks.save({ projectId, sessionId: chat, name: "T", prompt: "x", harness: "pi", model: "pi:q", runtimeMode: "supervised", timeZone: "UTC", enabled: false, trigger: { kind: "time", scheduleKind: "daily", time: "08:00" } });
  tasks.close();
  const other = chatIn(waits, "make2");
  engine.command({ type: "draft", commandId: "d", sessionId: other, text: "Not sent yet" });
  const found = Object.fromEntries((await old.unused(root, 14, later() + DAY)).map((one) => [one.path, one.keep]));
  expect(found).toEqual({
    [locked]: "It is locked", [loose]: "Its commits are on no branch", [task]: "A scheduled task works in it",
    [waits]: "A chat works in it or waits there",
  });
  await expect(old.check(root, locked, true)).rejects.toThrow("This worktree is locked. Unlock it in Git before deleting it.");
  await expect(old.check(root, loose, true)).rejects.toThrow("Create a branch for this detached worktree before deleting it.");
  await expect(old.check(root, root, true)).rejects.toThrow("The main working copy cannot be deleted");
  await expect(old.check(root, "/nowhere", true)).rejects.toThrow("This path is not a registered worktree of this repository");
  await expect(old.remove(root, task, false, true)).rejects.toThrow("A scheduled task works in it.");
});

it("deletes one, keeps its branch and its chats, and says so in them", async () => {
  const path = await tree();
  const chat = chatIn(path);
  await expect(old.remove(root, path, false, false)).rejects.toThrow("Sessions still use this worktree.");
  const before = store.session(chat).updatedAt;
  expect(await old.remove(root, path, false, true)).toEqual({ sessionIds: [chat], projectCwd: root });
  expect(existsSync(path)).toBe(false);
  expect(git(root, "branch", "--list", "one")).toContain("one");
  expect(store.session(chat).session).toMatchObject({ worktreeRemoved: true, cwd: path });
  expect(store.session(chat).updatedAt).toBe(before);
  await expect(old.remove(root, path, true, true)).rejects.toThrow("not a registered worktree");
});

it("does not delete under an agent at work, also not by force, and gives a chat back when git refuses", async () => {
  const path = await tree();
  const chat = chatIn(path);
  engine.command({ type: "send", commandId: "go", sessionId: chat, text: "Work" });
  await vi.waitFor(() => expect(finish).toHaveLength(1));
  await expect(old.remove(root, path, true, true)).rejects.toThrow("Close the terminals and agent processes using this worktree first.");
  finish[0]();
  await vi.waitFor(() => expect(store.session(chat).status).toBe("idle"));
  // As when the program ended between the two steps.
  store.setSetting("worktreeRemovals", JSON.stringify([{ path, chats: [{ id: chat, branch: "one", providerSessionId: "p1" }] }]));
  store.transaction(() => { const value = store.session(chat); store.save({ ...value, revision: value.revision + 1, session: { ...value.session, worktreeRemoved: true } }, {}); });
  old = new HostOldWorktrees(store);
  expect(store.session(chat).session).toMatchObject({ branch: "one", providerSessionId: "p1" });
  expect(store.session(chat).session.worktreeRemoved).toBeUndefined();
  writeFileSync(join(path, "new.txt"), "x");
  await expect(old.remove(root, path, false, true)).rejects.toThrow("not committed");
  expect(store.session(chat).session.worktreeRemoved).toBeUndefined();
  await old.remove(root, path, true, true);
  expect(existsSync(path)).toBe(false);
});

it("tidies once a day on this machine's clock, only when it was switched on, and only its own", async () => {
  const [one, dirty] = [await tree("one"), await tree("two")];
  const own = join(directory, "own");
  git(root, "worktree", "add", "-b", "three", own);
  writeFileSync(join(dirty, "new.txt"), "x");
  expect(await old.tidy(later())).toBe(0);
  for (const wrong of [-1, 366, "14", 0.5]) expect(() => old.setTidy(wrong)).toThrow("Invalid number of days");
  old.setTidy(14);
  expect(await old.tidy()).toBe(0);
  expect(await old.tidy(later())).toBe(1);
  expect([one, dirty, own].map((path) => existsSync(path))).toEqual([false, true, true]);
  const two = await tree("four");
  expect(await old.tidy(later() + DAY / 2)).toBe(0);
  expect(await old.tidy(later() + DAY + 60_000)).toBe(1);
  expect(existsSync(two)).toBe(false);
  old.setTidy(0);
  expect(await old.tidy(later() + 5 * DAY)).toBe(0);
});

it("lists them with what is in them", async () => {
  const path = await tree();
  const chat = chatIn(path);
  writeFileSync(join(path, "a.txt"), "b");
  git(path, "commit", "-am", "more");
  writeFileSync(join(path, "a.txt"), "c");
  git(root, "worktree", "lock", path);
  const { worktrees, defaultRoot } = await worktreesWithState(store, root);
  expect(defaultRoot).toBe(`${root}-worktrees`);
  expect(worktrees).toEqual([
    expect.objectContaining({ path: root, isMain: true, locked: false, dirty: false, unpushed: 1, sessionIds: [] }),
    expect.objectContaining({ path, locked: true, dirty: true, unpushed: 2, sessionIds: [chat] }),
  ]);
});
