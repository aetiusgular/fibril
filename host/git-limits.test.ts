import { expect, it } from "vitest";
import { gitLimit } from "./git-limits";

it("gives time to what runs hooks, moves data or writes a whole tree", () => {
  const minutes = 10 * 60_000;
  expect(gitLimit(["commit", "-m", "Add a test"])).toBe(minutes);
  expect(gitLimit(["--literal-pathspecs", "commit", "--only", "--", "a.txt"])).toBe(minutes);
  expect(gitLimit(["push", "-u", "origin", "HEAD"])).toBe(minutes);
  expect(gitLimit(["pull", "--ff-only"])).toBe(minutes);
  expect(gitLimit(["switch", "main"])).toBe(minutes);
  expect(gitLimit(["worktree", "add", "--", "/srv/kit", "main"])).toBe(minutes);
  expect(gitLimit(["status", "--porcelain"])).toBe(30_000);
  expect(gitLimit(["show", "HEAD:commit"])).toBe(30_000);
  expect(gitLimit([])).toBe(30_000);
});
