import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, realpathSync } from "node:fs";
import { chmod, copyFile, lstat, mkdir, readlink, rm, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { orchestrationPathKey } from "../src/features/orchestration/model/orchestration";
import { isEqualOrInside } from "../src/shared/lib/paths";
import { gitLimit } from "./git-limits";
import { createHostWorktree, hostWorktrees } from "./git-worktrees";
import { writePath } from "./orchestrator-storage";
import { ignoredFileOnlyIn } from "./old-worktrees";
import type { HostStore } from "./store";

const MOST_INCLUDED = 500;
const MOST_INCLUDED_BYTES = 200 * 1024 * 1024;
/** Fibril deletes a branch here without anybody asking, so no hook of the project may run. */
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

function git(cwd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      ["-c", "core.fsmonitor=false", ...args],
      {
        cwd,
        timeout: gitLimit(args),
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
      },
      (error, stdout, stderr) => (error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout)),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}
const names = (output: string) => output.split("\0").filter(Boolean);
const headOf = async (cwd: string) => (await git(cwd, ["rev-parse", "HEAD"])).trim();
const commitOf = (cwd: string, branch: string) =>
  git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then((found) => found.trim(), () => undefined);

/** Files with changes that no commit has, new ones included. A repository inside this one is among them. */
const uncommitted = async (cwd: string) =>
  names(await git(cwd, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"])).map((entry) => entry.slice(3));

/** Throws where workers could not get copies of the lead's checkout. */
export async function checkLeadCheckout(cwd: string): Promise<void> {
  const top = await git(cwd, ["rev-parse", "--show-toplevel"]).then(
    (found) => realpathSync.native(found.trim()),
    () => {
      throw new Error("This folder is not a git repository. Workers need one, because each gets a copy of the project.");
    },
  );
  if (isEqualOrInside(realpathSync.native(homedir()), top))
    throw new Error("This git repository holds your whole home folder. Open a project in a repository of its own.");
  if (top !== realpathSync.native(cwd)) throw new Error("Open the top folder of this git repository as the project. Workers get a copy of all of it.");
  await git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).catch(() => {
    throw new Error("This repository has no commits yet, so a fresh worktree cannot be made from it. Make a first commit.");
  });
}

async function hasLink(root: string, path: string): Promise<boolean> {
  let current = root;
  for (const part of path.split("/").filter(Boolean)) {
    current = join(current, part);
    if ((await lstat(current).catch(() => undefined))?.isSymbolicLink()) return true;
  }
  return false;
}

/** A file as one line that can be compared: what it holds, and whether it can be run. */
async function stateOf(root: string, path: string): Promise<string> {
  const file = join(root, path);
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw error;
  });
  if (!info) return "missing";
  if (info.isSymbolicLink()) return `link ${await readlink(file)}`;
  // One that took the place of a file is no change of its own: its files are.
  if (info.isDirectory() && !path.endsWith("/") && !existsSync(join(file, ".git"))) return "missing";
  if (!info.isFile()) return "folder";
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return `${info.mode & 0o111 ? "100755" : "100644"} ${hash.digest("hex")}`;
}
const isFolder = async (root: string, path: string) => !!(await lstat(join(root, path)).catch(() => undefined))?.isDirectory();
const isFile = (state: string) => state === "missing" || state.startsWith("100");

/** Whether a file is as the last commit has it, or is in neither. */
async function asCommitted(cwd: string): Promise<(path: string, state: string) => boolean> {
  const changed = new Set(await uncommitted(cwd));
  const tracked = new Set(names(await git(cwd, ["ls-files", "-z"])));
  return (path, state) => !changed.has(path) && (tracked.has(path) || state === "missing");
}

async function copy(from: string, to: string, path: string): Promise<void> {
  const target = join(to, path);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(from, path), target);
  const [{ mode }, now] = await Promise.all([lstat(join(from, path)), lstat(target)]);
  const wanted = (now.mode & 0o666) | (mode & 0o111);
  if ((now.mode & 0o777) !== wanted) await chmod(target, wanted);
}

/** Takes a file away, and the folders that `from` does not have either: a file may come in their place. */
async function drop(from: string, to: string, path: string): Promise<void> {
  if (await isFolder(to, path)) return;
  await rm(join(to, path), { force: true });
  for (let folder = dirname(path); folder !== "." && !(await isFolder(from, folder)); folder = dirname(folder))
    if (!(await rmdir(join(to, folder)).then(() => true, () => false))) return;
}

