import { invoke } from "@tauri-apps/api/core";
import { appendReadyHandoff, buildDeterministicHandoff } from "../../sessions/model/handoff";
import {
  invokeWorkspace,
  notifyGitChanged,
  resolveProjectLocation,
} from "../../../platform/tauri/fs";
import { isFilesystemTab, type FilePaneTab } from "../../workspace/model/layout";
import { isEqualOrInside, parentPath, pathKey } from "../../../shared/lib/paths";
import { isBlankSession } from "../../projects/model/projectReturn";
import { isRemoteProjectPath } from "../../projects/model/recents";
import { newSession, sessionWorkCwd, type Session } from "../../sessions/model/session";
import { loadWorktreeSettings } from "./worktreeSettings";

export type Worktree = {
  path: string;
  branch: string | null;
  head: string;
  isMain: boolean;
  locked: boolean;
  prunable: boolean;
  missing: boolean;
  dirty: boolean | null;
  unpushed: number | null;
  sessionIds: string[];
  /** Gitignored files copied in from `.worktreeinclude` when it was made. */
  included?: string[];
  /** Why some listed files were not copied, when any were not. */
  includeNote?: string;
};
export type Worktrees = { worktrees: Worktree[]; defaultRoot: string };

export const listWorktrees = (cwd: string) =>
  invokeWorkspace<Worktrees>("git_worktrees", { cwd });

type WorktreeMaker = (
  cwd: string,
  branch: string,
  base: string,
  existing: boolean,
) => Promise<Pick<Worktree, "path" | "branch" | "head" | "isMain" | "missing">>;
let makeOnMachine: WorktreeMaker | undefined;
/** Projects on another machine get their working folders made there. */
export function setMachineWorktrees(make: WorktreeMaker) {
  makeOnMachine = make;
}

/** Old worktrees of projects on another machine. */
export type WorktreeCare = {
  /** On the machine's own clock. */
  unused: (cwd: string, days: number) => Promise<UnusedWorktree[]>;
  check: (cwd: string, path: string, force: boolean) => Promise<void>;
  remove: (cwd: string, path: string, force: boolean, keepSessions: boolean) => Promise<{ sessionIds: string[]; projectCwd: string }>;
};
let careOnMachine: WorktreeCare | undefined;
export function setMachineWorktreeCare(care: WorktreeCare) {
  careOnMachine = care;
}

export async function createWorktree(
  cwd: string,
  branch: string,
  base: string,
  existing: boolean,
): Promise<Worktree> {
  if (makeOnMachine && isRemoteProjectPath(cwd)) {
    const tree = await makeOnMachine(cwd, branch, base, existing);
    notifyGitChanged();
    return {
      ...tree,
      locked: false,
      prunable: false,
      dirty: null,
      unpushed: null,
      sessionIds: [],
    };
  }
  // #30: the folder you set under Settings, Worktrees. Empty keeps the
  // default folder beside the repository.
  const { folder } = loadWorktreeSettings();
  const tree = await invoke<Worktree>("git_worktree_create", {
    cwd,
    branch,
    base,
    existing,
    ...(folder ? { folder } : {}),
  });
  notifyGitChanged();
  return tree;
}

export async function createOrchestrationWorktree(
  cwd: string,
  branch: string,
) {
  const tree = await invoke<Worktree>("git_orchestration_worktree_create", {
    cwd,
    branch,
  });
  notifyGitChanged();
  return tree;
}

export async function renameWorktreeBranch(
  cwd: string,
  path: string,
  branch: string,
) {
  const tree = await invoke<Worktree>("git_worktree_rename_branch", {
    cwd,
    path,
    branch,
  });
  notifyGitChanged();
  return tree;
}

/** What a new worktree's branch is called until its chat has a name. */
export function temporaryWorktreeBranchName(
  id: string = crypto.randomUUID(),
): string {
  const token = id
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 8)
    .toLowerCase();
  return `fibril/${token || Date.now().toString(36)}`;
}

