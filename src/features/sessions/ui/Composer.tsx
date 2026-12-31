import { InStartScreen, StartScreenBare } from "../../chat-shell/ui/StartScreen";
import { botAt } from "../../bots/model/bots";
import {
  ArrowUp,
  AiIdea,
  Globe,
  MoreHorizontal,
  Wrench,
  CircleDashed,
  CursorMagicSelection,
  FilePlus,
  Plus,
  Share,
  Square,
  StickyNote,
  X,
} from "../../../shared/ui/icons";
import {
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  attachmentsFromFiles,
  attachmentsFromPaths,
  filesFromClipboard,
  mergeAttachments,
  pickAttachments,
  revokeAttachment,
} from "../model/attachments";
import { resizeComposer, restoreComposerSize } from "../model/composerResize";
import {
  isFileReferenceText,
  messageFilesFromClipboard,
  nativeClipboardAttachments,
} from "../../../platform/tauri/clipboard";
import { useFileDrop } from "../hooks/useFileDrop";
import type { ContextUsage } from "../model/contextUsage";
import {
  loadProjectFiles,
  peekProjectFiles,
  recentOpenedFiles,
  subscribeProjectFiles,
} from "../../files/model/fileIndex";
import {
  fileMentionParts,
  mentionLabel,
  mentionTokenAt,
  rankMentionFiles,
  replaceMentionToken,
  sharedMentionIndex,
  type MentionIndex,
  type MentionToken,
} from "../../files/model/fileMentions";
import type { ProjectFile } from "../../../platform/tauri/fs";
import {
  composeInboxMessage,
  type InboxComposerCard,
} from "../../inbox/model/githubTasks";
import type { HandoffComposerCard } from "../model/handoff";
import {
  isRemoteProjectPath,
  looksLikeProject,
  type RecentProject,
} from "../../projects/model/recents";
import type {
  Attachment,
  Block,
  HarnessId,
  ToolAccess,
  LookAgain,
  UsageLimit,
  RuntimeMode,
  WorkspaceMode,
  ComposerTurnOptions,
} from "../model/session";
import {
  HARNESS_TITLE,
  harnessSupportsAttachments,
  harnessSupportsConnectorSwitches,
  harnessSupportsExtraDirs,
  harnessSupportsSkillSwitches,
  harnessSupportsToolAccess,
} from "../model/session";
import type {
  UserQuestionPrompt,
  UserQuestionReply,
} from "../model/userQuestion";
import { isImeComposition } from "../../../shared/lib/keyboard";
import {
  captureDraft,
  dropPastedText,
  insertRestoredText,
} from "../../../shared/lib/draftRestore";
import {
  createBlankSkill,
  rankSkills,
  hasNativeCommands,
  isNativeCommandPrompt,
  replaceSlashToken,
  skillTextParts,
  type Skill,
} from "../../skills/model/skills";
import {
  composerSlashToken,
  returnTakesSlashPick,
  type ComposerSlashToken,
} from "../model/composerSlash";
import { useShell } from "../../chat-shell/ui/ShellContext";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";
import { PlaceBar } from "../../chat-shell/ui/PlaceBar";
import { HarnessMenu } from "../../chat-shell/ui/HarnessMenu";
import { HarnessSetup } from "../../chat-shell/ui/HarnessSetup";
import { AccessPicker } from "./AccessPicker";
import { registerChatBox } from "../../chat-shell/model/chatAttach";
import { ComposerRunner } from "./ComposerRunner";
import { contextRatio } from "../model/contextUsage";
import { ContextMeter } from "./ContextMeter";
import { AttachmentChip } from "./AttachmentChip";
import { BranchPicker } from "../../source-control/ui/BranchPicker";
import { WorktreePicker } from "../../source-control/ui/WorktreePicker";
import {
  isWorkspaceModeShortcut,
  WorkspaceIdentity,
  WorkspacePicker,
} from "../../workspace/ui/WorkspacePicker";
import type { Worktree } from "../../source-control/model/worktrees";
import { CwdPicker } from "../../projects/ui/CwdPicker";
import { FileMentionPicker } from "./FileMentionPicker";
import { McpServerPicker } from "./McpServerPicker";
import {
  addExtraDirs,
  removeExtraDir,
} from "../../session-tools/model/extraDirs";
import { AddFolderMenuItem } from "../../session-tools/ui/AddFolderMenuItem";
import { ConnectorsBadge } from "../../session-tools/ui/ConnectorsBadge";
import { ConnectorsMenuItem } from "../../session-tools/ui/ConnectorsMenuItem";
import { ConnectorsPopover } from "../../session-tools/ui/ConnectorsPopover";
import { gatewayOffByDefault } from "../../gateway-connectors/model/sessionGateway";
import { useInstalledConnectors } from "../../gateway-connectors/model/installed";
import { ExtraDirChips } from "../../session-tools/ui/ExtraDirChips";
import { ResearchChip } from "../../research-mode/ui/ResearchChip";
import { ResearchMenuItem } from "../../research-mode/ui/ResearchMenuItem";
import { useComposerResearch } from "../../research-mode/ui/useComposerResearch";
import { SessionToolsSummary } from "../../session-tools/ui/SessionToolsSummary";
import { connectorChangePending } from "../../session-tools/model/connectors";
import {
  selectedProviderAccountId,
  supportsProviderAccounts,
} from "../../providers/model/providerAccounts";
import { useTurnStartSnapshot } from "../../session-tools/ui/useTurnStartSnapshot";
import {
  harnessToolAccess,
  toolRuleCount,
} from "../../tool-access/model/toolAccess";
import { allowedTools } from "../../tool-access/model/toolAccessRows";
import { LookAgainNotice } from "../../by-itself/ui/LookAgainNotice";
import { byItselfRows } from "../../by-itself/ui/ByItselfRows";
import { Clock } from "../../../shared/ui/icons";
import type { ByItself } from "../model/session";
import { ToolAccessMenuItem } from "../../tool-access/ui/ToolAccessMenuItem";
import { ToolAccessPopover } from "../../tool-access/ui/ToolAccessPopover";
import {
  OPEN_SKILLS_SETTINGS_EVENT,
  chatDisabledSkills,
} from "../../chat-skills/model/chatSkills";
import { SkillsMenuItem } from "../../chat-skills/ui/SkillsMenuItem";
import { SkillsPopover } from "../../chat-skills/ui/SkillsPopover";
import {
  recordSkillMenu,
} from "../../skill-recording/model/skillRecording";
import { RecordSkillDialog } from "../../skill-recording/ui/RecordSkillDialog";
import { RecordSkillMenuItem } from "../../skill-recording/ui/RecordSkillMenuItem";
import { useSkillRecordingRefresh } from "../../skill-recording/ui/useSkillRecordingRefresh";
import { VoiceInputButton } from "../../voice-input/ui/VoiceInputButton";
import {
  OPEN_PLUGINS_SETTINGS_EVENT,
  chatDisabledPlugins,
  harnessSupportsPluginSwitches,
} from "../../claude-plugins/model/chatPlugins";
import { PluginsMenuItem } from "../../claude-plugins/ui/PluginsMenuItem";
import { PluginsPopover } from "../../claude-plugins/ui/PluginsPopover";
import { FileTypeIcon } from "../../files/ui/FileTypeIcon";
import { InboxMiniCard } from "../../inbox/ui/InboxMiniCard";
import { NoteMiniCard } from "../../notes/ui/NoteMiniCard";
import { HandoffMiniCard } from "./HandoffMiniCard";
import { ModelControlPills, ModelPicker } from "./ModelPicker";
import { QuestionForm } from "./QuestionForm";
import { SkillPicker } from "../../skills/ui/SkillPicker";
import type { RemoteFeatures } from "../../connections/model/protocol";
import { pathKey, projectKey } from "../../../shared/lib/paths";
import { consumeQuoteRequest, type QuoteRequest } from "../model/quoteDraft";
import { useTabGroupLogos } from "../../projects/hooks/useTabGroupLogos";
import { useProjectBranchesState } from "../../source-control/hooks/useProjectBranches";
import {
  COMPOSER_RUNNER_CHANGE_EVENT,
  loadComposerRunner,
  loadModelControls,
  loadNotesEnabled,
  subscribeModelControls,
  subscribeNotesEnabled,
} from "../../settings/model/settings";
import {
  isNoteMentionPath,
  loadNotes,
  peekNotes,
  rankNoteFiles,
  notesAsProjectFiles,
  type Note,
  type NoteComposerCard,
} from "../../notes";
import { resolveTabGroupLogo } from "../../workspace/model/tabGroups";
import { useComposerSkills } from "./useComposerSkills";
import { Popover, type PopoverDismissReason } from "../../../shared/ui/Popover";
import { PiPackagesPopover } from "./PiPackagesPopover";
import { PlusNotice } from "./PlusNotice";
import { PlusFlyout, PlusGroup, PlusRow, PlusSeparator } from "./PlusMenu";
import { UsageLimitNotice } from "./UsageLimitNotice";
import { UsageLimitAccountPicker } from "./UsageLimitAccountPicker";
import { consumePlanCommand, PLAN_COMMAND } from "../model/plan";
import {
  consumeOperatorCommand,
  OPERATOR_COMMAND,
} from "../model/operatorCommand";
import {
  consumeOrchestratorCommand,
  ORCHESTRATOR_COMMAND,
} from "../model/orchestratorCommand";
import { consumeDraftCommand, DRAFT_COMMAND } from "../model/draftCommand";
import {
  leadingModeCommand,
  MODE_COMMAND_INDENT,
  ModeCommandPill,
  ModeCommandText,
  type ModeCommandToken,
} from "./modeCommands";
import {
  BTW_COMMAND,
  consumeBtwCommand,
  consumeBtwPrefix,
  supportsBtwHarness,
} from "../model/btw";
import { COMPACT_COMMAND, isCompactCommand } from "../model/compact";
import {
  consumeSessionFolderCommand,
  isSessionFolderCommand,
  runsSessionFolderCommandOnSpace,
  SESSION_FOLDER_COMMAND,
} from "../model/sessionFolderCommand";
import {
  loadSessionFolders,
  type SessionFolderTarget,
  type SessionFolder,
} from "../model/sessionFolders";
import { SessionFolderPicker } from "./SessionFolderPicker";
import { MCP_COMMAND, isMcpCommand } from "../model/mcpCommand";
import {
  mcpContextText,
  mcpTagParts,
  newMcpTag,
  taggedMcpServers,
  type McpTag,
} from "../model/mcpPicker";
import { getGiven, noteGiven, setGiven, getComposerFiles, getComposerMcpTags, getComposerPaths, setComposerFiles, setComposerMcpTags } from "../model/draftCache";
import { type McpConnection } from "../../settings/model/mcp";
import {
  getCachedMcpSettings,
  loadMcpSettings,
  subscribeMcpSettings,
  type McpSettingsSnapshot,
} from "../../settings/model/mcpSettingsCache";
import type { LastTurnRecall } from "../model/editLastTurn";
import { useComposerAutocorrect } from "../../settings/model/displayPrefs";
import { OwnChromeMenuItem } from "../../own-chrome/ui/OwnChromeMenuItem";
import { PickUpMenuItem } from "../../session-import/ui/PickUpMenuItem";
import { PickUpSessionPopover } from "../../session-import/ui/PickUpSessionPopover";
import { harnessOffersPickUp, type PickUpTarget } from "../../session-import/model/pickUp";
import { MOD } from "../../../platform/tauri/platform";
import { COMPARE_COMMAND, consumeCompareCommand, editedNames, isModelMention, type NamedText, typedNames, modelsAsFiles, namedModels, type NamedModel, rankModels } from "../../model-handoff/model/modelMentions";
import { subscribeModels } from "../model/models";
import { asideFiles, asideMessages, type Aside, dropAside, keepAside, putAside } from "../model/putAside";
import { detectPastedSecrets } from "../../private-keys/pastedSecret";
import { type HeldKeys, PastedKeys } from "../../private-keys/PastedKeys";
import { AsideMessages } from "./AsideMessages";
import { storeQuickAttachments } from "../../quick-composer/model/quickAttachments";
import { SuggestedPromptChips } from "../../suggested-prompts/ui/SuggestedPromptChips";
import type { SuggestedPrompt } from "../../suggested-prompts/model/suggestions";
import { helperRouteForSession } from "../../../integrations/harness/core/helperPrompt";
import {
  BrowserToolsMenuItem,
  useBrowserServers,
} from "../../browser-tools/ui/BrowserToolsMenuItem";
import {
  SessionPrivateBadge,
  type PrivacyPanelSession,
} from "../../privacy-view/ui/SessionPrivacy";
import { ProviderBadge } from "../../privacy-view/ui/ProviderBadge";
import {
  autoModeAllowed,
  type SessionProviderInput,
} from "../../model-setup/model/sessionProvider";
import { harnessCan } from "../../../integrations/harness/core/capabilities";
// [w3-a] imports
// [w3-b] imports
// [w3-c] imports
import { ComputerUseControl as ComputerUseControl_w3c } from "../../computer-use/ui/ComputerUseControl";

/**
 * Where the lists of files, skills and folders go: over the chat box, or under
 * it where there is no room above, as on a project's page.
 */
function useListSide(box: RefObject<HTMLElement | null>, open: boolean): string {
  const [below, setBelow] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (!open || !element) return;
    let frame = element.parentElement;
    while (frame && getComputedStyle(frame).overflowY === "visible")
      frame = frame.parentElement;
    const view = frame?.getBoundingClientRect();
    const { top, bottom } = element.getBoundingClientRect();
    const above = top - Math.max(0, view?.top ?? 0);
    const under = Math.min(window.innerHeight, view?.bottom ?? Infinity) - bottom;
    setBelow(above < 300 && under > above);
  }, [box, open]);
  return below ? "top-full mt-1" : "bottom-full mb-1";
}

/** Characters from which a pasted text goes along as a file. Cmd+Shift+V keeps it as text. */
const LONG_PASTE = 32 * 1024;
const STILL_READING = "A file is still being read. Try again in a moment.";

type PlusLeaf = "connectors" | "tool-access" | "skills" | "plugins" | "pick-up";

