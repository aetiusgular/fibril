import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrchestrationRun } from "../src/features/orchestration/model/orchestrationState";
import { HostStore } from "./store";
import { RunStorage } from "./orchestrator-storage";

let root: string, repo: string, store: HostStore, storage: RunStorage;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fibril-runs-")));
  repo = join(root, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  store = new HostStore(join(root, "host.db"));
  storage = new RunStorage(store, "/opt/fibril-host");
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});
const run = (extra: Partial<OrchestrationRun> = {}): OrchestrationRun => ({
  version: 2, leadId: "lead", cwd: repo, status: "active", allowedHarnesses: ["codex"], maxWorkers: 2, cli: "", continuations: 0, requests: {},
  tasks: [
    { id: "t1", sessionId: "s1", title: "One", harness: "codex", model: "codex:one", prompt: "", files: ["a"], scopes: [], dependsOn: [], status: "running", accepted: false, delivered: true, result: "" },
    { id: "t2", sessionId: "s2", title: "Two", harness: "codex", model: "codex:one", prompt: "", files: ["b"], scopes: [], dependsOn: ["t1"], status: "queued", accepted: false, delivered: true, result: "" },
  ],
  ...extra,
});

describe("runs on a machine", () => {
  it("resolves scopes in the project and refuses all that leave it", async () => {
    symlinkSync(root, join(repo, "out"));
    symlinkSync(join(repo, "src"), join(repo, "alias"));
    expect(await storage.scopes(repo, [".", "src/new/file.ts", "alias/x"])).toEqual([repo, join(repo, "src/new/file.ts"), join(repo, "src/x")]);
    for (const bad of ["", "/etc", "../x", "src/../../x"]) await expect(storage.scopes(repo, [bad])).rejects.toThrow("project-relative paths without '..'");
    await expect(storage.scopes(repo, ["out/x"])).rejects.toThrow('Invalid write scope "out/x": Write scope points outside the project');
    await expect(storage.scopes(repo, Array.from({ length: 65 }, (_, i) => `f${i}`))).rejects.toThrow("At most 64 write scopes");
    await expect(storage.scopes(join(root, "gone"), ["."])).rejects.toThrow();
  });

  it("resolves reported writes, and refuses what it cannot follow", async () => {
    symlinkSync(join(root, "nowhere"), join(repo, "dangling"));
    symlinkSync(join(repo, "src"), join(root, "alias"));
    expect(await storage.resolvePath(join(root, "alias", "new.ts"))).toBe(join(repo, "src/new.ts"));
    await expect(storage.resolvePath("src/a")).rejects.toThrow("must be absolute");
    await expect(storage.resolvePath(join(repo, "dangling"))).rejects.toThrow("dangling symlink");
    await expect(storage.resolvePath(`${repo}/new/../x`)).rejects.toThrow("Invalid write path");
    writeFileSync(join(root, "real"), "");
    // The system follows the link first, and so do we.
    expect(await storage.resolvePath(`${root}/alias/../src/a`)).toBe(join(repo, "src/a"));
  });

  it("keeps a run, and refuses one it cannot read or that is too large", async () => {
    expect(await storage.load("lead")).toBeNull();
    await storage.save(run());
    expect(await new RunStorage(store, "x").load("lead")).toMatchObject({ leadId: "lead", tasks: [{ id: "t1" }, { id: "t2" }] });
    expect(storage.open()).toEqual(["lead"]);
    expect([storage.leadOf("s2"), storage.leadOf("lead")]).toEqual(["lead", undefined]);
    await storage.save(run({ status: "finished", tasks: run().tasks.map((task) => ({ ...task, status: "completed" })) }));
    expect(storage.open()).toEqual([]);
    await expect(storage.save(run({ error: "x".repeat(8_000_001) }))).rejects.toThrow("Orchestration history is too large");
    store.db.prepare("UPDATE orchestration_runs SET state=?").run(JSON.stringify({ version: 9, leadId: "lead", tasks: [] }));
    await expect(storage.load("lead")).rejects.toThrow("Unsupported orchestration history");
  });

  it("gives a checkout to one lead", async () => {
    expect(await storage.enable("lead", repo)).toBe("/opt/fibril-host");
    expect(storage.granted("lead")).toBe(true);
    await storage.enable("lead", repo);
    await expect(storage.enable("other", join(repo, "src"))).rejects.toThrow("already has an orchestrator");
    expect(storage.holder(join(repo, "src"))).toBe("lead");
    await expect(storage.enable("other", join(root, "gone"))).rejects.toThrow("Choose a project folder first");
    await storage.disable("lead");
    await storage.enable("other", join(repo, "src"));
    expect(storage.granted("lead")).toBe(false);
  });

  it("takes a deleted worker out of its run", async () => {
    await storage.save(run());
    storage.forget("s1");
    expect(await storage.load("lead")).toMatchObject({
      status: "stopped",
      error: "A worker conversation was deleted. Start a new run to continue.",
      tasks: [{ id: "t2", status: "cancelled", dependsOn: [] }],
    });
    expect(storage.leadOf("s1")).toBeUndefined();
    storage.forget("lead");
    expect(await storage.load("lead")).toBeNull();
    expect(storage.leadOf("s2")).toBeUndefined();
  });
});