export function orchestrationWorktreeBranchName(id: string): string {
  const token = id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12).toLowerCase();
  return `fibril/orch-${token || Date.now().toString(36)}`;
}

/** The branch a named worktree gets: your prefix (Settings, Worktrees) and the name. */
export function namedWorktreeBranch(
  fragment: string,
  prefix: string = loadWorktreeSettings().prefix,
): string | null {
  let clean = fragment
    .trim()
    .replace(/^(?:fibril|mc)\/+/, "")
    .replace(/^\/+|\/+$/g, "");
  if (prefix && clean.startsWith(prefix)) clean = clean.slice(prefix.length);
  clean = clean.replace(/^\/+/, "");
  return clean ? `${prefix}${clean}` : null;
}

export async function removeWorktree(
  cwd: string,
  path: string,
  force = false,
  keepSessions = false,
) {
  const result =
    careOnMachine && isRemoteProjectPath(cwd)
      ? await careOnMachine.remove(cwd, path, force, keepSessions)
      : await invoke<{ sessionIds: string[]; projectCwd: string }>(
          "git_worktree_remove",
          { cwd, path, force, keepSessions },
        );
  notifyGitChanged();
  return result;
}

export async function removeOrchestrationWorktree(
  cwd: string,
  path: string,
) {
  const result = await invoke<{ sessionIds: string[]; projectCwd: string }>(
    "git_orchestration_worktree_remove",
    { cwd, path },
  );
  notifyGitChanged();
  return result;
}

export async function removeOrchestrationBranch(
  cwd: string,
  branch: string,
) {
  await invoke<void>("git_orchestration_branch_remove", { cwd, branch });
  notifyGitChanged();
}

export type UnusedWorktree = { path: string; branch: string | null; usedAt: number; ours: boolean; keep: string | null };
const DAY = 24 * 60 * 60_000;
/** The worktrees nobody used for that many days, and why some of them stay. */
export const unusedWorktrees = (cwd: string, days: number, now = Date.now()): Promise<UnusedWorktree[]> => {
  if (careOnMachine && isRemoteProjectPath(cwd)) return careOnMachine.unused(cwd, days);
  const { folder } = loadWorktreeSettings();
  return invoke<UnusedWorktree[]>("git_worktrees_unused", { cwd, before: now - days * DAY, ...(folder ? { folder } : {}) });
};

type RemoveUnused = { days: number; inUse: (path: string) => boolean; remove: (cwd: string, path: string, force: boolean, keepSessions: boolean) => Promise<unknown>; look?: (cwd: string, days: number) => Promise<UnusedWorktree[]> };
export const OPEN_CHAT = "An open chat works in it";
/** Removes a worktree that was found unused, unless it may not go any more: a file or a chat can have come since. */
export async function removeUnused(cwd: string, path: string, { days, inUse, remove, look = unusedWorktrees }: RemoveUnused): Promise<void> {
  const tree = (await look(cwd, days)).find((one) => pathKey(one.path) === pathKey(path));
  const keep = !tree ? "It is gone or was used just now" : inUse(path) ? OPEN_CHAT : tree.keep;
  if (keep) throw new Error(`${keep}.`);
  // Never by force: the app looks once more, and refuses when something changed since.
  await remove(cwd, path, false, true);
}

/**
 * Removes what is finished in these projects: unused for the days that were
 * set, in the folder where Fibril puts worktrees, with nothing in it that is
 * only there, and in no open chat. Branches, commits and chats stay.
 */
export async function tidyWorktrees(
  projects: readonly string[],
  { days, inUse, remove, look = unusedWorktrees }: RemoveUnused,
): Promise<number> {
  if (!(days > 0)) return 0;
  let gone = 0;
  const seen = new Set<string>();
  for (const cwd of projects) {
    if (isRemoteProjectPath(cwd)) continue;
    for (const tree of await look(cwd, days).catch(() => [])) {
      if (tree.keep || !tree.ours || seen.has(pathKey(tree.path)) || inUse(tree.path)) continue;
      seen.add(pathKey(tree.path));
      await removeUnused(cwd, tree.path, { days, inUse, remove, look }).then(() => { gone += 1; }, (error) => console.debug("[fibril] worktree stays", tree.path, error));
    }
  }
  return gone;
}

