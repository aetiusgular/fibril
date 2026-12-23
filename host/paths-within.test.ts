import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { pathsWithin } from "./paths-within";

let base: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fibril-within-")));
  mkdirSync(join(base, "project/src"), { recursive: true });
  mkdirSync(join(base, "project-two"));
  writeFileSync(join(base, "project/src/a.ts"), "");
  writeFileSync(join(base, "secret"), "");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));
const inside = (...paths: string[]) => pathsWithin([join(base, "project")], paths);

it("knows a file in the project, also one that does not exist yet", async () => {
  expect(await inside(join(base, "project/src/a.ts"), join(base, "project/new/deep/b.ts"))).toBe(true);
});

it("says no to a folder that only starts with the same name", async () => {
  expect(await inside(join(base, "project-two/a.ts"))).toBe(false);
});

it("follows links, and says no to one that leads out or nowhere", async () => {
  symlinkSync(join(base, "secret"), join(base, "project/link"));
  symlinkSync(join(base, "gone"), join(base, "project/dangling"));
  expect(await inside(join(base, "project/link"))).toBe(false);
  expect(await inside(join(base, "project/dangling"))).toBe(false);
});

it("says no when one of several paths is outside, and to anything unclear", async () => {
  expect(await inside(join(base, "project/src/a.ts"), join(base, "secret"))).toBe(false);
  expect(await inside(`${base}/project/../secret`)).toBe(false);
  expect(await inside("src/a.ts")).toBe(false);
  expect(await inside()).toBe(false);
  expect(await pathsWithin(["/"], [join(base, "secret")])).toBe(false);
  expect(await pathsWithin([join(base, "project/src/a.ts")], [join(base, "project/src/a.ts")])).toBe(false);
  expect(await pathsWithin(undefined, "x")).toBe(false);
});
