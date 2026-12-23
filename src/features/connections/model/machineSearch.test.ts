import { afterEach, beforeEach, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({
  machines: [] as Array<{ id: string; environmentId: string; name: string }>,
  away: new Set<string>(),
  ask: vi.fn(),
  rows: new Map<string, { cwd: string; archived?: boolean }>(),
}));
vi.mock("./connections", () => ({
  knownRemoteMachines: () => probe.machines,
  remoteMachineTrouble: (id: string) => (probe.away.has(id) ? { kind: "away", said: "" } : undefined),
  remoteRequest: probe.ask,
}));
vi.mock("./machineChats", () => ({
  machineChat: (id: string) => {
    const row = probe.rows.get(id);
    return row && { row: { id, harness: "pi", title: `Title of ${id}`, updatedAt: 5, ...row } };
  },
}));

import { keepChat, setKeptStore, type KeptChat } from "./keptChats";
import { searchMachineChats } from "./machineSearch";

let kept: Map<string, KeptChat>;
beforeEach(() => {
  probe.machines = [{ id: "m1", environmentId: "rig", name: "rig" }, { id: "m2", environmentId: "vps", name: "vps" }];
  probe.away.clear();
  probe.ask.mockReset();
  probe.rows = new Map([["a", { cwd: "remote://rig/kit" }], ["b", { cwd: "remote://vps/site", archived: true }]]);
  kept = new Map();
  setKeptStore({
    get: async (key) => kept.get(key),
    put: async (entry) => void kept.set(entry.key, entry),
    remove: async (keys) => keys.forEach((key) => kept.delete(key)),
    keys: async () => [...kept.keys()],
  });
});
afterEach(() => { setKeptStore(undefined); vi.useRealTimers(); });

const hit = (sessionId: string, more = {}) => ({ kind: "message", sessionId, projectId: "p", harness: "pi", title: "T", updatedAt: 9, blockId: "1", role: "user", preview: "the needle", ...more });

it("asks every machine, and puts each chat where the list has it", async () => {
  probe.ask.mockImplementation(async (id: string) => ({ hits: [hit(id === "m1" ? "a" : "b", id === "m2" ? { archived: true } : {}), hit("gone")], truncated: id === "m2" }));
  const found = await searchMachineChats("needle");
  expect(probe.ask).toHaveBeenCalledWith("m1", "sessions.search", { query: "needle" });
  expect(found.truncated).toBe(true);
  // A chat this app does not know of yet could not be opened.
  expect(found.hits.map(({ sessionId, cwd, archived }) => [sessionId, cwd, archived])).toEqual([["a", "remote://rig/kit", undefined], ["b", "remote://vps/site", true]]);
});

it("looks through what was kept here of a machine that gives no answer", async () => {
  vi.useFakeTimers();
  keepChat("rig", "a", { projectId: "p", revision: 1, status: "idle", updatedAt: 1, session: { id: "a", blocks: [{ id: "x", role: "user", text: "Where is the NEEDLE?" }, { id: "y", role: "assistant", text: "Not here" }] } } as never);
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  probe.away.add("m1");
  // An older program on a machine does not know the question.
  probe.ask.mockRejectedValue("Host rejected request: Unsupported host method");
  const { hits } = await searchMachineChats("needle");
  expect(probe.ask.mock.calls.map(([id]) => id)).toEqual(["m2"]);
  expect(hits).toEqual([{ kind: "message", sessionId: "a", cwd: "remote://rig/kit", harness: "pi", title: "Title of a", updatedAt: 5, blockId: "x", role: "user", preview: "Where is the NEEDLE?" }]);
});

it("finds nothing without a machine or a text", async () => {
  expect((await searchMachineChats("  ")).hits).toEqual([]);
  probe.machines = [];
  expect((await searchMachineChats("needle")).hits).toEqual([]);
  expect(probe.ask).not.toHaveBeenCalled();
});
