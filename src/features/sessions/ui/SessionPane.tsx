import { GripVertical, X } from "../../../shared/ui/icons";
import { useSessionSnapshot } from "../model/sessionStateStore";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Composer } from "./Composer";
import type { RemoteFeatures } from "../../connections/model/protocol";
import type { Worktree } from "../../source-control/model/worktrees";
import {
  orchestrationCheckoutCwd,
  orchestrator,
  sameCheckout,
} from "../../orchestration/model/orchestration";
import { DiscussionEmpty } from "./DiscussionEmpty";
import { LinkedWorkItemUpdateNotice } from "../../inbox/ui/LinkedWorkItemUpdateNotice";
import { SessionReview } from "./SessionReview";
import { sessionEditPaths } from "../model/checkpointEdits";
import { PromptOutline } from "./PromptOutline";
import {
  canCompactHarnessContext,
  type ApprovalDecision,
  type UserQuestionReply,
} from "../../../integrations/harness";
import type { ApprovalOptions } from "../../tool-access/model/networkApproval";
import {
  looksLikeProject,
  type RecentProject,
} from "../../projects/model/recents";
import {
  sessionDisplayTitle,
  sessionDraftBlock,
  sessionWorkCwd,
  type Attachment,
  type Block,
  type HarnessId,
  type LinkedWorkItem,
  type ModelTarget,
  type PlanBuildTarget,
  type RuntimeMode,
  type Session,
  type ToolAccess,
  type WorkspaceMode,
  type ComposerTurnOptions,
} from "../model/session";
import { sessionHasBtwThreads, supportsBtwHarness } from "../model/btw";
import { BtwSheet, useBtwConversation } from "./BtwSheet";
import { TranscriptWithApprovalRules } from "../../tool-access/ui/TranscriptWithApprovalRules";
import { useSessionApprovalRules } from "../../tool-access/ui/approvalRules";
import type { ByItself } from "../model/session";
import { planWaits } from "../model/automaticMessage";
import type { SessionToolsPatch } from "../../session-tools/model/harnessInput";
import { PooledTranscript, type TranscriptPool } from "./TranscriptPool";
import { TranscriptFind } from "./TranscriptFind";
import {
  TranscriptJumpToBottom,
  useTranscriptJumpVisibility,
} from "./TranscriptJumpToBottom";
import {
  clearTranscriptJump,
  peekTranscriptJump,
  subscribeTranscriptJump,
} from "../model/transcriptJump";
import { EmptySession } from "./EmptySession";
import { useComposerDockMotion } from "./useComposerDockMotion";
import { MOD } from "../../../platform/tauri/platform";
import {
  acknowledgeQuoteRequest,
  ADD_TO_CHAT_EVENT,
  type AddToChatRequest,
  type QuoteRequest,
} from "../model/quoteDraft";
import { createNote, noteTitle } from "../../notes";
import {
  loadNotesEnabled,
  subscribeNotesEnabled,
} from "../../settings/model/settings";
import { KeyCards } from "../../private-keys/KeyCards";
import { KeyGuard } from "../../private-keys/KeyGuard";
import { useNextMessage } from "../../suggested-prompts/hooks/useNextMessage";
import { useShellSettings } from "../../chat-shell/model/shellSettings";
import { typedNames } from "../../model-handoff/model/modelMentions";
import { appsOwnRequest } from "../../model-handoff/model/reports";
import { keepAside } from "../model/putAside";
import { getComposerDraft, getComposerFiles, noteGiven, setComposerDraft, setComposerFiles } from "../model/draftCache";
import {
  defaultModelId, resolveModel } from "../model/models";
import { isAstraModel } from "../model/astraWelcome";
import { isOpus55Model } from "../model/opusWelcome";
import { AstraWelcome } from "./AstraWelcome";
import { OpusWelcome } from "./OpusWelcome";
import { projectKey } from "../../../shared/lib/paths";
import { canEditLastTurn, lastTurnRecall } from "../model/editLastTurn";
import { runningSubagentCount } from "../../session-panel/model/sessionRunning";
import { WaitingBubbles } from "./WaitingBubbles";
import { useRetryLastTurn } from "../../reply-actions/ui/useRetryLastTurn";
import {
  loadProjectChatBackgroundSettings,
  projectChatBackgroundImageRevision,
  projectChatBackgroundRevision,
  subscribeProjectChatBackground,
} from "../../projects/model/projectChatBackground";
import { useProjectBackgroundEffect } from "../../projects/ui/useProjectBackgroundEffect";
import { GradientBlurBackground } from "../../settings/ui/GradientBlurBackground";
import {
  loadChatBackgroundPath,
  loadNewThreadBackgroundEffect,
  subscribeChatBackgroundPath,
} from "../../settings/model/appearance";
import type { SessionFolderTarget } from "../model/sessionFolders";
import { markLinkedSessionUpdateSeen } from "../../inbox/model/linkedSessionSeen";
import { RemoteSession } from "../../connections/ui/RemoteSession";
import { isRemoteProjectPath } from "../../projects/model/recents";
import type { HostSession } from "../../connections/model/protocol";
import {
  SessionPanel,
  SessionPanelToggle,
  sessionHasPanel,
  useSessionPanel,
} from "../../session-panel";
import { ToolImageGalleryHost } from "../../tool-images";
import {
  takeRewoundPrompt,
  turnRewindFor,
} from "../../rewind/model/turnRewind";
import {
  type PickUpTarget,
} from "../../session-import/model/pickUp";
import type { HarnessSessionRow } from "../../session-import/model/types";
import { StaleInstructionsLine } from "../../session-preamble/ui/StaleInstructionsLine";
import { ElsewhereLine } from "./ElsewhereLine";
import { useSuggestedPrompts } from "../../suggested-prompts/hooks/useSuggestedPrompts";
import { handoffNotice } from "../../chat-shell/model/handoffView";
import { HandoffNoticeBar } from "../../chat-shell/ui/Handoff";
import { useShell } from "../../chat-shell/ui/ShellContext";
import { VerifyCard } from "../../verify/ui/VerifyCard";
import { sessionWasUsed } from "../../../integrations/harness/core/helperPrompt";
// [w3-a] imports
// [w3-b] imports
// [w3-c] imports
import { ComputerUseCards as ComputerUseCards_w3c } from "../../computer-use/ui/ComputerUseCards";

