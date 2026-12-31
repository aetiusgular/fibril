import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostStore } from "./store";
import { WorkerCheckouts, checkLeadCheckout } from "./orchestrator-git";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
let root: string, repo: string, store: HostStore, checkouts: WorkerCheckouts;
const BRANCH = "fibril/orch-abc";
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fibril-checkouts-")));
  repo = join(root, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@example.com");
  git(repo, "config", "user.name", "T");
  writeFileSync(join(repo, "src/a.txt"), "a\n");
  writeFileSync(join(repo, "b.txt"), "b\n");
  writeFileSync(join(repo, ".gitignore"), "local.env\nbuild\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "start");
  store = new HostStore(join(root, "host.db"));
  checkouts = new WorkerCheckouts(store);
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});
const open = () => checkouts.open(repo, "w", BRANCH);
/** What a worker does with its edit tool, and the end of its turn. */
const write = async (cwd: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  checkouts.wrote("w", Object.keys(files).map((path) => join(cwd, path)));
  await checkouts.ended("w");
};
const into = (path: string, scopes = [path]) => checkouts.integrate("w", repo, scopes);

describe("a worker's own checkout", () => {
  it("starts from the lead's files as they are and brings back only its own changes", async () => {
    writeFileSync(join(repo, ".worktreeinclude"), "local.env\n");
    writeFileSync(join(repo, "local.env"), "KEY=1\n");
    writeFileSync(join(repo, "b.txt"), "b changed\n");
    writeFileSync(join(repo, "run.sh"), "echo\n");
    chmodSync(join(repo, "run.sh"), 0o755);
    rmSync(join(repo, "src/a.txt"));
    const { path } = await open();
    expect(readFileSync(join(path, "b.txt"), "utf8")).toBe("b changed\n");
    expect(readFileSync(join(path, "local.env"), "utf8")).toBe("KEY=1\n");
    expect(existsSync(join(path, "src/a.txt"))).toBe(false);
    if (process.platform !== "win32") expect(statSync(join(path, "run.sh")).mode & 0o111).toBe(0o111);
    await write(path, { "run.sh": "echo 2\n" });
    expect(await into(path)).toEqual({ files: ["run.sh"], alreadyApplied: 0 });
    expect(readFileSync(join(repo, "run.sh"), "utf8")).toBe("echo 2\n");
    if (process.platform !== "win32") expect(statSync(join(repo, "run.sh")).mode & 0o111).toBe(0o111);
    // Cut off in the middle, it is asked for again.
    expect(await into(path)).toEqual({ files: ["run.sh"], alreadyApplied: 1 });
  });

  it("takes the same checkout again only while it is as it was made", async () => {
    writeFileSync(join(repo, "b.txt"), "b changed\n");
    const { path } = await open();
    expect((await open()).path).toBe(path);
    writeFileSync(join(path, "b.txt"), "something else\n");
    await expect(open()).rejects.toThrow("It was kept for manual review");
  });

  it("refuses to copy a link, and leaves nothing behind", async () => {
    symlinkSync("/etc/hosts", join(repo, "link"));
    await expect(open()).rejects.toThrow("link contains a symbolic link");
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
    expect(git(repo, "branch", "--list", "fibril/*")).toBe("");
  });

  it("refuses a branch that has gone on elsewhere", async () => {
    git(repo, "checkout", "-qb", BRANCH);
    git(repo, "commit", "-qm", "mine", "--allow-empty");
    git(repo, "checkout", "-q", "main");
    await expect(open()).rejects.toThrow("no longer starts at this checkout");
    expect(git(repo, "branch", "--list", BRANCH)).toContain(BRANCH);
  });

  it("refuses a change that no edit tool reported", async () => {
    const { path } = await open();
    writeFileSync(join(path, "b.txt"), "by a script\n");
    await write(path, { "src/a.txt": "a2\n" });
    await expect(into(path)).rejects.toThrow("Cannot safely integrate b.txt: its change was not captured for this worker");
    expect(readFileSync(join(repo, "src/a.txt"), "utf8")).toBe("a\n");
    expect(await checkouts.clean("w", repo, path, BRANCH, true)).toBe(false);
    expect(existsSync(path)).toBe(true);
  });

  it("refuses files outside the assignment, changed after the turn, or behind a link", async () => {
    const { path } = await open();
    await write(path, { "b.txt": "b2\n" });
    await expect(into(path, [join(path, "src")])).rejects.toThrow("outside its assignment");
    writeFileSync(join(path, "b.txt"), "b3\n");
    await expect(into(path)).rejects.toThrow("changed after the worker checkpoint");
    rmSync(join(path, "b.txt"));
    symlinkSync("/etc/hosts", join(path, "b.txt"));
    await checkouts.ended("w");
    await expect(into(path)).rejects.toThrow("symbolic link");
    expect(readFileSync(join(repo, "b.txt"), "utf8")).toBe("b\n");
  });

  it("never writes through a link in the lead's checkout, nor over an ignored file there", async () => {
    const { path } = await open();
    await write(path, { "out/x.txt": "x\n", "build": "mine\n" });
    writeFileSync(join(repo, "build"), "theirs\n");
    await expect(into(path)).rejects.toThrow("Cannot integrate build: the lead checkout changed");
    rmSync(join(repo, "build"));
    mkdirSync(join(root, "elsewhere"));
    symlinkSync(join(root, "elsewhere"), join(repo, "out"));
    await expect(into(path)).rejects.toThrow("the target path contains a symbolic link");
    expect(existsSync(join(root, "elsewhere/x.txt"))).toBe(false);
    expect(existsSync(join(repo, "build"))).toBe(false);
  });

  it("puts a folder where a file was", async () => {
    const { path } = await open();
    rmSync(join(path, "b.txt"));
    await write(path, { "b.txt/inner.txt": "inside\n" });
    checkouts.wrote("w", [join(path, "b.txt")]);
    await checkouts.ended("w");
    expect((await into(path)).files).toEqual(["b.txt", "b.txt/inner.txt"]);
    expect(readFileSync(join(repo, "b.txt/inner.txt"), "utf8")).toBe("inside\n");
  });

  it("puts a file where a folder was, but not where the lead's has more in it", async () => {
    const { path } = await open();
    rmSync(join(path, "src"), { recursive: true });
    await write(path, { src: "a file now\n", out: "mine\n" });
    checkouts.wrote("w", [join(path, "src"), `${path}/src/a.txt`]);
    await checkouts.ended("w");
    mkdirSync(join(repo, "out"));
    await expect(into(path)).rejects.toThrow("Cannot integrate out: the lead checkout changed");
    expect(existsSync(join(repo, "src/a.txt"))).toBe(true);
    rmSync(join(repo, "out"), { recursive: true });
    expect((await into(path)).files).toEqual(["out", "src", "src/a.txt"]);
    expect(readFileSync(join(repo, "src"), "utf8")).toBe("a file now\n");
  });

  it("refuses both ways once a branch has moved", async () => {
    const { path } = await open();
    await write(path, { "b.txt": "b2\n" });
    git(path, "commit", "-qam", "by the worker");
    await expect(into(path)).rejects.toThrow("branch moved while this task was running");
    expect(await checkouts.clean("w", repo, path, BRANCH, true)).toBe(false);
    await expect(checkouts.clean("w", repo, path, BRANCH, false)).rejects.toThrow("branch moved before cleanup");
    expect(git(repo, "log", "-1", "--format=%s", BRANCH)).toBe("by the worker");
  });

  it("clears away a checkout without changes, and one that was brought in", async () => {
    const first = await open();
    expect(await checkouts.clean("w", repo, first.path, BRANCH, true)).toBe(false);
    await checkouts.ended("w");
    expect(await checkouts.clean("w", repo, first.path, BRANCH, true)).toBe(true);
    expect(existsSync(first.path)).toBe(false);
    expect(git(repo, "branch", "--list", "fibril/*")).toBe("");
    const second = await open();
    await write(second.path, { "local.env": "KEY=2\n" });
    expect(await checkouts.clean("w", repo, second.path, BRANCH, true)).toBe(false);
    expect(await checkouts.clean("w", repo, second.path, BRANCH, false)).toBe(true);
    // Brought in once more just before the folder goes, so nothing is lost.
    expect(readFileSync(join(repo, "local.env"), "utf8")).toBe("KEY=2\n");
    // The folder is gone, but not the branch: the program ended in between.
    expect(await checkouts.clean("w", repo, second.path, BRANCH, false)).toBe(true);
    expect(await checkouts.clean("w", repo, second.path, BRANCH, true)).toBe(false);
  });

  it("keeps a worktree that is locked, and removes no branch of the person", async () => {
    const { path } = await open();
    await checkouts.ended("w");
    git(repo, "worktree", "lock", path);
    await expect(checkouts.clean("w", repo, path, BRANCH, true)).rejects.toThrow(/locked/);
    git(repo, "worktree", "unlock", path);
    git(repo, "branch", "mine");
    git(repo, "worktree", "remove", "--force", path);
    await expect(checkouts.clean("w", repo, path, "mine", false)).rejects.toThrow("Only orchestration temporary branches");
    expect(git(repo, "branch", "--list", "mine")).toContain("mine");
  });

  it("knows a retained checkout that is gone", async () => {
    const { path } = await open();
    expect(await checkouts.reopen(repo, path)).toMatchObject({ path, branch: BRANCH });
    git(repo, "worktree", "remove", "--force", path);
    await expect(checkouts.reopen(repo, path)).rejects.toThrow("This worker's retained worktree is missing");
  });

  it("asks for a repository with a commit", async () => {
    const empty = join(root, "empty");
    mkdirSync(empty);
    await expect(checkLeadCheckout(empty)).rejects.toThrow("not a git repository");
    git(empty, "init", "-q");
    await expect(checkLeadCheckout(empty)).rejects.toThrow("no commits yet");
    await expect(checkLeadCheckout(join(repo, "src"))).rejects.toThrow("top folder");
    await checkLeadCheckout(repo);
  });
});
