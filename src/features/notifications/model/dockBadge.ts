import { loadChatLayout } from "../../chat-shell/model/chatLayout";
import { showsBadge } from "../../chat-shell/model/shellSettings";
import { invoke } from "@tauri-apps/api/core";
import { sessionNeedsInput, type Session } from "../../sessions/model/session";

let lastCount = -1;

/** Push the pending-approval count to the macOS Dock badge. */
export function syncDockBadge(sessions: Session[]): void {
  let count = 0;
  if (loadChatLayout() && !showsBadge("needs")) sessions = [];
  for (const session of sessions) {
    if (sessionNeedsInput(session)) count++;
  }
  if (count === lastCount) return;
  lastCount = count;
  void invoke("set_dock_badge", { count }).catch(() => {});
}
