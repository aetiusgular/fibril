// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

/** The module as a freshly started app has it: nothing in memory, only what was kept. */
async function restarted() {
  vi.resetModules();
  return import("./draftCache");
}
const DAY = 24 * 60 * 60_000;

beforeEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

it("brings back what was typed and not sent after a restart", async () => {
  const before = await restarted();
  before.setComposerDraft("a", "half a thought");
  before.setComposerDraft("b", "sent");
  before.setComposerDraft("b", "");
  const after = await restarted();
  expect(after.getComposerDraft("a")).toBe("half a thought");
  expect(after.getComposerDraft("b")).toBeUndefined();
});

it("does not bring back a message that was sent, or one of a deleted chat", async () => {
  const app = await restarted();
  app.setComposerDraft("a", "text");
  const next = await restarted();
  next.setComposerDraft("a", "");
  expect(next.getComposerDraft("a")).toBeUndefined();
  next.setComposerDraft("b", "text");
  next.clearComposerDraft("b");
  const last = await restarted();
  expect(last.getComposerDraft("a")).toBeUndefined();
  expect(last.getComposerDraft("b")).toBeUndefined();
});

it("forgets drafts nobody came back to, and skips what it cannot read", async () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  (await restarted()).setComposerDraft("old", "long ago");
  vi.setSystemTime(1_800_000_000_000 + 60 * DAY);
  localStorage.setItem("fibril.draft.bad", "{");
  const app = await restarted();
  app.setComposerDraft("new", "today");
  expect(app.getComposerDraft("old")).toBeUndefined();
  expect(app.getComposerDraft("bad")).toBeUndefined();
  expect(Object.keys(localStorage).filter((key) => key.startsWith("fibril.draft."))).toEqual(["fibril.draft.new"]);
});

it("remembers which files were attached, until they are taken off or sent", async () => {
  const file = (name: string, path?: string) => ({ id: name, name, mimeType: "text/plain", kind: "file" as const, size: 1, ...(path ? { path } : {}) });
  const app = await restarted();
  app.setComposerFiles("a", [file("notes.md", "/kit/notes.md"), { ...file("pasted.png"), data: "YWJj", previewUrl: "blob:1" }]);
  app.setComposerFiles("b", [file("b.md", "/kit/b.md")]);
  // While the app runs all of them are there, without the picture's dead URL.
  expect(app.getComposerFiles("a").map((one) => [one.name, one.data, one.previewUrl])).toEqual([["notes.md", undefined, undefined], ["pasted.png", "YWJj", undefined]]);
  const next = await restarted();
  // Typing before they are read again does not lose them.
  next.setComposerDraft("a", "look at this");
  const later = await restarted();
  expect([later.getComposerDraft("a"), later.getComposerPaths("a"), later.getComposerPaths("b")]).toEqual(["look at this", ["/kit/notes.md"], ["/kit/b.md"]]);
  later.setComposerFiles("a", []);
  later.clearComposerDraft("b");
  const last = await restarted();
  expect([last.getComposerDraft("a"), last.getComposerPaths("a"), last.getComposerPaths("b")]).toEqual(["look at this", [], []]);
});

it("goes on in memory when a draft cannot be kept", async () => {
  const app = await restarted();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  app.setComposerDraft("a", "text");
  expect(app.getComposerDraft("a")).toBe("text");
  vi.restoreAllMocks();
});