/** Ignored files that the project wants in every worktree, from the main working copy. */
async function included(main: string, target: string): Promise<string[]> {
  const list = join(main, ".worktreeinclude");
  if (!(await lstat(list).catch(() => undefined))?.isFile()) return [];
  const listed = await git(main, ["ls-files", "-z", "--others", "--ignored", `--exclude-from=${list}`]);
  // Git ends with 1 when it ignores none of them.
  const ignored = listed && (await git(main, ["check-ignore", "-z", "--stdin"], listed).catch(() => ""));
  const copied: string[] = [];
  let bytes = 0;
  for (const path of names(ignored)) {
    if ((await hasLink(main, path)) || (await hasLink(target, path))) continue;
    const info = await lstat(join(main, path)).catch(() => undefined);
    if (!info?.isFile() || (await stateOf(target, path)) !== "missing") continue;
    if (copied.length >= MOST_INCLUDED || (bytes += info.size) > MOST_INCLUDED_BYTES) break;
    await copy(main, target, path);
    copied.push(path);
  }
  return copied;
}

async function seed(from: string, to: string, paths: string[]): Promise<void> {
  for (const path of paths) {
    if ((await hasLink(from, path)) || (await hasLink(to, path)))
      throw new Error(`Cannot seed orchestration worktree: ${path} contains a symbolic link`);
    const state = await stateOf(from, path);
    if (!isFile(state)) throw new Error(`Cannot seed orchestration worktree: ${path} is not a regular file`);
    if (state === "missing") await drop(from, to, path);
  }
  for (const path of paths) if ((await stateOf(from, path)) !== "missing") await copy(from, to, path);
}

type Kept = {
  cwd: string;
  head: string;
  /** The files that differ from the commit, as the worker got them. */
  before: Record<string, string>;
  /** What its edit tools said they write. */
  wrote: string[];
  /** Every file that could have changed, right after its last turn. */
  after?: Record<string, string>;
};
export type WorkerTree = { path: string; branch: string };

/**
 * Each worker's own worktree: made from the lead's files as they are, brought
 * back only when nothing else changed the same files. The app has the same for
 * its own workers in `worktrees.rs` and `checkpoint.rs`. That is Rust inside the
 * app, so it cannot run here.
 */
export class WorkerCheckouts {
  private last: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(private readonly store: HostStore) {
    store.db.exec("CREATE TABLE IF NOT EXISTS orchestration_files (session_id TEXT PRIMARY KEY, value TEXT NOT NULL)");
  }

  /** One at a time: two reviews would judge a checkout that the other one writes. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const done = this.last
      .catch(() => undefined)
      .then(() => {
        if (this.closed) throw new Error("Host is stopping");
        return work();
      });
    this.last = done;
    return done;
  }

  /** Git finishes what it is at, and begins nothing more. */
  async close(): Promise<void> {
    this.closed = true;
    await this.last.catch(() => undefined);
  }

  private read(id: string): Kept | undefined {
    const row = this.store.db.prepare("SELECT value FROM orchestration_files WHERE session_id=?").get(id);
    return row && (JSON.parse(String(row.value)) as Kept);
  }

  private keep(id: string, kept: Kept): void {
    this.store.db
      .prepare("INSERT INTO orchestration_files VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET value=excluded.value")
      .run(id, JSON.stringify(kept));
  }

  forget(id: string): void {
    this.store.db.prepare("DELETE FROM orchestration_files WHERE session_id=?").run(id);
  }

