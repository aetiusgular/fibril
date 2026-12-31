// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
import { storeCatalog } from "../connections/model/machineModels";
import { loadMachineUsage, onceEach } from "./machineUsage";
import { costByModel } from "./usageCost";

const turn = (at: number, more = {}) => ({ cwd: "/srv/kit", harness: "pi", model: "pi:big", at, tokens: 100, input: 100, output: 0, cacheRead: 0, cacheWrite: 0, ...more });
const machine = (id: string, name: string) => ({ id, name, environmentId: name.toLowerCase(), endpoint: "x" }) as never;
let turns: Record<string, unknown>;
beforeEach(() => {
  localStorage.clear();
  invoke.mockReset().mockImplementation(async (command: string, args?: { machineId: string; method: string }) => {
    if (command === "remote_machines") return [machine("m1", "Oslo"), machine("m2", "Bergen"), machine("m3", "Away")];
    if (args!.machineId === "m3") throw new Error("Machine is unreachable.");
    if (args!.method === "environment.describe") return { capabilities: args!.machineId === "m2" ? [] : ["usage.turns"] };
    return turns[args!.machineId];
  });
});

it("reads the turns of each machine once, under its own folders, and says who is missing", async () => {
  turns = { m1: [turn(1), turn(2)] };
  storeCatalog("oslo", { models: { pi: [{ id: "pi:big", harness: "pi", name: "Big 7B", nativeId: "big", place: "local" }] }, errors: {} } as never);
  // The same machine added twice, by two addresses.
  const found = await loadMachineUsage([machine("m1", "Oslo"), machine("m9", "Oslo"), machine("m2", "Bergen"), machine("m3", "Away")], 0);
  expect(found.turns.map(({ at, cwd, name, local }) => [at, cwd, name, local])).toEqual([[1, "remote://oslo/srv/kit", "Big 7B", true], [2, "remote://oslo/srv/kit", "Big 7B", true]]);
  expect(found.asleep).toEqual(["Away"]);
  expect(found.outdated).toEqual(["Bergen"]);
  expect(costByModel(found.turns, null, () => false)[0].name).toBe("Big 7B");
});

it("counts a turn once that is here and on a machine, and keeps those that only look alike", () => {
  const here = [turn(1, { cwd: "/a" })] as never[];
  const there = [turn(1), turn(1, { model: "pi:small" }), turn(2)] as never[];
  expect(onceEach(here, there).map(({ at, model, cwd }) => [at, model, cwd])).toEqual([[1, "pi:big", "/a"], [1, "pi:small", "/srv/kit"], [2, "pi:big", "/srv/kit"]]);
});
