import {
  newDefaultSession,
  type RuntimeMode,
  type Session,
} from "../../features/sessions/model/session";
import { worktreeFocus } from "../../features/source-control/model/worktreeFocus";
import { sameProjectPath } from "../../features/projects/model/recents";
import { loadShellSettings } from "../../features/chat-shell/model/shellSettings";

/** Session defaults can supply permissions, but the visible project owns cwd. */
export function newWorkspaceSession(
  project: string,
  runtimeMode?: RuntimeMode,
) {
  const focus = worktreeFocus(project);
  return {
    ...newDefaultSession(project, runtimeMode),
    ...(focus && !sameProjectPath(focus.path, project)
      ? { worktreeCwd: focus.path, branch: focus.branch ?? undefined }
      : {}),
  };
}

/** A new chat with what the settings say agents may do in new chats. */
export function newChatFromSettings(project: string): Session {
  return {
    ...newWorkspaceSession(project, loadShellSettings().access),
    accessFromSettings: true,
  };
}
