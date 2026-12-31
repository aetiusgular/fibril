// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import type { Attachment } from "./session";

const pasted = { id: "p", name: "shot.png", mimeType: "image/png", kind: "image", size: 3, data: "AAA" } as Attachment;
beforeEach(() => { localStorage.clear(); vi.resetModules(); });
const windowOf = () => { vi.resetModules(); return import("./putAside"); };

it("gives a pasted picture back in another window of the running app", async () => {
  const one = await windowOf();
  // The box writes a pasted picture to disk first (Composer.aside.test.ts), so it has a path here.
  expect(one.putAside("look at this", [{ ...pasted, path: "/tmp/fibril-attachments/pasted.png" }])).toBeNull();
  const two = await windowOf();
  const [taken] = two.asideMessages();
  const back = two.asideFiles(taken);
  expect("files" in back ? back.files.length : back.paths.length).toBe(1);
});

it("keeps the words of both windows", async () => {
  const one = await windowOf();
  const two = await windowOf();
  one.asideMessages(); two.asideMessages();
  one.putAside("from one", []);
  two.putAside("from two", []);
  one.putAside("one again", []);
  expect(two.asideMessages().map(({ text }) => text)).toEqual(["one again", "from two", "from one"]);
  two.dropAside(two.asideMessages()[1].id);
  expect(one.asideMessages().map(({ text }) => text)).toEqual(["one again", "from one"]);
});
