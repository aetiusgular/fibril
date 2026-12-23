import { HARNESS_TITLE, type Session } from "../../sessions/model/session";
import type { FilePaneTab } from "../../workspace/model/layout";

/** Whose terminal it is: yours, or the harness that started the command in it. */
export function terminalWho(file: FilePaneTab, sessions: readonly Session[]): string {
  if (!file.command) return "yours";
  const session = sessions.find((entry) => entry.id === file.command!.sessionId);
  return session ? `started by ${HARNESS_TITLE[session.harness]}` : "from a closed chat";
}
