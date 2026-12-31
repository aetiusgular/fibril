import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import { checkPasses } from "./check";
import { HostEngine } from "./engine";
import type { HostProvider } from "./providers";
import { HostStore } from "./store";
import { HostTasks } from "./tasks";

let directory: string;
let kit: string;
let store: HostStore;
let engine: HostEngine;
let tasks: HostTasks;
let turns: Array<{ input: SendTurnInput; finish: () => void }>;

beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "fibril-t3review-")));
  kit = join(directory, "kit");
  mkdirSync(kit);
  store = new HostStore(join(directory, "host.db"));
  turns = [];
  const provider: HostProvider = {
    send: vi.fn((input) => new Promise<void>((resolve) => turns.push({ input, finish: resolve }))),
    cancel: vi.fn(async () => turns.at(-1)?.finish()),
    stop: vi.fn(async () => turns.forEach((turn) => turn.finish())),
    bind: vi.fn(),
    approve: vi.fn(),
    answer: vi.fn(),
  };
  engine = new HostEngine(store, { pi: provider });
  tasks = new HostTasks(store, engine);
});
afterEach(async () => {
  tasks.close();
  await engine.close();
  store.close();
  const left = existsSync(join(kit, "pid")) ? pid() : 0;
  if (left && alive(left)) process.kill(left, "SIGKILL");
  rmSync(directory, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const pid = () => Number(readFileSync(join(kit, "pid"), "utf8"));
const alive = (id: number) => {
  try {
    return !execFileSync("ps", ["-o", "stat=", "-p", String(id)], { encoding: "utf8" }).trim().startsWith("Z");
  } catch {
    return false;
  }
};
const task = async (more: Record<string, unknown> = {}) =>
  tasks.save({
    projectId: (await engine.openProject(kit)).id, name: "Check main", prompt: "Go", harness: "pi", model: "pi:qwen",
    runtimeMode: "full-access", timeZone: "UTC", trigger: { kind: "time", scheduleKind: "daily", time: "08:40" }, ...more,
  });
const run = () => tasks.runs()[0];

it("leaves nothing running of a check that ended well", async () => {
  expect(await checkPasses("sleep 60 & echo $! > pid; exit 0", kit)).toBe(true);
  await wait(300);
  expect(alive(pid())).toBe(false);
});

it("leaves no check running when the host program closes", async () => {
  const saved = await task({ onlyIf: "echo $$ > pid; exec sleep 60" });
  tasks.look(saved.nextRunAt);
  await vi.waitFor(() => expect(readFileSync(join(kit, "pid"), "utf8")).toMatch(/\d\n/));
  tasks.close();
  await wait(300);
  expect(alive(pid())).toBe(false);
});

it("starts no agent for a task that was paused while its check ran", async () => {
  const saved = await task({ onlyIf: "echo $$ > pid; sleep 0.6" });
  tasks.look(saved.nextRunAt);
  await vi.waitFor(() => expect(existsSync(join(kit, "pid"))).toBe(true));
  tasks.setEnabled(saved.id, false);
  await vi.waitFor(() => expect(run().status).not.toBe("pending"));
  await wait(100);
  expect(turns).toHaveLength(0);
});

it("skips the run when its chat became busy while the check ran", async () => {
  const { id: projectId } = await engine.openProject(kit);
  const { sessionId } = engine.command({ type: "create", commandId: "bot", projectId, harness: "pi", model: "pi:qwen", modelSettings: {}, runtimeMode: "full-access" });
  const saved = await task({ sessionId, ifBusy: "skip", onlyIf: "echo $$ > pid; sleep 0.6" });
  tasks.look(saved.nextRunAt);
  await vi.waitFor(() => expect(existsSync(join(kit, "pid"))).toBe(true));
  engine.command({ type: "send", commandId: "person", sessionId, text: "Mine" });
  await vi.waitFor(() => expect(run().status).not.toBe("pending"));
  await wait(100);
  expect(run().status).toBe("skipped");
  expect(turns.map((turn) => turn.input.text)).toEqual(["Mine"]);
});

it("held: a deleted task starts nothing, a folder that is gone and a command killed by a signal do not start it", async () => {
  const saved = await task({ onlyIf: "echo $$ > pid; sleep 0.5" });
  tasks.look(saved.nextRunAt);
  await vi.waitFor(() => expect(existsSync(join(kit, "pid"))).toBe(true));
  tasks.remove(saved.id);
  await wait(900);
  expect(turns).toHaveLength(0);
  await expect(checkPasses("true", join(directory, "gone"))).rejects.toThrow("could not start");
  expect(await checkPasses("kill -9 $$", kit)).toBe(false);
  expect(await checkPasses("yes", kit, 300).catch(() => "stopped")).toBe("stopped");
});