/** Read-only preflight; final removal must still recheck for new blockers. */
export const checkWorktreeRemoval: RemoveWorktree = (cwd, path, force) =>
  careOnMachine && isRemoteProjectPath(cwd)
    ? careOnMachine.check(cwd, path, force)
    : invoke("git_worktree_check_remove", { cwd, path, force });

/** Removed outside the app. A missing parent is more likely an unmounted volume. */
export async function worktreeDeletedExternally(path: string) {
  const [tree, parent] = await Promise.all([
    resolveProjectLocation(path),
    resolveProjectLocation(parentPath(path)),
  ]);
  return !tree && !!parent;
}

export function assertWorktreeFilesClosed(
  path: string,
  files: readonly FilePaneTab[],
) {
  if (
    files.some(
      (file) =>
        isEqualOrInside(file.cwd, path) ||
        (isFilesystemTab(file) && isEqualOrInside(file.path, path)),
    )
  ) {
    throw new Error(
      "Close the files and terminals open in this worktree first.",
    );
  }
}

export function worktreeSessionIds(
  tree: Worktree,
  sessions: readonly Pick<
    Session,
    "id" | "cwd" | "worktreeCwd" | "worktreeRemoved"
  >[],
) {
  const ids = new Set(tree.sessionIds);
  for (const session of sessions) {
    // The tab of a chat on a machine does not say where it works. The machine did.
    if (isRemoteProjectPath(session.cwd)) continue;
    // Live sessions override their last saved context.
    ids.delete(session.id);
    if (
      !session.worktreeRemoved &&
      isEqualOrInside(session.worktreeCwd || session.cwd, tree.path)
    )
      ids.add(session.id);
  }
  return [...ids];
}

export const NO_BRANCH_LABEL = "No branch selected";

/** Keep the transcript and project identity while requiring a new working copy. */
export function detachSessionWorktree<T extends { cwd: string; worktreeCwd?: string }>(
  session: T,
  projectCwd: string,
  path: string,
) {
  return {
    ...session,
    cwd: isEqualOrInside(session.cwd, path) ? projectCwd : session.cwd,
    worktreeCwd: session.worktreeCwd || session.cwd,
    worktreeRemoved: true,
    branch: undefined,
    providerSessionId: undefined,
    context: undefined,
    pendingSwitch: undefined,
    pendingQuestion: undefined,
    busy: false,
    queueStatus: "paused" as const,
  };
}

/** Existing working copies stay bound; removed ones can be replaced in place. */
export function sessionInWorktree(session: Session, tree: Worktree): Session {
  if (
    !session.worktreeRemoved &&
    pathKey(sessionWorkCwd(session)) === pathKey(tree.path)
  )
    return session;
  const target =
    session.worktreeRemoved && !isBlankSession(session)
      ? appendReadyHandoff(
          session,
          session.harness,
          session.harness,
          `The previous working copy was deleted. Continue this conversation in ${tree.path}. Recheck the files before making changes.\n\n${buildDeterministicHandoff(session)}`,
        )
      : isBlankSession(session)
        ? session
        : {
            ...newSession(
              session.harness,
              session.cwd,
              session.model,
              session.runtimeMode,
              session.modelSettings,
            ),
            providerAccountId: session.providerAccountId,
          };
  return {
    ...target,
    worktreeRemoved: undefined,
    worktreeCwd:
      pathKey(tree.path) === pathKey(session.cwd) ? undefined : tree.path,
    branch: tree.branch ?? undefined,
    providerSessionId: undefined,
    context: undefined,
    pendingSwitch: undefined,
  };
}

export type RemoveWorktree = (
  cwd: string,
  path: string,
  force: boolean,
  keepSessions?: boolean,
) => Promise<void | { sessionIds: string[]; projectCwd: string }>;
