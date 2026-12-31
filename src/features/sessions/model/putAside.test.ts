// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import type { Attachment } from "./session";

const file = { id: "f", name: "a.png", mimeType: "image/png", kind: "image", size: 3, path: "/a.png", data: "AAA", previewUrl: "blob:x" } as Attachment;
const pasted = { ...file, id: "p", path: undefined } as Attachment;
beforeEach(() => { localStorage.clear(); vi.resetModules(); });
const load = () => import("./putAside");

it("keeps a message with its files, newest first, until it is taken", async () => {
  const { putAside, asideMessages, asideFiles, dropAside } = await load();
  expect(putAside("one", [])).toBeNull();
  expect(putAside("two", [file, pasted])).toBeNull();
  const [two, one] = asideMessages();
  expect([two.text, one.text]).toEqual(["two", "one"]);
  const kept = asideFiles(two) as { files: Attachment[] };
  expect(kept.files.map((each) => [each.id, each.data, each.previewUrl])).toEqual([["f", "AAA", undefined], ["p", "AAA", undefined]]);
  dropAside(two.id);
  expect(asideMessages()).toHaveLength(1);
});

it("comes back after a restart with the paths of its files", async () => {
  (await load()).putAside("two", [file, pasted]);
  expect(localStorage.getItem("fibril.aside")).not.toContain("AAA");
  vi.resetModules();
  const { asideMessages, asideFiles } = await load();
  expect(asideFiles(asideMessages()[0])).toEqual({ paths: ["/a.png"] });
});

it("says why it could not keep one, and drops none for it", async () => {
  const { putAside, asideMessages } = await load();
  expect(putAside("  ", [])).toMatch(/nothing/);
  for (let at = 0; at < 50; at += 1) putAside(`${at}`, []);
  expect(putAside("one more", [])).toMatch(/50 messages/);
  expect(asideMessages().at(-1)!.text).toBe("0");
});

it("leaves the message where it is when storage is full, and reads anything as no list", async () => {
  const { putAside, asideMessages } = await load();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
  expect(putAside("one", [])).toMatch(/no room/);
  vi.unstubAllGlobals();
  for (const broken of ["{", "null", "3", '[null,{"id":1},{"id":"a","text":"ok","files":[1]}]']) { localStorage.setItem("fibril.aside", broken); asideMessages(); }
  expect(asideMessages()).toEqual([{ id: "a", text: "ok", files: [], at: 0 }]);
});
