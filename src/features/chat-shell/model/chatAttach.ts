/**
 * Hands a picture or a quote to a chat box from anywhere in the window: the
 * picture viewer, the browser, the emulator. The box takes it when it is on
 * screen; until then it waits here.
 */
export type ChatDrop = { files: File[]; text?: string };

const waiting = new Map<string, ChatDrop[]>();
const boxes = new Map<string, Set<(drop: ChatDrop) => void>>();

export function sendToChatBox(sessionId: string, drop: ChatDrop) {
  const box = [...(boxes.get(sessionId) ?? [])].pop();
  if (box) box(drop);
  else waiting.set(sessionId, [...(waiting.get(sessionId) ?? []), drop]);
}

/** The chat something goes to: the one used last, else one on screen, else the last one opened. */
export function chatToHandTo(open: readonly { id: string; onScreen: boolean }[], last?: string): string | undefined {
  if (open.some((chat) => chat.id === last)) return last;
  return (open.find((chat) => chat.onScreen) ?? open[open.length - 1])?.id;
}

export function registerChatBox(sessionId: string, take: (drop: ChatDrop) => void): () => void {
  const mine = boxes.get(sessionId) ?? new Set();
  mine.add(take);
  boxes.set(sessionId, mine);
  const left = waiting.get(sessionId);
  waiting.delete(sessionId);
  left?.forEach(take);
  return () => {
    mine.delete(take);
    if (mine.size === 0) boxes.delete(sessionId);
  };
}
