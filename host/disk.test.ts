import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { browseFolder, chatFolder, cloneRepo, filePlaces, findNames, makeFolder, projectFolder, runDiskCommand, typedPath } from "./disk";
import type { FolderList } from "../src/features/files-window/model/listing";

let base: string;
beforeEach(() => { base = realpathSync(mkdtempSync(join(tmpdir(), "fibril-disk-"))); });
afterEach(() => rmSync(base, { recursive: true, force: true }));

it("lists a folder the way the files window reads one", async () => {
  mkdirSync(join(base, "kit/.git"), { recursive: true });
  writeFileSync(join(base, "kit/a.py"), "x");
  writeFileSync(join(base, "notes.md"), "hello");
  writeFileSync(join(base, ".DS_Store"), "");
  const list = (await browseFolder(base, true)) as FolderList;
  expect(list).toMatchObject({ path: base, parent: join(base, ".."), cut: false });
  expect(Object.fromEntries(list.entries.map((entry) => [entry.name, [entry.isDir, entry.size, entry.repo, entry.items]]))).toEqual({
    kit: [true, null, true, 1],
    "notes.md": [false, 5, false, null],
  });
});

it("says why a folder cannot be shown", async () => {
  writeFileSync(join(base, "file"), "");
  expect(await browseFolder(join(base, "gone"))).toEqual({ problem: { kind: "missing", path: join(base, "gone") } });
  expect(await browseFolder(join(base, "file"))).toEqual({ problem: { kind: "notAFolder", path: join(base, "file") } });
});

it("reads ~ and relative paths from the home folder", () => {
  expect(typedPath("~")).toBe(homedir());
  expect(typedPath("~/code")).toBe(join(homedir(), "code"));
  expect(typedPath("code/../kit")).toBe(join(homedir(), "kit"));
  expect(() => typedPath("a\0b")).toThrow();
});

it("names the home folder and the disk", async () => {
  const places = await filePlaces();
  expect(places[0]).toMatchObject({ id: "home", path: homedir() });
  expect(places.at(-1)).toMatchObject({ id: "volume", path: "/" });
});

it("finds names, and not in folders full of other people's files", async () => {
  mkdirSync(join(base, "src/deep"), { recursive: true });
  mkdirSync(join(base, "node_modules/gate"), { recursive: true });
  writeFileSync(join(base, "src/deep/gate.py"), "");
  const { entries, cut } = await findNames(base, "GATE", false);
  expect(entries.map((entry) => entry.path)).toEqual([join(base, "src/deep/gate.py")]);
  expect(cut).toBe(false);
});

it("makes folders, and leaves one that has files alone", async () => {
  expect(await makeFolder(base, "new")).toBe(join(base, "new"));
  await expect(makeFolder(base, "new")).rejects.toThrow("already exists");
  await expect(makeFolder(base, "../out")).rejects.toThrow("cannot be a folder");
  expect(await projectFolder(join(base, "Projects"), "kit")).toBe(join(base, "Projects/kit"));
  writeFileSync(join(base, "Projects/kit/a"), "");
  await expect(projectFolder(join(base, "Projects"), "kit")).rejects.toThrow("already has files");
  expect(() => runDiskCommand("create_path", { parent: base, name: "file", isDir: false })).toThrow("Only folders");
  expect(() => runDiskCommand("delete_path", { path: base })).toThrow("Unsupported");
});

it("clones only from an address, and names the folder after the repository", async () => {
  for (const url of ["", "/etc", "--upload-pack=touch /tmp/x", "file:///tmp/x", "ext::sh -c id"]) await expect(cloneRepo(url, base)).rejects.toThrow();
  mkdirSync(join(base, "kit"));
  await expect(cloneRepo("https://example.invalid/me/kit.git", base)).rejects.toThrow("already exists");
});

it("gives every chat without a project its own folder, and clears away ones that stayed empty", async () => {
  const root = join(base, "chats");
  const used = await chatFolder(root);
  writeFileSync(join(used, "made.txt"), "");
  const empty = await chatFolder(root);
  const old = new Date(Date.now() - 2 * 86_400_000);
  utimesSync(used, old, old);
  utimesSync(empty, old, old);
  const open = await chatFolder(root);
  const last = await chatFolder(root);
  expect(new Set([used, empty, open, last]).size).toBe(4);
  expect(readdirSync(root).map((name) => join(root, name)).sort()).toEqual([used, open, last].sort());
});
