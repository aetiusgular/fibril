import { describe, expect, it } from "vitest";
import { setWorktreeFocus, worktreeFocus } from "./worktreeFocus";

describe("worktree focus", () => {

  it("stores focus per project", () => {
    setWorktreeFocus("/repo", { path: "/trees/a", branch: "feat/a" });
    expect(worktreeFocus("/repo")?.path).toBe("/trees/a");
    expect(worktreeFocus("/other")).toBeUndefined();
    setWorktreeFocus("/repo", undefined);
    expect(worktreeFocus("/repo")).toBeUndefined();
  });
});
