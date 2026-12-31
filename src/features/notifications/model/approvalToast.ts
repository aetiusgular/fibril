import { leafIds, type WorkspaceTab } from "../../workspace/model/layout";
import type { Block, Session } from "../../sessions/model/session";
import { toolCallLabel } from "../../sessions/model/transcriptActivity";

export type PendingApprovalNotice = {
  sessionId: string;
  requestId: number;
  label: string;
  kind: "approval" | "question";
  block?: Block;
};

/** Latest undecided approval or clarifying question in a session, if any. */
export function pendingApprovalForSession(
  session: Session,
): PendingApprovalNotice | null {
  if (session.pendingQuestion) {
    return {
      sessionId: session.id,
      requestId: session.pendingQuestion.requestId,
      label:
        session.pendingQuestion.title ||
        session.pendingQuestion.questions[0]?.prompt ||
        "Question",
      kind: "question",
    };
  }
  for (let i = session.blocks.length - 1; i >= 0; i--) {
    const block = session.blocks[i];
    if (!block.approval || block.approval.decided) continue;
    return {
      sessionId: session.id,
      requestId: block.approval.requestId,
      label: toolCallLabel(block, session.cwd),
      kind: "approval",
      block,
    };
  }
  return null;
}

/** True when the conversation pane for this session is focused and active. */
export function isSessionConversationFocused(
  sessionId: string,
  activeTabId: string,
  tabs: WorkspaceTab[],
  composerFocused: boolean,
): boolean {
  const tab = tabs.find((entry) => entry.id === activeTabId);
  if (!tab) return false;
  if (!leafIds(tab.layout).includes(sessionId)) return false;
  if (tab.focusedId !== sessionId) return false;
  return composerFocused;
}

export function hiddenApprovalNotices(
  sessions: Session[],
  activeTabId: string,
  tabs: WorkspaceTab[],
  composerFocused: boolean,
  /** The chats on screen, where panes show several: each has its own card in view. */
  onScreen?: ReadonlySet<string>,
  /** Whether the person answers this worker, and not its lead. */
  isForPerson: (worker: Session) => boolean = () => false,
): Array<PendingApprovalNotice & { session: Session }> {
  const notices: Array<PendingApprovalNotice & { session: Session }> = [];
  for (const session of sessions) {
    if (session.inboxAsk) continue;
    // A worker answers to its lead, unless the person chose to answer it.
    if (session.orchestrationLeadId && !isForPerson(session)) continue;
    const pending = pendingApprovalForSession(session);
    if (!pending) continue;
    const inView = onScreen
      ? onScreen.has(session.id) ||
        // The card of its lead asks there.
        onScreen.has(session.orchestrationLeadId ?? "")
      : isSessionConversationFocused(
          session.id,
          activeTabId,
          tabs,
          composerFocused,
        );
    if (inView) continue;
    notices.push({ ...pending, session });
  }
  return notices;
}
