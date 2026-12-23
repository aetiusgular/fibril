import { beforeEach, expect, it, vi } from "vitest";
import type { Attachment, Block } from "../../sessions/model/session";

const fs = vi.hoisted(() => ({ saveGeneratedImage: vi.fn(), deleteGeneratedImages: vi.fn(), readBinaryFile: vi.fn() }));
vi.mock("../../../platform/tauri/fs", () => fs);
const { keepSentPictures } = await import("./sentPictures");

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const picture = (id: string, extra: Partial<Attachment> = {}): Attachment => ({ id, name: `${id}.png`, mimeType: "image/png", kind: "image", size: 9, data: PNG, ...extra });
const said = (...attachments: Attachment[]): Block => ({ id: "u", role: "user", text: "look", attachments });

let saved = 0;
beforeEach(() => {
  saved = 0;
  fs.saveGeneratedImage.mockReset();
  fs.saveGeneratedImage.mockImplementation(async () => ({ path: `/data/generated-images/${++saved}.png`, mimeType: "image/png", size: 9 }));
});

it("keeps one copy of a picture you sent, in the chat it belongs to", async () => {
  const blocks = [said(picture("a"), picture("b"))];
  expect([...(await keepSentPictures("chat", blocks))]).toEqual([["a", "/data/generated-images/1.png"], ["b", "/data/generated-images/2.png"]]);
  expect(fs.saveGeneratedImage).toHaveBeenCalledWith({ data: PNG, name: "sent-picture", sessionId: "chat" });
  // The chat is saved many times over; the copy is made once.
  expect((await keepSentPictures("chat", blocks)).get("a")).toBe("/data/generated-images/1.png");
  expect(fs.saveGeneratedImage).toHaveBeenCalledTimes(2);
  // A branch of the chat has its own, since a chat's pictures go when it is deleted.
  expect((await keepSentPictures("branch", blocks)).get("a")).toBe("/data/generated-images/3.png");
});

it("leaves alone what is no picture, is kept already, or cannot be saved", async () => {
  const blocks = [said(picture("file", { kind: "file" }), picture("old", { kept: "/x.png" }), picture("gone", { data: undefined }))];
  expect((await keepSentPictures("chat", blocks)).size).toBe(0);
  expect(fs.saveGeneratedImage).not.toHaveBeenCalled();
  fs.saveGeneratedImage.mockRejectedValueOnce(new Error("disk full"));
  expect((await keepSentPictures("chat", [said(picture("c"))])).size).toBe(0);
  // It tries again with the next save.
  expect((await keepSentPictures("chat", [said(picture("c"))])).size).toBe(1);
});
