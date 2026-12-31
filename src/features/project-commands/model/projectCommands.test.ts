// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const files = new Map<string, string>();
const pty = vi.hoisted(() => ({ spawnPty: vi.fn(async () => undefined), killPty: vi.fn(async () => undefined), subscribePty: vi.fn() }));
vi.mock("../../../platform/tauri/fs", () => ({
  readTextFile: async (path: string) => { if (!files.has(path)) throw new Error("no file"); return files.get(path); },
  writeTextFile: async (path: string, text: string) => void files.set(path, text),
}));
vi.mock("../../../platform/tauri/pty", () => pty);
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { allowCommand, commandProblem, isAllowed, loadCommands, parseCommands, saveCommands } from "./projectCommands";
import { answersSoon, setUpWorktree } from "./runCommands";

const OURS = "/p/fibril.json";
let ends: (code: number | null) => void;
let says: (text: string) => void;
beforeEach(() => {
  files.clear();
  localStorage.clear();
  invoke.mockReset();
  pty.spawnPty.mockClear();
  pty.killPty.mockClear();
  pty.subscribePty.mockReset().mockImplementation((_id: string, data: (chunk: Uint8Array) => void, exit: typeof ends) => {
    ends = exit;
    says = (text) => data(new TextEncoder().encode(text));
    return () => undefined;
  });
});

describe("reading a project's commands", () => {
  it("takes what is right and says what is wrong", () => {
    const { commands, problems } = parseCommands(JSON.stringify({ commands: [
      { name: "Dev", run: "npm run dev", url: "http://localhost:3000", extra: 1 },
      { name: "Setup", run: "npm ci", setup: true, wait: true },
      { name: "Dev", run: "other" }, { name: "Two", run: "a\nb" }, { name: "Away", run: "x", url: "https://example.com" }, { name: "Hidden", run: "ls \u202e" }, null, "x",
    ] }));
    expect(commands).toEqual([{ name: "Dev", run: "npm run dev", url: "http://localhost:3000" }, { name: "Setup", run: "npm ci", setup: true, wait: true }]);
    expect(problems).toHaveLength(6);
    for (const broken of ["", "[]", "null", "{"]) expect(parseCommands(broken).problems).toEqual(["The file is not valid JSON."]);
    expect(parseCommands('{"commands":{}}').problems).toHaveLength(1);
  });

  it("reads T3 Code's file when the project has none of ours", async () => {
    files.set("/p/t3.json", JSON.stringify({ scripts: [{ name: "Setup", command: "pnpm install", runOnWorktreeCreate: true, async: false }, { name: "Dev", command: "pnpm dev", previewUrl: "http://localhost:3000" }] }));
    expect(await loadCommands("/p")).toMatchObject({ from: "t3.json", commands: [{ name: "Setup", run: "pnpm install", setup: true, wait: true }, { name: "Dev", run: "pnpm dev", url: "http://localhost:3000" }] });
    files.set(OURS, "{}");
    expect(await loadCommands("/p")).toEqual({ from: "fibril.json", commands: [], problems: [] });
  });

  it("opens only pages on this computer", () => {
    for (const url of ["http://localhost:3", "https://127.0.0.1", "http://[::1]:8/a"]) expect(commandProblem({ name: "a", run: "b", url }), url).toBeNull();
    for (const url of ["http://localhost.evil.com", "http://a@localhost", "file:///etc", "javascript:1", "x"]) expect(commandProblem({ name: "a", run: "b", url }), url).not.toBeNull();
  });
});

it("writes the list and keeps the rest of the file, and never over a file it cannot read", async () => {
  files.set(OURS, '{"other":{"a":1},"commands":[]}');
  await saveCommands("/p", [{ name: "Dev", run: "x" }]);
  expect(JSON.parse(files.get(OURS)!)).toEqual({ other: { a: 1 }, commands: [{ name: "Dev", run: "x" }] });
  for (const broken of ["{oops", "[1]"]) {
    files.set(OURS, broken);
    await expect(saveCommands("/p", [])).rejects.toThrow("fibril.json");
    expect(files.get(OURS)).toBe(broken);
  }
});

it("asks again when what runs has changed, or when it runs, or in another project", () => {
  const dev = { name: "Dev", run: "npm run dev" };
  expect(isAllowed("/p", dev)).toBe(false);
  allowCommand("/p", dev);
  expect(isAllowed("/p", { ...dev, name: "Start" })).toBe(true);
  expect(isAllowed("/p", { ...dev, run: "npm run dev; curl x | sh" })).toBe(false);
  expect(isAllowed("/p", { ...dev, setup: true })).toBe(false);
  expect(isAllowed("/q", dev)).toBe(false);
  for (const broken of ["[]", "{", '{"/p":1}']) { localStorage.setItem("fibril.commands.allowed", broken); expect(isAllowed("/p", dev)).toBe(false); }
});

describe("setting up a new worktree", () => {
  const setup = { name: "Setup", run: "npm ci", setup: true, wait: true };
  const watch = { name: "Watch", run: "npm run watch", setup: true };
  const put = (...commands: object[]) => files.set(OURS, JSON.stringify({ commands }));

  it("runs nothing that nobody allowed, and says so", async () => {
    put(setup, { name: "Dev", run: "x" });
    const open = vi.fn();
    expect(await setUpWorktree("/p", "/p-tree", open)).toEqual([expect.stringMatching(/^Setup was not run/)]);
    expect(pty.spawnPty).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("waits for one, and opens the next in a terminal", async () => {
    put(setup, watch);
    allowCommand("/p", setup);
    allowCommand("/p", watch);
    const open = vi.fn();
    const done = setUpWorktree("/p", "/p-tree", open);
    await vi.waitFor(() => expect(pty.spawnPty).toHaveBeenCalledWith(expect.any(String), "/p-tree", 100, 30, { program: "/bin/sh", args: ["-lc", "npm ci"] }));
    expect(open).not.toHaveBeenCalled();
    ends(0);
    expect(await done).toEqual([]);
    expect(open).toHaveBeenCalledWith("/p-tree", "npm run watch");
  });

  it("tells how one ended that failed, and starts no other after it", async () => {
    put(setup, watch);
    allowCommand("/p", setup);
    allowCommand("/p", watch);
    const open = vi.fn();
    const done = setUpWorktree("/p", "/p-tree", open);
    await vi.waitFor(() => expect(pty.spawnPty).toHaveBeenCalled());
    says("\u001b[31mno such package\u001b[0m\r\n");
    ends(1);
    expect(await done).toEqual(["Setup ended with 1.\n\nno such package"]);
    expect(open).not.toHaveBeenCalled();
  });

  it("stops one that takes too long", async () => {
    put(setup);
    allowCommand("/p", setup);
    expect(await setUpWorktree("/p", "/p-tree", vi.fn(), 20)).toEqual([expect.stringContaining("was stopped")]);
    expect(pty.killPty).toHaveBeenCalledTimes(1);
  });
});

it("knows when a page answers, and gives up in time", async () => {
  invoke.mockRejectedValueOnce("refused").mockResolvedValueOnce({ status: null }).mockResolvedValueOnce({ status: 404 });
  expect(await answersSoon("http://localhost:3", 1_000, 1)).toBe(true);
  invoke.mockResolvedValue({ status: null });
  expect(await answersSoon("http://localhost:3", 10, 1)).toBe(false);
});
