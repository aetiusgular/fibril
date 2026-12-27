import type { RuntimeMode, Session } from "./session";

/** The chats after the setting for new chats became `access`. */
export function followAccessSetting(
  sessions: Session[],
  _access: RuntimeMode,
): Session[] {
  return sessions;
}
