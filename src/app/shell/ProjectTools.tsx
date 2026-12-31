import { memo, useRef } from "react";
import { createPortal } from "react-dom";
import { remotePendingWorktree, remoteSessionFor, useRemoteProjectSessions } from "../../features/connections/model/connections";
import { parseRemotePath, remotePath, remoteProjectFor } from "../../features/connections/model/remoteProjects";
import type { OpenFileFn } from "../../features/search/model/search";
import { FileTree } from "../../features/files/ui/FileTree";
import { ProjectSearch } from "../../features/projects/ui/ProjectSearch";
import { isRemoteProjectPath, looksLikeProject } from "../../features/projects/model/recents";
import { useGitFileStatuses } from "../../features/source-control/hooks/useGitFileStatuses";
import { GitHistoryGraph } from "../../features/source-control/ui/GitHistoryGraph";
import { SourceControl } from "../../features/source-control/ui/SourceControl";
import type { BranchChat } from "../../features/chat-shell/ui/PlaceBar";
import type { HarnessId } from "../../features/sessions/model/session";
import type { HelperTarget } from "../../integrations/harness/core/helperPrompt";
import type { GitFileDiffKind, GitHistoryCommit } from "../../platform/tauri/fs";

/** Files, changes and history of the project in front, put into the right panel. */
export const ProjectTools = memo(function ProjectTools({ host, tab, cwd, gitCwd, rootLabel, activeSessionId, branchChat, searching, onSearching, searchFocusToken, onOpenFile, onOpenTerminal, onFileMoved, onFileDeleted, onOpenDiff, onOpenAllChanges, onOpenCommit, selectedPath, selectedKind, selectedSha, textHarness }: {
  host: HTMLElement | null;
  /** The one on screen, or null while the panel is closed or shows something else. */
  tab: "files" | "changes" | "graph" | null;
  cwd: string;
  gitCwd?: string;
  rootLabel?: string;
  activeSessionId?: string;
  branchChat?: BranchChat;
  searching: boolean;
  onSearching: (open: boolean) => void;
  searchFocusToken: number;
  onOpenFile: OpenFileFn;
  onOpenTerminal: (cwd: string) => void;
  onFileMoved: (from: string, to: string) => void;
  onFileDeleted: (path: string) => void;
  onOpenDiff: (path: string, kind?: GitFileDiffKind, pin?: boolean) => void;
  onOpenAllChanges: (kind: GitFileDiffKind) => void;
  onOpenCommit: (commit: GitHistoryCommit, pin?: boolean) => void;
  selectedPath?: string;
  selectedKind?: GitFileDiffKind;
  selectedSha?: string;
  textHarness?: HarnessId | HelperTarget;
}) {
  const there = isRemoteProjectPath(cwd);
  const remote = useRemoteProjectSessions(cwd, there);
  const project = there ? remoteProjectFor(cwd) : undefined;
  // A chat on a machine may work in a folder of its own.
  const chat = activeSessionId ? remoteSessionFor(activeSessionId) : undefined;
  const chatCwd =
    remote.sessions.find((session) => session.id === chat)?.cwd ??
    (activeSessionId ? remotePendingWorktree(activeSessionId) : undefined) ??
    (there && gitCwd && gitCwd !== cwd ? (parseRemotePath(gitCwd)?.hostPath ?? gitCwd) : undefined);
  const root = project ? remotePath(project.environmentId, chatCwd ?? project.cwd) : gitCwd || cwd;
  const shown = looksLikeProject(cwd) ? tab : null;
  // The tree stays as it is behind another tab, and follows the chat only when it is looked at.
  const tree = useRef<{ cwd: string; rootLabel?: string } | null>(null);
  if (shown === "files") tree.current = { cwd: root, rootLabel };
  const gitStatuses = useGitFileStatuses(root, shown === "files");
  if (!host || !shown) return null;
  return createPortal(
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${shown === "files" ? "" : "hidden"}`}>
        {searching ? (
          <ProjectSearch cwd={root} focusToken={searchFocusToken} onOpenFile={onOpenFile} onClose={() => onSearching(false)} />
        ) : tree.current ? (
          <FileTree
            key={tree.current.cwd} cwd={tree.current.cwd} rootLabel={tree.current.rootLabel}
            onOpenFile={onOpenFile} onOpenTerminal={there ? undefined : onOpenTerminal} onFileMoved={onFileMoved} onFileDeleted={onFileDeleted}
            gitStatuses={gitStatuses}
          />
        ) : null}
      </div>
      {shown === "changes" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <SourceControl
            cwd={root} chat={chat} branchChat={branchChat} enabled textHarness={textHarness}
            selectedPath={selectedPath} selectedKind={selectedKind} selectedSha={selectedSha}
            onOpenFile={onOpenDiff} onOpenAllChanges={onOpenAllChanges} onOpenCommit={onOpenCommit}
          />
        </div>
      ) : null}
      {shown === "graph" ? (
        <div role="tabpanel" aria-label="History" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <GitHistoryGraph cwd={root} enabled selectedSha={selectedSha} onOpenCommit={onOpenCommit} />
        </div>
      ) : null}
    </div>,
    host,
  );
});
