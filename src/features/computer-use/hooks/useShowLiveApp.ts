import { useEffect, useRef } from "react";
import { useShellSettings } from "../../chat-shell/model/shellSettings";
import type { Session } from "../../sessions/model/session";
import { chatRunning, useComputerUseVersion } from "../model/client";

/** The message whose agent works in an app right now, by its id. */
function workingOn(chat: Session): string | null {
  for (let at = chat.blocks.length - 1, used = false; at >= 0; at--) {
    const block = chat.blocks[at];
    if (block.tool?.kind === "computer-use") used = true;
    if (block.role === "user" && !block.sentAt) return used ? block.id : null;
  }
  return null;
}

/** Shows the live picture when the agent of the chat in front starts to use an app: once for each message, so closing it holds. */
export function useShowLiveApp(chat: Session | null | undefined, show: () => void): void {
  useComputerUseVersion();
  const { live } = useShellSettings();
  const shown = useRef(new Set<string>());
  const turn = live && chat?.busy && chatRunning(chat.id) ? workingOn(chat) : null;
  const key = turn && chat ? `${chat.id}:${turn}` : null;
  useEffect(() => {
    if (!key || shown.current.has(key)) return;
    shown.current.add(key);
    show();
  }, [key, show]);
}
