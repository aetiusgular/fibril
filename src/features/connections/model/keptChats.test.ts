import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetKeptChat, forgetKeptChats, keepChat, recallChat, setKeptStore, type KeptChat, type KeptStore } from "./keptChats";
import type { HostSession } from "./protocol";

const chat = (revision: number, more: Partial<HostSession["session"]> = {}, text = "Hello") =>
  ({
    projectId: "p", revision, status: "idle", updatedAt: 0,
    session: { id: "s", cwd: "/c", harness: "pi", model: "pi:q", modelSettings: {}, runtimeMode: "supervised", title: "T", blocks: [{ id: "b", role: "user", text }], ...more },
  }) as unknown as HostSession;

let kept: Map<string, KeptChat>;
let writes: number;
beforeEach(() => {
  vi.useFakeTimers();
  kept = new Map();
  writes = 0;
  const store: KeptStore = {
    get: async (key) => kept.get(key),
    put: async (entry) => { writes++; kept.set(entry.key, entry); },
    remove: async (keys) => { for (const key of keys) kept.delete(key); },
    keys: async () => [...kept.values()].sort((a, b) => a.at - b.at).map(({ key }) => key),
  };
  setKeptStore(store);
});
afterEach(() => vi.useRealTimers());

it("gives a chat back as it was last", async () => {
  keepChat("rig", "s", chat(3));
  await vi.runAllTimersAsync();
  expect(await recallChat("rig", "s")).toEqual(chat(3));
  expect(await recallChat("vps", "s")).toBeUndefined();
});

it("writes a chat at work now and then, and its end soon", async () => {
  for (let revision = 1; revision <= 20; revision++) {
    keepChat("rig", "s", chat(revision, { busy: true }));
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(writes).toBeLessThanOrEqual(3);
  const before = writes;
  keepChat("rig", "s", chat(21));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(writes).toBe(before + 1);
  expect((await recallChat("rig", "s"))?.revision).toBe(21);
  // Nothing new, so nothing to write.
  keepChat("rig", "s", chat(21));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(writes).toBe(before + 1);
});

it("leaves the pictures out of a very large chat, and keeps none that is larger still", async () => {
  const picture = { id: "a", kind: "image", name: "a.png", size: 9_000_000, data: "x".repeat(9_000_000) };
  keepChat("rig", "s", chat(1, { blocks: [{ id: "b", role: "user", text: "See", attachments: [picture] }] as never }));
  await vi.runAllTimersAsync();
  const block = (await recallChat("rig", "s"))!.session.blocks[0];
  expect(block.text).toBe("See");
  expect(block.attachments![0]).not.toHaveProperty("data");
  keepChat("rig", "s", chat(2, {}, "y".repeat(30_000_000)));
  await vi.runAllTimersAsync();
  expect((await recallChat("rig", "s"))!.revision).toBe(1);
});

it("keeps the newest chats only", async () => {
  for (let i = 0; i < 70; i++) {
    keepChat("rig", `s${i}`, chat(1));
    await vi.advanceTimersByTimeAsync(2_000);
  }
  expect(kept.size).toBe(60);
  expect(await recallChat("rig", "s9")).toBeUndefined();
  expect(await recallChat("rig", "s69")).toBeDefined();
});

it("forgets a deleted chat and all chats of a machine that was removed", async () => {
  keepChat("rig", "a", chat(1));
  keepChat("rig", "b", chat(1));
  keepChat("vps", "a", chat(1));
  await vi.runAllTimersAsync();
  // One that was about to be written must not come back either.
  keepChat("rig", "a", chat(2));
  forgetKeptChat("rig", "a");
  await vi.runAllTimersAsync();
  expect([...kept.keys()].sort()).toEqual(["rig/b", "vps/a"]);
  forgetKeptChats("rig");
  await vi.runAllTimersAsync();
  expect([...kept.keys()]).toEqual(["vps/a"]);
});

it("goes on without a place to keep them", async () => {
  setKeptStore(undefined);
  keepChat("rig", "s", chat(1));
  await vi.runAllTimersAsync();
  expect(await recallChat("rig", "s")).toBeUndefined();
});
