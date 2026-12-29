// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../../../platform/tauri/fs", () => ({ homeDir: async () => "/home/ada" }));
import { BOTS_KEY, botAt, botInstructions, botTaskPrompt, changeBot, isQuiet, loadBots, parseBots, removeBot } from "./bots";
import { createBot } from "./createBot";
import { nextUnseenFinishedSessions } from "../../sessions/model/sessionDone";
import type { Block } from "../../sessions/model/session";

const draft = { name: "Scout", job: "Watch the repo.", color: "#5b8def", harness: "pi" as const, model: "m", access: "supervised" as const };
let full: string[];
beforeEach(() => {
  localStorage.clear();
  full = [];
  invoke.mockReset().mockImplementation(async (command: string, args: Record<string, string>) => {
    if (command === "project_folder_create") {
      if (full.includes(args.name)) throw `${args.name} already has files. Start from a folder to use it.`;
      return `${args.parent}/${args.name}`;
    }
    return "hash";
  });
});
const says = (...texts: [Block["role"], string][]) => texts.map(([role, text], id) => ({ id: String(id), role, text }) as unknown as Block);

describe("bots", () => {
  it("makes a folder of its own and writes down what it is for", async () => {
    const bot = await createBot(draft);
    expect(bot.home).toBe("/home/ada/Fibril/Bots/scout");
    expect(loadBots()).toEqual([bot]);
    expect(botAt("/home/ada/Fibril/Bots/scout/")).toEqual(bot);
    expect(botAt("/home/ada/Fibril/Bots/scout/deep")).toBeUndefined();
    const saved = invoke.mock.calls.find(([command]) => command === "project_context_save")![1];
    expect(saved).toMatchObject({ scope: "project", project: bot.home, file: "notes.md", text: botInstructions("Scout", "Watch the repo.") });
    expect(saved.text).toContain("Watch the repo.");
  });
  it("never shares a folder, with another bot or with files that are there", async () => {
    await createBot(draft);
    full = ["scout-2"];
    expect((await createBot(draft)).home).toMatch(/scout-3$/);
  });
  it("says why a folder could not be made, and adds nothing", async () => {
    invoke.mockRejectedValue("No space left");
    await expect(createBot(draft)).rejects.toThrow("No space left");
    expect(loadBots()).toEqual([]);
  });
  it("changes and removes one, and leaves the others", async () => {
    const one = await createBot(draft);
    const two = await createBot({ ...draft, name: "Mira" });
    changeBot(one.id, { name: "Rex", chatId: "c1" });
    expect(loadBots().map((bot) => [bot.name, bot.chatId])).toEqual([["Rex", "c1"], ["Mira", undefined]]);
    removeBot(one.id);
    expect(loadBots()).toEqual([two]);
  });
  it("reads nothing broken from storage", () => {
    const good = { id: "a", name: "A", color: "#5b8def", home: "/a", harness: "pi", model: "m", access: "supervised", createdAt: 1 };
    expect(parseBots(JSON.stringify([good, good, { ...good, id: "b", access: "root" }, { ...good, id: "c", harness: "x" }, null, 3]))).toEqual([good]);
    expect(parseBots("{")).toEqual([]);
    expect(parseBots(null)).toEqual([]);
  });
});

describe("a bot with nothing to say", () => {
  it("is quiet only when that is its whole last answer, in its own folder", async () => {
    const { home: cwd } = await createBot(draft);
    const quiet = (text: string, at = cwd) => isQuiet({ cwd: at, blocks: says(["user", "go"], ["assistant", text]) });
    expect(quiet("Nothing to report.")).toBe(true);
    expect(quiet(" **Nothing to report** ")).toBe(true);
    expect(quiet("Nothing to report, except that main is red.")).toBe(false);
    expect(quiet("Nothing to report.", "/home/ada/work")).toBe(false);
    expect(isQuiet({ cwd, blocks: says(["assistant", "Nothing to report."], ["user", "and now?"]) })).toBe(false);
    expect(botTaskPrompt({ name: "Brief" }, "Do it")).toContain("Nothing to report.");
  });
  it("leaves no mark when it is not tracked", () => {
    const ended = { previousBusyIds: new Set(["q", "n"]), busyIds: new Set<string>(), previousUnseenIds: new Set<string>() };
    expect([...nextUnseenFinishedSessions({ ...ended, untrackedIds: new Set(["q"]) })]).toEqual(["n"]);
  });
});
