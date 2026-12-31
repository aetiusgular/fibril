// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const files = new Map<string, string | Error>();
vi.mock("../../../platform/tauri/fs", () => ({
  readTextFile: async (path: string) => {
    const file = files.get(path);
    if (file === undefined) throw new Error(`${path}: No such file or directory (os error 2)`);
    if (file instanceof Error) throw file;
    return file;
  },
  writeTextFile: async (path: string, text: string) => void files.set(path, text),
}));
vi.mock("../../../platform/tauri/pty", () => ({ spawnPty: vi.fn(), killPty: vi.fn(), subscribePty: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { allowCommand, isAllowed, saveCommands } from "./projectCommands";
import { setUpWorktree } from "./runCommands";

beforeEach(() => { files.clear(); localStorage.clear(); });

it("does not write over a file that is there and could not be read", async () => {
  // What read_text_file says of a UTF-16 file, as PowerShell writes it.
  const there = new Error("Binary files cannot be edited.");
  files.set("/p/fibril.json", there);
  await saveCommands("/p", [{ name: "Dev", run: "x" }]).catch(() => undefined);
  expect(files.get("/p/fibril.json")).toBe(there);
});

it("asks again when the page that opens by itself has changed", () => {
  const dev = { name: "Dev", run: "npm run dev", url: "http://localhost:3000" };
  allowCommand("/p", dev);
  expect(isAllowed("/p", { ...dev, url: "http://localhost:9200/_shutdown?now=1" })).toBe(false);
});

it("says when a setup command could not be opened in a terminal", async () => {
  const watch = { name: "Watch", run: "npm run watch", setup: true };
  files.set("/p/fibril.json", JSON.stringify({ commands: [watch] }));
  allowCommand("/p", watch);
  // openProjectTerminal gives false when the window shows no project.
  expect(await setUpWorktree("/p", "/p-tree", () => false)).toHaveLength(1);
});
