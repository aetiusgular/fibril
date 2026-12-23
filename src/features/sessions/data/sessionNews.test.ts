import { beforeEach, expect, it, vi } from "vitest";
import type { SessionSummary } from "./sessionStore";

/** The app's event bus: every window hears every event, its own included. */
const bus = vi.hoisted(() => ({ handlers: new Set<(event: { payload: unknown }) => void>() }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: async (_: string, payload: unknown) => bus.handlers.forEach((handle) => handle({ payload: structuredClone(payload) })),
  listen: async (_: string, handle: (event: { payload: unknown }) => void) => {
    bus.handlers.add(handle);
    return () => bus.handlers.delete(handle);
  },
}));
async function openWindow() {
  vi.resetModules();
  return import("./sessionNews");
}
const summary = (id: string) => ({ id, title: "Chat", updatedAt: 5 }) as unknown as SessionSummary;
const settled = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => bus.handlers.clear());

it("tells the other windows about a saved chat, and not itself", async () => {
  const [a, b] = [await openWindow(), await openWindow()];
  const [heardA, heardB] = [vi.fn(), vi.fn()];
  a.onOtherWindows(heardA, vi.fn());
  b.onOtherWindows(heardB, vi.fn());
  await settled();
  a.tellOtherWindows({ kind: "saved", id: "s", summary: summary("s"), busy: false });
  await settled();
  expect(heardA).not.toHaveBeenCalled();
  expect(heardB).toHaveBeenCalledTimes(1);
  expect(heardB.mock.calls[0][0]).toMatchObject({ kind: "saved", id: "s", summary: { updatedAt: 5 } });
});

it("knows which chats work in another window, and forgets one that went quiet", async () => {
  const [a, b] = [await openWindow(), await openWindow()];
  const heard = vi.fn();
  b.onOtherWindows(heard, vi.fn());
  await settled();
  a.tellOtherWindows({ kind: "saved", id: "s", summary: summary("s"), busy: true });
  await settled();
  expect(b.worksElsewhere("s")).toBe(true);
  expect([...b.chatsElsewhere().keys()]).toEqual(["s"]);
  expect(a.worksElsewhere("s")).toBe(false);
  // A window that was closed mid-turn never says it is done.
  expect(b.worksElsewhere("s", Date.now() + 2 * 60_000)).toBe(false);
  // One that works on for long says so now and then, and that is no news to read the chat for.
  heard.mockClear();
  a.tellOtherWindows({ kind: "working", id: "long", asks: false });
  await settled();
  expect(b.worksElsewhere("long")).toBe(true);
  expect(heard).not.toHaveBeenCalled();
  a.tellOtherWindows({ kind: "saved", id: "s", summary: summary("s"), busy: false });
  await settled();
  expect(b.worksElsewhere("s")).toBe(false);
  expect(b.chatsElsewhere().has("s")).toBe(false);
});

it("knows whether a chat waits for you in the other window", async () => {
  const [a, b] = [await openWindow(), await openWindow()];
  b.onOtherWindows(vi.fn(), vi.fn());
  await settled();
  const seen: (boolean | undefined)[] = [];
  b.subscribeElsewhere(() => seen.push(b.chatsElsewhere().get("s")));
  a.tellOtherWindows({ kind: "working", id: "s", asks: false });
  a.tellOtherWindows({ kind: "working", id: "s", asks: true });
  await settled();
  // A save on the way says nothing about the question that waits.
  a.tellOtherWindows({ kind: "saved", id: "s", summary: summary("s"), busy: true });
  await settled();
  expect(b.chatsElsewhere().get("s")).toBe(true);
  a.tellOtherWindows({ kind: "working", id: "s", asks: false });
  await settled();
  expect(seen).toEqual([false, true, false]);
});

it("passes on that a turn's changes were recorded, without taking the chat for a working one", async () => {
  const [a, b] = [await openWindow(), await openWindow()];
  const heard = vi.fn();
  b.onOtherWindows(heard, vi.fn());
  await settled();
  a.tellOtherWindows({ kind: "reviewed", id: "s" });
  await settled();
  expect(heard).toHaveBeenCalledWith(expect.objectContaining({ kind: "reviewed", id: "s" }));
  expect(b.worksElsewhere("s")).toBe(false);
});

it("a window that just loaded learns which chats the others work on", async () => {
  const a = await openWindow();
  a.onOtherWindows(vi.fn(), () => a.tellOtherWindows({ kind: "working", id: "s", asks: true }));
  await a.othersHeard();
  const b = await openWindow();
  b.onOtherWindows(vi.fn(), vi.fn());
  await b.othersHeard();
  expect([...b.chatsElsewhere()]).toEqual([["s", true]]);
});

it("stops listening when asked", async () => {
  const [a, b] = [await openWindow(), await openWindow()];
  const heard = vi.fn();
  const stop = b.onOtherWindows(heard, vi.fn());
  await settled();
  stop();
  await settled();
  a.tellOtherWindows({ kind: "gone", id: "s" });
  await settled();
  expect(heard).not.toHaveBeenCalled();
});
