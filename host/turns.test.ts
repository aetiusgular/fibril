import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Turns } from "./turns";

let data: string;
let cwd: string;
let turns: Turns;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" }).toString();
const put = (name: string, text: string | Buffer) => {
  mkdirSync(join(cwd, name, ".."), { recursive: true });
  writeFileSync(join(cwd, name), text);
};
const read = (name: string) => readFileSync(join(cwd, name), "utf8");
const names = async () => (await turns.status("chat", cwd)).files.map((file) => `${file.status} ${file.relative} +${file.additions} -${file.deletions}`);

beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), "turns-data-"));
  cwd = realpathSync(mkdtempSync(join(tmpdir(), "turns-work-")));
  git("init", "-q");
  put("kept.txt", "one\ntwo\n");
  put("gone.txt", "bye\n");
  put("busy.txt", "start\n");
  put("run.sh", "echo hi\n");
  chmodSync(join(cwd, "run.sh"), 0o755);
  git("add", ".");
  git("commit", "-qm", "Start");
  turns = new Turns(data);
});
afterEach(() => {
  rmSync(data, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
});

it("lists what a turn changed, also in files that had changes before, and puts it back", async () => {
  put("busy.txt", "mine\n");
  put("untouched.txt", "also mine\n");
  await turns.begin("chat", cwd);
  put("kept.txt", "one\nTWO\nthree\n");
  put("busy.txt", "mine\nand the agent's\n");
  put("docs/new file.md", "# New\n");
  put("run.sh", "echo changed\n");
  rmSync(join(cwd, "gone.txt"));
  await turns.finish("chat");

  expect(await names()).toEqual([
    "modified busy.txt +1 -0",
    "added docs/new file.md +1 -0",
    "deleted gone.txt +0 -1",
    "modified kept.txt +2 -1",
    "modified run.sh +1 -1",
  ]);
  expect((await turns.status("chat", cwd)).files.every((file) => file.exact && file.undoable)).toBe(true);
  expect(await turns.diff("chat", cwd, "kept.txt")).toMatchObject({ original: "one\ntwo\n", current: "one\nTWO\nthree\n", status: "modified", binary: false, tooLarge: false });
  expect(await turns.diff("chat", cwd, "docs/new file.md")).toMatchObject({ original: "", current: "# New\n", status: "added" });

  expect(await turns.undo("chat", cwd)).toEqual({ files: [] });
  expect([read("kept.txt"), read("busy.txt"), read("gone.txt"), read("run.sh"), read("untouched.txt")]).toEqual(["one\ntwo\n", "mine\n", "bye\n", "echo hi\n", "also mine\n"]);
  expect(statSync(join(cwd, "run.sh")).mode & 0o111).toBe(0o111);
  expect(existsSync(join(cwd, "docs/new file.md"))).toBe(false);
  expect(existsSync(join(data, "turns/chat"))).toBe(false);
});

it("still knows them when the agent committed its work", async () => {
  await turns.begin("chat", cwd);
  put("kept.txt", "changed\n");
  put("new.txt", "new\n");
  git("add", ".");
  git("commit", "-qm", "Work");
  await turns.finish("chat");
  expect(await names()).toEqual(["modified kept.txt +1 -2", "added new.txt +1 -0"]);
});

it("never overwrites a file that was changed after the turn", async () => {
  await turns.begin("chat", cwd);
  put("kept.txt", "the agent\n");
  put("busy.txt", "the agent too\n");
  await turns.finish("chat");
  put("kept.txt", "a person\n");
  const { files } = await turns.status("chat", cwd);
  expect(files.map((file) => [file.relative, file.undoable])).toEqual([["busy.txt", true], ["kept.txt", false]]);
  await expect(turns.undo("chat", cwd)).rejects.toThrow("Cannot safely undo all");
  await expect(turns.undo("chat", cwd, "kept.txt")).rejects.toThrow("Cannot safely undo kept.txt");
  expect(read("busy.txt")).toBe("the agent too\n");
  expect((await turns.undo("chat", cwd, "busy.txt")).files.map((file) => file.relative)).toEqual(["kept.txt"]);
  expect([read("busy.txt"), read("kept.txt")]).toEqual(["start\n", "a person\n"]);
  // The other file keeps its own contents in the record.
  expect((await turns.diff("chat", cwd, "kept.txt")).current).toBe("the agent\n");
  expect(await turns.keep("chat", cwd)).toEqual({ files: [] });
  expect(read("kept.txt")).toBe("a person\n");
});

it("compares large files and pictures without offering lines", async () => {
  await turns.begin("chat", cwd);
  put("big.bin", Buffer.alloc(1024 * 1024 + 1, 1));
  put("dot.png", Buffer.from([0x89, 0x50, 0, 1]));
  await turns.finish("chat");
  const { files } = await turns.status("chat", cwd);
  expect(files.map((file) => [file.relative, file.exact, file.undoable])).toEqual([["big.bin", false, false], ["dot.png", true, true]]);
  expect(await turns.diff("chat", cwd, "big.bin")).toMatchObject({ tooLarge: true, current: "" });
  expect(await turns.diff("chat", cwd, "dot.png")).toMatchObject({ binary: true, current: "" });
});

it("is about the latest turn only, and works from a folder inside the repository", async () => {
  await turns.begin("chat", cwd);
  put("kept.txt", "first\n");
  await turns.finish("chat");
  await turns.begin("chat", cwd);
  await turns.finish("chat");
  expect(await names()).toEqual([]);
  mkdirSync(join(cwd, "app"));
  const inner = join(cwd, "app");
  await turns.begin("chat", inner);
  put("app/main.txt", "in\n");
  put("kept.txt", "outside the project\n");
  await turns.finish("chat");
  expect((await turns.status("chat", inner)).files.map((file) => file.relative)).toEqual(["main.txt"]);
  // Asked about another folder, it has nothing to say.
  expect(await turns.status("chat", cwd)).toEqual({ files: [] });
});

it("works before the first commit, and records nothing without git", async () => {
  rmSync(join(cwd, ".git"), { recursive: true });
  await turns.begin("chat", cwd);
  put("kept.txt", "changed\n");
  await turns.finish("chat");
  expect(await names()).toEqual([]);
  git("init", "-q");
  await turns.begin("chat", cwd);
  put("kept.txt", "changed again\n");
  await turns.finish("chat");
  expect(await names()).toEqual(["modified kept.txt +1 -1"]);
});