type Props = {
  /** Shown on top of the chat box until the next message is sent. */
  notice?: ReactNode;
  enabled?: boolean;
  focused: boolean;
  /** Bump to force a refocus even when `focused` was already true (e.g. window regains OS focus). */
  focusToken?: number;
  shell?: boolean;
  compact?: boolean;
  placeholder?: string;
  inputAriaLabel?: string;
  disabled?: boolean;
  allowedModelHarnesses?: readonly HarnessId[];
  harness: HarnessId;
  model: string;
  modelSettings?: Record<string, string>;
  runtimeMode: RuntimeMode;
  cwd?: string;
  executionCwd: string;
  sessionId?: string;
  branch?: string;
  recents?: RecentProject[];
  hideProjectPicker?: boolean;
  hideBranchPicker?: boolean;
  hideTopBar?: boolean;
  /** The chat runs on another machine, so what only this app can do is left out. */
  remoteSession?: boolean;
  remoteFeatures?: RemoteFeatures;
  context?: ContextUsage;
  compactSupported?: boolean;
  quoteRequest?: QuoteRequest;
  initialDraft?: string;
  draftResetToken?: number;
  inboxCard?: InboxComposerCard;
  noteCard?: NoteComposerCard;
  handoffCard?: HandoffComposerCard;
  question?: UserQuestionPrompt;
  busy?: boolean;
  /** Allow typed text to replace Stop with Send while a turn is running. */
  allowBusySubmit?: boolean;
  editLastTurnSupported?: boolean;
  lastTurnRecall?: LastTurnRecall | null;
  /** The last message that waits for the agent. Up in an empty box goes to it. */
  waitingMessageId?: string;
  usageLimit?: UsageLimit;
  lookAgain?: LookAgain;
  onLookAgainCancel?: () => void;
  hotkeys?: boolean;
  onFocus: () => void;
  onCwdChange: (cwd: string) => void;
  onBranchChange?: () => void;
  onWorktreeChange?: (tree: Worktree) => Promise<void>;
  draftWorkspace?: boolean;
  workspaceMode?: WorkspaceMode;
  worktreeBase?: string;
  onWorkspaceModeChange?: (mode: WorkspaceMode, base?: string) => void;
  onWorktreeBaseChange?: (base: string) => void;
  worktreeRemoved?: boolean;
  onManageWorktrees?: () => void;
  onNewTerminal?: () => void;
  onModelChange: (harness: HarnessId, model: string) => void;
  onModelSettingsChange?: (settings: Record<string, string>) => void;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
  /** Extra folders the agent may work in. Shown only with a change handler. */
  extraDirs?: string[];
  onExtraDirsChange?: (dirs: string[]) => void;
  /** MCP servers switched off for this chat. Shown only with a handler. */
  disabledMcpServers?: string[];
  onDisabledMcpServersChange?: (names: string[]) => void;
  /** Per-tool rules for this chat. Shown only with a change handler. */
  toolAccess?: ToolAccess;
  onToolAccessChange?: (toolAccess: ToolAccess) => void;
  /** What the chat may do with nobody there. Shown only with a change handler. */
  byItself?: ByItself;
  byItselfOffered?: readonly (keyof ByItself)[];
  onByItselfChange?: (change: ByItself) => void;
  /** Skills switched off for this chat, by name. Shown only with a handler. */
  disabledSkills?: string[];
  onDisabledSkillsChange?: (names: string[]) => void;
  /** Claude Code plugins switched off for this chat. Shown with a handler. */
  disabledPlugins?: string[];
  onDisabledPluginsChange?: (ids: string[]) => void;
  /** The transcript, read by the plus-menu lists while one is open. */
  transcript?: readonly Block[];
  /** Offer "Record a skill". Set only for a local, saved chat. */
  skillRecording?: boolean;
  /** Provider account the session is bound to, when it already has one. */
  providerAccountId?: string;
  onQuoteRequestConsumed?: (id: number) => void;
  onInboxCardDismiss?: () => void;
  onNoteCardDismiss?: () => void;
  onHandoffCardDismiss?: () => void;
  onQuestionReply?: (requestId: number, reply: UserQuestionReply) => void;
  onQuestionInteraction?: (requestId: number) => void;
  onSubmit: (
    text: string,
    attachments: Attachment[],
    options?: ComposerTurnOptions,
  ) => boolean | void | Promise<boolean>;
  /** `draft` opens the side question with the text unsent, for a typed `/btw `. */
  onBtwCommand?: (
    text: string,
    options?: { draft?: boolean },
  ) => boolean | void;
  canSaveDraft?: boolean;
  onSaveDraft?: (text: string, attachments: Attachment[]) => boolean | void;
  onStop?: () => void;
  onCompactContext?: () => boolean;
  onPlaceInFolder?: (target: SessionFolderTarget) => void;
  onSendWaitingNow?: (messageId: string) => void;
  onUsageLimitResume?: () => void;
  onUsageLimitResumeAtReset?: (enabled: boolean) => void;
  onUsageLimitDismiss?: () => void;
  /** Continue this session under another account of its provider. */
  onUsageLimitAccountChange?: (accountId: string) => void;
  onOpenFile?: (path: string) => void;
  onDraftChange?: (text: string) => void;
  onRecallLastTurnReady?: (recall: () => void) => void;
  onEditingLastTurnChange?: (editing: boolean) => void;
  /**
   * Hands out a way to put a prompt back as an unsent draft, for a retry the
   * harness dropped. It declines, and returns false, when a draft is here.
   */
  onRestorePromptReady?: (
    restore: (text: string, attachments: Attachment[], names?: string[]) => boolean,
  ) => void;
  children?: ReactNode;
  /** #45: offers the harness's own sessions for this folder, when set. */
  pickUp?: PickUpTarget;
  /** #46: chips from the project's state; a click fills the input. */
  suggestedPrompts?: readonly SuggestedPrompt[];
  /** What the person may write next, shown grey in the empty box until Tab takes it. */
  nextMessage?: string | null;
  onDismissSuggestedPrompts?: () => void;
  /**
   * The chat was used: a prompt was sent or the harness holds a conversation.
   * A blank chat's harness was never chosen for anything, so its Generate
   * asks before a diff leaves (Mac finding 10.2, security review F6).
   */
  sessionUsed?: boolean;
  /** The chat's provider, account and Codex permissions profile (lane 5). */
  privacySession?: SessionProviderInput & PrivacyPanelSession;
  /** Sets the chat's provider or profile; "" clears it. */
  onPrivacyPatch?: (patch: {
    modelProvider?: string;
    permissionsProfile?: string;
    gatewayOn?: string[];
  }) => void;
  // [w3-a] props
  // [w3-b] props
  // [w3-c] props
};

const NO_DISABLED_MCP_SERVERS: string[] = [];
const NO_TRANSCRIPT: readonly Block[] = [];

