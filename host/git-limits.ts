const SLOW = new Set(["commit", "push", "pull", "fetch", "switch", "checkout", "stash", "worktree"]);

/**
 * How long a git command may take. One that runs the project's hooks, moves
 * data or writes a whole tree can take minutes, and cut off it leaves half of
 * its work behind. The rest answers at once, or something is wrong.
 */
export const gitLimit = (args: readonly string[]): number =>
  SLOW.has(args.find((arg) => !arg.startsWith("-")) ?? "") ? 10 * 60_000 : 30_000;