  open(leadCwd: string, id: string, branch: string): Promise<WorkerTree> {
    return this.alone(async () => {
      await checkLeadCheckout(leadCwd);
      const { worktrees } = await hostWorktrees(leadCwd);
      const head = await headOf(leadCwd);
      const changed = await uncommitted(leadCwd);
      const found = worktrees.find((tree) => tree.branch === branch);
      let path: string;
      let extra: string[] = [];
      if (found) {
        // The program ended after making it and before writing that down.
        const same = async () => {
          const there = await uncommitted(found.path);
          if (there.sort().join("\0") !== [...changed].sort().join("\0")) return false;
          for (const file of changed) if ((await stateOf(leadCwd, file)) !== (await stateOf(found.path, file))) return false;
          return true;
        };
        if (found.missing || found.head !== head || !(await same()))
          throw new Error(`The recovered orchestration worktree for ${branch} is incomplete or has unexpected changes. It was kept for manual review.`);
        path = found.path;
        extra = Object.keys(this.read(id)?.before ?? {});
      } else {
        const existing = await commitOf(leadCwd, branch);
        if (existing && existing !== head)
          throw new Error(`The recovery branch ${branch} no longer starts at this checkout. Remove or rename it before retrying.`);
        ({ path } = await createHostWorktree(leadCwd, branch, "HEAD", !!existing));
        try {
          extra = await included(worktrees[0].path, path).catch(() => []);
          await seed(leadCwd, path, changed);
        } catch (error) {
          await git(leadCwd, ["worktree", "remove", "--force", "--", path]).catch(() => undefined);
          if (!existing) await git(leadCwd, [...NO_HOOKS, "update-ref", "-d", `refs/heads/${branch}`, head]).catch(() => undefined);
          throw error;
        }
      }
      const before: Record<string, string> = {};
      for (const file of new Set([...extra, ...changed])) before[file] = await stateOf(path, file);
      this.keep(id, { cwd: path, head, before, wrote: [] });
      return { path, branch };
    });
  }

  /** The checkout that a worker already has, for its next turn. */
  async reopen(leadCwd: string, path: string): Promise<WorkerTree> {
    const tree = (await hostWorktrees(leadCwd)).worktrees.find((entry) => entry.path === path);
    if (!tree || tree.missing || !tree.branch)
      throw new Error("This worker's retained worktree is missing. Its saved changes cannot be retried automatically.");
    return { path: tree.path, branch: tree.branch };
  }

  wrote(id: string, paths: string[]): void {
    const kept = this.read(id);
    if (!kept) return;
    const files = paths.flatMap((path) => {
      try {
        const file = relative(kept.cwd, writePath(isAbsolute(path) ? path : join(kept.cwd, path)));
        return file.startsWith("..") || isAbsolute(file) ? [] : [file.split(sep).join("/")];
      } catch {
        // Whoever watches the scopes stops the worker for it.
        return [];
      }
    });
    const wrote = [...new Set([...kept.wrote, ...files])];
    if (wrote.length > kept.wrote.length) this.keep(id, { ...kept, wrote });
  }

  /** Looks at the files once a turn has ended and its agent is gone. */
  ended(id: string): Promise<void> {
    return this.alone(async () => {
      const kept = this.read(id);
      if (!kept || !existsSync(kept.cwd)) return;
      const after: Record<string, string> = {};
      for (const file of new Set([...Object.keys(kept.before), ...kept.wrote, ...(await uncommitted(kept.cwd))]))
        after[file] = await stateOf(kept.cwd, file);
      const now = this.read(id);
      if (now) this.keep(id, { ...now, after });
    });
  }

  /** What the worker changed, or why that cannot be told for sure. */
  private async changes(kept: Kept): Promise<string[]> {
    const { cwd, before, wrote, after } = kept;
    if (!after) throw new Error("This worker has no recoverable change checkpoint");
    const untouched = await asCommitted(cwd);
    const changed: string[] = [];
    for (const file of [...new Set([...Object.keys(before), ...wrote, ...Object.keys(after), ...(await uncommitted(cwd))])].sort()) {
      const state = await stateOf(cwd, file);
      if (file in before ? state === before[file] : untouched(file, state)) continue;
      const refuse = (why: string) => new Error(`Cannot safely integrate ${file}: ${why}. The worker worktree was kept.`);
      if (state.startsWith("link") || (await hasLink(cwd, dirname(file)))) throw refuse("the worker path contains a symbolic link");
      if (!isFile(state)) throw refuse("it is a folder with a repository of its own");
      if (!wrote.includes(file))
        throw refuse("its change was not captured for this worker. A command may have written it. Ask the worker to put it back, or to write it with its edit tool");
      if (after[file] !== state) throw refuse("it changed after the worker checkpoint");
      changed.push(file);
    }
    return changed;
  }