function ToolButton({
  active,
  disabled,
  label,
  onClick,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  label: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-6.5 shrink-0 place-items-center rounded-md ${
        active
          ? "bg-selection-emphasis text-content"
          : "bg-selection text-content/50 hover:bg-selection-hover hover:text-content"
      } disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-content/50`}
    >
      {children}
    </button>
  );
}

/** Up in an empty message box goes to the last message that waits. */
function focusWaitingMessage(messageId: string): boolean {
  const bubble = [...document.querySelectorAll<HTMLElement>("[data-waiting-message]")]
    .find((element) => element.dataset.waitingMessage === messageId);
  bubble?.focus();
  return !!bubble;
}

export function Composer({
  enabled = true,
  focused,
  focusToken,
  hotkeys = false,
  shell = false,
  compact = false,
  placeholder,
  inputAriaLabel,
  disabled = false,
  harness,
  model,
  allowedModelHarnesses,
  modelSettings = {},
  runtimeMode,
  cwd = "~",
  executionCwd,
  sessionId,
  branch,
  recents = [],
  hideProjectPicker = false,
  hideBranchPicker = false,
  hideTopBar = false,
  remoteSession = false,
  remoteFeatures,
  context,
  compactSupported = false,
  quoteRequest,
  initialDraft,
  draftResetToken,
  inboxCard,
  noteCard,
  handoffCard,
  notice,
  question,
  busy = false,
  allowBusySubmit = true,
  editLastTurnSupported = false,
  lastTurnRecall = null,
  waitingMessageId,
  usageLimit,
  lookAgain,
  onLookAgainCancel,
  onFocus,
  onCwdChange,
  onBranchChange,
  onWorktreeChange,
  draftWorkspace = false,
  workspaceMode,
  worktreeBase,
  onWorkspaceModeChange,
  onWorktreeBaseChange,
  worktreeRemoved = false,
  onManageWorktrees,
  onNewTerminal,
  onModelChange,
  onModelSettingsChange,
  onRuntimeModeChange,
  extraDirs,
  onExtraDirsChange,
  disabledMcpServers = NO_DISABLED_MCP_SERVERS,
  onDisabledMcpServersChange,
  toolAccess,
  byItself,
  byItselfOffered = [],
  onByItselfChange,
  onToolAccessChange,
  disabledSkills,
  onDisabledSkillsChange,
  disabledPlugins,
  onDisabledPluginsChange,
  transcript = NO_TRANSCRIPT,
  skillRecording = false,
  providerAccountId,
  onQuoteRequestConsumed,
  onInboxCardDismiss,
  onBtwCommand,
  onNoteCardDismiss,
  onHandoffCardDismiss,
  onQuestionReply,
  onQuestionInteraction,
  onSubmit,
  canSaveDraft = false,
  onSaveDraft,
  onStop,
  onCompactContext,
  onPlaceInFolder,
  onSendWaitingNow,
  onUsageLimitResume,
  onUsageLimitResumeAtReset,
  onUsageLimitDismiss,
  onUsageLimitAccountChange,
  onOpenFile,
  onDraftChange,
  onRecallLastTurnReady,
  onEditingLastTurnChange,
  onRestorePromptReady,
  children,
  pickUp,
  suggestedPrompts,
  nextMessage = null,
  onDismissSuggestedPrompts,
  sessionUsed = false,
  privacySession,
  onPrivacyPatch,
  // [w3-a] destructure
  // [w3-b] destructure
  // [w3-c] destructure
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const plusRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  const borrowedAttachmentIdsRef = useRef(new Set<string>());
  const attachmentLifecycleRef = useRef(0);
  const consumedQuoteId = useRef<number | null>(null);
  const draftRevisionRef = useRef(0);
  const draftResetTokenRef = useRef(draftResetToken);
  /** Bumped when the draft is cleared, so a late file read cannot land on the next one. */
  const pasteGenerationRef = useRef(0);
  /** Pasted and dropped files still reading when Send is pressed. */
  const pasteFlightRef = useRef<Promise<void> | null>(null);
  const submitLockRef = useRef(false);
  const slashRef = useRef<ComposerSlashToken | null>(null);
  const mentionRef = useRef<MentionToken | null>(null);
  const [draft, setDraft] = useState(initialDraft ?? "");
  // React rewrites a textarea's text node whenever defaultValue changes, and
  // WebKit then resets the field, committing any IME composition. Parents
  // re-render with the latest draft (remote sessions on every poll), so keep
  // the mount-time value; the effect below applies later changes.
  const [mountDraft] = useState(initialDraft);
  const { branches: draftBranches } = useProjectBranchesState(
    executionCwd,
    draftWorkspace && enabled && !busy,
  );
  const resolvedWorktreeBase =
    worktreeBase && worktreeBase !== "HEAD"
      ? worktreeBase
      : branch || draftBranches?.current || worktreeBase || undefined;
  useEffect(() => {
    if (
      draftWorkspace &&
      workspaceMode === "worktree" &&
      worktreeBase === "HEAD" &&
      draftBranches?.current
    ) {
      onWorktreeBaseChange?.(draftBranches.current);
    }
  }, [
    draftBranches?.current,
    draftWorkspace,
    onWorktreeBaseChange,
    workspaceMode,
    worktreeBase,
  ]);
  // A box that opens again has what was attached to its message, like its text.
  const [mountFiles] = useState(() => (sessionId ? getComposerFiles(sessionId) : []));
  const [hasValue, setHasValue] = useState(
    () =>
      (initialDraft ?? "").trim().length > 0 ||
      mountFiles.length > 0 ||
      !!inboxCard ||
      !!noteCard ||
      !!handoffCard,
  );
  const [attachments, setAttachments] = useState<Attachment[]>(mountFiles);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  // The other per-chat lists the plus menu opens, one at a time.
  const [chatList, setChatList] = useState<
    | "tool-access"
    | "skills"
    | "record-skill"
    | "plugins"
    | "pick-up"
    | null
  >(null);
  // Which side menu of the plus menu is open, and what is open beside a row.
  const [plusGroup, setPlusGroup] = useState<string | null>(null);
  const [plusLeaf, setPlusLeaf] = useState<PlusLeaf | null>(null);
  useEffect(() => {
    if (plusOpen) return;
    setPlusGroup(null);
    setPlusLeaf(null);
  }, [plusOpen]);
  const [planSelected, setPlanSelected] = useState(false);
  const [operatorSelected, setOperatorSelected] = useState(false);
  const [orchestrationSelected, setOrchestrationSelected] = useState(false);
  const [draftSelected, setDraftSelected] = useState(false);
  // An assignment card nobody confirmed yet: what the person writes next is
  // about it, so it makes a new card. The pill shows it and turns it off.
  let last = transcript.length - 1;
  while (last >= 0 && transcript[last].role !== "user" && !transcript[last].orchestration) last -= 1;
  const cardOpen = !hideTopBar && transcript[last]?.orchestration?.status === "ready";
  useEffect(() => {
    if (!cardOpen) return;
    setOrchestrationSelected(true);
    return () => setOrchestrationSelected(false);
  }, [cardOpen]);
  const research = useComposerResearch({
    harness,
    cwd: executionCwd,
    sessionId,
    providerAccountId:
      providerAccountId ??
      (supportsProviderAccounts(harness)
        ? selectedProviderAccountId(harness, cwd)
        : undefined),
    disabledMcpServers,
    toolAccess,
    remote: remoteSession,
    plusOpen,
  });
  const [slash, setSlash] = useState<ComposerSlashToken | null>(null);
  const [skillActive, setSkillActive] = useState(0);
  const [creatingSkill, setCreatingSkill] = useState(false);
  const [sessionFolderOpen, setSessionFolderOpen] = useState(false);
  const [sessionFolders, setSessionFolders] = useState<SessionFolder[]>([]);
  const [sessionFolderSelected, setSessionFolderSelected] = useState(false);
  const [mcpPickerOpen, setMcpPickerOpen] = useState(false);
  const [mcpConnections, setMcpConnections] = useState<McpConnection[]>([]);
  const [mcpStatus, setMcpStatus] = useState<Map<string, string>>(new Map());
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpError, setMcpError] = useState("");
  const [selectedMcp, setSelectedMcp] = useState<McpTag[]>(() =>
    sessionId ? getComposerMcpTags(sessionId) : [],
  );
  const mcpInsertAt = useRef<number | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const remote = remoteSession;
  const [mention, setMention] = useState<MentionToken | null>(null);
  // Inactive tabs stay mounted. Their composers let go of the project listing
  // and pick it up again when shown. Another machine has to send its listing,
  // so it is asked for one only when a message names a file.
  const fileCwd =
    enabled && (!remote || mention !== null || draft.includes("@"))
      ? executionCwd
      : "";
  const [files, setFiles] = useState<ProjectFile[]>(
    () => peekProjectFiles(fileCwd) ?? [],
  );
  // Notes are kept in this app, where an agent on another machine finds none.
  const notesEnabled =
    useSyncExternalStore(subscribeNotesEnabled, loadNotesEnabled, () => true) &&
    !remote;
  const modelControls = useSyncExternalStore(
    subscribeModelControls,
    loadModelControls,
    () => "menu" as const,
  );
  const controlsBeside = modelControls === "beside";
  const [notes, setNotes] = useState<Note[]>(() => peekNotes() ?? []);
  const [mentionActive, setMentionActive] = useState(0);
  const [resendEdited, setResendEdited] = useState(false);
  const [runnerEnabled, setRunnerEnabled] = useState(loadComposerRunner);
  const autocorrect = useComposerAutocorrect();
  const [runnerLive, setRunnerLive] = useState(
    () => busy && loadComposerRunner(),
  );
  const groupLogos = useTabGroupLogos();
  const projectLogoPath = resolveTabGroupLogo(projectKey(cwd), groupLogos);

  slashRef.current = slash;
  mentionRef.current = mention;

  attachmentsRef.current = attachments;

  const mentionOpen =
    mention !== null && (looksLikeProject(cwd) || notesEnabled);
  const listSide = useListSide(
    boxRef,
    mentionOpen || slash !== null || creatingSkill || sessionFolderOpen || mcpPickerOpen,
  );
  const navigationEmpty =
    draft.length === 0 &&
    attachments.length === 0 &&
    !inboxCard &&
    !noteCard &&
    !handoffCard;
  const skillPickerOpen = creatingSkill || slash !== null;
  const pickerOpen = skillPickerOpen || sessionFolderOpen || mcpPickerOpen;
  const skillCatalog = useComposerSkills({
    harness,
    executionCwd,
    sessionId,
    // The per-chat skill switches list the same catalog, read afresh.
    pickerOpen: pickerOpen || chatList === "skills" || plusLeaf === "skills",
  });
  const skills = skillCatalog.skills;
  // Skills this chat has switched off, where the switches apply.
  const skillsOff = useMemo(
    () => chatDisabledSkills(harness, disabledSkills),
    [harness, disabledSkills],
  );
  const slashItems = useMemo(
    () =>
      remote
        ? [
            ...(remoteFeatures?.plan ? [PLAN_COMMAND] : []),
            ...(remoteFeatures?.orchestrate ? [ORCHESTRATOR_COMMAND] : []),
            COMPACT_COMMAND,
            ...(remoteFeatures?.names ? [OPERATOR_COMMAND] : []),
            ...(remoteFeatures?.compare && !hideTopBar ? [COMPARE_COMMAND] : []),
            ...skills.filter(
              ({ kind, name }) =>
                !(remoteFeatures?.names && [OPERATOR_COMMAND.name, "fibril"].includes(name)) &&
                (kind === "native" ||
                  (name !== PLAN_COMMAND.name && name !== COMPACT_COMMAND.name && !(remoteFeatures?.compare && name === COMPARE_COMMAND.name))),
            ),
          ]
        : [
            SESSION_FOLDER_COMMAND,
            MCP_COMMAND,
            OPERATOR_COMMAND,
            ...(hideTopBar ? [] : [ORCHESTRATOR_COMMAND, COMPARE_COMMAND]),
            PLAN_COMMAND,
            ...(canSaveDraft && onSaveDraft ? [DRAFT_COMMAND] : []),
            COMPACT_COMMAND,
            ...(supportsBtwHarness(harness) ? [BTW_COMMAND] : []),
            ...skills.filter(
              (skill) =>
                !skillsOff.includes(skill.name) &&
                ![OPERATOR_COMMAND.name, "fibril"].includes(
                  skill.name,
                ) &&
                (skill.kind === "native" ||
                  (skill.name !== PLAN_COMMAND.name &&
                    skill.name !== COMPACT_COMMAND.name &&
                    skill.name !== SESSION_FOLDER_COMMAND.name &&
                    skill.name !== MCP_COMMAND.name &&
                    skill.name !== ORCHESTRATOR_COMMAND.name &&
                    skill.name !== COMPARE_COMMAND.name &&
                    skill.name !== DRAFT_COMMAND.name &&
                    skill.name !== BTW_COMMAND.name)),
            ),
          ],
    [
      harness,
      skills,
      skillsOff,
      remote,
      remoteFeatures?.plan,
      remoteFeatures?.orchestrate,
      remoteFeatures?.names,
      remoteFeatures?.compare,
      hideTopBar,
      canSaveDraft,
      onSaveDraft,
    ],
  );
  const skillLimit = hasNativeCommands(harness)
    ? Number.POSITIVE_INFINITY
    : undefined;
  const rankedSkills = rankSkills(slashItems, slash?.query ?? "", skillLimit);
  const attachmentsSupported =
    (!remote || !!remoteFeatures?.attachments) &&
    harnessSupportsAttachments(harness);
  // What the chat offers, whatever its agent: the menu has the same rows for
  // all of them. "Supported" is what this agent can do with it.
  const extraDirsOffered = !remote && !!onExtraDirsChange;
  const extraDirsSupported = extraDirsOffered && harnessSupportsExtraDirs(harness);
  const connectorsOffered = !remote && !!onDisabledMcpServersChange;
  const connectorsSupported =
    connectorsOffered && harnessSupportsConnectorSwitches(harness);
  const connectorsAtTurnStart = useTurnStartSnapshot(disabledMcpServers, busy);
  // Gateway connectors a local model starts with switched off (Mac 1.3).
  const installedConnectors = useInstalledConnectors();
  const connectorsOffCount =
    disabledMcpServers.length +
    (connectorsSupported && privacySession && onPrivacyPatch
      ? gatewayOffByDefault(
          {
            ...privacySession,
            id: sessionId,
            harness,
            disabledMcpServers,
          },
          executionCwd,
          installedConnectors,
        ).length
      : 0);
  const toolAccessSupported =
    !!onToolAccessChange && harnessSupportsToolAccess(harness);
  const allowed = toolAccessSupported ? allowedTools(harness, toolAccess) : [];
  const skillSwitchesOffered = !remote && !!onDisabledSkillsChange;
  const skillSwitchesSupported =
    skillSwitchesOffered && harnessSupportsSkillSwitches(harness);
  const skillsAtTurnStart = useTurnStartSnapshot(skillsOff, busy);
  const recordSkill = recordSkillMenu({
    available: skillRecording,
    remote,
    harness,
    blocks: transcript,
    busy,
  });
  const armSkillRefresh = useSkillRecordingRefresh(busy);
  const pluginSwitchesOffered = !remote && !!onDisabledPluginsChange;
  const pluginSwitchesSupported =
    pluginSwitchesOffered && harnessSupportsPluginSwitches(harness);
  const pluginsOff = useMemo(
    () => chatDisabledPlugins(harness, disabledPlugins),
    [harness, disabledPlugins],
  );
  const pluginsAtTurnStart = useTurnStartSnapshot(pluginsOff, busy);
  const skillNames = useMemo(
    () => new Set(slashItems.map((skill) => skill.invocation)),
    [slashItems],
  );
  const leadingMode = leadingModeCommand(draft, skillNames);
  const modeIndent = leadingMode ? MODE_COMMAND_INDENT : undefined;
  useLayoutEffect(() => {
    // The indent can rewrap the first line after the input already resized.
    if (ref.current) resizeComposer(ref.current);
  }, [modeIndent]);
  /** Models a message can hand work to. Read when one may be named. */
  const [models, setModels] = useState<readonly NamedModel[]>([]);
  const modelsThere = remoteFeatures?.names;
  const mayNameModels = (!remote || !!modelsThere) && enabled && !hideTopBar && (mentionOpen || draft.includes("@"));
  useEffect(() => {
    if (!mayNameModels) return;
    const read = () => setModels((now) => { const next = modelsThere ?? namedModels(); return next.length === now.length && next.every((one, at) => one.handle === now[at].handle && one.id === now[at].id) ? now : next; });
    read();
    return subscribeModels(read);
  }, [mayNameModels, modelsThere]);
  const mentionIndex = useMemo(
    () =>
      sharedMentionIndex(files, [
        ...(notesEnabled ? notesAsProjectFiles(notes) : []),
        ...modelsAsFiles(models),
      ]),
    [files, notes, notesEnabled, models],
  );
  const mentionIndexRef = useRef<MentionIndex>(mentionIndex);
  mentionIndexRef.current = mentionIndex;
  const comparing = consumeCompareCommand(draft).matched;
  const rankedFiles = useMemo(() => {
    if (!mentionOpen) return [];
    const fileHits = looksLikeProject(executionCwd)
      ? rankMentionFiles(
          files,
          mention?.query ?? "",
          recentOpenedFiles(executionCwd),
        )
      : [];
    const noteHits = notesEnabled
      ? rankNoteFiles(notes, mention?.query ?? "")
      : [];
    const seen = new Set(noteHits.map((file) => file.path));
    // After /compare a bare @ asks for a model.
    const modelHits = comparing && !mention?.query.trim()
      ? modelsAsFiles(models).slice(0, 30).map((file) => ({ ...file, score: 0, positions: [] }))
      : rankModels(models, mention?.query ?? "");
    return [...modelHits, ...noteHits, ...fileHits.filter((file) => !seen.has(file.path))];
  }, [comparing, executionCwd, files, mention?.query, mentionOpen, models, notes, notesEnabled]);

  const syncHasValue = useCallback(
    (text: string, files: Attachment[]) => {
      setHasValue(
        text.trim().length > 0 ||
          files.length > 0 ||
          !!inboxCard ||
          !!noteCard ||
          !!handoffCard,
      );
    },
    [inboxCard, noteCard, handoffCard],
  );

  // A leading mode command in the text shows the same pill as picking the mode.
  const operatorActive =
    operatorSelected || leadingMode?.name === OPERATOR_COMMAND.name;
  const orchestrationActive =
    orchestrationSelected || leadingMode?.name === ORCHESTRATOR_COMMAND.name;
  const draftActive = draftSelected || leadingMode?.name === DRAFT_COMMAND.name;
  const planActive = planSelected || leadingMode?.name === PLAN_COMMAND.name;

  /** Turning a mode off also drops its leading command from the text. */
  const clearLeadingMode = (name: string) => {
    const el = ref.current;
    if (!el || leadingModeCommand(el.value, skillNames)?.name !== name) return;
    const next = el.value.replace(/^\/[a-z]+\s?/, "");
    el.value = next;
    resizeComposer(el);
    el.setSelectionRange(0, 0);
    setDraft(next);
    onDraftChange?.(next);
    syncHasValue(next, attachmentsRef.current);
  };

  const openMcpPicker = useCallback(() => {
    setMcpConnections([]);
    setMcpStatus(new Map());
    setMcpError("");
    setMcpLoading(true);
    setMcpPickerOpen(true);
  }, []);

  useEffect(() => {
    if (!mcpPickerOpen) return;
    const apply = (snapshot: McpSettingsSnapshot) => {
      setMcpConnections(snapshot.servers);
      setMcpStatus(
        new Map(
          snapshot.servers
            .filter((server) => server.provider === "claude")
            .map((server) => [server.name, server.status]),
        ),
      );
      setMcpError(snapshot.error);
      setMcpLoading(false);
    };
    const stop = subscribeMcpSettings(executionCwd, apply);
    const cached = getCachedMcpSettings(executionCwd);
    if (cached) apply(cached);
    void loadMcpSettings(executionCwd, false, {
      claudeHealth: harness === "claude",
    });
    return stop;
  }, [executionCwd, harness, mcpPickerOpen]);

  useEffect(() => {
    setMcpPickerOpen(false);
    setConnectorsOpen(false);
    setChatList(null);
    setPlusLeaf(null);
  }, [executionCwd, harness, sessionId]);

  useEffect(() => {
    if (sessionId) setComposerMcpTags(sessionId, selectedMcp);
  }, [sessionId, selectedMcp]);
  useEffect(() => {
    if (sessionId && attachments !== mountFiles) setComposerFiles(sessionId, attachments);
  }, [sessionId, attachments, mountFiles]);

  useEffect(() => {
    syncHasValue(ref.current?.value ?? "", attachmentsRef.current);
  }, [inboxCard, noteCard, handoffCard, syncHasValue]);

  const addAttachments = useCallback(
    (incoming: Attachment[], focus = true) => {
      if (!harnessSupportsAttachments(harness) || incoming.length === 0) return;
      const next = mergeAttachments(attachmentsRef.current, incoming);
      attachmentsRef.current = next;
      setAttachments(next);
      setPasteError(null);
      draftRevisionRef.current += 1;
      syncHasValue(ref.current?.value ?? "", next);
      if (focus) ref.current?.focus();
    },
    [harness, syncHasValue],
  );
  // A marked-up picture, or words picked on a page, from elsewhere in the window.
  const addAttachmentsRef = useRef(addAttachments);
  addAttachmentsRef.current = addAttachments;
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  useEffect(() => {
    if (!sessionId || !enabled) return;
    return registerChatBox(sessionId, (drop) => {
      if (drop.files.length > 0)
        void attachmentsFromFiles(drop.files).then((files) =>
          addAttachmentsRef.current(files),
        );
      const box = ref.current;
      if (drop.text && box) {
        const now = box.value.trimEnd();
        const next = now ? `${now}\n\n${drop.text}` : drop.text;
        box.value = next;
        resizeComposer(box);
        setDraft(next);
        onDraftChangeRef.current?.(next);
        syncHasValue(next, attachmentsRef.current);
        box.setSelectionRange(next.length, next.length);
      }
      box?.focus();
    });
  }, [sessionId, enabled, syncHasValue]);
  // Native listener registration crosses several IPC hops. Keep changing
  // composer callbacks and capabilities out of its subscription dependencies.
  const fileDropStateRef = useRef({
    attachmentsSupported,
    remote,
    addAttachments,
  });
  fileDropStateRef.current = { attachmentsSupported, remote, addAttachments };

  const rememberAttachmentRead = useCallback((work: Promise<void>) => {
    const flight = work.then(
      () => undefined,
      () => undefined,
    );
    const previous = pasteFlightRef.current;
    const joined = previous ? previous.then(() => flight) : flight;
    pasteFlightRef.current = joined;
    void joined.finally(() => {
      if (pasteFlightRef.current === joined) pasteFlightRef.current = null;
    });
  }, []);

  // Files attached before the app was closed are read again from their paths.
  useEffect(() => {
    const paths = sessionId ? getComposerPaths(sessionId) : [];
    if (!sessionId || !paths.length) return;
    const generation = pasteGenerationRef.current;
    rememberAttachmentRead(
      attachmentsFromPaths(paths).then((files) => {
        if (pasteGenerationRef.current !== generation) return;
        if (files.length) addAttachmentsRef.current(files, false);
        else setComposerFiles(sessionId, []);
      }),
    );
  }, [sessionId, rememberAttachmentRead]);

  const readDroppedAttachments = useCallback(
    (read: () => Promise<Attachment[]>) => {
      const generation = pasteGenerationRef.current;
      setPasteError(null);
      rememberAttachmentRead(
        read()
          .then((incoming) => {
            if (
              pasteGenerationRef.current !== generation ||
              !fileDropStateRef.current.attachmentsSupported
            ) {
              incoming.forEach(revokeAttachment);
              return;
            }
            if (incoming.length === 0) {
              setPasteError(
                "Nothing to attach from that drop — the file may have been moved, renamed, or deleted.",
              );
              return;
            }
            fileDropStateRef.current.addAttachments(incoming);
          })
          .catch((reason: unknown) => {
            if (pasteGenerationRef.current !== generation) return;
            setPasteError(
              reason instanceof Error ? reason.message : String(reason),
            );
          }),
      );
    },
    [rememberAttachmentRead],
  );

  const removeAttachment = useCallback(
    (id: string) => {
      const previous = attachmentsRef.current;
      const removed = previous.find((file) => file.id === id);
      if (removed && !borrowedAttachmentIdsRef.current.delete(removed.id)) {
        revokeAttachment(removed);
      }
      const next = previous.filter((file) => file.id !== id);
      attachmentsRef.current = next;
      draftRevisionRef.current += 1;
      setAttachments(next);
      setPasteError(null);
      syncHasValue(ref.current?.value ?? "", next);
      ref.current?.focus();
    },
    [syncHasValue],
  );
  useEffect(() => {
    const lifecycle = ++attachmentLifecycleRef.current;
    return () => {
      queueMicrotask(() => {
        if (attachmentLifecycleRef.current !== lifecycle) return;
        pasteGenerationRef.current += 1;
        for (const file of attachmentsRef.current) {
          if (!borrowedAttachmentIdsRef.current.delete(file.id)) {
            revokeAttachment(file);
          }
        }
        attachmentsRef.current = [];
        borrowedAttachmentIdsRef.current.clear();
      });
    };
  }, []);

  useEffect(() => {
    if (harnessSupportsAttachments(harness)) return;
    const previous = attachmentsRef.current;
    if (previous.length === 0) return;
    for (const file of previous) {
      if (!borrowedAttachmentIdsRef.current.delete(file.id)) {
        revokeAttachment(file);
      }
    }
    attachmentsRef.current = [];
    setAttachments([]);
    syncHasValue(ref.current?.value ?? "", []);
  }, [harness, syncHasValue]);
  useEffect(() => {
    const refresh = () => setRunnerEnabled(loadComposerRunner());
    window.addEventListener(COMPOSER_RUNNER_CHANGE_EVENT, refresh);
    return () =>
      window.removeEventListener(COMPOSER_RUNNER_CHANGE_EVENT, refresh);
  }, []);

  useEffect(() => {
    if (!runnerEnabled) {
      setRunnerLive(false);
      return;
    }
    if (busy) setRunnerLive(true);
  }, [busy, runnerEnabled]);

  useEffect(() => {
    setSkillActive(0);
  }, [slash?.query, cwd]);

  useEffect(() => {
    setSessionFolderOpen(false);
    setSessionFolderSelected(false);
  }, [cwd]);

  useEffect(() => {
    setSkillActive((index) =>
      rankedSkills.length === 0 ? 0 : Math.min(index, rankedSkills.length - 1),
    );
  }, [rankedSkills.length]);

  useEffect(() => {
    let cancelled = false;
    const apply = (next: ProjectFile[]) => {
      if (!cancelled) setFiles(next);
    };
    const cached = peekProjectFiles(fileCwd);
    apply(cached ?? []);
    if (!fileCwd) return;
    void loadProjectFiles(fileCwd, mentionOpen)
      .then(apply)
      .catch(() => undefined);
    const unsub = subscribeProjectFiles(() => {
      const next = peekProjectFiles(fileCwd);
      if (next) apply(next);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [fileCwd, mentionOpen]);

  useEffect(() => {
    if (!mentionOpen || !notesEnabled) return;
    let cancelled = false;
    void loadNotes().then((next) => {
      if (!cancelled) setNotes(next);
    });
    return () => {
      cancelled = true;
    };
  }, [mentionOpen, notesEnabled]);

  useEffect(() => {
    setMentionActive(0);
  }, [mention?.query, cwd]);

  useEffect(() => {
    setMentionActive((index) =>
      rankedFiles.length === 0 ? 0 : Math.min(index, rankedFiles.length - 1),
    );
  }, [rankedFiles.length]);

  // Only the draft it starts with. What the owner passes later is this box's
  // own text as it was, and putting that back would undo the letter typed since.
  useEffect(() => {
    const el = ref.current;
    if (!el || !mountDraft) return;
    el.setSelectionRange(el.value.length, el.value.length);
    resizeComposer(el);
  }, [mountDraft]);

  // Measure once the browser has laid out the activated pane. A synchronous
  // read here forces layout before the pooled transcript has been attached,
  // then forces it again when that transcript restores its scroll position.
  // ResizeObserver also handles inbox portals and drafts resized while hidden.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const observer = new ResizeObserver((entries) => {
      if (entries.some((entry) => entry.contentRect.width > 0))
        restoreComposerSize(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled]);

  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);
  useEffect(() => {
    if (
      draftResetToken == null ||
      draftResetTokenRef.current === draftResetToken
    ) {
      return;
    }
    draftResetTokenRef.current = draftResetToken;
    pasteGenerationRef.current += 1;
    draftRevisionRef.current += 1;
    if (ref.current) {
      ref.current.value = "";
      ref.current.style.height = "auto";
    }
    setDraft("");
    onDraftChange?.("");
    setDraftSelected(false);
    setPlanSelected(false);
    research.clear();
    setOrchestrationSelected(false);
    setSessionFolderSelected(false);
    setSessionFolderOpen(false);
    setMcpPickerOpen(false);
    setSelectedMcp([]);
    setPlusOpen(false);
    setSlash(null);
    setMention(null);
    setCreatingSkill(false);
    setCreateError(null);
    syncHasValue("", attachmentsRef.current);
  }, [draftResetToken, onDraftChange, syncHasValue]);

  const syncHighlightScroll = useCallback((el: HTMLTextAreaElement) => {
    const highlight = highlightRef.current;
    if (!highlight) return;
    highlight.scrollTop = el.scrollTop;
    highlight.scrollLeft = el.scrollLeft;
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    // The textarea can scroll itself to keep the caret visible before React
    // commits the updated highlight text. Sync again after that commit, when
    // the overlay has enough scrollable content to accept the same offset.
    syncHighlightScroll(el);
    const frame = requestAnimationFrame(() => {
      if (ref.current === el) syncHighlightScroll(el);
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, syncHighlightScroll]);

  const syncTokensFromTextarea = (el: HTMLTextAreaElement) => {
    if (creatingSkill) return;
    const cursor = el.selectionStart ?? 0;
    // Mid-text `/` opens the menu only for a listed name (Mac finding 2.x).
    const token = composerSlashToken(
      el.value,
      cursor,
      hasNativeCommands(harness),
      slashItems,
    );
    setSlash(token);
    setMention(token ? null : mentionTokenAt(el.value, cursor));
  };

  const openSessionFolderPicker = useCallback(() => {
    setSessionFolders(loadSessionFolders(cwd));
    setSessionFolderOpen(true);
  }, [cwd]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !quoteRequest) return;

    const result = consumeQuoteRequest(
      el.value,
      consumedQuoteId.current,
      quoteRequest,
    );
    consumedQuoteId.current = result.consumedId;
    if (result.changed) {
      el.value = result.draft;
      resizeComposer(el);
      setDraft(result.draft);
      onDraftChange?.(result.draft);
      // An agent's words, or a page's: a model named in them is not named by the person.
      if (sessionId) noteGiven(sessionId, { text: quoteRequest.text });
      syncHasValue(result.draft, attachmentsRef.current);
      setSlash(null);
      setMention(null);
      setCreatingSkill(false);
      setCreateError(null);
      el.setSelectionRange(result.draft.length, result.draft.length);
      el.focus();
    }
    onQuoteRequestConsumed?.(quoteRequest.id);
  }, [onDraftChange, onQuoteRequestConsumed, quoteRequest, sessionId, syncHasValue]);

  // `/btw ` opens the side conversation as soon as it is typed, carrying any
  // text after it over as the unsent side question.
  const enterBtwFromPrefix = useCallback(
    (el: HTMLTextAreaElement) => {
      if (!onBtwCommand || inboxCard || noteCard || handoffCard) return false;
      if (attachmentsRef.current.length > 0) return false;
      const rest = consumeBtwPrefix(el.value);
      if (rest == null || onBtwCommand(rest, { draft: true }) === false) {
        return false;
      }
      el.value = "";
      resizeComposer(el);
      draftRevisionRef.current += 1;
      setDraft("");
      onDraftChange?.("");
      syncHasValue("", attachmentsRef.current);
      setSlash(null);
      setMention(null);
      return true;
    },
    [
      handoffCard,
      inboxCard,
      noteCard,
      onBtwCommand,
      onDraftChange,
      syncHasValue,
    ],
  );

  const pickSkill = useCallback(
    (skill: Skill) => {
      const el = ref.current;
      const token = slashRef.current;
      if (!el || !token) {
        setSlash(null);
        setCreatingSkill(false);
        return;
      }
      if (skill.kind === "builtin" && skill.name === MCP_COMMAND.name) {
        const next = `${el.value.slice(0, token.start)}${el.value.slice(token.end).replace(/^\s/, "")}`;
        el.value = next;
        resizeComposer(el);
        mcpInsertAt.current = token.start;
        el.setSelectionRange(token.start, token.start);
        setDraft(next);
        onDraftChange?.(next);
        syncHasValue(next, attachmentsRef.current);
        setSlash(null);
        openMcpPicker();
        return;
      }
      const sessionFolderCommand =
        skill.kind === "builtin" &&
        skill.name === SESSION_FOLDER_COMMAND.name &&
        !!onPlaceInFolder;
      if (sessionFolderCommand) {
        const next = replaceSlashToken(
          el.value,
          token,
          SESSION_FOLDER_COMMAND.invocation,
        );
        el.value = next;
        resizeComposer(el);
        let cursor = token.start + SESSION_FOLDER_COMMAND.invocation.length + 1;
        if (next[cursor] === " ") cursor += 1;
        el.setSelectionRange(cursor, cursor);
        setDraft(next);
        syncHasValue(next, attachmentsRef.current);
        setSlash(null);
        setCreatingSkill(false);
        openSessionFolderPicker();
        return;
      }
      const next = replaceSlashToken(el.value, token, skill.invocation);
      el.value = next;
      resizeComposer(el);
      let cursor = token.start + skill.invocation.length + 1;
      if (next[cursor] === " ") cursor += 1;
      el.setSelectionRange(cursor, cursor);
      setDraft(next);
      syncHasValue(next, attachmentsRef.current);
      setSlash(null);
      setCreatingSkill(false);
      if (skill.kind === "builtin" && skill.name === BTW_COMMAND.name) {
        enterBtwFromPrefix(el);
      }
      el.focus();
    },
    [
      enterBtwFromPrefix,
      onDraftChange,
      onPlaceInFolder,
      openMcpPicker,
      openSessionFolderPicker,
      syncHasValue,
    ],
  );

  const pickMention = useCallback(
    (file: ProjectFile) => {
      const el = ref.current;
      const token = mentionRef.current;
      if (!el || !token) {
        setMention(null);
        return;
      }
      const label = isNoteMentionPath(file.path) || isModelMention(file.path)
        ? file.relative
        : mentionLabel(file, mentionIndexRef.current);
      const next = replaceMentionToken(el.value, token, label);
      el.value = next;
      resizeComposer(el);
      let cursor = token.start + label.length + 1;
      if (next[cursor] === " ") cursor += 1;
      el.setSelectionRange(cursor, cursor);
      setDraft(next);
      syncHasValue(next, attachmentsRef.current);
      setMention(null);
      el.focus();
    },
    [syncHasValue],
  );
  const lastFocus = useRef({ focused: false, focusToken });
  useEffect(() => {
    const before = lastFocus.current;
    lastFocus.current = { focused: focused && !disabled, focusToken };
    if (!focused || disabled) return;
    // This chat was just gone to. The one left behind can
    // still be in view, and it must not go on taking what is typed.
    const cameHere =
      !before.focused || before.focusToken !== focusToken;

    const composer = ref.current?.closest("[data-composer]");
    const activeComposer = document.activeElement?.closest("[data-composer]");
    const activeComposerHidden = activeComposer?.closest(
      '[aria-hidden="true"], [inert]',
    );
    // Inactive workspace tabs stay mounted, so focus can still be sitting in
    // their composer when a new session becomes active. Only preserve focus
    // for another composer that is still visible (for example, a split pane).
    if (
      activeComposer &&
      activeComposer !== composer &&
      !activeComposerHidden &&
      !cameHere
    )
      return;

    if (
      composer?.querySelector(
        "[data-skill-picker], [data-session-folder-picker], [data-mention-picker], [data-mcp-picker], [data-composer-plus], [data-question-form]",
      )
    )
      return;
    // Model/access/branch/settings/file pickers render through a portal into
    // document.body (see Popover.tsx), so they never appear under this
    // composer's own DOM subtree — check the whole document for those.
    if (
      document.querySelector(
        "[data-model-picker], [data-access-picker], [data-model-settings], [data-file-picker], [data-branch-picker]",
      )
    )
      return;
    // The same for the window's menus and dialogs: the plus menu can open
    // in the very moment its pane becomes the active one.
    if (document.activeElement?.closest("[data-popover-side], [role=dialog]"))
      return;
    // Pane activation already positions the composer. Native focus scrolling
    // otherwise walks the entire workspace and can move transcript ancestors.
    if (ref.current && document.activeElement !== ref.current)
      ref.current.focus({ preventScroll: true });
  }, [disabled, focused, question, busy, focusToken]);

  const fileDrag = useFileDrop({
    anchor: boxRef,
    enabled: enabled && !disabled,
    state: fileDropStateRef,
    read: readDroppedAttachments,
    onError: setPasteError,
  });
  const restoreDraft = useCallback(
    (
      text: string,
      nextAttachments: Attachment[],
      borrowedIds: ReadonlySet<string> = borrowedAttachmentIdsRef.current,
      given?: NamedText,
    ) => {
      setDraft(text);
      onDraftChange?.(text);
      if (sessionId) setGiven(sessionId, given);
      if (ref.current) {
        ref.current.value = text;
        resizeComposer(ref.current);
      }

      const nextIds = new Set(nextAttachments.map((file) => file.id));
      for (const file of attachmentsRef.current) {
        if (
          nextIds.has(file.id) ||
          borrowedAttachmentIdsRef.current.delete(file.id)
        ) {
          continue;
        }
        revokeAttachment(file);
      }
      borrowedAttachmentIdsRef.current = new Set(
        nextAttachments
          .filter((file) => borrowedIds.has(file.id))
          .map((file) => file.id),
      );
      attachmentsRef.current = nextAttachments;
      setAttachments(nextAttachments);
      if (sessionId) setComposerFiles(sessionId, nextAttachments);
      syncHasValue(text, nextAttachments);
      ref.current?.focus();
    },
    [onDraftChange, sessionId, syncHasValue],
  );

  const exitEditMode = useCallback(() => {
    draftRevisionRef.current += 1;
    pasteGenerationRef.current += 1;
    if (ref.current) {
      ref.current.value = "";
      ref.current.style.height = "auto";
    }
    setDraft("");
    onDraftChange?.("");
    const previous = attachmentsRef.current;
    for (const file of previous) {
      if (!borrowedAttachmentIdsRef.current.delete(file.id)) {
        revokeAttachment(file);
      }
    }
    attachmentsRef.current = [];
    setAttachments([]);
    setResendEdited(false);
    onEditingLastTurnChange?.(false);
    setPlusOpen(false);
    setSlash(null);
    setMention(null);
    setMcpPickerOpen(false);
    setSelectedMcp([]);
    syncHasValue("", []);
    ref.current?.focus();
  }, [onDraftChange, onEditingLastTurnChange, syncHasValue]);

  const recallLastTurn = useCallback(() => {
    if (!editLastTurnSupported || !lastTurnRecall) return;
    if (resendEdited) {
      exitEditMode();
      return;
    }
    restoreDraft(
      lastTurnRecall.text,
      lastTurnRecall.attachments,
      new Set(lastTurnRecall.attachments.map((file) => file.id)),
      lastTurnRecall,
    );
    setResendEdited(true);
    onEditingLastTurnChange?.(true);
  }, [
    editLastTurnSupported,
    exitEditMode,
    lastTurnRecall,
    onEditingLastTurnChange,
    resendEdited,
    restoreDraft,
  ]);

  useEffect(() => {
    draftRevisionRef.current += 1;
    setResendEdited(false);
    onEditingLastTurnChange?.(false);
  }, [sessionId, onEditingLastTurnChange]);

  useEffect(() => {
    if (editLastTurnSupported) return;
    setResendEdited(false);
    onEditingLastTurnChange?.(false);
  }, [editLastTurnSupported, onEditingLastTurnChange]);

  useEffect(() => {
    if (!editLastTurnSupported || !onRecallLastTurnReady) return;
    onRecallLastTurnReady(recallLastTurn);
  }, [editLastTurnSupported, onRecallLastTurnReady, recallLastTurn]);

  useEffect(() => {
    onRestorePromptReady?.((text, files, names) => {
      // Whatever was typed since is newer than the prompt, so it stays.
      if (ref.current?.value.trim() || attachmentsRef.current.length > 0) {
        return false;
      }
      restoreDraft(text, files, new Set(files.map((file) => file.id)), { text, names });
      return true;
    });
  }, [onRestorePromptReady, restoreDraft]);

  /** The models in the box that the person named, not those in words that were put there. */
  const namesIn = (value: string) => {
    const given = sessionId ? getGiven(sessionId) : undefined;
    return given ? editedNames(value, given, modelsThere) : typedNames(value, modelsThere);
  };

  const submit = (value: string) => {
    if (disabled || worktreeRemoved || submitLockRef.current) return;
    submitLockRef.current = true;
    return completeSubmit(value).finally(() => {
      submitLockRef.current = false;
    });
  };
  const completeSubmit = async (submittedValue: string) => {
    let pending = pasteFlightRef.current;
    const generation = pasteGenerationRef.current;
    while (pending) {
      await pending;
      // A reset or an earlier send retired this draft while the read was out.
      if (pasteGenerationRef.current !== generation) return;
      pending = pasteFlightRef.current;
    }
    const value = ref.current?.value ?? submittedValue;
    if (disabled || worktreeRemoved) return;
    if (isMcpCommand(value)) {
      mcpInsertAt.current = 0;
      if (ref.current) {
        ref.current.value = "";
        ref.current.style.height = "auto";
      }
      setDraft("");
      onDraftChange?.("");
      setSlash(null);
      syncHasValue("", attachments);
      openMcpPicker();
      return;
    }
    const draftCommand = canSaveDraft
      ? consumeDraftCommand(value)
      : { text: value, matched: false };
    if ((draftSelected || draftCommand.matched) && onSaveDraft) {
      const files = attachmentsRef.current;
      const text = draftCommand.text;
      if (!text.trim() && files.length === 0) return;
      const accepted = onSaveDraft(
        mcpContextText(taggedMcpServers(text, selectedMcp), text),
        files,
      );
      if (accepted === false || !ref.current) return;
      pasteGenerationRef.current += 1;
      ref.current.value = "";
      ref.current.style.height = "auto";
      setDraft("");
      onDraftChange?.("");
      setAttachments([]);
      setDraftSelected(false);
      setSelectedMcp([]);
      setPlusOpen(false);
      setSlash(null);
      setMention(null);
      setCreatingSkill(false);
      setCreateError(null);
      syncHasValue("", []);
      return;
    }
    const folderCommand = consumeSessionFolderCommand(value);
    const btwCommand = consumeBtwCommand(value);
    if (
      btwCommand.matched &&
      onBtwCommand &&
      attachmentsRef.current.length === 0 &&
      !inboxCard &&
      !noteCard &&
      !handoffCard
    ) {
      const accepted = onBtwCommand(btwCommand.text);
      if (accepted === false) return;
      pasteGenerationRef.current += 1;
      if (ref.current) {
        ref.current.value = "";
        ref.current.style.height = "auto";
      }
      setDraft("");
      onDraftChange?.("");
      setPlusOpen(false);
      setSlash(null);
      setMention(null);
      setCreatingSkill(false);
      setCreateError(null);
      syncHasValue("", []);
      return;
    }
    if (folderCommand.matched && onPlaceInFolder && !sessionFolderSelected) {
      openSessionFolderPicker();
      return;
    }

    if (isCompactCommand(value)) {
      if (!onCompactContext?.()) return;
      if (!ref.current) return;
      pasteGenerationRef.current += 1;
      ref.current.value = "";
      ref.current.style.height = "auto";
      setDraft("");
      onDraftChange?.("");
      setPlusOpen(false);
      setSlash(null);
      setMention(null);
      setCreatingSkill(false);
      setCreateError(null);
      syncHasValue("", attachmentsRef.current);
      return;
    }

    const command = consumePlanCommand(
      folderCommand.matched && sessionFolderSelected
        ? folderCommand.text
        : value,
    );
    const orchestratorCommand =
      (!remote || remoteFeatures?.orchestrate) && !hideTopBar && !command.planning
        ? consumeOrchestratorCommand(command.text)
        : { text: command.text, matched: false };
    const text = isNativeCommandPrompt(orchestratorCommand.text, harness)
      ? orchestratorCommand.text
      : composeInboxMessage(inboxCard, orchestratorCommand.text);
    const submittedText =
      operatorSelected && !consumeOperatorCommand(text).matched
        ? `/operator ${text}`
        : text;
    const files = attachmentsRef.current;
    if (!text && files.length === 0 && !noteCard && !handoffCard) return;
    const intent =
      planSelected || command.planning
        ? "plan"
        : orchestrationSelected || orchestratorCommand.matched
          ? "orchestrate"
          : "default";
    const researchSend = research.forSend(intent, orchestratorCommand.text);
    if (researchSend.blocked) return;
    // Clear the parent draft before onSubmit. The app can synchronously remount
    // the composer when the first message leaves an empty session (EmptySession →
    // docked layout). If draftRef still holds the sent text, the new instance
    // resurrects it as initialDraft.
    const given = sessionId ? getGiven(sessionId) : undefined;
    const names = namesIn(value);
    // As it would be typed, for when it comes back to a box whose buttons were reset meanwhile.
    const typed =
      planSelected && !command.planning
        ? `/plan ${value}`
        : orchestrationSelected && !orchestratorCommand.matched
          ? `/orchestrator ${value}`
          : operatorSelected && !consumeOperatorCommand(value).matched
            ? `/operator ${value}`
            : value;
    const resendDraftRevision = draftRevisionRef.current;
    const resendBorrowedAttachmentIds = new Set(
      borrowedAttachmentIdsRef.current,
    );
    const resendSelectedMcp = selectedMcp;
    onDraftChange?.("");
    if (sessionId) setComposerFiles(sessionId, []);
    const accepted = onSubmit(
      mcpContextText(
        taggedMcpServers(submittedText, selectedMcp),
        submittedText,
      ),
      files,
      {
        intent,
        names,
        typed,
        ...(researchSend.request ? { research: researchSend.request } : {}),
        ...(resendEdited
          ? {
              resendEdited: true,
              onResendRejected: ({ providerRewound }) => {
                if (draftRevisionRef.current !== resendDraftRevision) {
                  // Something new stands in the box.
                  void keepAside(typed, files, names, attachmentsRef.current);
                  return;
                }
                restoreDraft(typed, files, resendBorrowedAttachmentIds, given);
                setSelectedMcp(resendSelectedMcp);
                setResendEdited(!providerRewound);
                onEditingLastTurnChange?.(!providerRewound);
              },
            }
          : {}),
      },
    );
    // The app can reject a turn before it is recorded (for example while an
    // orchestration is paused). Keep the user's text, files and selected mode
    // intact so resolving the blocker never destroys their work.
    if (accepted === false) {
      // Not `text`: that has what the app puts before it, such as an issue.
      restoreDraft(value, files, undefined, given);
      return;
    }
    pasteGenerationRef.current += 1;
    if (ref.current) {
      ref.current.value = "";
      ref.current.style.height = "auto";
    }
    setDraft("");
    onDraftChange?.("");
    borrowedAttachmentIdsRef.current.clear();
    attachmentsRef.current = [];
    setAttachments([]);
    setSelectedMcp([]);
    setResendEdited(false);
    onEditingLastTurnChange?.(false);
    setPlanSelected(false);
    research.clear();
    setOperatorSelected(false);
    setOrchestrationSelected(false);
    setSessionFolderSelected(false);
    setSessionFolderOpen(false);
    setPlusOpen(false);
    setSlash(null);
    setMention(null);
    setCreatingSkill(false);
    setCreateError(null);
    setPasteError(null);
    syncHasValue("", []);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (disabled) return;
    if (isImeComposition(e.nativeEvent)) return;
    if (creatingSkill) return;
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      consumeBtwCommand(e.currentTarget.value).matched
    ) {
      e.preventDefault();
      submit(e.currentTarget.value);
      return;
    }

    if (
      e.key === " " &&
      runsSessionFolderCommandOnSpace({
        text: e.currentTarget.value,
        selectionStart: e.currentTarget.selectionStart,
        selectionEnd: e.currentTarget.selectionEnd,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
      })
    ) {
      e.preventDefault();
      openSessionFolderPicker();
      return;
    }

    if (mentionOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (rankedFiles.length === 0) return;
        setMentionActive((index) => (index + 1) % rankedFiles.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (rankedFiles.length === 0) return;
        setMentionActive(
          (index) => (index - 1 + rankedFiles.length) % rankedFiles.length,
        );
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMention(null);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const file = rankedFiles[mentionActive];
        if (file) pickMention(file);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        const file = rankedFiles[mentionActive];
        if (file) {
          e.preventDefault();
          pickMention(file);
          return;
        }
        setMention(null);
      }
    }

    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      (isCompactCommand(e.currentTarget.value) ||
        isMcpCommand(e.currentTarget.value) ||
        isSessionFolderCommand(e.currentTarget.value))
    ) {
      e.preventDefault();
      submit(e.currentTarget.value);
      return;
    }

    if (slash) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (rankedSkills.length === 0) return;
        setSkillActive((index) => (index + 1) % rankedSkills.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (rankedSkills.length === 0) return;
        setSkillActive(
          (index) => (index - 1 + rankedSkills.length) % rankedSkills.length,
        );
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlash(null);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const skill = rankedSkills[skillActive];
        if (skill) pickSkill(skill);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !returnTakesSlashPick(slash)) {
        // A `/` later in the text: Return sends, as with no menu.
        setSlash(null);
      } else if (e.key === "Enter" && !e.shiftKey) {
        const skill = rankedSkills[skillActive];
        if (skill) {
          e.preventDefault();
          pickSkill(skill);
          return;
        }
        if (!slash.query) {
          e.preventDefault();
          return;
        }
        setSlash(null);
      }
    }

    // Cmd+Shift+V pastes a key as it is.
    plainPaste.current = (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "v";

    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.stopPropagation();
      if (!navigationEmpty) void setAside();
      return;
    }

    if (e.key === "Tab" && !e.shiftKey && guess) {
      e.preventDefault();
      fillSuggestion({ prompt: guess });
      return;
    }

    if (waitingMessageId && navigationEmpty) {
      if (e.key === "ArrowUp" && focusWaitingMessage(waitingMessageId)) {
        e.preventDefault();
        return;
      }
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && busy) {
        e.preventDefault();
        onSendWaitingNow?.(waitingMessageId);
        return;
      }
    }

    if (
      e.key === "ArrowUp" &&
      editLastTurnSupported &&
      navigationEmpty &&
      e.currentTarget.selectionStart === 0 &&
      e.currentTarget.selectionEnd === 0
    ) {
      e.preventDefault();
      recallLastTurn();
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      // A first message with Cmd or Ctrl starts its chat, and leaves you in the next new one.
      const another = (e.metaKey || e.ctrlKey) && !sessionUsed && !busy && !!shellContext && !!(e.currentTarget.value.trim() || attachments.length);
      void submit(e.currentTarget.value)?.then(() => {
        if (another && !ref.current?.value && !attachmentsRef.current.length) shellContext.newChatLike(cwd ?? "", sessionId);
      });
    }
  };

  const onComposerKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (
      !draftWorkspace ||
      !onWorkspaceModeChange ||
      !enabled ||
      busy ||
      isImeComposition(e.nativeEvent) ||
      !isWorkspaceModeShortcut(e)
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const next =
      (workspaceMode ?? "current") === "current" ? "worktree" : "current";
    if (next === "worktree" && !resolvedWorktreeBase) return;
    onWorkspaceModeChange(
      next,
      next === "worktree" ? resolvedWorktreeBase : undefined,
    );
    ref.current?.focus();
  };

  const plainPaste = useRef(false);
  const [heldKeys, setHeldKeys] = useState<HeldKeys>([]);
  /** Writes text where the cursor is, as if it had been typed. */
  const writeHere = (text: string) => {
    const el = ref.current;
    if (!el || !text) return;
    el.focus();
    el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    setPasteError(null);
    const asIs = plainPaste.current;
    plainPaste.current = false;
    const found = asIs ? null : detectPastedSecrets(e.clipboardData.getData("text/plain"));
    if (found) {
      e.preventDefault();
      setHeldKeys((held) => [...held, ...found.secrets.filter((one) => !held.some((other) => other.value === one.value))]);
      writeHere(found.text);
      return;
    }
    const messageFiles = messageFilesFromClipboard(e.clipboardData);
    if (messageFiles) {
      e.preventDefault();
      const generation = pasteGenerationRef.current;
      const captured = captureDraft(e.currentTarget);
      const text = e.clipboardData.getData("text/plain");
      if (captured) insertRestoredText(captured, text);
      if (!attachmentsSupported) return;
      rememberAttachmentRead(
        attachmentsFromFiles(messageFiles).then((pasted) => {
          if (pasteGenerationRef.current !== generation) {
            pasted.forEach(revokeAttachment);
            return;
          }
          addAttachments(pasted);
        }),
      );
      return;
    }
    const long = e.clipboardData.getData("text/plain");
    // So long a text buries the message, and would be read again with every turn.
    // A command takes it as words: a file would send a /btw to the main agent.
    const command = /^\s*\/(\S+)\s/.exec(`${e.currentTarget.value.slice(0, e.currentTarget.selectionStart)} `)?.[1].toLowerCase();
    const forCommand = !!command && (command === "btw" || skillNames.has(command));
    if (!asIs && !forCommand && attachmentsSupported && long.length > LONG_PASTE && e.clipboardData.files.length === 0) {
      e.preventDefault();
      const generation = pasteGenerationRef.current;
      rememberAttachmentRead(attachmentsFromFiles([new File([long], "pasted-text.txt", { type: "text/plain" })]).then((made) => {
        if (pasteGenerationRef.current !== generation) { made.forEach(revokeAttachment); return; }
        if (made.length) addAttachments(made);
        // It is not lost when it cannot be a file.
        else writeHere(long);
      }, () => writeHere(long)));
      return;
    }
    const files = filesFromClipboard(e.clipboardData);
    if (files.length === 0) {
      // A webview reports a paste as text only, so a screenshot or a file
      // copied in a file manager arrives with nothing to attach; both live on
      // the native clipboard.
      if (!attachmentsSupported) return;
      const text = e.clipboardData.getData("text/plain");
      // Prose and whitespace alike are the webview's to insert.
      if (text && !isFileReferenceText(text)) return;
      // A file URI becomes a chip, so it is kept out of the draft; with no text
      // at all the paste carried an image the webview cannot see.
      e.preventDefault();
      // Captured before the read crosses an IPC hop. Send and draft reset bump
      // the generation, so a finished read cannot attach onto a draft that is gone.
      const generation = pasteGenerationRef.current;
      const captured = isFileReferenceText(text)
        ? captureDraft(e.currentTarget)
        : null;
      rememberAttachmentRead(
        nativeClipboardAttachments(text)
          .then(({ files: pasted, warning }) => {
            if (pasteGenerationRef.current !== generation) {
              pasted.forEach(revokeAttachment);
              return;
            }
            if (pasted.length) {
              // WebKit can insert the URI after preventDefault. The chip
              // replaces it, so the draft must not keep that text.
              if (captured) dropPastedText(captured, text);
              addAttachments(pasted);
            } else if (captured) insertRestoredText(captured, text);
            if (warning) setPasteError(warning);
          })
          .catch((reason: unknown) => {
            if (pasteGenerationRef.current !== generation) return;
            setPasteError(
              reason instanceof Error ? reason.message : String(reason),
            );
          }),
      );
      return;
    }
    e.preventDefault();
    if (!attachmentsSupported) return;
    const generation = pasteGenerationRef.current;
    rememberAttachmentRead(
      attachmentsFromFiles(files).then((pasted) => {
        if (pasteGenerationRef.current !== generation) {
          pasted.forEach(revokeAttachment);
          return;
        }
        addAttachments(pasted);
      }),
    );
  };

  const attachFromPicker = () => {
    if (!attachmentsSupported) return;
    void pickAttachments().then((files) => {
      addAttachments(files);
      ref.current?.focus();
    });
  };

  /** #46: fill the input with a suggestion; it is never sent from here. */
  const fillSuggestion = (prompt: Pick<SuggestedPrompt, "prompt">) => {
    const el = ref.current;
    if (!el || el.value.trim()) return;
    el.value = prompt.prompt;
    resizeComposer(el);
    setDraft(prompt.prompt);
    onDraftChange?.(prompt.prompt);
    syncHasValue(prompt.prompt, attachmentsRef.current);
    el.focus();
    el.setSelectionRange(prompt.prompt.length, prompt.prompt.length);
  };
  const guess = !busy && !disabled && navigationEmpty ? nextMessage : null;
  /** Puts what is written aside and empties the box, unless it could not be kept. */
  const setAside = async (): Promise<boolean> => {
    if (resendEdited) { setPasteError("You are changing a message you sent. Finish that first."); return false; }
    if (pasteFlightRef.current) { setPasteError(STILL_READING); return false; }
    if (attachmentsRef.current.some((file) => !file.path)) {
      // Another window, and this one after a restart, know a file only by its path.
      const generation = pasteGenerationRef.current;
      const writing = storeQuickAttachments(attachmentsRef.current, [...asideMessages().flatMap((one) => one.files), ...attachmentsRef.current.flatMap((file) => file.path ?? [])]);
      rememberAttachmentRead(writing.then(() => undefined));
      const flight = pasteFlightRef.current;
      try {
        const stored = await writing;
        if (pasteGenerationRef.current !== generation) return false;
        attachmentsRef.current = attachmentsRef.current.map((file) => stored.find((one) => one.id === file.id) ?? file);
        setAttachments(attachmentsRef.current);
      } catch (reason) {
        if (pasteGenerationRef.current === generation) setPasteError(`A pasted file could not be written to disk, so the message stays here. ${reason instanceof Error ? reason.message : String(reason)}`);
        return false;
      }
      // Something more was attached meanwhile.
      if ((pasteFlightRef.current && pasteFlightRef.current !== flight) || attachmentsRef.current.some((file) => !file.path)) { setPasteError(STILL_READING); return false; }
    }
    const problem = putAside(ref.current?.value ?? "", attachmentsRef.current, namesIn(ref.current?.value ?? ""));
    setPasteError(problem);
    if (problem) return false;
    draftRevisionRef.current += 1;
    pasteGenerationRef.current += 1;
    restoreDraft("", []);
    return true;
  };
  const takeAside = async (one: Aside) => {
    if (pasteFlightRef.current) { setPasteError(STILL_READING); return; }
    const kept = asideFiles(one);
    if ((ref.current?.value.trim() || attachmentsRef.current.length > 0) && !(await setAside())) return;
    if (!attachmentsSupported && ("files" in kept ? kept.files : kept.paths).length) {
      restoreDraft(one.text, [], undefined, one.names && one);
      setPasteError(`${HARNESS_TITLE[harness]} takes no files here. The message stays put aside with its files.`);
      return;
    }
    pasteGenerationRef.current += 1;
    const generation = pasteGenerationRef.current;
    restoreDraft(one.text, "files" in kept ? kept.files : [], undefined, one.names && one);
    if (!("paths" in kept && kept.paths.length)) dropAside(one.id);
    if ("paths" in kept && kept.paths.length) {
      rememberAttachmentRead(attachmentsFromPaths(kept.paths).then((files) => {
        if (pasteGenerationRef.current !== generation) { files.forEach(revokeAttachment); return; }
        addAttachments(files);
        if (files.length < kept.paths.length) setPasteError(`${kept.paths.length - files.length} of its files could not be read again. The message stays put aside too.`);
        else dropAside(one.id);
      }, () => setPasteError("Its files could not be read again. The message stays put aside too.")));
    }
  };
  // F6: a commit before a branch switch is written by this session's model.
  // A blank chat passes a bare harness id, so Generate asks first.
  const helperRoute = sessionUsed
    ? helperRouteForSession({
        harness,
        model,
        modelSettings,
        providerAccountId,
        cwd,
        ...(sessionId ? { id: sessionId } : {}),
      })
    : harness;
  const browserServers = useBrowserServers({
    harness,
    cwd: executionCwd,
    sessionId,
    providerAccountId:
      providerAccountId ??
      (supportsProviderAccounts(harness)
        ? selectedProviderAccountId(harness, cwd)
        : undefined),
    on: connectorsSupported,
  });
  // [w3-a] body
  // [w3-b] body
  // [w3-c] body
  // The window keeps the box to the prompt and its actions; where the
  // work runs, and how full the context is, sit on the line beneath it. Its
  // top padding matches the composer's own bottom padding, and the right
  // padding centres the 14px context ring under the send button (border 1px,
  // toolbar px-2, half of the 26px button: 22px in, less half the ring).
  const shellContext = useShell();
  const chatBox = shellContext != null;
  const pageProject = useContext(StartScreenBare);
  const unused = useContext(InStartScreen);
  const workspaceBarOutside = !chatBox;
  // Without the bar above it, the field's own top padding is the box's top
  // edge. The field also starts two lines tall there, whether it is centred
  // in an empty session (`shell`) or docked under a transcript, so both look
  // the same: `rows` sets the natural height and `min-h-16` (two 22px lines
  // plus the padding) keeps resizing from collapsing it.
  const fieldPadding = chatBox
    ? "cs-field pt-3 pb-4"
    : workspaceBarOutside
    ? "pt-3.5 pb-1.5 min-h-16"
    : shell
      ? "py-4"
      : "py-3";
  // A bot's chat stays in its folder, so there is no place to pick.
  const workspaceBar = hideTopBar || (unused && botAt(cwd)) ? null : chatBox && !worktreeRemoved ? (
    <PlaceBar
      sessionId={sessionId ?? ""}
      cwd={cwd ?? ""}
      workCwd={executionCwd}
      branch={branch}
      started={!!sessionUsed}
      enabled={enabled && !busy}
      onClose={() => ref.current?.focus()}
      // The Session panel has the full meter; here it shows once it matters.
      trailing={
        (contextRatio(context) ?? 0) >= 0.6 ? (
          <ContextMeter
            usage={context}
            onCompact={compactSupported ? onCompactContext : undefined}
            compactDisabled={busy}
          />
        ) : null
      }
    />
  ) : (
    <div
      data-composer-workspace-bar={workspaceBarOutside ? "" : undefined}
      className={`flex min-w-0 items-center gap-2.5 overflow-hidden ${
        workspaceBarOutside ? "pt-1.5 pr-[15px] pl-[15px]" : "px-3 pt-2.5"
      }`}
    >
      {!remote && !hideProjectPicker ? (
        <CwdPicker
          cwd={cwd}
          recents={recents}
          projectLogoPath={projectLogoPath}
          enabled={enabled}
          onCwdChange={onCwdChange}
          onNewTerminal={worktreeRemoved ? undefined : onNewTerminal}
          onClose={() => ref.current?.focus()}
        />
      ) : null}
      {hideBranchPicker ? null : draftWorkspace &&
        onWorkspaceModeChange &&
        onWorktreeBaseChange ? (
        <>
          <WorkspacePicker
            cwd={executionCwd}
            mode={workspaceMode ?? "current"}
            base={resolvedWorktreeBase}
            enabled={enabled && !busy}
            onModeChange={onWorkspaceModeChange}
            onBaseChange={onWorktreeBaseChange}
            onSelectWorktree={onWorktreeChange}
            onOpenSettings={onManageWorktrees}
            onClose={() => ref.current?.focus()}
          />
          {(workspaceMode ?? "current") === "current" ? (
            <BranchPicker
              cwd={executionCwd}
              branch={branch}
              textHarness={helperRoute}
              enabled={enabled && !busy}
              onChange={onBranchChange}
              onClose={() => ref.current?.focus()}
            />
          ) : null}
        </>
      ) : worktreeRemoved && onWorktreeChange ? (
        <WorktreePicker
          cwd={cwd}
          executionCwd={executionCwd}
          enabled={enabled && !busy}
          onSelect={onWorktreeChange}
          worktreeRemoved={worktreeRemoved}
          onBranchChange={onBranchChange}
          onManage={onManageWorktrees}
          onClose={() => ref.current?.focus()}
        />
      ) : (
        <>
          {onWorktreeChange ? (
            <WorkspaceIdentity
              worktree={pathKey(cwd) !== pathKey(executionCwd)}
            />
          ) : null}
          <BranchPicker
            cwd={executionCwd}
            branch={branch}
            textHarness={helperRoute}
            enabled={enabled && !busy}
            onChange={onBranchChange}
            onClose={() => ref.current?.focus()}
          />
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center">
        <ContextMeter
          usage={context}
          onCompact={
            compactSupported && !worktreeRemoved ? onCompactContext : undefined
          }
          compactDisabled={busy}
        />
      </div>
    </div>
  );
  const providerBadge = privacySession ? (
    <ProviderBadge
      quiet={chatBox}
      session={privacySession}
      onChange={
        onPrivacyPatch
          ? (modelProvider) => onPrivacyPatch({ modelProvider })
          : undefined
      }
    />
  ) : null;
  const agentName = HARNESS_TITLE[harness];
  /** What a row of the plus menu opens, beside the row or above the plus button. */
  const plusSurface = (
    leaf: PlusLeaf,
    anchor: { current: HTMLDivElement | null },
    close: (reason: PopoverDismissReason | "picked") => void,
  ): ReactNode => {
    const notice = (title: string, text: string, manage?: string, event?: string) => (
      <PlusNotice
        anchor={anchor}
        title={title}
        text={text}
        manage={manage}
        onManage={event ? () => { close("picked"); window.dispatchEvent(new Event(event)); } : undefined}
        onDismiss={close}
      />
    );
    if (leaf === "connectors")
      return !connectorsOffered ? null : connectorsSupported ? (
        <ConnectorsPopover
          anchor={anchor}
          harness={harness}
          sessionId={sessionId}
          cwd={executionCwd}
          // The account the next turn runs under, as a send picks it.
          providerAccountId={
            providerAccountId ??
            (supportsProviderAccounts(harness)
              ? selectedProviderAccountId(harness, cwd)
              : undefined)
          }
          disabled={disabledMcpServers}
          atTurnStart={connectorsAtTurnStart}
          onChange={(names) => onDisabledMcpServersChange?.(names)}
          localDefault={privacySession}
          onGatewayOnChange={
            onPrivacyPatch
              ? (gatewayOn) => onPrivacyPatch({ gatewayOn })
              : undefined
          }
          onManage={() => {
            close("picked");
            window.dispatchEvent(
              new Event("fibril:open-mcp-settings"),
            );
          }}
          onDismiss={close}
        />
      ) : notice("Connectors", `${agentName} loads the connectors from its own settings, in every chat. Fibril cannot switch one off for this chat.`, "Manage connectors", "fibril:open-mcp-settings");
    if (leaf === "tool-access")
      return !onToolAccessChange ? null : toolAccessSupported ? (
        <ToolAccessPopover
          anchor={anchor}
          harness={harness}
          toolAccess={toolAccess}
          blocks={transcript}
          onChange={(next) => onToolAccessChange?.(next)}
          onDismiss={close}
        />
      ) : notice("Tool access", `${agentName} does not say which tool it asks about, so a rule for one tool cannot be kept.`);
    if (leaf === "skills")
      return !skillSwitchesOffered ? null : skillSwitchesSupported ? (
        <SkillsPopover
          anchor={anchor}
          harness={harness}
          skills={skills}
          disabled={skillsOff}
          atTurnStart={skillsAtTurnStart}
          onChange={(names) => onDisabledSkillsChange?.(names)}
          onManage={() => {
            close("picked");
            window.dispatchEvent(new Event(OPEN_SKILLS_SETTINGS_EVENT));
          }}
          onDismiss={close}
        />
      ) : notice("Skills", `${agentName} runs its own skills. Type / to see them. Fibril cannot switch one off for this chat.`, "Manage skills", OPEN_SKILLS_SETTINGS_EVENT);
    if (leaf === "plugins" && harness === "pi")
      return <PiPackagesPopover anchor={anchor} cwd={executionCwd} onDismiss={close} />;
    if (leaf === "plugins")
      return !pluginSwitchesOffered ? null : pluginSwitchesSupported ? (
        <PluginsPopover
          anchor={anchor}
          cwd={executionCwd}
          // The account the next turn runs under, as a send picks it.
          accountId={
            providerAccountId ??
            selectedProviderAccountId("claude", cwd)
          }
          disabled={pluginsOff}
          atTurnStart={pluginsAtTurnStart}
          onChange={(ids) => onDisabledPluginsChange?.(ids)}
          onManage={() => {
            close("picked");
            window.dispatchEvent(
              new Event(OPEN_PLUGINS_SETTINGS_EVENT),
            );
          }}
          onDismiss={close}
        />
      ) : notice("Plugins", `Plugins belong to Claude Code. ${agentName} has none that Fibril can switch.`);
    return !pickUp || remote ? null : harnessOffersPickUp(harness) ? (
      <PickUpSessionPopover
        anchor={anchor}
        target={pickUp}
        onDismiss={close}
      />
    ) : notice("Pick up a session", `${agentName} does not let Fibril list its sessions.`);
  };
  const closePlus = () => setPlusOpen(false);
  /** A row that opens something beside itself. Any other group closes, also when the row stands in the menu itself. */
  const plusFlyout = (leaf: PlusLeaf, group: string | null, item: (open: () => void) => ReactNode) => (
    <PlusFlyout
      key={leaf}
      level={group ? 2 : 1}
      open={plusLeaf === leaf}
      row={item(() => {
        setPlusGroup((current) => (current === group ? current : null));
        setPlusLeaf(plusLeaf === leaf ? null : leaf);
      })}
    >
      {(anchor) =>
        plusSurface(leaf, anchor, (reason) =>
          reason === "picked" ? closePlus() : setPlusLeaf((current) => (current === leaf ? null : current)),
        )
      }
    </PlusFlyout>
  );
  const plusGroupProps = (id: string) => ({
    id,
    open: plusGroup === id,
    busy: plusLeaf !== null,
    onOpen: (open: boolean) => {
      setPlusLeaf(null);
      setPlusGroup((current) => (open ? id : current === id ? null : current));
    },
  });

  return (
    <div
      data-composer
      className={`relative shrink-0 ${shell || compact ? "" : "p-1.5 pt-0"}`}
      onMouseDown={disabled ? undefined : onFocus}
      onKeyDownCapture={disabled ? undefined : onComposerKeyDown}
    >
      {question && onQuestionReply ? (
        <QuestionForm
          prompt={question}
          onReply={onQuestionReply}
          onInteraction={onQuestionInteraction}
        />
      ) : null}
      {children}
      {lookAgain && !usageLimit ? <LookAgainNotice value={lookAgain} onCancel={onLookAgainCancel} /> : null}
      {usageLimit ? (
        <UsageLimitNotice
          limit={usageLimit}
          onResume={onUsageLimitResume}
          onResumeAtReset={onUsageLimitResumeAtReset}
          onDismiss={onUsageLimitDismiss}
          modelPicker={
            onUsageLimitAccountChange ? (
              <UsageLimitAccountPicker
                harness={harness}
                accountId={providerAccountId}
                onSelect={onUsageLimitAccountChange}
              />
            ) : undefined
          }
        />
      ) : null}
      <div className="relative overflow-visible">
        {mcpPickerOpen ? (
          <div className={`absolute inset-x-0 z-30 ${listSide}`}>
            <McpServerPicker
              connections={mcpConnections}
              harness={harness}
              claudeStatus={mcpStatus}
              loading={mcpLoading}
              error={mcpError}
              onPick={(server) => {
                const el = ref.current;
                if (!el) return;
                const previous = selectedMcp.find(
                  (item) =>
                    item.server.provider === server.provider &&
                    item.server.name === server.name &&
                    item.server.scope === server.scope &&
                    item.server.configPath === server.configPath,
                );
                const tag = previous ?? newMcpTag(server, selectedMcp);
                if (!previous) setSelectedMcp((current) => [...current, tag]);
                if (!previous || !taggedMcpServers(el.value, [tag]).length) {
                  const at = Math.min(
                    mcpInsertAt.current ?? el.selectionStart,
                    el.value.length,
                  );
                  const before = el.value.slice(0, at);
                  const after = el.value.slice(at);
                  const leading = before && !/\s$/.test(before) ? " " : "";
                  const trailing = after && /^\s/.test(after) ? "" : " ";
                  const insertion = `${leading}${tag.token}${trailing}`;
                  const next = before + insertion + after;
                  el.value = next;
                  resizeComposer(el);
                  el.setSelectionRange(
                    at + insertion.length,
                    at + insertion.length,
                  );
                  draftRevisionRef.current += 1;
                  setDraft(next);
                  syncHasValue(next, attachmentsRef.current);
                  setMention(null);
                }
                mcpInsertAt.current = null;
                setMcpPickerOpen(false);
                el.focus();
              }}
              onManage={() => {
                mcpInsertAt.current = null;
                setMcpPickerOpen(false);
                window.dispatchEvent(new Event("fibril:open-mcp-settings"));
              }}
              onDismiss={(reason) => {
                mcpInsertAt.current = null;
                setMcpPickerOpen(false);
                if (reason === "escape") ref.current?.focus();
              }}
            />
          </div>
        ) : sessionFolderOpen ? (
          <div className={`absolute inset-x-0 z-30 ${listSide}`}>
            <SessionFolderPicker
              folders={sessionFolders}
              onPick={(target) => {
                setSessionFolderOpen(false);
                setSessionFolderSelected(true);
                onPlaceInFolder?.(target);
                const el = ref.current;
                if (!el) return;
                const cursor = el.selectionStart ?? el.value.length;
                if (/^\s*\/add-to-folder$/i.test(el.value)) {
                  el.value = `${el.value} `;
                  resizeComposer(el);
                  setDraft(el.value);
                  syncHasValue(el.value, attachmentsRef.current);
                  el.setSelectionRange(el.value.length, el.value.length);
                } else {
                  el.setSelectionRange(cursor, cursor);
                }
                requestAnimationFrame(() => el.focus());
              }}
              onDismiss={() => {
                setSessionFolderOpen(false);
                ref.current?.focus();
              }}
            />
          </div>
        ) : skillPickerOpen ? (
          <div className={`absolute inset-x-0 z-30 ${listSide}`}>
            <SkillPicker
              skills={rankedSkills}
              query={slash?.query ?? ""}
              active={skillActive}
              creating={creatingSkill}
              cwd={executionCwd}
              showCreate={!remote}
              error={createError}
              busy={createBusy}
              onActive={setSkillActive}
              onPick={pickSkill}
              onStartCreate={() => {
                setCreatingSkill(true);
                setCreateError(null);
              }}
              onCancelCreate={() => {
                setCreatingSkill(false);
                setCreateError(null);
                const el = ref.current;
                if (el) syncTokensFromTextarea(el);
                el?.focus();
              }}
              onCreate={(name, scope) => {
                setCreateBusy(true);
                setCreateError(null);
                void createBlankSkill({ cwd: executionCwd, name, scope })
                  .then((path) => {
                    const el = ref.current;
                    const token = slashRef.current;
                    if (el && token) {
                      const rest = el.value.slice(token.end).replace(/^\s/, "");
                      const next = `${el.value.slice(0, token.start)}${rest}`;
                      el.value = next;
                      resizeComposer(el);
                      el.setSelectionRange(token.start, token.start);
                      setDraft(next);
                      syncHasValue(next, attachments);
                    }
                    setCreatingSkill(false);
                    setSlash(null);
                    setCreateError(null);
                    void skillCatalog
                      .refresh({ refresh: true })
                      .catch(() => undefined);
                    onOpenFile?.(path);
                    el?.focus();
                  })
                  .catch((err: unknown) => {
                    setCreateError(
                      err instanceof Error ? err.message : String(err),
                    );
                  })
                  .finally(() => setCreateBusy(false));
              }}
            />
          </div>
        ) : null}
        {mentionOpen && !pickerOpen ? (
          <div className={`absolute inset-x-0 z-30 ${listSide}`}>
            <FileMentionPicker
              files={rankedFiles}
              query={mention?.query ?? ""}
              active={mentionActive}
              loading={
                looksLikeProject(executionCwd) &&
                peekProjectFiles(executionCwd) == null
              }
              includeNotes={notesEnabled}
              onActive={setMentionActive}
              onPick={pickMention}
            />
          </div>
        ) : null}
        {chatBox && unused && !remote ? (
          <HarnessSetup
            key={harness}
            harness={harness}
            className="mb-2"
            onPick={onModelChange}
          />
        ) : null}
        <div
          ref={boxRef}
          data-composer-box
          data-composer-editing={resendEdited ? "" : undefined}
          className={`${chatBox ? "cs-composer @container " : ""}relative z-10 border ${
            resendEdited
              ? "edit-last-turn-composer rounded-lg"
              : "rounded-lg border-content/10 has-focus:border-content/20"
          } ${
            fileDrag
              ? "border-accent/60"
              : resendEdited
                ? ""
                : "border-content/10 has-focus:border-content/20"
          }`}
        >
          {fileDrag ? (
            <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-[inherit] bg-accent/8 text-[12px] text-content/70">
              Drop files to attach
            </div>
          ) : null}
          {notice}
          {workspaceBarOutside ? null : workspaceBar}

          {extraDirsSupported && !compact && extraDirs?.length ? (
            <ExtraDirChips
              dirs={extraDirs}
              busy={busy}
              onRemove={(dir) =>
                onExtraDirsChange?.(removeExtraDir(extraDirs, dir))
              }
            />
          ) : null}

          {!compact &&
          research.active &&
          !planActive &&
          !orchestrationActive &&
          !draftActive ? (
            <ResearchChip
              canSearch={research.state === "ready"}
              onClear={() => {
                research.clear();
                ref.current?.focus();
              }}
            />
          ) : null}
          {!compact &&
          !busy &&
          !draft.trim() &&
          attachments.length === 0 &&
          suggestedPrompts?.length ? (
            <SuggestedPromptChips
              prompts={suggestedPrompts}
              onPick={fillSuggestion}
              onDismiss={() => onDismissSuggestedPrompts?.()}
            />
          ) : null}

          {heldKeys.length ? <PastedKeys keys={heldKeys} cwd={cwd} canSave={!remote || isRemoteProjectPath(cwd)} onInsert={(text, used) => { setHeldKeys((held) => held.filter((one) => !used.includes(one))); writeHere(text); }} onDrop={() => setHeldKeys([])} /> : null}
          {!compact ? <AsideMessages onTake={(one) => void takeAside(one)} /> : null}

          {attachments.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 px-3 pt-2">
              {attachments.map((file) => (
                <AttachmentChip
                  key={file.id}
                  attachment={file}
                  onRemove={() => removeAttachment(file.id)}
                />
              ))}
            </div>
          ) : null}

          {pasteError ? (
            <p role="alert" className="px-3 pt-2 text-xs text-red-400">
              {pasteError}
            </p>
          ) : null}

          {inboxCard ? (
            <InboxMiniCard card={inboxCard} onDismiss={onInboxCardDismiss} />
          ) : null}

          {noteCard ? (
            <NoteMiniCard card={noteCard} onDismiss={onNoteCardDismiss} />
          ) : null}

          {handoffCard ? (
            <HandoffMiniCard
              card={handoffCard}
              onDismiss={onHandoffCardDismiss}
            />
          ) : null}

          <div className="relative">
            <div
              ref={highlightRef}
              aria-hidden
              style={{ textIndent: modeIndent }}
              className={`composer-highlight pointer-events-none absolute inset-0 max-h-40 overflow-hidden whitespace-pre-wrap wrap-break-word px-3 text-sm leading-5.5 text-content font-sans ${
                fieldPadding
              }`}
            >
              <ComposerHighlight
                text={draft}
                mode={leadingMode}
                names={skillNames}
                mentions={mentionIndex.labels}
                mcpTags={selectedMcp}
              />
            </div>
            <textarea
              ref={ref}
              data-composer-empty={navigationEmpty ? "true" : undefined}
              style={{ textIndent: modeIndent }}
              rows={workspaceBarOutside ? 2 : 1}
              spellCheck={autocorrect}
              autoCorrect={autocorrect ? "on" : "off"}
              defaultValue={mountDraft}
              placeholder={
                worktreeRemoved
                  ? "Select a branch or worktree to continue…"
                  : inboxCard
                    ? "Add a note, or send to start…"
                    : noteCard
                      ? "Add a message, or send…"
                      : handoffCard
                        ? "Add context, or send to continue…"
                        : (guess ?? placeholder ??
                          (pageProject === null ? null : `Start a new chat in ${pageProject}`) ??
                          (shell
                            ? (chatBox ? "Ask, build, / for skills, @ for files" : "Ask, build, / for commands, @ for references... ")
                            : chatBox ? "Reply" : "Ask, build, / for commands, @ for references... "))
              }
              aria-label={inputAriaLabel}
              aria-description={guess ? `Tab writes: ${guess}` : undefined}
              disabled={disabled}
              className={`composer-field scrollbar-none relative max-h-40 w-full resize-none overflow-x-hidden whitespace-pre-wrap wrap-break-word bg-transparent px-3 text-sm leading-5.5 outline-none placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap font-sans ${
                fieldPadding
              }`}
              onFocus={onFocus}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onScroll={(e) => syncHighlightScroll(e.currentTarget)}
              onClick={(e) => syncTokensFromTextarea(e.currentTarget)}
              onKeyUp={(e) => syncTokensFromTextarea(e.currentTarget)}
              onSelect={(e) => syncTokensFromTextarea(e.currentTarget)}
              onInput={(e) => {
                const el = e.currentTarget;
                if (enterBtwFromPrefix(el)) return;
                resizeComposer(el);
                draftRevisionRef.current += 1;
                setDraft(el.value);
                setSelectedMcp((current) => {
                  const retained = current.filter(
                    (tag) => taggedMcpServers(el.value, [tag]).length > 0,
                  );
                  return retained.length === current.length
                    ? current
                    : retained;
                });
                setPasteError(null);
                if (
                  sessionFolderSelected &&
                  !consumeSessionFolderCommand(el.value).matched
                ) {
                  setSessionFolderSelected(false);
                }
                syncHasValue(el.value, attachments);
                syncTokensFromTextarea(el);
              }}
            />
            {guess ? <kbd aria-hidden className="pointer-events-none absolute right-3 bottom-1 rounded border border-content/12 bg-surface px-1 font-sans text-[10px] leading-4 text-content/45">Tab</kbd> : null}
          </div>
          <div
            className={`flex items-center gap-1 px-2 ${
              workspaceBarOutside ? "pb-2.5" : "pb-2"
            }`}
          >
            <div
              ref={plusRef}
              className={compact ? "hidden" : "cs-plus relative shrink-0"}
            >
              <ToolButton
                label="Add files or choose a mode"
                active={plusOpen || connectorsOpen || chatList !== null}
                onClick={() => {
                  setConnectorsOpen(false);
                  setChatList(null);
                  setPlusOpen((open) => !open);
                }}
              >
                <Plus className="size-3.5" strokeWidth={1.5} />
              </ToolButton>
              {plusOpen ? (
                <Popover
                  anchor={plusRef}
                  side="top"
                  align="start"
                  width={232}
                  onDismiss={closePlus}
                  // Escape closes what stands beside it first.
                  dismissOnEscape={plusGroup === null && plusLeaf === null}
                  ignore="[data-composer-plus]"
                  data-composer-plus
                  data-plus-menu
                  className="p-1.5"
                >
                  <PlusRow
                    icon={<FilePlus />}
                    label="Upload file"
                    disabled={!attachmentsSupported}
                    hint={
                      attachmentsSupported
                        ? "Attach files or images"
                        : remote && !remoteFeatures?.attachments
                          ? "Update this machine’s host to attach files"
                          : `${HARNESS_TITLE[harness]} does not support attachments`
                    }
                    onClick={() => {
                      closePlus();
                      attachFromPicker();
                    }}
                  />
                  {extraDirsOffered ? (
                    <AddFolderMenuItem
                      missing={extraDirsSupported ? undefined : `${agentName} takes no extra folders from Fibril`}
                      onOpen={() => closePlus()}
                      onPicked={(picked) => {
                        const current = extraDirs ?? [];
                        const next = addExtraDirs(current, picked, [
                          cwd,
                          executionCwd,
                        ]);
                        if (next !== current) onExtraDirsChange?.(next);
                        ref.current?.focus();
                      }}
                    />
                  ) : null}
                  {recordSkill.visible ? (
                    <RecordSkillMenuItem
                      disabled={recordSkill.disabled}
                      hint={recordSkill.hint}
                      onOpen={() => {
                        closePlus();
                        setChatList("record-skill");
                      }}
                    />
                  ) : null}
                  {pickUp && !remote
                    ? plusFlyout("pick-up", null, (open) => (
                        <PickUpMenuItem harness={pickUp.harness} onOpen={open} />
                      ))
                    : null}
                  {connectorsOffered ||
                  onToolAccessChange ||
                  skillSwitchesOffered ||
                  pluginSwitchesOffered ||
                  (sessionId && !remote) ? (
                    <PlusSeparator />
                  ) : null}
                  <PlusGroup
                    {...plusGroupProps("tools")}
                    icon={<Wrench />}
                    label="Tools"
                    hint="Connectors, skills, plugins and what each may do in this chat"
                  >
                    {[
                      connectorsOffered
                        ? plusFlyout("connectors", "tools", (open) => (
                            <ConnectorsMenuItem offCount={connectorsOffCount} onOpen={open} />
                          ))
                        : null,
                      skillSwitchesOffered
                        ? plusFlyout("skills", "tools", (open) => (
                            <SkillsMenuItem offCount={skillsOff.length} onOpen={open} />
                          ))
                        : null,
                      pluginSwitchesOffered
                        ? plusFlyout("plugins", "tools", (open) => (
                            <PluginsMenuItem offCount={pluginsOff.length} onOpen={open} />
                          ))
                        : null,
                      onToolAccessChange
                        ? plusFlyout("tool-access", "tools", (open) => (
                            <ToolAccessMenuItem
                              ruleCount={toolRuleCount(harnessToolAccess(harness, toolAccess))}
                              onOpen={open}
                            />
                          ))
                        : null,
                    ]}
                  </PlusGroup>
                  <PlusGroup
                    {...plusGroupProps("browser")}
                    icon={<Globe />}
                    label="Browser"
                    hint="Which browser this chat works in"
                    width={280}
                  >
                    {[
                      sessionId && !remote ? (
                        <OwnChromeMenuItem key="chrome" chatId={sessionId} harness={harness} />
                      ) : null,
                      connectorsSupported && browserServers.length > 0 ? (
                        <BrowserToolsMenuItem
                      key="tools"
                      servers={browserServers}
                      disabled={disabledMcpServers}
                      harness={harness}
                      runtimeMode={runtimeMode}
                      onChange={(names) => onDisabledMcpServersChange?.(names)}
                    />
                      ) : null,
                    ]}
                  </PlusGroup>
                  {onByItselfChange && byItselfOffered.length ? (
                    <PlusGroup
                      {...plusGroupProps("by-itself")}
                      icon={<Clock />}
                      label="By itself"
                      hint="What this chat may do while you are away"
                      width={280}
                    >
                      {byItselfRows({ value: byItself, offered: byItselfOffered, onChange: onByItselfChange })}
                    </PlusGroup>
                  ) : null}
                  <PlusSeparator />
                  {!remote || remoteFeatures?.plan ? (
                    <PlusRow
                      icon={<AiIdea className="text-yellow-300/80" />}
                      label="Plan mode"
                      hint="Review a plan before building"
                      checked={planActive}
                      onClick={() => {
                      setPlanSelected(!planActive);
                      if (planActive) clearLeadingMode(PLAN_COMMAND.name);
                      research.clear();
                      setOperatorSelected(false);
                      setOrchestrationSelected(false);
                      setDraftSelected(false);
                      closePlus();
                      ref.current?.focus();
                      }}
                    />
                  ) : null}
                  {research.state === "hidden" && !remote ? (
                    <PlusRow
                      icon={<Globe className="text-teal-300/80" />}
                      label="Research"
                      hint={`Research mode does not work with ${agentName}`}
                      disabled
                      end="Not available"
                      onClick={() => {}}
                    />
                  ) : null}
                  {research.state !== "hidden" ? (
                    <ResearchMenuItem
                      state={research.state}
                      active={research.active}
                      onToggle={() => {
                        const on = !research.active;
                        research.setSelected(on);
                        if (on) {
                          setPlanSelected(false);
                          clearLeadingMode(PLAN_COMMAND.name);
                          setOrchestrationSelected(false);
                          clearLeadingMode(ORCHESTRATOR_COMMAND.name);
                          setDraftSelected(false);
                          clearLeadingMode(DRAFT_COMMAND.name);
                        }
                        closePlus();
                        ref.current?.focus();
                      }}
                      onOpenConnectors={() => {
                        closePlus();
                        research.openConnectors();
                      }}
                    />
                  ) : null}
                  <PlusGroup {...plusGroupProps("more")} icon={<MoreHorizontal />} label="More" hint="Other ways to work in this chat">
                    {[
                      <PlusRow
                        key="aside"
                        icon={<CircleDashed className="text-content/60" />}
                        label="Put aside"
                        hint={navigationEmpty ? "Write something first" : `Keeps this message for later and empties the box (${MOD}S)`}
                        disabled={navigationEmpty}
                        onClick={() => { closePlus(); void setAside(); }}
                      />,
                      !remote || modelsThere ? (
                        <PlusRow
                          key="operator"
                          icon={<CursorMagicSelection className="text-sky-300/80" />}
                          label="Operator"
                          hint={shellContext ? "Let this chat use Fibril" : "Give this thread access to Fibril"}
                          checked={operatorActive}
                          onClick={() => {
                      setOperatorSelected(!operatorActive);
                      if (operatorActive) {
                        clearLeadingMode(OPERATOR_COMMAND.name);
                      }
                      setPlanSelected(false);
                      setOrchestrationSelected(false);
                      setDraftSelected(false);
                      closePlus();
                      ref.current?.focus();
                          }}
                        />
                      ) : null,
                      (!remote || remoteFeatures?.orchestrate) && !hideTopBar ? (
                        <PlusRow
                          key="orchestrator"
                          icon={<Share className="text-fuchsia-300/65" />}
                          label="Orchestrator"
                          badge={
                            <span className="rounded-full bg-fuchsia-300/10 px-1.5 py-0.5 text-[9px] font-medium leading-none tracking-wide text-fuchsia-200/55">
                              v1
                            </span>
                          }
                          hint="Plan and coordinate agent work"
                          checked={orchestrationActive}
                          onClick={() => {
                      setOrchestrationSelected(!orchestrationActive);
                      if (orchestrationActive) {
                        clearLeadingMode(ORCHESTRATOR_COMMAND.name);
                      }
                      research.clear();
                      setPlanSelected(false);
                      setOperatorSelected(false);
                      setDraftSelected(false);
                      closePlus();
                      ref.current?.focus();
                          }}
                        />
                      ) : null,
                      canSaveDraft && onSaveDraft ? (
                        <PlusRow
                          key="draft"
                          icon={<CircleDashed className="text-content/60" />}
                          label="Draft"
                          hint="Save this message without starting the agent"
                          checked={draftActive}
                          onClick={() => {
                      setDraftSelected(!draftActive);
                      if (draftActive) clearLeadingMode(DRAFT_COMMAND.name);
                      research.clear();
                      setPlanSelected(false);
                      setOperatorSelected(false);
                      setOrchestrationSelected(false);
                      closePlus();
                      ref.current?.focus();
                          }}
                        />
                      ) : null,
                    ]}
                  </PlusGroup>
                </Popover>
              ) : null}
              {connectorsOpen
                ? plusSurface("connectors", plusRef, (reason) => {
                    setConnectorsOpen(false);
                    if (reason === "escape") ref.current?.focus();
                  })
                : null}
              {chatList && chatList !== "record-skill"
                ? plusSurface(chatList, plusRef, (reason) => {
                    setChatList(null);
                    if (reason === "escape") ref.current?.focus();
                  })
                : null}
              {chatList === "record-skill" &&
              recordSkill.visible &&
              !recordSkill.disabled ? (
                <RecordSkillDialog
                  anchor={plusRef}
                  harness={harness}
                  projectCwd={executionCwd}
                  inWorktree={pathKey(executionCwd) !== pathKey(cwd)}
                  blocks={transcript}
                  catalogNames={skills.map((skill) => skill.name)}
                  onRecord={(prompt) => {
                    const sent = onSubmit(prompt, []);
                    if (sent !== false) armSkillRefresh();
                    return sent !== false;
                  }}
                  onDismiss={(reason) => {
                    setChatList(null);
                    if (reason !== "outside") ref.current?.focus();
                  }}
                />
              ) : null}
            </div>
            {compact && !remote ? (
              <SessionToolsSummary
                harness={harness}
                cwd={executionCwd}
                extraDirs={extraDirs}
                disabledMcpServers={disabledMcpServers}
                toolAccess={toolAccess}
                disabledSkills={disabledSkills}
                disabledPlugins={disabledPlugins}
              />
            ) : null}
            {!compact && connectorsSupported && connectorsOffCount ? (
              <ConnectorsBadge
                offCount={connectorsOffCount}
                pending={connectorChangePending(
                  disabledMcpServers,
                  connectorsAtTurnStart,
                )}
                onClick={() => {
                  setPlusOpen(false);
                  setConnectorsOpen((open) => !open);
                }}
              />
            ) : null}
            {!compact && operatorActive ? (
              <ModeCommandPill
                name={OPERATOR_COMMAND.name}
                onClear={() => {
                  setOperatorSelected(false);
                  clearLeadingMode(OPERATOR_COMMAND.name);
                  ref.current?.focus();
                }}
              />
            ) : null}
            {!compact && orchestrationActive ? (
              <ModeCommandPill
                name={ORCHESTRATOR_COMMAND.name}
                onClear={() => {
                  setOrchestrationSelected(false);
                  clearLeadingMode(ORCHESTRATOR_COMMAND.name);
                  ref.current?.focus();
                }}
              />
            ) : null}
            {!compact && planActive ? (
              <ModeCommandPill
                name={PLAN_COMMAND.name}
                onClear={() => {
                  setPlanSelected(false);
                  clearLeadingMode(PLAN_COMMAND.name);
                  ref.current?.focus();
                }}
              />
            ) : null}
            {!compact && draftActive ? (
              <ModeCommandPill
                name={DRAFT_COMMAND.name}
                onClear={() => {
                  setDraftSelected(false);
                  clearLeadingMode(DRAFT_COMMAND.name);
                  ref.current?.focus();
                }}
              />
            ) : null}
            <div
              // The chat box always has room for the access button's mark.
              className={`composer-toolbar flex flex-1 items-center ${chatBox ? "min-w-8" : "min-w-0"}`}
              onWheel={(e) => {
                if (
                  e.target instanceof Element &&
                  e.target.closest(
                    "[data-model-picker], [data-model-control], [data-access-picker], [data-model-settings]",
                  )
                ) {
                  return;
                }
                const el = e.currentTarget;
                if (el.scrollWidth <= el.clientWidth) return;
                if (e.deltaX === 0 && e.deltaY !== 0) el.scrollLeft += e.deltaY;
              }}
            >
              <div className="flex shrink-0 items-center gap-1">
                {chatBox ? null : providerBadge}
                {privacySession && !compact ? (
                  <SessionPrivateBadge session={privacySession} />
                ) : null}
                {chatBox ? null : <ModelPicker
                  harness={harness}
                  model={model}
                  values={modelSettings}
                  allowedHarnesses={allowedModelHarnesses}
                  project={cwd}
                  hideSettings={controlsBeside}
                  hotkeys={hotkeys && enabled}
                  onChange={onModelChange}
                  onSettingsChange={(settings) =>
                    onModelSettingsChange?.(settings)
                  }
                  onClose={() => ref.current?.focus()}
                />}
                {controlsBeside && !chatBox ? (
                  <ModelControlPills
                    harness={harness}
                    model={model}
                    values={modelSettings}
                    onSettingsChange={(settings) =>
                      onModelSettingsChange?.(settings)
                    }
                    onClose={() => ref.current?.focus()}
                  />
                ) : null}
                {!compact && harness !== "fx" ? (
                  <AccessPicker
                    value={runtimeMode}
                    busy={busy}
                    onChange={onRuntimeModeChange}
                    onClose={() => ref.current?.focus()}
                    // Pi has no reviewer of its own, so Auto would only ask.
                    hideAuto={
                      harness === "pi" ||
                      (privacySession
                        ? !autoModeAllowed(privacySession)
                        : false)
                    }
                    unsandboxed={!harnessCan(harness, "sandboxed")}
                    agentAsks={harness === "acp"}
                    rules={
                      toolAccessSupported
                        ? {
                            allowed,
                            onOpen: () => setChatList("tool-access"),
                          }
                        : undefined
                    }
                    profile={privacySession?.permissionsProfile}
                    onProfileChange={
                      harnessCan(harness, "sandboxed") && onPrivacyPatch
                        ? (permissionsProfile) =>
                            onPrivacyPatch({ permissionsProfile })
                        : undefined
                    }
                  />
                ) : null}
                {chatBox ? providerBadge : null}
              </div>
            </div>

            {resendEdited ? (
              <button
                type="button"
                title="Stop editing last message"
                aria-label="Stop editing last message"
                onMouseDown={(event) => event.preventDefault()}
                onClick={exitEditMode}
                className="edit-last-turn-button flex h-6.5 shrink-0 items-center gap-1 rounded-md border border-current/20 px-2 text-[11px] font-medium transition-[background-color,color,border-color] hover:border-current/35 hover:bg-content/15 hover:text-content focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
              >
                <X className="size-3" strokeWidth={1.8} />
                <span>Cancel edit</span>
              </button>
            ) : null}
            <div
              className={`flex items-center gap-1 ${chatBox ? "min-w-0 *:shrink-0 [&>[data-harness-menu]]:shrink" : "shrink-0"}`}
            >
              {/* [w3-a] actions */}
              {/* [w3-b] actions */}
              {/* [w3-c] actions */}
              <ComputerUseControl_w3c
                session={{
                  ...privacySession,
                  harness,
                  model,
                  id: sessionId,
                }}
              />
              {chatBox ? (
                <HarnessMenu
                  harness={harness}
                  model={model}
                  values={modelSettings}
                  project={cwd}
                  allowed={allowedModelHarnesses}
                  hotkeys={hotkeys && enabled}
                  onChange={onModelChange}
                  onSettings={(settings) => onModelSettingsChange?.(settings)}
                  onClose={() => ref.current?.focus()}
                />
              ) : null}
              <VoiceInputButton
                textareaRef={ref}
                disabled={disabled}
                onSetUp={() => window.dispatchEvent(new Event("fibril:open-voice-settings"))}
              />
              <ComposerAction
                busy={busy}
                disabled={disabled}
                hasValue={hasValue && !worktreeRemoved}
                allowBusySubmit={allowBusySubmit}
                label={draftActive ? "Save draft" : "Send"}
                onSend={() => submit(ref.current?.value ?? "")}
                onStop={() => onStop?.()}
              />
            </div>
          </div>
        </div>
        {workspaceBarOutside ? workspaceBar : null}
        {runnerLive && runnerEnabled && !remote && !chatBox ? (
          <ComposerRunner
            boxRef={boxRef}
            cwd={cwd}
            busy={busy}
            enabled={enabled}
            onExited={() => setRunnerLive(false)}
          />
        ) : null}
      </div>
    </div>
  );
}

function ComposerHighlight({
  text,
  mode,
  names,
  mentions,
  mcpTags,
}: {
  text: string;
  mode: ModeCommandToken | null;
  names: ReadonlySet<string>;
  mentions: ReadonlyMap<string, ProjectFile>;
  mcpTags: McpTag[];
}) {
  const rest = mode ? text.slice(mode.end) : text;
  const parts = skillTextParts(rest, names);
  return (
    <>
      {mode ? <ModeCommandText text={text} mode={mode} /> : null}
      {parts.map((part, index) =>
        part.skill ? (
          <span key={index} className="text-skill">
            {part.text}
          </span>
        ) : (
          // Skill tokens always end on whitespace, so each remaining run still
          // starts on a boundary `@mention` matching can rely on.
          <MentionRuns
            key={index}
            text={part.text}
            mentions={mentions}
            mcpTags={mcpTags}
          />
        ),
      )}
      {text.endsWith("\n") ? "\n" : null}
    </>
  );
}

function MentionRuns({
  text,
  mentions,
  mcpTags,
}: {
  text: string;
  mentions: ReadonlyMap<string, ProjectFile>;
  mcpTags: McpTag[];
}) {
  return (
    <>
      {mcpTagParts(text, mcpTags).map((part, index) =>
        part.tag ? (
          <span
            key={index}
            className="text-mention"
            data-mcp-tag={part.tag.token}
          >
            {part.text}
          </span>
        ) : (
          <FileMentionRuns key={index} text={part.text} mentions={mentions} />
        ),
      )}
    </>
  );
}

function FileMentionRuns({
  text,
  mentions,
}: {
  text: string;
  mentions: ReadonlyMap<string, ProjectFile>;
}) {
  const parts = fileMentionParts(text, mentions);
  return (
    <>
      {parts.map((part, index) =>
        part.file ? (
          <span key={index} className="text-mention">
            {/* The `@` keeps its width so the textarea underneath stays in
                lockstep; the file icon sits on top of it. */}
            <span className="relative text-transparent">
              {"@"}
              {/* `indent-0`: a leading mode command indents the first line,
                  and this box would otherwise inherit that indent. */}
              <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 indent-0">
                {part.file && isNoteMentionPath(part.file.path) ? (
                  <StickyNote className="size-3.5" strokeWidth={1.75} />
                ) : (
                  <FileTypeIcon
                    name={part.file.name}
                    isDir={Boolean(part.file.isDir)}
                    size={13}
                  />
                )}
              </span>
            </span>
            {part.text.slice(1)}
          </span>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

export function ComposerAction({
  busy,
  disabled = false,
  hasValue,
  allowBusySubmit = true,
  label = "Send",
  onSend,
  onStop,
}: {
  busy: boolean;
  disabled?: boolean;
  hasValue: boolean;
  allowBusySubmit?: boolean;
  label?: string;
  onSend: () => void;
  onStop: () => void;
}) {
  if (disabled) {
    return (
      <button
        type="button"
        title={label}
        aria-label={label}
        disabled
        className="composer-send primary-action grid size-6.5 place-items-center rounded-md disabled:cursor-default"
      >
        <SendArrow />
      </button>
    );
  }
  if (busy) {
    return hasValue && allowBusySubmit ? (
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={onSend}
        className="composer-send primary-action grid size-6.5 place-items-center rounded-md"
      >
        <SendArrow />
      </button>
    ) : (
      <button
        type="button"
        title="Stop"
        aria-label="Stop"
        onClick={onStop}
        className="grid size-6.5 place-items-center rounded-md bg-white text-black hover:bg-white/90"
      >
        <Square className="size-2.5 fill-current" strokeWidth={0} />
      </button>
    );
  }

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={!hasValue}
      onClick={onSend}
      className="composer-send primary-action grid size-6.5 place-items-center rounded-md disabled:cursor-default"
    >
      <SendArrow />
    </button>
  );
}

function SendArrow() {
  return useShell() ? <ShellIcon name="send" size={16} /> : <ArrowUp className="size-3.5" strokeWidth={2.25} />;
}
