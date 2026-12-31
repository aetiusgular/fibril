import type { RemoteMachine } from "../../connections/model/protocol";
import { parseRemotePath, remotePath } from "../../connections/model/remoteProjects";
import { askMachine } from "./askMachine";
import { setMachineWorktreeCare, type UnusedWorktree } from "./worktrees";
import { loadWorktreeSettings } from "./worktreeSettings";

/** A path on the machine that `cwd` is on, as that machine writes it. */
function there(cwd: string, path = cwd) {
  const at = parseRemotePath(path);
  if (!at || at.environmentId !== parseRemotePath(cwd)?.environmentId) throw new Error("This worktree is not on this project’s machine.");
  return at;
}

setMachineWorktreeCare({
  unused: async (cwd, days) => {
    const { environmentId, hostPath } = there(cwd);
    const found = await askMachine<UnusedWorktree[]>(environmentId, "worktrees.care", "worktrees.unused", { cwd: hostPath, days });
    return found.map((tree) => ({ ...tree, path: remotePath(environmentId, tree.path) }));
  },
  check: async (cwd, path, force) => {
    const { environmentId, hostPath } = there(cwd);
    await askMachine(environmentId, "worktrees.care", "worktrees.check", { cwd: hostPath, path: there(cwd, path).hostPath, force });
  },
  remove: async (cwd, path, force, keepSessions) => {
    const { environmentId, hostPath } = there(cwd);
    const { sessionIds, projectCwd } = await askMachine<{ sessionIds: string[]; projectCwd: string }>(environmentId, "worktrees.care", "worktrees.remove", { cwd: hostPath, path: there(cwd, path).hostPath, force, keepSessions });
    return { sessionIds, projectCwd: remotePath(environmentId, projectCwd) };
  },
});

/** The days each machine was told from this computer. */
const TOLD = "fibril.machineTidy.v1";
const AGAIN_MS = 10 * 60_000;
const again = new Map<string, number>();
const told = (): Record<string, number> => {
  try { return (JSON.parse(localStorage.getItem(TOLD) ?? "{}") as Record<string, number> | null) ?? {}; } catch { return {}; }
};

/**
 * Gives a machine the days after which finished worktrees go by themselves, so
 * that it tidies on its own clock. Called whenever the machine has answered.
 * One that was never told from here is not told "never" either: another
 * computer may have set it.
 */
export async function tellMachineAboutTidy({ environmentId }: RemoteMachine, now = Date.now()): Promise<void> {
  const { tidyDays } = loadWorktreeSettings();
  if ((told()[environmentId] ?? 0) === tidyDays || now < (again.get(environmentId) ?? 0)) return;
  again.set(environmentId, now + AGAIN_MS);
  try {
    await askMachine(environmentId, "worktrees.care", "worktrees.tidy", { days: tidyDays });
    localStorage.setItem(TOLD, JSON.stringify({ ...told(), [environmentId]: tidyDays }));
    again.delete(environmentId);
  } catch {
    /* It is away or too old. It is told later. */
  }
}
