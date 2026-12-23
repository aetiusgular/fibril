import { afterEach, beforeEach, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({
  machine: undefined as { id: string; environmentId: string; name: string } | undefined,
  away: false,
  load: vi.fn(),
}));
vi.mock("./connections", () => ({
  knownRemoteMachine: () => probe.machine,
  remoteMachineTrouble: () => (probe.away ? { kind: "away", said: "" } : undefined),
  loadRemoteSession: probe.load,
}));

import { conversationToMarkdown } from "../../conversation-export/model/exportMarkdown";
import { keepChat, setKeptStore, type KeptChat } from "./keptChats";
import type { HostSession } from "./protocol";
import { readMachineChat } from "./readMachineChat";

const chat = (text: string) =>
  ({
    projectId: "p", revision: 3, status: "idle", updatedAt: Date.UTC(2026, 11, 23, 18, 44),
    session: { id: "s", cwd: "/home/ada/kit", harness: "pi", model: "pi:q", modelSettings: {}, runtimeMode: "supervised", title: "Gate", blocks: [{ id: "b", role: "assistant", text }] },
  }) as unknown as HostSession;

let kept: Map<string, KeptChat>;
beforeEach(() => {
  vi.useFakeTimers();
  probe.machine = { id: "m1", environmentId: "oslo", name: "oslo" };
  probe.away = false;
  probe.load.mockReset().mockResolvedValue(chat("The newest answer"));
  kept = new Map();
  setKeptStore({
    get: async (key) => kept.get(key),
    put: async (entry) => void kept.set(entry.key, entry),
    remove: async (keys) => keys.forEach((key) => kept.delete(key)),
    keys: async () => [...kept.keys()],
  });
});
afterEach(() => { setKeptStore(undefined); vi.useRealTimers(); });

const written = async () => conversationToMarkdown((await readMachineChat("oslo", "s"))!);

it("reads the chat from its machine, and says which that is", async () => {
  const text = await written();
  expect(probe.load).toHaveBeenCalledWith("m1", "s");
  expect(text).toContain("The newest answer");
  expect(text).toContain("- Project: `/home/ada/kit`\n- Machine: oslo\n");
});

it("writes the copy kept here while the machine is away, and says that it is one", async () => {
  keepChat("oslo", "s", chat("An earlier answer"));
  await vi.runAllTimersAsync();
  probe.away = true;
  const text = await written();
  expect(probe.load).not.toHaveBeenCalled();
  expect(text).toContain("An earlier answer");
  expect(text).toMatch(/- Machine: oslo, which couldn’t be reached\. This is the copy from 2026-12-23T18:44:00\.000Z/);

  // It can also go away in the middle.
  probe.away = false;
  probe.load.mockRejectedValue(new Error("connection reset"));
  expect(await written()).toContain("An earlier answer");
});

it("says why there is nothing to write when there is no copy either", async () => {
  probe.away = true;
  await expect(readMachineChat("oslo", "s")).rejects.toThrow("oslo can’t be reached right now, and no copy of this chat is kept here.");
  probe.machine = undefined;
  await expect(readMachineChat("oslo", "s")).rejects.toThrow(/can’t be reached right now/);
});