  integrate(id: string, leadCwd: string, scopes: string[]): Promise<{ files: string[]; alreadyApplied: number }> {
    return this.alone(() => this.bringIn(id, leadCwd, scopes));
  }

  private async bringIn(id: string, leadCwd: string, scopes: string[]) {
    const kept = this.read(id);
    if (!kept) throw new Error("This worker has no recoverable change checkpoint");
    const { cwd, head, before } = kept;
    const { worktrees } = await hostWorktrees(leadCwd);
    const [worker, lead] = [cwd, realpathSync.native(leadCwd)].map((path) => worktrees.find((tree) => tree.path === path && !tree.missing));
    if (!worker || !lead) throw new Error("The worker or lead checkout is no longer registered. The worker worktree was kept.");
    if (worker === lead) throw new Error("An isolated worker cannot be integrated into itself");
    if (worker.head !== lead.head || worker.head !== head)
      throw new Error("The worker or lead branch moved while this task was running. The worker worktree was kept for manual review.");
    const files = await this.changes(kept);
    const outside = files.find((file) => !scopes.some((scope) => isEqualOrInside(orchestrationPathKey(join(cwd, file)), orchestrationPathKey(scope))));
    if (outside) throw new Error(`Cannot safely integrate ${outside}: it is outside its assignment. The worker worktree was kept.`);

    // Every file is looked at before one is written. After a write that was cut
    // off, some are as they were and some are done: both are fine.
    const untouched = await asCommitted(lead.path);
    const todo: string[] = [];
    for (const file of files) {
      if (await hasLink(lead.path, file)) throw new Error(`Cannot integrate ${file}: the target path contains a symbolic link. The worker worktree was kept.`);
      const target = await stateOf(lead.path, file);
      if (target === (await stateOf(cwd, file))) continue;
      const taken = (await isFolder(lead.path, file)) && !files.some((other) => other.startsWith(`${file}/`));
      if (taken || (file in before ? target !== before[file] : !untouched(file, target)))
        throw new Error(`Cannot integrate ${file}: the lead checkout changed since this worker started. The worker worktree was kept.`);
      todo.push(file);
    }
    // Deleted ones first: a folder may take the place of a file, or a file that of a folder.
    for (const missing of [true, false])
      for (const file of todo)
        if (((await stateOf(cwd, file)) === "missing") === missing) await (missing ? drop : copy)(cwd, lead.path, file);
    return { files, alreadyApplied: files.length - todo.length };
  }

  /** False when it was kept, because it holds something that nobody has looked at. */
  clean(id: string, leadCwd: string, path: string, branch: string | undefined, onlyIfUnchanged: boolean, scopes = [path]): Promise<boolean> {
    return this.alone(async () => {
      const { worktrees } = await hostWorktrees(leadCwd);
      const tree = worktrees.find((entry) => entry.path === path);
      const kept = this.read(id);
      if (!tree && onlyIfUnchanged) return false;
      if (tree) {
        const head = await headOf(leadCwd);
        if (tree.isMain || tree.missing || !tree.branch || tree.head !== head || (kept && kept.head !== head)) {
          if (onlyIfUnchanged) return false;
          throw new Error("The worker or lead branch moved before cleanup. The worker worktree was kept for manual review.");
        }
        if (onlyIfUnchanged) {
          if (!kept || (await this.changes(kept).then((files) => files.length, () => 1))) return false;
        } else await this.bringIn(id, leadCwd, scopes);
        // Git deletes it with the worktree, and nobody has looked at it.
        const ignored = await ignoredFileOnlyIn(worktrees[0].path, path);
        if (ignored) throw new Error(`${ignored}. The worker worktree was kept.`);
      }
      if (branch && !branch.startsWith("fibril/orch-")) throw new Error("Only orchestration temporary branches can be removed here");
      // Git itself refuses a locked one.
      if (tree) await git(leadCwd, ["worktree", "remove", "--force", "--", path]);
      const commit = branch && (await commitOf(leadCwd, branch));
      if (commit)
        // Only while it holds no commit that the lead does not have.
        await git(leadCwd, [...NO_HOOKS, "update-ref", "-d", `refs/heads/${branch}`, kept?.head ?? (await headOf(leadCwd))]);
      this.forget(id);
      return true;
    });
  }
}
