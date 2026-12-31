import { execFile } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { HostTask } from "../src/features/connections/model/protocol";
import type { Session } from "../src/features/sessions/model/session";
import { tidyWorktrees, type UnusedWorktree, type Worktrees } from "../src/features/source-control/model/worktrees";
import { isEqualOrInside } from "../src/shared/lib/paths";
import { gitLimit } from "./git-limits";
import { type HostWorktree, hostWorktrees } from "./git-worktrees";
import type { HostStore } from "./store";

/**
 * Old worktrees on this machine: which of them can go, and deleting them. The
 * same refusals as `worktrees.rs` in the app, which cannot run here.
 */
const exec = promisify(execFile);
const DAY_MS = 24 * 3_600_000;
const TIDY = "tidyDays";
const TIDIED = "tidiedAt";
const REMOVALS = "worktreeRemovals";
const AT_WORK = "Close the terminals and agent processes using this worktree first.";
/** Folders a tool makes again. Whatever else git ignores may be the only copy. */
const MADE_AGAIN = new Set(["node_modules", "target", "coverage", "__pycache__", ".venv", "venv", ".next", ".nuxt", ".turbo", ".cache", ".vite", ".parcel-cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".gradle"]);
type Removal = { path: string; chats: (Pick<Session, "id" | "branch" | "providerSessionId">)[] };

/** Nobody pressed a button for this, so no filter, hook or monitor that the repository names may run. */
const GUARDED = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
const env = () => ({ ...process.env, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1" });
const run = async (cwd: string, args: string[], more: string[] = []) => (await exec("git", [...GUARDED, ...more, ...args], { cwd, timeout: gitLimit(args), maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: env() })).stdout;
async function guarded(cwd: string, args: string[]): Promise<string> {
  const config = await run(cwd, ["config", "-z", "--includes", "--show-scope", "--get-regexp", "^filter\\."]).catch((reason: { code?: unknown }) => {
    // Nothing matched.
    if (reason.code === 1) return "";
    throw reason;
  });
  const fields = config.split("\0");
  const off = new Set<string>();
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const name = /^(filter\..+)\.[^.\n]+(\n|$)/s.exec(fields[at + 1])?.[1];
    if (name && (fields[at] === "local" || fields[at] === "worktree")) off.add(name);
  }
  const filters = [...off].flatMap((name) => ["clean=", "smudge=", "process=", "required=false"].flatMap((value) => ["-c", `${name}.${value}`]));
  return run(cwd, args, filters);
}
const status = (cwd: string, ...more: string[]) => guarded(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=dirty", ...more]);

const folder = (path: string) => { try { return statSync(path).isDirectory(); } catch { return false; } };
const there = (path: string) => { try { lstatSync(path); return true; } catch { return false; } };
const real = (path: string) => (existsSync(path) ? realpathSync.native(path) : path);

/** A file that git ignores and that would be lost with this worktree, or nothing. */
function ignoredOnlyHere(main: string, path: string, entries: readonly string[]): string | null {
  for (const entry of entries) {
    if (!entry.startsWith("!! ")) continue;
    const name = entry.slice(3).replace(/\/+$/, "");
    const last = name.slice(name.lastIndexOf("/") + 1);
    const here = join(path, name);
    if (last === ".DS_Store" || last.endsWith(".pyc") || (folder(here) && (MADE_AGAIN.has(last) || existsSync(join(here, "CACHEDIR.TAG"))))) continue;
    // A copy of the main folder's file, such as one that a setup command made.
    const copy = () => { try { return statSync(here).isFile() && readFileSync(here).equals(readFileSync(join(main, name))); } catch { return false; } };
    if (!copy()) return `${name} is only here, and git ignores it`;
  }
  return null;
}
export const ignoredFileOnlyIn = async (main: string, path: string): Promise<string | null> =>
  ignoredOnlyHere(main, path, (await status(path, "--ignored=traditional")).split("\0"));

/** What would be lost with this worktree, or nothing. Its branch and commits stay in the repository. */
async function onlyHere(main: string, path: string): Promise<string | null> {
  const unread = "Its state could not be read";
  const found = await status(path, "--ignored=traditional").catch(() => null);
  if (found === null) return unread;
  const entries = found.split("\0").filter(Boolean);
  if (entries.some((entry) => !entry.startsWith("!! "))) return "It has changes that are not committed";
  const ignored = ignoredOnlyHere(main, path, entries);
  if (ignored) return ignored;
  // `status` says nothing of an edit in a file with one of these two marks.
  const files = await guarded(path, ["ls-files", "-v", "-z"]).catch(() => null);
  if (files === null) return unread;
  for (const entry of files.split("\0")) {
    const mark = entry[0];
    const name = entry.slice(2);
    // A sparse checkout marks the files it leaves out.
    if (name && (mark === "S" || /[a-z]/.test(mark)) && there(join(path, name))) return `Git was told not to look for changes in ${name}`;
  }
  return null;
}

/** When git last changed this worktree: its making, a commit, a checkout. */
async function gitUsedAt(path: string): Promise<number> {
  const dir = (await guarded(path, ["rev-parse", "--absolute-git-dir"]).catch(() => "")).replace(/[\r\n]+$/, "");
  return Math.max(0, ...["HEAD", "index", "logs/HEAD"].map((name) => { try { return dir ? statSync(join(dir, name)).mtimeMs : 0; } catch { return 0; } }));
}

const lockedIn = async (cwd: string) => {
  const locked = new Set<string>();
  let path = "";
  for (const field of (await run(cwd, ["worktree", "list", "--porcelain", "-z"])).split("\0")) {
    if (field.startsWith("worktree ")) path = real(field.slice(9));
    else if (field === "locked" || field.startsWith("locked ")) locked.add(path);
  }
  return locked;
};

/** The chats that work in a folder, without reading what was said in the others. */
const chatsIn = (store: HostStore, path: string) =>
  (store.db.prepare("SELECT id, json_extract(snapshot, '$.session.cwd') AS cwd, json_extract(snapshot, '$.updatedAt') AS at FROM sessions WHERE json_extract(snapshot, '$.session.worktreeRemoved') IS NOT 1").all() as { id: string; cwd: string; at: number }[]).filter(({ cwd }) => isEqualOrInside(cwd, path));

/** What `git_worktrees` in the app says too: what is in each worktree, and who works there. */
export async function worktreesWithState(store: HostStore, cwd: string): Promise<Worktrees> {
  const [{ worktrees, defaultRoot }, locked] = [await hostWorktrees(cwd), await lockedIn(cwd)];
  return {
    defaultRoot,
    worktrees: await Promise.all(worktrees.map(async (tree) => ({
      ...tree,
      locked: locked.has(tree.path),
      prunable: tree.missing,
      dirty: tree.missing ? null : await status(tree.path).then((text) => !!text, () => null),
      unpushed: tree.missing ? null : await guarded(tree.path, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).then((count) => Number(count), () => null),
      sessionIds: chatsIn(store, tree.path).map(({ id }) => id),
    }))),
  };
}

export class HostOldWorktrees {
  /** `follows` says whether a chat waits for news, `gone` ends what still runs in a worktree, `leads` says whether a chat has workers. */
  constructor(private readonly store: HostStore, private readonly follows: (chat: string) => boolean = () => false, private readonly gone: (path: string) => void = () => undefined, private readonly leads: (chat: string) => boolean = () => false) {
    // A surviving link to git means that the removal did not finish.
    for (const { path, chats } of this.removals()) if (existsSync(join(path, ".git"))) this.giveBack(chats);
    store.setSetting(REMOVALS, "[]");
  }

  private removals(): Removal[] {
    return JSON.parse(this.store.setting(REMOVALS) ?? "[]") as Removal[];
  }

  private change(id: string, change: Partial<Session>): void {
    if (!this.store.has(id)) return;
    const value = this.store.session(id);
    // Its time stays: nobody wrote in it.
    this.store.save({ ...value, revision: value.revision + 1, session: { ...value.session, ...change } }, { type: "session.worktree" });
  }

  private giveBack(chats: Removal["chats"]): void {
    this.store.transaction(() => { for (const { id, branch, providerSessionId } of chats) this.change(id, { worktreeRemoved: undefined, branch, providerSessionId }); });
  }

  private project(cwd: unknown): string {
    const project = this.store.projects().find((one) => one.cwd === cwd);
    if (!project) throw new Error("Project is not registered on this machine");
    return project.cwd;
  }

  private taskHere(path: string): string | null {
    try {
      const uses = this.store.db.prepare("SELECT value FROM tasks").all().some((row) => {
        const { projectId, sessionId } = JSON.parse(String(row.value)) as HostTask;
        return isEqualOrInside(this.store.project(projectId).cwd, path) || (!!sessionId && this.store.has(sessionId) && isEqualOrInside(this.store.session(sessionId).session.cwd, path));
      });
      return uses ? "A scheduled task works in it" : null;
    } catch {
      return "The scheduled tasks could not be read";
    }
  }

  /** On this computer an open chat keeps its worktree. Here it is one that goes on, or that waits for somebody. */
  private chatHere(path: string): string | null {
    const waits = chatsIn(this.store, path).some(({ id }) => {
      const { status: now, cutOff, session } = this.store.session(id);
      return now === "running" || (cutOff && !!session.byItself?.restart) || !!session.queuedMessages?.length || !!session.lookAgain || !!session.usageLimit?.resumeAtReset || session.blocks.some((block) => block.draft) || this.follows(id);
    });
    return waits ? "A chat works in it or waits there" : null;
  }

  private async keeps(main: string, path: string): Promise<string | null> {
    return this.taskHere(path) ?? this.chatHere(path) ?? (await onlyHere(main, path));
  }

  /** The worktrees nobody used for that many days, and why some of them stay. */
  async unused(cwd: unknown, days: unknown, now = Date.now()): Promise<UnusedWorktree[]> {
    const root = this.project(cwd);
    if (typeof days !== "number" || !Number.isFinite(days) || days < 0) throw new Error("Invalid number of days");
    const { worktrees, defaultRoot } = await hostWorktrees(root);
    const locked = await lockedIn(root);
    const main = worktrees[0].path;
    const found: UnusedWorktree[] = [];
    for (const { path, branch, isMain, missing } of worktrees) {
      if (isMain || missing) continue;
      const usedAt = Math.floor(Math.max(await gitUsedAt(path), ...chatsIn(this.store, path).map(({ at }) => at)));
      // Without a time there is no saying that it was not used.
      if (!usedAt || usedAt >= now - days * DAY_MS) continue;
      const keep = locked.has(path) ? "It is locked" : !branch ? "Its commits are on no branch" : await this.keeps(main, path);
      found.push({ path, branch, usedAt, ours: isEqualOrInside(path, real(defaultRoot)), keep });
    }
    return found;
  }

  private async target(root: string, input: unknown): Promise<{ tree: HostWorktree; main: string }> {
    const path = typeof input === "string" ? real(input) : "";
    const { worktrees } = await hostWorktrees(root);
    const tree = worktrees.find((one) => one.path === path);
    if (!tree) throw new Error("This path is not a registered worktree of this repository");
    if (tree.isMain) throw new Error("The main working copy cannot be deleted");
    if ((await lockedIn(root)).has(path)) throw new Error("This worktree is locked. Unlock it in Git before deleting it.");
    // There is no branch that would keep its commits.
    if (!tree.branch) throw new Error("Create a branch for this detached worktree before deleting it.");
    return { tree, main: worktrees[0].path };
  }

  private refuseAtWork(path: string): void {
    if (chatsIn(this.store, path).some(({ id }) => this.store.session(id).status === "running")) throw new Error(AT_WORK);
    if (chatsIn(this.store, path).some(({ id }) => this.leads(id))) throw new Error("The workers of a chat here are not done. Stop its run on its card first.");
  }

  async check(cwd: unknown, path: unknown, force: unknown): Promise<void> {
    const { tree, main } = await this.target(this.project(cwd), path);
    this.refuseAtWork(tree.path);
    const keep = force === true ? null : await this.keeps(main, tree.path);
    if (keep) throw new Error(`${keep}.`);
  }

  /** Deletes a worktree. Its branch, its commits and its chats stay, and the chats say that it is gone. */
  async remove(cwd: unknown, input: unknown, force: unknown, keepSessions: unknown): Promise<{ sessionIds: string[]; projectCwd: string }> {
    const { tree, main } = await this.target(this.project(cwd), input);
    const { path } = tree;
    const sessionIds = chatsIn(this.store, path).map(({ id }) => id);
    if (keepSessions !== true && sessionIds.length) throw new Error("Sessions still use this worktree. Move or delete those sessions first (including archived sessions).");
    this.refuseAtWork(path);
    if (force !== true) {
      const keep = await this.keeps(main, path);
      if (keep) throw new Error(`${keep}.`);
      // Reading it took a moment.
      this.refuseAtWork(path);
    }
    const chats = sessionIds.filter((id) => this.store.has(id)).map((id) => { const { branch, providerSessionId } = this.store.session(id).session; return { id, branch, providerSessionId }; });
    // First the chats, so that none goes on in a folder that is on its way out, also after a power cut.
    this.store.transaction(() => {
      this.store.setSetting(REMOVALS, JSON.stringify([...this.removals(), { path, chats }]));
      for (const { id } of chats) this.change(id, { worktreeRemoved: true, branch: undefined, providerSessionId: undefined });
    });
    const over = () => this.store.setSetting(REMOVALS, JSON.stringify(this.removals().filter((one) => one.path !== path)));
    try {
      this.gone(path);
      await guarded(main, ["worktree", "remove", ...(force === true ? ["--force"] : []), "--", path]);
    } catch (reason) {
      if (existsSync(join(path, ".git"))) this.giveBack(chats);
      over();
      throw new Error(String((reason as { stderr?: string }).stderr || reason).replace(/^(Error|fatal): /, "").trim());
    }
    over();
    return { sessionIds, projectCwd: main };
  }

  /** After how many days without use a finished worktree goes by itself. 0: never. */
  setTidy(days: unknown): void {
    if (!Number.isInteger(days) || Number(days) < 0 || Number(days) > 365) throw new Error("Invalid number of days");
    this.store.setSetting(TIDY, String(days));
  }

  /** Once a day, on this machine's clock. Gives back how many went. */
  async tidy(now = Date.now()): Promise<number> {
    const days = Number(this.store.setting(TIDY) ?? 0);
    const last = Number(this.store.setting(TIDIED) ?? 0);
    if (!days || (last <= now && now - last < DAY_MS)) return 0;
    this.store.setSetting(TIDIED, String(now));
    return tidyWorktrees(this.store.projects().map(({ cwd }) => cwd), {
      days,
      // `keep` says so already.
      inUse: () => false,
      remove: (cwd, path, force, keepSessions) => this.remove(cwd, path, force, keepSessions),
      look: (cwd) => this.unused(cwd, days, now),
    });
  }
}
