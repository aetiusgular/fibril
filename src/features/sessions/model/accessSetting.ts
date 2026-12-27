import { isBlankSession } from "../../projects/model/projectReturn";
import { isRemoteProjectPath } from "../../projects/model/recents";
import type { RuntimeMode, Session } from "./session";

/**
 * The chats after the setting for new chats became `access`. One that took its access
 * from there and has no message yet follows, to more and to less. A chat that has
 * begun keeps what it has, and so does one where the person picked.
 */
export function followAccessSetting(
  sessions: Session[],
  access: RuntimeMode,
): Session[] {
  const follows = (session: Session) =>
    session.accessFromSettings === true &&
    session.runtimeMode !== access &&
    isBlankSession(session) &&
    // An agent knows this chat already: its messages were taken back.
    !session.providerSessionId &&
    // Its own machine keeps what holds there.
    !isRemoteProjectPath(session.cwd);
  return sessions.some(follows)
    ? sessions.map((session) =>
        follows(session) ? { ...session, runtimeMode: access } : session,
      )
    : sessions;
}
