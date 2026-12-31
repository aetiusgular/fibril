import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostSetup } from "./project-setup";
import { HostStore } from "./store";

let directory: string;
let store: HostStore;
let setup: HostSetup;
let project: { id: string; cwd: string; name: string };
let tree: string;
const goes = new AbortController().signal;
beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "fibril-setup-test-")));
  store = new HostStore(join(directory, "host.db"));
  project = store.addProject(join(directory, "kit"), "kit");
  tree = join(directory, "tree");
  mkdirSync(project.cwd);
  mkdirSync(tree);
  setup = new HostSetup(store);
});
afterEach(() => { setup.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
const commands = (...list: Record<string, unknown>[]) => writeFileSync(join(project.cwd, "fibril.json"), JSON.stringify({ commands: list }));
const allow = (command: Record<string, unknown>) => setup.allow({ projectId: project.id, command });
const ready = async (signal = goes, cwd = tree) => { const said: string[] = []; await setup.ready(cwd, (text) => said.push(text), signal); return said; };
const DEPS = { name: "Deps", run: "sleep 0.2; pwd > here; echo ok", setup: true, wait: true };

it("runs only what the person allowed, in the new folder, and the agent waits for it", async () => {
  commands(DEPS, { name: "Rest", run: "touch never", setup: true, wait: true }, { name: "Dev", run: "touch dev" });
  allow(DEPS);
  setup.start(project, tree);
  const said = await ready();
  expect(readFileSync(join(tree, "here"), "utf8").trim()).toBe(tree);
  expect(said[0]).toBe("Getting this worktree ready first.");
  expect(said[1]).toContain("Rest was not run in the new worktree.");
  expect(existsSync(join(tree, "never"))).toBe(false);
  expect(existsSync(join(tree, "dev"))).toBe(false);
  // Each word is said once, and the next turn waits for nothing.
  expect(await ready()).toEqual([]);
});

it("asks again when the command changed, and refuses what is none", async () => {
  commands({ ...DEPS, run: "touch other" });
  allow(DEPS);
  setup.start(project, tree);
  expect((await ready()).at(-1)).toContain("Deps was not run");
  expect(existsSync(join(tree, "other"))).toBe(false);
  expect(() => allow({ name: "", run: "x" })).toThrow("needs a name");
  expect(() => allow({ name: "x", run: "a\nb" })).toThrow("one line");
  expect(() => setup.allow({ projectId: "nobody", command: DEPS })).toThrow("not registered");
});

it("says what a failed command ended with, and stops there", async () => {
  const bad = { name: "Bad", run: "echo no such thing; exit 3", setup: true, wait: true };
  const next = { name: "Next", run: "touch next", setup: true, wait: true };
  commands(bad, next);
  allow(bad);
  allow(next);
  setup.start(project, tree);
  const text = (await ready()).at(-1)!;
  expect(text).toContain("Bad ended with 3.");
  expect(text).toContain("no such thing");
  expect(existsSync(join(tree, "next"))).toBe(false);
});

it("runs one the agent need not wait for beside it, and ends it with the program", async () => {
  const dev = { name: "Dev", run: "touch up; exec sleep 60", setup: true };
  commands(dev);
  allow(dev);
  setup.start(project, tree);
  await ready();
  await vi.waitFor(() => expect(existsSync(join(tree, "up"))).toBe(true));
  expect(setup.running(tree)).toBe(1);
  setup.stop(tree);
  await vi.waitFor(() => expect(setup.running(tree)).toBe(0));
});

it("stops a command that takes too long, with all it started", async () => {
  setup = new HostSetup(store, 150);
  const slow = { name: "Slow", run: "sleep 0.6 && touch late & wait", setup: true, wait: true };
  commands(slow);
  allow(slow);
  setup.start(project, tree);
  expect((await ready()).at(-1)).toContain("Slow took longer than");
  await new Promise((done) => setTimeout(done, 700));
  expect(existsSync(join(tree, "late"))).toBe(false);
});

it("lets the person stop the turn while the setup goes on, for the next turn", async () => {
  commands(DEPS);
  allow(DEPS);
  setup.start(project, tree);
  const stop = new AbortController();
  const first = ready(stop.signal);
  stop.abort();
  await first;
  expect(existsSync(join(tree, "here"))).toBe(false);
  await ready();
  expect(existsSync(join(tree, "here"))).toBe(true);
});

it("says so when the program ended in the middle, and does nothing without a file", async () => {
  commands(DEPS);
  allow(DEPS);
  setup.start(project, tree);
  setup.close();
  await ready();
  setup = new HostSetup(store);
  expect((await ready()).at(-1)).toContain("was cut off");
  expect(await ready()).toEqual([]);
  rmSync(join(project.cwd, "fibril.json"));
  setup.start(project, tree);
  expect(await ready()).toEqual([]);
});
