import { expect, it, vi } from "vitest";
import { hasKept, holdUnsaved, keepUnsaved, onUnsavedTyping, parseUnsaved, saveUnsaved, takeKept, unsavedAmong, unsavedTyping } from "./unsavedText";

it("finds the text of an open editor, and of a tab not looked at since the last run", () => {
  const letGo = holdUnsaved("/a", { text: () => "typed", save: async () => true });
  keepUnsaved([{ path: "/b", text: "from before" }]);
  expect(unsavedAmong(["/a", "/b", "/b", "/c"])).toEqual([{ path: "/a", text: "typed" }, { path: "/b", text: "from before" }]);
  letGo();
  expect(takeKept("/b")).toBe("from before");
  expect(hasKept("/b")).toBe(false);
  expect(unsavedAmong(["/a", "/b"])).toEqual([]);
});

it("does not let an older editor of the same file drop the newer one's text", () => {
  const old = holdUnsaved("/a", { text: () => "old", save: async () => true });
  const now = holdUnsaved("/a", { text: () => "now", save: async () => true });
  old();
  expect(unsavedAmong(["/a"])).toEqual([{ path: "/a", text: "now" }]);
  now();
});

it("saves editors and kept text, and says when one failed", async () => {
  const write = vi.fn(async () => undefined);
  const letGo = holdUnsaved("/a", { text: () => "a", save: async () => false });
  keepUnsaved([{ path: "/b", text: "b" }]);
  expect(await saveUnsaved(["/a", "/b"], write)).toBe(false);
  expect(write).toHaveBeenCalledWith("/b", "b");
  expect(hasKept("/b")).toBe(false);
  letGo();
  expect(await saveUnsaved(["/a"], write)).toBe(true);
});

it("reads only what it can use from a saved workspace", () => {
  expect(parseUnsaved([{ path: "/a", text: "x" }, { path: "", text: "x" }, { path: "/b" }, null, 3])).toEqual([{ path: "/a", text: "x" }]);
  expect(parseUnsaved("no")).toEqual([]);
});

it("has the workspace saved while someone types, but not at every key", () => {
  vi.useFakeTimers();
  const save = vi.fn();
  const stop = onUnsavedTyping(save);
  for (let key = 0; key < 30; key += 1) {
    unsavedTyping();
    vi.advanceTimersByTime(100);
  }
  expect(save).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(5000);
  expect(save).toHaveBeenCalledTimes(2);
  stop();
  unsavedTyping();
  vi.advanceTimersByTime(5000);
  expect(save).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});
