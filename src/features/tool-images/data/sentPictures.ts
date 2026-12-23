import { saveGeneratedImage } from "../../../platform/tauri/fs";
import type { Block } from "../../sessions/model/session";
import { MAX_TOOL_IMAGE_DATA_CHARS } from "../model/toolImages";
import { pngBase64 } from "./imageCodec";

/** Copies made since the app started, by chat and attachment. */
const copies = new Map<string, Promise<string | null>>();

/**
 * Keeps the app's own copy of each picture you sent, so the chat still shows
 * it after a restart: a pasted picture has no file, and one that has may be
 * gone by then. The copies lie with the chat's other pictures and are deleted
 * with it. Answers where they are, by attachment.
 */
export async function keepSentPictures(sessionId: string, blocks: readonly Block[]): Promise<Map<string, string>> {
  const kept = new Map<string, string>();
  for (const block of blocks) {
    if (block.role !== "user") continue;
    for (const { id, kind, data, mimeType, kept: before } of block.attachments ?? []) {
      if (kind !== "image" || !data || before || data.length > MAX_TOOL_IMAGE_DATA_CHARS) continue;
      const key = `${sessionId} ${id}`;
      const copy = copies.get(key) ?? save(sessionId, data, mimeType);
      copies.set(key, copy);
      const path = await copy;
      if (path) kept.set(id, path);
      else copies.delete(key);
    }
  }
  return kept;
}

async function save(sessionId: string, data: string, mimeType: string): Promise<string | null> {
  try {
    const png = await pngBase64(data, mimeType);
    return png ? (await saveGeneratedImage({ data: png, name: "sent-picture", sessionId })).path : null;
  } catch {
    return null;
  }
}