export type SessionPaneProps = {
  session: Session;
  workspaceSwitchingSessionId?: string;
  reviewUndoLocked?: boolean;
  visible: boolean;
  focused: boolean;
  addToChatTarget?: boolean;
  inSplit: boolean;
  composerFocused: boolean;
  composerFocusToken?: number;
  recents: RecentProject[];
  hideProjectPicker?: boolean;
  onFocus: (sessionId: string) => void;
  onClose: (sessionId: string) => void;
  onCwdChange: (sessionId: string, cwd: string) => void;
  onBranchChange: (sessionId: string) => void;
  onWorktreeChange?: (sessionId: string, tree: Worktree) => Promise<void>;
  onRemoteSnapshot?: (shellId: string, snapshot?: HostSession) => void;
  /** A chat on another machine has begun there. */
  onRemoteStarted?: (shellId: string) => void;
  onWorkspaceModeChange: (
    sessionId: string,
    mode: WorkspaceMode,
    base?: string,
  ) => void;
  onWorktreeBaseChange: (sessionId: string, base: string) => void;
  onManageWorktrees?: () => void;
  onModelChange: (sessionId: string, harness: HarnessId, model: string) => void;
  onModelSettingsChange: (
    sessionId: string,
    settings: Record<string, string>,
  ) => void;
  onRuntimeModeChange: (sessionId: string, mode: RuntimeMode) => void;
  /** Absent where a session cannot take extra folders, e.g. a host session. */
  onExtraDirsChange?: (sessionId: string, dirs: string[]) => void;
  /** Absent where a chat cannot switch MCP servers off, e.g. a host session. */
  onDisabledMcpServersChange?: (sessionId: string, names: string[]) => void;
  /** Absent where a chat keeps no other plus-menu settings, likewise. */
  onSessionToolsChange?: (sessionId: string, patch: SessionToolsPatch) => void;
  onSubmit: (
    sessionId: string,
    text: string,
    attachments: Attachment[],
    /** `keyAnswer`: a key card answers the agent. The person said nothing about an open step. */
    options?: ComposerTurnOptions & { keyAnswer?: true },
  ) => boolean | void | Promise<boolean>;
  onSaveDraft: (
    sessionId: string,
    text: string,
    attachments: Attachment[],
  ) => boolean | void;
  onRemoveDraft: (sessionId: string, draftBlockId: string) => boolean | void;
  onStop: (sessionId: string) => void;
  onCompactContext: (sessionId: string) => boolean;
  onPlaceSessionInFolder: (
    sessionId: string,
    target: SessionFolderTarget,
  ) => void;
  onDeleteQueuedMessage: (sessionId: string, messageId: string) => void;
  onEditQueuedMessage: (
    sessionId: string,
    messageId: string,
    text: string,
  ) => void;
  onQueuedMessageEditingChange: (sessionId: string, messageId: string, editing: boolean) => void;
  onSteerQueuedMessage: (sessionId: string, messageId: string) => void;
  onResumeQueue: (sessionId: string) => void;
  onUsageLimitResume: (sessionId: string) => void;
  onUsageLimitResumeAtReset: (sessionId: string, enabled: boolean) => void;
  onUsageLimitDismiss: (sessionId: string) => void;
  onUsageLimitAccountChange?: (sessionId: string, accountId: string) => void;
  onInboxCardDismiss?: (sessionId: string) => void;
  onLinkedWorkItemUpdateCardDismiss?: (sessionId: string) => void;
  onNoteCardDismiss?: (sessionId: string) => void;
  onOpenArtifact?: (sessionId: string, id: string) => void;
  onHandoffCardDismiss?: (sessionId: string) => void;
  onOpenLinkedWorkItem?: (item: LinkedWorkItem, sessionId: string) => void;
  onArchiveSession?: (sessionId: string, archived: boolean) => Promise<boolean>;
  onDeleteSession?: (sessionId: string) => Promise<boolean>;
  onApproval: (
    sessionId: string,
    requestId: number,
    decision: ApprovalDecision,
    options?: ApprovalOptions,
  ) => void;
  onQuestionReply: (
    sessionId: string,
    requestId: number,
    reply: UserQuestionReply,
  ) => void;
  onQuestionInteraction?: (sessionId: string, requestId: number) => void;
  onOpenFile: (path: string) => void;
  onOpenDiff: (
    path?: string,
    session?: { sessionId: string; cwd: string },
  ) => void;
  /** Offer committing a settled turn's changes from its review card. */
  onCommitChanges?: (session: { sessionId: string; cwd: string }) => void;
  onOpenPlan: (sessionId: string, blockId: string) => void;
  onBuildPlan: (
    sessionId: string,
    blockId: string,
    target?: PlanBuildTarget,
  ) => void;
  onSecondOpinion?: (
    sessionId: string,
    target: ModelTarget,
    turn: Block[],
  ) => void;
  onHandoff?: (sessionId: string, target: ModelTarget, turn: Block[]) => void;
  onBtwSubmit?: (
    sessionId: string,
    turn: Block[],
    threadId: string,
    messageId: string,
    text: string,
    model?: string,
    modelSettings?: Record<string, string>,
  ) => boolean | void;
  onBtwRetry?: (sessionId: string, turn: Block[], threadId: string) => void;
  onBtwDelete?: (sessionId: string, turn: Block[], threadId: string) => void;
  onBtwStop?: (sessionId: string, turn: Block[], threadId: string) => void;
  onBtwModelChange?: (
    sessionId: string,
    turn: Block[],
    threadId: string,
    model: string,
    modelSettings: Record<string, string>,
  ) => void;
  onNewTerminal: (sessionId: string) => void;

  onPaneDragStart?: (event: ReactPointerEvent<HTMLElement>) => void;
  /** Keeps this transcript mounted after the pane closes. */
  transcriptPool?: TranscriptPool;
  /** Takes the chat back to before a prompt. Files stay as they are. */
  onRewindChat?: (sessionId: string, blockId: string) => Promise<void>;
  /** Opens a new chat with the conversation up to the end of a turn. */
  onForkTurn?: (sessionId: string, blockId: string) => Promise<void>;
  /** #45: opens a harness session from the terminal, bound to a chat. */
  onPickUpSession?: (sessionId: string, row: HarnessSessionRow) => Promise<void>;
  /** #45: harness session ids already bound to a chat, to that chat's id. */
  pickUpBound?: (harness: Session["harness"]) => ReadonlyMap<string, string>;
  /** Finding 2.2: a new chat in the same project, harness, model and account. */
  onNewChatLike?: (sessionId: string) => void;
  // [w3-a] props
  // [w3-b] props
  // [w3-c] props
};

type Props = SessionPaneProps & {
  /** The session runtime is on another machine. */
  remoteSession?: boolean;
  remoteFeatures?: RemoteFeatures;
  /** An opened host conversation whose transcript has not arrived yet. */
  remoteSessionLoading?: boolean;
  remoteSessionStarted?: boolean;
  /** Sends a message on another machine again that only got an error. */
  onSendAgain?: () => void;
  /** A word on the machine this chat runs on, right above the message box. */
  aboveComposer?: ReactNode;
  allowedModelHarnesses?: readonly HarnessId[];
};

