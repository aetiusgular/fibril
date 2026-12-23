import { ask } from "@tauri-apps/plugin-dialog";

/** The question before one chat is deleted (Mac test 11.T2.6). */
export const DELETE_CHAT_QUESTION = "Delete this chat? This cannot be undone.";

export function deleteChatsQuestion(count: number): string {
  return count === 1
    ? DELETE_CHAT_QUESTION
    : `Delete ${count} chats? This cannot be undone.`;
}

type Named = {
  title?: string;
  /** Where the chat is, when that is not this computer. */
  machine?: string;
};

function deleteNamedChatQuestion({ title, machine }: Named): string {
  const name = !title
    ? "this chat"
    : `“${title.length > 80 ? `${title.slice(0, 79).trimEnd()}…` : title}”`;
  return `Delete ${name}${machine ? ` from ${machine}` : ""}? This cannot be undone.`;
}

/**
 * Ask before deleting chats, in the native sheet: `window.confirm` is
 * swallowed when a macOS menu accelerator fires. A failed dialog reads as No.
 */
export async function confirmDeleteChats(
  count: number,
  chat: Named = {},
): Promise<boolean> {
  if (count <= 0) return false;
  try {
    return await ask(count === 1 ? deleteNamedChatQuestion(chat) : deleteChatsQuestion(count), {
      title: "Fibril",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Keep",
    });
  } catch {
    return false;
  }
}
