import { beforeEach, expect, it, vi } from "vitest";

const said = vi.hoisted(() => vi.fn());
const fs = vi.hoisted(() => ({ read: vi.fn(async () => "a\r\nb\r\n"), write: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ message: said }));
vi.mock("../../../platform/tauri/fs", async (original) => ({
  ...(await original<typeof import("../../../platform/tauri/fs")>()),
  notifyGitChanged: () => undefined, readTextFile: fs.read, writeTextFile: fs.write,
}));
import { settleUnsaved } from "./settleUnsaved";
import { hasKept, holdUnsaved, keepUnsaved } from "./unsavedText";

beforeEach(() => {
  said.mockReset();
  fs.write.mockClear();
});

it("does not ask when nothing is unsaved", async () => {
  expect(await settleUnsaved([])).toBe(true);
  expect(said).not.toHaveBeenCalled();
});

it("names one file, counts several, and closes only on Save or Don't save", async () => {
  const save = vi.fn(async () => true);
  const letGo = holdUnsaved("/p/plan.md", { text: () => "x", save });
  said.mockResolvedValue("Cancel");
  expect(await settleUnsaved([{ path: "/p/plan.md" }])).toBe(false);
  expect(said.mock.calls[0][1]).toMatchObject({ title: "Save changes to plan.md?", buttons: { yes: "Save", no: "Don't save", cancel: "Cancel" } });
  expect(save).not.toHaveBeenCalled();

  said.mockResolvedValue("Don't save");
  expect(await settleUnsaved([{ path: "/p/plan.md" }, { path: "/p/b.md" }])).toBe(true);
  expect(said.mock.calls[1][1].title).toBe("Save changes to 2 files?");
  expect(save).not.toHaveBeenCalled();

  said.mockResolvedValue("Save");
  expect(await settleUnsaved([{ path: "/p/plan.md" }])).toBe(true);
  expect(save).toHaveBeenCalledTimes(1);
  letGo();
});

it("stays open and says so when saving fails", async () => {
  const letGo = holdUnsaved("/p/plan.md", { text: () => "x", save: async () => false });
  said.mockResolvedValue("Save");
  expect(await settleUnsaved([{ path: "/p/plan.md" }])).toBe(false);
  expect(said).toHaveBeenLastCalledWith("The tab stays open with what you typed.", { title: "Could not save", kind: "error" });
  letGo();
});

it("saves text kept from the last run in the file's own line endings", async () => {
  keepUnsaved([{ path: "/p/old.txt", text: "a\nb\nc\n" }]);
  said.mockResolvedValue("Save");
  expect(await settleUnsaved([{ path: "/p/old.txt" }])).toBe(true);
  expect(fs.write).toHaveBeenCalledWith("/p/old.txt", "a\r\nb\r\nc\r\n");
  expect(hasKept("/p/old.txt")).toBe(false);
});