const NOTHING_OFFERED: readonly (keyof ByItself)[] = [];
/** A chat on this computer goes on only while Fibril is open, so a restart is not for it. */
const OFFERED_HERE: readonly (keyof ByItself)[] = ["limit", "later"];

export const SessionPane = memo(function SessionPane(input: SessionPaneProps) {
  const session = useSessionSnapshot(input.session, input.visible);
  const props = session === input.session ? input : { ...input, session };
  // Sessions in a project on another machine render this same pane, backed by
  // the host instead of this computer's session runtime.
  if (isRemoteProjectPath(props.session.cwd))
    return (
      <RemoteSession
        shell={props.session}
        visible={props.visible}
        onSnapshot={props.onRemoteSnapshot}
        onStarted={props.onRemoteStarted}
        onOpenFile={props.onOpenFile}
        onOpenDiff={props.onOpenDiff}
        onOpenPlan={props.onOpenPlan}
        render={(remote) => <LocalSessionPane {...props} {...remote} />}
      />
    );
  return <LocalSessionPane {...props} />;
});

const LocalSessionPane = memo(function LocalSessionPane({
  remoteSession = false,
  remoteFeatures,
  remoteSessionLoading = false,
  remoteSessionStarted = false,
  onSendAgain,
  aboveComposer,
  allowedModelHarnesses,
  session,
  workspaceSwitchingSessionId,
  reviewUndoLocked = false,
  visible,
  focused,
  addToChatTarget = focused,
  inSplit,
  composerFocused,
  composerFocusToken,
  recents,
  hideProjectPicker,
  onFocus,
  onClose,
  onCwdChange,
  onBranchChange,
  onWorktreeChange,
  onWorkspaceModeChange,
  onWorktreeBaseChange,
  onManageWorktrees,
  onModelChange,
  onModelSettingsChange,
  onRuntimeModeChange,
  onExtraDirsChange,
  onDisabledMcpServersChange,
  onSessionToolsChange,
  onSaveDraft,
  onRemoveDraft,
  onSubmit,
  onStop,
  onCompactContext,
  onPlaceSessionInFolder,
  onDeleteQueuedMessage,
  onEditQueuedMessage,
  onQueuedMessageEditingChange,
  onSteerQueuedMessage,
  onResumeQueue,
  onUsageLimitResume,
  onUsageLimitResumeAtReset,
  onUsageLimitDismiss,
  onUsageLimitAccountChange,
  onInboxCardDismiss,
  onLinkedWorkItemUpdateCardDismiss,
  onNoteCardDismiss,
  onOpenArtifact,
  onHandoffCardDismiss,
  onOpenLinkedWorkItem,
  onArchiveSession,
  onDeleteSession,
  onApproval,
  onQuestionReply,
  onQuestionInteraction,
  onOpenFile,
  onOpenDiff,
  onCommitChanges,
  onOpenPlan,
  onBuildPlan,
  onSecondOpinion,
  onHandoff,
  onBtwSubmit,
  onBtwRetry,
  onBtwDelete,
  onBtwStop,
  onBtwModelChange,
  onNewTerminal,
  onPaneDragStart,
  transcriptPool,
  onRewindChat,
  onForkTurn,
  onPickUpSession,
  pickUpBound,
  onNewChatLike,
  // [w3-a] destructure
  // [w3-b] destructure
  // [w3-c] destructure
}: Props) {
  const orchestrationRuns = useSyncExternalStore(
    orchestrator.subscribe,
    orchestrator.snapshot,
    orchestrator.snapshot,
  );
  const managed = orchestrationRuns.some(
    (run) =>
      (run.status === "active" || run.status === "paused") &&
      sameCheckout(orchestrationCheckoutCwd(run), sessionWorkCwd(session)),
  );
  const title = sessionDisplayTitle(session.title, session.harness);
  const isEmpty = session.blocks.length === 0;
  const editedPaths = useMemo(
    () => (session.busy ? undefined : sessionEditPaths(session.blocks)),
    [session.blocks, session.busy],
  );
  const paneRef = useRef<HTMLDivElement>(null);
  const focusMessageBox = () => {
    onFocus(session.id);
    paneRef.current
      ?.querySelector<HTMLElement>("[data-session-composer] textarea.composer-field")
      ?.focus();
  };
  const recallLastTurnRef = useRef<(() => void) | null>(null);
  const remote = remoteSession;
  const editLastTurnSupported =
    !remote && canEditLastTurn(session);
  const agentCount = useMemo(
    () =>
      session.busy
        ? runningSubagentCount(session.backgroundItems, session.blocks)
        : 0,
    [session.busy, session.backgroundItems, session.blocks],
  );
  const turnRecall = editLastTurnSupported ? lastTurnRecall(session) : null;
  const draftBlock = sessionDraftBlock(session);
  useSyncExternalStore(
    subscribeProjectChatBackground,
    projectChatBackgroundRevision,
    projectChatBackgroundRevision,
  );
  const globalBackgroundPath = useSyncExternalStore(
    subscribeChatBackgroundPath,
    loadChatBackgroundPath,
    loadChatBackgroundPath,
  );
  const globalBackgroundEffect = useSyncExternalStore(
    subscribeChatBackgroundPath,
    loadNewThreadBackgroundEffect,
    loadNewThreadBackgroundEffect,
  );
  const shell = useShell();
  const chatShell = !!shell;
  const switchNotice = useMemo(
    () =>
      chatShell && !remoteSessionLoading ? handoffNotice(session) : null,
    [chatShell, remoteSessionLoading, session],
  );
  const sessionPanel = useSessionPanel(
    // The window has one Session tab, in the window's side panel.
    !chatShell && !remoteSessionLoading && sessionHasPanel(session),
    session,
  );
  const projectBackground = loadProjectChatBackgroundSettings(projectKey(session.cwd));
  const projectBackgroundUrl = useProjectBackgroundEffect(
    projectBackground?.path ?? null,
    projectBackground?.effect ?? "none",
    projectChatBackgroundImageRevision(),
  );
  const projectBackgroundStyle = projectBackground
    ? ({
        "--chat-background-image": projectBackgroundUrl
          ? `url(${JSON.stringify(projectBackgroundUrl)})`
          : "none",
        "--chat-background-empty-opacity": String(
          projectBackground.emptyOpacity,
        ),
        "--chat-background-session-opacity": String(
          projectBackground.sessionOpacity,
        ),
      } as CSSProperties)
    : undefined;
  const approve = useCallback(
    (
      requestId: number,
      decision: ApprovalDecision,
      options?: ApprovalOptions,
    ) => onApproval(session.id, requestId, decision, options),
    [onApproval, session.id],
  );
  const replyQuestion = useCallback(
    (requestId: number, reply: UserQuestionReply) =>
      onQuestionReply(session.id, requestId, reply),
    [onQuestionReply, session.id],
  );
  const openPlan = useCallback(
    (blockId: string) => onOpenPlan(session.id, blockId),
    [onOpenPlan, session.id],
  );
  const buildPlan = useCallback(
    (blockId: string, target?: PlanBuildTarget) =>
      onBuildPlan(session.id, blockId, target),
    [onBuildPlan, session.id],
  );
  const jumpToBottomRef = useRef<(() => void) | null>(null);
  const transcriptScope = useRef<HTMLDivElement>(null);
  const [transcriptScroller, setTranscriptScroller] =
    useState<HTMLDivElement | null>(null);
  const focusPane = useCallback(
    () => onFocus(session.id),
    [onFocus, session.id],
  );
  const quoteRequestId = useRef(0);
  const jumpVisibility = useTranscriptJumpVisibility();
  const [editingLastTurn, setEditingLastTurn] = useState(false);
  useEffect(() => {
    setEditingLastTurn(false);
  }, [session.id, editLastTurnSupported]);
  const restorePromptRef = useRef<
    ((text: string, attachments: Attachment[], names?: string[]) => boolean) | null
  >(null);
  const retryLastTurn = useRetryLastTurn({
    session,
    // Offered with the pencil and never without it. It also stays away while
    // the prompt is open for editing, while a card staged in the composer
    // would ride along with the resend, and while a draft turn sits below
    // the last one, which taking that turn back would drop.
    recall:
      editingLastTurn ||
      draftBlock ||
      session.inboxCard ||
      session.noteCard ||
      session.handoffCard
        ? null
        : turnRecall,
    submit: (text, attachments, options) =>
      onSubmit(session.id, text, attachments, options),
    restorePrompt: (text, attachments) => {
      restorePromptRef.current?.(text, attachments, turnRecall?.names);
    },
  });
  const modelWelcomeSequence = useRef(0);
  const [modelWelcome, setModelWelcome] = useState<{
    kind: "astra" | "opus";
    run: number;
  } | null>(null);
  const dismissModelWelcome = useCallback(() => setModelWelcome(null), []);
  useEffect(() => {
    if (!visible) setModelWelcome(null);
  }, [visible]);
  // Restore a saved run for this lead; its agents render on the sidebar card.
  useEffect(() => {
    if (!remote && !session.inboxAsk && !session.worktreeRemoved)
      void orchestrator.hydrate(session.id).catch(console.error);
  }, [remote, session.id, session.inboxAsk, session.worktreeRemoved]);
  const [quoteRequest, setQuoteRequest] = useState<QuoteRequest>();
  const btw = useBtwConversation({
    available:
      !remote &&
      !isEmpty &&
      !managed &&
      !session.inboxAsk &&
      !session.worktreeRemoved &&
      !!onBtwSubmit &&
      !!onBtwRetry &&
      (supportsBtwHarness(session.harness) ||
        sessionHasBtwThreads(session.blocks)),
    blocks: session.blocks,
    harness: session.harness,
    managed,
    model: session.model,
    modelSettings: session.modelSettings,
    onSubmit: (turn, threadId, messageId, text, model, modelSettings) =>
      onBtwSubmit?.(
        session.id,
        turn,
        threadId,
        messageId,
        text,
        model,
        modelSettings,
      ),
    onRetry: (turn, threadId) => onBtwRetry?.(session.id, turn, threadId),
    onDelete: (turn, threadId) => onBtwDelete?.(session.id, turn, threadId),
    onStop: (turn, threadId) => onBtwStop?.(session.id, turn, threadId),
    onModelChange: (turn, threadId, model, modelSettings) =>
      onBtwModelChange?.(session.id, turn, threadId, model, modelSettings),
  });
  const onJumpToBottomReady = useCallback((jump: () => void) => {
    jumpToBottomRef.current = jump;
  }, []);
  const revealBlockRef = useRef<((blockId: string) => boolean) | null>(null);
  const onRevealReady = useCallback((reveal: (blockId: string) => boolean) => {
    revealBlockRef.current = reveal;
  }, []);
  const revealBlock = useCallback(
    (blockId: string) => revealBlockRef.current?.(blockId) ?? false,
    [],
  );
  const navigateBlockRef = useRef<
    ((blockId: string | null, query?: string) => boolean) | null
  >(null);
  const [navigatorReady, setNavigatorReady] = useState(false);
  const onNavigateReady = useCallback(
    (navigate: (blockId: string | null, query?: string) => boolean) => {
      navigateBlockRef.current = navigate;
      setNavigatorReady(true);
    },
    [],
  );
  const navigateBlock = useCallback(
    async (blockId: string | null, query?: string) => {
      if (navigateBlockRef.current?.(blockId, query)) return true;
      if (!blockId) return false;
      return false;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      return navigateBlockRef.current?.(blockId, query) ?? false;
    },
    [],
  );
  const showInChat = useCallback(
    (blockId: string) => void navigateBlock(blockId),
    [navigateBlock],
  );
  const jumpRequest = useSyncExternalStore(
    subscribeTranscriptJump,
    () => peekTranscriptJump(session.id),
    () => null,
  );
  useEffect(() => {
    if (!visible || !navigatorReady || !jumpRequest) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      void navigateBlock(jumpRequest.blockId, jumpRequest.query)
        .then((found) => {
          if (found && !cancelled)
            clearTranscriptJump(session.id, jumpRequest.token);
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [visible, navigatorReady, jumpRequest, navigateBlock, session.id]);
  const addSelectionToChat = useCallback(
    (text: string, mode?: QuoteRequest["mode"]) => {
      quoteRequestId.current += 1;
      setQuoteRequest({ id: quoteRequestId.current, text, mode });
    },
    [],
  );
  const acknowledgeQuote = useCallback((handledId: number) => {
    setQuoteRequest((current) => acknowledgeQuoteRequest(current, handledId));
  }, []);
  const notesEnabled = useSyncExternalStore(
    subscribeNotesEnabled,
    loadNotesEnabled,
    () => true,
  );
  const saveNote = useCallback(
    async (text: string) => {
      const sessionTitle = sessionDisplayTitle(session.title, session.harness);
      await createNote({
        title:
          sessionTitle && sessionTitle !== "New session"
            ? sessionTitle
            : noteTitle(text),
        body: text,
        sourceSessionId: session.id,
        sourceCwd: session.cwd,
      });
    },
    [session.cwd, session.harness, session.id, session.title],
  );
  const saveSelectionNote = useCallback(
    async (text: string) => {
      await createNote({
        title: noteTitle(text),
        body: text,
        sourceSessionId: session.id,
        sourceCwd: session.cwd,
      });
    },
    [session.cwd, session.id],
  );

  useEffect(() => {
    if (!addToChatTarget) return;
    const onAdd = (event: Event) => {
      const detail = (event as CustomEvent<AddToChatRequest>).detail;
      if (!detail?.text) return;
      addSelectionToChat(detail.text, detail.mode);
    };
    window.addEventListener(ADD_TO_CHAT_EVENT, onAdd);
    return () => window.removeEventListener(ADD_TO_CHAT_EVENT, onAdd);
  }, [addSelectionToChat, addToChatTarget]);
  const workCwd = sessionWorkCwd(session);
  // Composer tools are saved with a local chat's transcript. Host sessions run
  // elsewhere, and Inbox asks and in-memory chats are not saved that way.
  const sessionToolsAvailable =
    !remote &&
    !session.inboxAsk &&
    !session.ephemeral;
  const rulesAvailable =
    sessionToolsAvailable || (remote && !!remoteFeatures?.rules);
  // A chat that has not begun on a machine yet is not there to keep them.
  const byItselfOffered = remote
    ? remoteSessionStarted
      ? (remoteFeatures?.byItself ?? NOTHING_OFFERED)
      : NOTHING_OFFERED
    : sessionToolsAvailable
      ? OFFERED_HERE
      : NOTHING_OFFERED;
  const changeToolAccess = useMemo(
    () =>
      rulesAvailable && onSessionToolsChange
        ? (toolAccess: ToolAccess) =>
            onSessionToolsChange(session.id, { toolAccess })
        : undefined,
    [onSessionToolsChange, session.id, rulesAvailable],
  );
  const approvalRules = useSessionApprovalRules(
    session.harness,
    session.toolAccess,
    changeToolAccess,
  );
  const reviewHidden =
    !!session.inboxAsk ||
    !!session.worktreeRemoved ||
    !!draftBlock;
  const showDeckProjectPicker = isEmpty && !looksLikeProject(session.cwd);
  // The agent's input always sits at the bottom, like a chat.
  const dockComposer =
    remoteSessionLoading ||
    (!draftBlock && (!isEmpty || inSplit || !!session.inboxAsk));
  const composerDockMotion = useComposerDockMotion(dockComposer);
  const draftRef = useRef<string | undefined>(getComposerDraft(session.id));
  const [givenBack, setGivenBack] = useState(0);
  // A remote chat is driven from the other machine and offers no rewind. Files restore works anywhere
  // Fibril took a checkpoint.
  const rewindOffered =
    !remote &&
    !session.ephemeral &&
    !session.worktreeRemoved &&
    !session.inboxAsk;
  const turnRewind = useMemo(
    () =>
      rewindOffered
        ? turnRewindFor(
            session,
            { sharedCheckout: reviewUndoLocked },
            workCwd,
            { onRewindChat, onFork: onForkTurn },
          )
        : undefined,
    [
      rewindOffered,
      session,
      reviewUndoLocked,
      workCwd,
      onRewindChat,
      onForkTurn,
    ],
  );
  // The prompt a chat rewind took back goes back in the composer, once, and
  // only when nothing has been typed there since.
  useEffect(() => {
    if (takeRewoundPrompt(session.rewoundPrompt)) {
      restorePromptRef.current?.(
        session.rewoundPrompt!.text,
        session.rewoundPrompt!.attachments,
        session.rewoundPrompt!.names,
      );
    }
  }, [session.rewoundPrompt]);
  // #45: a local chat on a harness that keeps its own sessions offers them.
  const pickUp = useMemo<PickUpTarget | undefined>(
    () =>
      onPickUpSession &&
      !remote &&
      !session.ephemeral &&
      !session.worktreeRemoved &&
      !session.inboxAsk
        ? {
            harness: session.harness,
            cwd: workCwd,
            providerAccountId: session.providerAccountId,
            bound: pickUpBound?.(session.harness) ?? new Map(),
            onPick: (row) => onPickUpSession(session.id, row),
          }
        : undefined,
    [
      onPickUpSession,
      pickUpBound,
      remote,
      session.id,
      session.ephemeral,
      session.worktreeRemoved,
      session.inboxAsk,
      session.harness,
      session.providerAccountId,
      workCwd,
    ],
  );
  const suggestions = useSuggestedPrompts({
    sessionId: session.id,
    workCwd,
    blocks: session.blocks,
    busy: !!session.busy,
    remote,
  });
  const nextMessage = useNextMessage({
    session,
    cwd: workCwd,
    on: useShellSettings().guess && visible,
    written: () => !!getComposerDraft(session.id) || getComposerFiles(session.id).length > 0 || !!session.inboxCard || !!session.noteCard || !!session.handoffCard,
  });
  // [w3-a] body
  // [w3-b] body
  // [w3-c] body
  const composer = (
    <Composer
      key={`${session.id}:${givenBack}`}
      disabled={workspaceSwitchingSessionId === session.id}
      remoteSession={remoteSession}
      remoteFeatures={remoteFeatures}
      allowedModelHarnesses={allowedModelHarnesses}
      enabled={visible}
      focused={focused && composerFocused && !btw.open}
      focusToken={composerFocusToken}
      hotkeys={focused && !btw.open}
      shell={!dockComposer}
      harness={session.harness}
      model={session.model}
      modelSettings={session.modelSettings}
      runtimeMode={session.runtimeMode}
      cwd={session.cwd}
      executionCwd={workCwd}
      sessionId={session.id}
      compactSupported={canCompactHarnessContext(session.harness)}
      recents={recents}
      hideProjectPicker={
        !!session.inboxAsk ||
        (hideProjectPicker ? !showDeckProjectPicker : false)
      }
      hideBranchPicker={!!session.inboxAsk || managed}
      hideTopBar={!!session.inboxAsk}
      context={session.context}
      quoteRequest={quoteRequest}
      initialDraft={
        draftRef.current ??
        (session.inboxCard || session.noteCard || session.handoffCard
          ? undefined
          : session.composerSeed)
      }
      onDraftChange={(text) => {
        draftRef.current = text;
        setComposerDraft(session.id, text);
      }}
      inboxCard={session.inboxCard}
      noteCard={session.noteCard}
      handoffCard={session.handoffCard}
      notice={
        switchNotice ? (
          <HandoffNoticeBar
            notice={switchNotice}
            onRecapOnly={
              shell ? (on) => shell.recapOnly(session.id, on) : undefined
            }
            onUndo={() =>
              onModelChange(
                session.id,
                switchNotice.back.harness,
                switchNotice.back.model ??
                  defaultModelId(switchNotice.back.harness),
              )
            }
          />
        ) : null
      }
      question={session.pendingQuestion}
      onQuoteRequestConsumed={acknowledgeQuote}
      onInboxCardDismiss={() => onInboxCardDismiss?.(session.id)}
      onNoteCardDismiss={() => onNoteCardDismiss?.(session.id)}
      onHandoffCardDismiss={() => onHandoffCardDismiss?.(session.id)}
      onQuestionReply={replyQuestion}
      onQuestionInteraction={(id) => onQuestionInteraction?.(session.id, id)}
      onFocus={() => onFocus(session.id)}
      onCwdChange={(cwd) => onCwdChange(session.id, cwd)}
      onBranchChange={() => onBranchChange(session.id)}
      onWorktreeChange={
        onWorktreeChange
          ? (tree) => onWorktreeChange(session.id, tree)
          : undefined
      }
      draftWorkspace={
        !session.inboxAsk &&
        !session.worktreeRemoved &&
        !managed &&
        (remote
          ? !remoteSessionStarted
          : (isEmpty || !!session.workspaceMode) && !session.worktreeCwd)
      }
      workspaceMode={session.workspaceMode}
      worktreeBase={session.worktreeBase}
      onWorkspaceModeChange={(mode, base) =>
        onWorkspaceModeChange(session.id, mode, base)
      }
      onWorktreeBaseChange={(base) => onWorktreeBaseChange(session.id, base)}
      worktreeRemoved={session.worktreeRemoved}
      onManageWorktrees={onManageWorktrees}
      onNewTerminal={() => onNewTerminal(session.id)}
      onModelChange={(harness, model) => {
        onModelChange(session.id, harness, model);
        const selected = resolveModel(harness, model);
        // A new key restarts the animation and its cleanup timer on every pick.
        const kind = isAstraModel(selected)
          ? "astra"
          : isOpus55Model(selected)
            ? "opus"
            : null;
        setModelWelcome(kind && { kind, run: ++modelWelcomeSequence.current });
      }}
      onModelSettingsChange={(settings) =>
        onModelSettingsChange(session.id, settings)
      }
      onRuntimeModeChange={(mode) => onRuntimeModeChange(session.id, mode)}
      extraDirs={session.extraDirs}
      onExtraDirsChange={
        sessionToolsAvailable && onExtraDirsChange
          ? (dirs) => onExtraDirsChange(session.id, dirs)
          : undefined
      }
      disabledMcpServers={session.disabledMcpServers}
      providerAccountId={session.providerAccountId}
      onDisabledMcpServersChange={
        sessionToolsAvailable && onDisabledMcpServersChange
          ? (names) => onDisabledMcpServersChange(session.id, names)
          : undefined
      }
      toolAccess={session.toolAccess}
      byItself={session.byItself}
      byItselfOffered={byItselfOffered}
      onByItselfChange={
        onSessionToolsChange && byItselfOffered.length
          ? (byItself) => onSessionToolsChange(session.id, { byItself })
          : undefined
      }
      onToolAccessChange={changeToolAccess}
      disabledSkills={session.disabledSkills}
      onDisabledSkillsChange={
        sessionToolsAvailable && onSessionToolsChange
          ? (names) =>
              onSessionToolsChange(session.id, { disabledSkills: names })
          : undefined
      }
      disabledPlugins={session.disabledPlugins}
      onDisabledPluginsChange={
        sessionToolsAvailable && onSessionToolsChange
          ? (ids) => onSessionToolsChange(session.id, { disabledPlugins: ids })
          : undefined
      }
      transcript={session.blocks}
      skillRecording={sessionToolsAvailable}
      canSaveDraft={
        (!remote || !!remoteFeatures?.draft) &&
        !session.busy &&
        !draftBlock &&
        !session.inboxAsk &&
        !session.inboxCard &&
        !session.noteCard &&
        !session.handoffCard
      }
      onSaveDraft={(text, attachments) =>
        onSaveDraft(session.id, text, attachments)
      }
      onSubmit={(text, attachments, options) => {
        if (!dockComposer) composerDockMotion.captureLaunch();
        const accepted = onSubmit(session.id, text, attachments, options);
        const pending: unknown = accepted;
        if (pending instanceof Promise) {
          // Refused after the box was cleared: the words go back. When
          // something new was typed meanwhile, they are put aside.
          const giveBack = async () => {
            if (options?.resendEdited) return;
            // Without what the app put before them, such as an issue: it does that again when they are sent.
            const words = options?.typed ?? text;
            const written = () => draftRef.current || getComposerDraft(session.id) || "";
            if (written().trim() && (await keepAside(words, attachments ?? [], options?.names, getComposerFiles(session.id)))) return;
            const newer = written();
            const back = newer.trim() ? `${words}\n\n${newer}` : words;
            noteGiven(session.id, { text: words, names: options?.names });
            draftRef.current = back;
            setComposerDraft(session.id, back);
            if (attachments?.length) setComposerFiles(session.id, [...attachments, ...getComposerFiles(session.id)]);
            setGivenBack((count) => count + 1);
          };
          void pending.then((ok) => (ok ? undefined : giveBack()), giveBack);
        }
        return accepted;
      }}
      onBtwCommand={btw.openWith}
      onStop={() => onStop(session.id)}
      onCompactContext={() => onCompactContext(session.id)}
      onPlaceInFolder={(target) => onPlaceSessionInFolder(session.id, target)}
      waitingMessageId={session.queuedMessages?.[session.queuedMessages.length - 1]?.id}
      onSendWaitingNow={(messageId) =>
        onSteerQueuedMessage(session.id, messageId)
      }
      lookAgain={session.lookAgain}
      onLookAgainCancel={onSessionToolsChange ? () => onSessionToolsChange(session.id, { dismissLook: true }) : undefined}
      usageLimit={session.usageLimit}
      onUsageLimitResume={() => onUsageLimitResume(session.id)}
      onUsageLimitResumeAtReset={(enabled) =>
        onUsageLimitResumeAtReset(session.id, enabled)
      }
      onUsageLimitDismiss={() => onUsageLimitDismiss(session.id)}
      onUsageLimitAccountChange={
        onUsageLimitAccountChange
          ? (accountId) => onUsageLimitAccountChange(session.id, accountId)
          : undefined
      }
      onOpenFile={onOpenFile}
      busy={!!session.busy}
      editLastTurnSupported={editLastTurnSupported}
      lastTurnRecall={turnRecall}
      onRecallLastTurnReady={(recall) => {
        recallLastTurnRef.current = recall;
      }}
      onEditingLastTurnChange={setEditingLastTurn}
      onRestorePromptReady={(restore) => {
        restorePromptRef.current = restore;
      }}
      pickUp={pickUp}
      suggestedPrompts={suggestions.prompts}
      nextMessage={nextMessage}
      onDismissSuggestedPrompts={suggestions.dismiss}
      // Finding 2.2: one line above the input when this chat's instructions
      // changed after it started. Changes apply to new chats only.
      children={
        <>
          {aboveComposer}
          <KeyCards chat={session.id} cwd={session.cwd} onAnswer={(text) => onSubmit(session.id, text, [], { keyAnswer: true })} />
          <ElsewhereLine sessionId={session.id} />
          <StaleInstructionsLine
            session={session}
            project={session.cwd}
            onNewChat={
              onNewChatLike ? () => onNewChatLike(session.id) : undefined
            }
          />
        </>
      }
      sessionUsed={sessionWasUsed(session) || remoteSessionStarted}
      privacySession={session}
      onPrivacyPatch={
        sessionToolsAvailable && onSessionToolsChange
          ? (patch) => onSessionToolsChange(session.id, patch)
          : undefined
      }
    />
  );

  return (
    <div
      data-session-drop={session.id}
      data-session-empty={isEmpty}
      data-project-chat-background={!!projectBackground}
      data-project-background-effect={projectBackground?.effect}
      ref={paneRef}
      data-project-background-scope={projectBackground?.scope}
      style={projectBackgroundStyle}
      className={`${
        "chat-pane-background "
      }relative isolate flex h-full min-h-0 min-w-0 flex-1 flex-col`}
      onMouseDown={() => onFocus(session.id)}
    >
      {projectBackground?.effect === "gradient-blur" ||
      (!projectBackground &&
        globalBackgroundPath &&
        globalBackgroundEffect === "gradient-blur") ? (
        <GradientBlurBackground />
      ) : null}
      {modelWelcome && visible ? (
        modelWelcome.kind === "astra" ? (
          <AstraWelcome key={modelWelcome.run} onDone={dismissModelWelcome} />
        ) : (
          <OpusWelcome key={modelWelcome.run} onDone={dismissModelWelcome} />
        )
      ) : null}
      {inSplit ? (
        <div
          data-split-header=""
          className={`flex h-9 shrink-0 touch-none items-center gap-1.5 border-b border-stroke px-2 select-none ${
            onPaneDragStart ? "cursor-grab active:cursor-grabbing" : ""
          }`}
          onPointerDown={(event) => {
            if (event.button !== 0 || !onPaneDragStart) return;
            if (
              (event.target as HTMLElement | null)?.closest("[data-no-drag]")
            ) {
              return;
            }
            onPaneDragStart(event);
          }}
        >
          {onPaneDragStart ? (
            <GripVertical
              className="size-3.5 shrink-0 text-content/35"
              strokeWidth={1.75}
            />
          ) : null}
          <span
            className={`size-2 shrink-0 rounded-full ${focused ? "bg-accent" : "bg-transparent"}`}
          />
          <span
            className="min-w-0 flex-1 truncate text-xs text-content"
            title={title}
          >
            {title}
          </span>
          <SessionPanelToggle panel={sessionPanel} place="pane-header" />
          <button
            type="button"
            title={`Close Pane (${MOD}W)`}
            aria-label="Close pane"
            data-no-drag
            className="grid size-5 shrink-0 place-items-center rounded text-content/50 hover:bg-content/10 hover:text-content"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onClose(session.id);
            }}
          >
            <X className="size-3" strokeWidth={1.75} />
          </button>
        </div>
      ) : null}
      {inSplit ? null : (
        // Portalled into the window's title bar, so it covers none of the chat.
        <SessionPanelToggle
          panel={sessionPanel}
          place="title-bar"
          shown={visible}
        />
      )}
      <div ref={sessionPanel.paneRef} className="flex min-h-0 min-w-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            ref={transcriptScope}
            className={`relative min-h-0 flex-1${
              dockComposer ? " transcript-composer-fade" : ""
            }`}
          >
            {visible && focused && !session.inboxAsk ? (
              <LinkedWorkItemUpdateNotice
                sessionId={session.id}
                card={session.linkedWorkItemUpdateCard}
                onAcknowledge={() => {
                  const updatedAt = session.linkedWorkItemUpdateCard?.updatedAt;
                  if (updatedAt != null) {
                    markLinkedSessionUpdateSeen(session.id, updatedAt);
                  }
                }}
                onDismiss={() =>
                  onLinkedWorkItemUpdateCardDismiss?.(session.id)
                }
                onOpenDiscussion={() => {
                  if (session.linkedWorkItem) {
                    onOpenLinkedWorkItem?.(session.linkedWorkItem, session.id);
                  }
                }}
                onAddToChat={(text) => addSelectionToChat(text, "plain")}
                onArchiveSession={
                  onArchiveSession
                    ? () => onArchiveSession(session.id, true)
                    : undefined
                }
                onDeleteSession={
                  onDeleteSession
                    ? () => onDeleteSession(session.id)
                    : undefined
                }
              />
            ) : null}
            {remoteSessionLoading ? null : isEmpty ? (
              session.inboxAsk ? (
                <div className="scrollbar-none h-full min-h-0 overflow-y-auto">
                  <DiscussionEmpty message="Explore this item with your agent." />
                </div>
              ) : (
                <EmptySession
                  cwd={session.cwd}
                  sessionId={session.id}
                  hasChatBackground={Boolean(
                    projectBackground || globalBackgroundPath,
                  )}
                  composer={
                    dockComposer ? undefined : (
                      <div
                        ref={composerDockMotion.centeredRef}
                        data-session-composer
                      >
                        {composer}
                      </div>
                    )
                  }
                />
              )
            ) : (
              <>
                <PooledTranscript
                  pool={transcriptPool}
                  sessionId={session.id}
                  onMouseDown={focusPane}
                >
                  <TranscriptWithApprovalRules
                    approvalRules={approvalRules}
                    blocks={
                      session.blocks
                    }
                    sessionId={remoteSession ? undefined : session.id}
                    busy={!!session.busy}
                    resendingEdited={!!session.resendingEdited}
                    retryingLastTurn={retryLastTurn.retrying}
                    visible={visible}
                    cwd={workCwd}
                    onOpenArtifact={
                      onOpenArtifact
                        ? (id) => onOpenArtifact(session.id, id)
                        : undefined
                    }
                    harness={session.harness}
                    providerAccountId={session.providerAccountId}
                    model={session.model}
                    modelSettings={session.modelSettings}
                    pendingQuestion={!!session.pendingQuestion}
                    backgroundTasks={session.backgroundTasks}
                    onApproval={session.worktreeRemoved ? undefined : approve}
                    onAddToChat={addSelectionToChat}
                    onSaveNote={notesEnabled ? saveNote : undefined}
                    onSendDraft={
                      draftBlock
                        ? (block) =>
                            onSubmit(
                              session.id,
                              block.text,
                              block.attachments ?? [],
                              {
                                draftBlockId: block.id,
                                // An agent's draft names nobody for the person.
                                ...(appsOwnRequest(block.appRequestId)
                                  ? { appRequestId: block.appRequestId }
                                  : { names: typedNames(block.text, remoteFeatures?.names) }),
                              },
                            ) !== false
                        : undefined
                    }
                    onRemoveDraft={
                      draftBlock
                        ? (block) => onRemoveDraft(session.id, block.id)
                        : undefined
                    }
                    onSaveSelectionNote={
                      notesEnabled ? saveSelectionNote : undefined
                    }
                    onOpenFile={onOpenFile}
                    documentCards={
                      !remote &&
                      !session.inboxAsk &&
                      !session.orchestrationLeadId
                    }
                    onOpenDiff={onOpenDiff}
                    onOpenPlan={openPlan}
                    onBuildPlan={
                      session.worktreeRemoved ? undefined : buildPlan
                    }
                    planBuildTargets={!remote}
                    onSecondOpinion={
                      !session.inboxAsk &&
                      !session.worktreeRemoved &&
                      onSecondOpinion
                        ? (target, turn) =>
                            onSecondOpinion(session.id, target, turn)
                        : undefined
                    }
                    onHandoff={
                      !session.inboxAsk &&
                      !session.worktreeRemoved &&
                      onHandoff
                        ? (target, turn) => onHandoff(session.id, target, turn)
                        : undefined
                    }
                    onJumpToBottomChange={jumpVisibility.setVisible}
                    onJumpToBottomReady={onJumpToBottomReady}
                    onRevealReady={onRevealReady}
                    onNavigateReady={onNavigateReady}
                    onScrollerChange={setTranscriptScroller}
                    editingLastTurn={editingLastTurn}
                    onEditLastTurn={
                      editLastTurnSupported
                        ? () => {
                            onFocus(session.id);
                            recallLastTurnRef.current?.();
                          }
                        : undefined
                    }
                    onRetryLastTurn={
                      editLastTurnSupported
                        ? retryLastTurn.retry
                        : onSendAgain
                    }
                    latestTurnAccessory={
                      reviewHidden || undefined ? undefined : (
                        <SessionReview
                          sessionId={session.id}
                          editedPaths={editedPaths}
                          cwd={workCwd}
                          enabled={visible}
                          busy={!!session.busy}
                          undoLocked={
                            reviewUndoLocked ||
                            orchestrationRuns.some(
                              (run) =>
                                (run.status === "active" ||
                                  run.status === "paused") &&
                                (run.leadId === session.id ||
                                  run.tasks.some(
                                    (task) => task.sessionId === session.id,
                                  )),
                            )
                          }
                          onOpenDiff={onOpenDiff}
                          onCommit={onCommitChanges}
                        />
                      )
                    }
                    agentCount={agentCount}
                    waitingMessages={
                      session.queuedMessages?.length ? (
                        <KeyGuard cwd={session.cwd}>
                        <WaitingBubbles
                          messages={session.queuedMessages}
                          status={session.queueStatus}
                          planWaits={!session.busy && planWaits(session)}
                          onDelete={(messageId) =>
                            onDeleteQueuedMessage(session.id, messageId)
                          }
                          onEdit={(messageId, text) =>
                            onEditQueuedMessage(session.id, messageId, text)
                          }
                          onEditingChange={(messageId, editing) =>
                            onQueuedMessageEditingChange(
                              session.id,
                              messageId,
                              editing,
                            )
                          }
                          onSendNow={(messageId) =>
                            onSteerQueuedMessage(session.id, messageId)
                          }
                          onResume={() => onResumeQueue(session.id)}
                          onOpenFile={onOpenFile}
                          onLeave={focusMessageBox}
                        />
                        </KeyGuard>
                      ) : undefined
                    }
                    turnRewind={turnRewind}
                    latestTurnVerify={
                      (
                        <VerifyCard
                          sessionId={session.id}
                          blocks={session.blocks}
                          busy={!!session.busy}
                          onSend={(text) => onSubmit(session.id, text, []) !== false}
                        />
                      )
                    }
                  />
                </PooledTranscript>
                {!session.inboxAsk ? (
                  <TranscriptFind
                    blocks={session.blocks}
                    visible={visible}
                    focused={focused}
                    onNavigate={navigateBlock}
                    side={
                      session.linkedWorkItemUpdateCard &&
                      session.linkedWorkItemUpdateCard.status !== "loading"
                        ? "left"
                        : "right"
                    }
                  />
                ) : null}
                <PromptOutline
                    blocks={session.blocks}
                    scope={transcriptScope}
                    scroller={transcriptScroller}
                    visible={visible}
                    revealBlock={revealBlock}
                  />
                <TranscriptJumpToBottom
                  visibility={jumpVisibility}
                  onJump={() => {
                    jumpToBottomRef.current?.();
                  }}
                />
              </>
            )}
          </div>
          {dockComposer ? (
            <div
              ref={composerDockMotion.dockedRef}
              data-session-composer
              inert={btw.open}
              className="mx-auto w-full max-w-4xl shrink-0"
            >
              {composer}
            </div>
          ) : null}
          <BtwSheet
            btw={btw}
            cwd={workCwd}
            visible={visible}
            origin={() =>
              composerDockMotion.dockedRef.current?.querySelector<HTMLElement>(
                "[data-composer-box]",
              ) ?? null
            }
            onSaveNote={notesEnabled ? saveNote : undefined}
            onOpenFile={onOpenFile}
            onOpenDiff={onOpenDiff}
          />
        </div>
        <SessionPanel
          panel={sessionPanel}
          session={session}
          visible={visible}
          onOpenFile={onOpenFile}
          onShowInChat={showInChat}
          onNewChatLike={
            onNewChatLike ? () => onNewChatLike(session.id) : undefined
          }
        />
        {/* [w3-a] overlays */}
        {/* [w3-b] overlays */}
        {/* [w3-c] overlays */}
        <ComputerUseCards_w3c
          session={session}
          onSend={(text) => void onSubmit(session.id, text, [])}
        />
        <ToolImageGalleryHost
          blocks={session.blocks}
          cwd={workCwd}
          sessionId={session.id}
        />
      </div>
    </div>
  );
});

