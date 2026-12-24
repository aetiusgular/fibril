import { NO_BRANCH_LABEL } from "../../features/source-control/model/worktrees";
import { OrchestrationSidebarAgents } from "../../features/orchestration/ui/OrchestrationSidebarAgents";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Archive,
  Check,
  ChevronDown,
  CircleAlert,
  CircleDashed,
  CircleDot,
  CircleX,
  Folder,
  GitBranch,
  GitPullRequest,
  Pin,
  Share,
  Zap,
} from "../../shared/ui/icons";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { MOD } from "../../platform/tauri/platform";
import { sessionModelLabel } from "../../features/sessions/model/models";
import { sessionDisplayTitle } from "../../features/sessions/model/session";
import { ParticleText } from "../../shared/ui/ParticleText";
import { orchestrationTaskLabel } from "../../features/orchestration/model/orchestrationSummary";
import {
  paneDropFromPoint,
  setExternalPaneDrop,
} from "../../features/workspace/model/paneDrop";
import type { PaneEdge } from "../../features/workspace/model/layout";
import { suppressTextSelection } from "../../shared/lib/drag";
import { RevealHeight } from "../../shared/ui/RevealHeight";
import { MODE_COMMAND_STYLES } from "../../features/sessions/ui/modeCommands";
import { OPERATOR_COMMAND } from "../../features/sessions/model/operatorCommand";
import { ORCHESTRATOR_COMMAND } from "../../features/sessions/model/orchestratorCommand";
import {
  type SessionListDropTarget,
} from "../../features/sessions/model/sessionFolders";
import type {
  LinkedWorkItem,
} from "../../features/sessions/model/session";
import type { SessionSummary } from "../../features/sessions/data/sessionStore";
import { HarnessIcon } from "../../features/sessions/ui/HarnessIcon";
import { SessionCardPreview } from "../../features/sessions/ui/SessionCardPreview";
import { TerminalSpinner } from "../../features/sessions/ui/TerminalSpinner";
import { Popover } from "../../shared/ui/Popover";

function sessionListDropFromPoint(
  x: number,
  y: number,
  draggedId: string,
): SessionListDropTarget | null {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  if (el.closest("[data-reminder-sessions]")) return null;
  const card = el.closest("[data-session-card]") as HTMLElement | null;
  const cardId = card?.dataset.sessionCard;
  if (cardId === draggedId) return null;
  const folder = el.closest("[data-session-folder]") as HTMLElement | null;
  const folderId = folder?.dataset.sessionFolder;
  if (folderId && cardId && card && folder.contains(card)) {
    return { kind: "folder", id: folderId };
  }
  if (cardId) return { kind: "session", id: cardId };
  if (folderId) return { kind: "folder", id: folderId };
  return null;
}

const SESSION_PREFETCH_DELAY_MS = 120;

export const SessionCard = memo(function SessionCard({
  session,
  isActive,
  isSelected,
  busy,
  done,
  failedError,
  linkedUpdate,
  needsApproval,
  dropTarget,
  compact = false,
  dense = false,
  nested = false,
  startedCount = 0,
  startedOpen = false,
  startedInView = false,
  modelInFooter = false,
  statusLabel,
  project,
  now,
  onSelect,
  onOpenWorkItem,
  onPrefetch,
  onPlaceOnPane,
  onListDrop,
  onListDropTargetChange,
  onContextMenu,
  onArchive,
  onRename,
  onDelete,
}: {
  session: SessionSummary;
  isActive: boolean;
  isSelected: boolean;
  busy: boolean;
  done: boolean;
  /** The error the last turn ended with: shown as Failed, not Done. */
  failedError?: string;
  linkedUpdate: boolean;
  needsApproval: boolean;
  dropTarget?: boolean;
  compact?: boolean;
  /** One line: status dot, provider mark, title and time, for the inset
   * layout's list. */
  dense?: boolean;
  /** A session another one started, on the rail under it: a smaller, muted
   * title like an orchestrator's agent rows. */
  nested?: boolean;
  /** How many listed sessions this one started through /operator. */
  startedCount?: number;
  /** Whether those sessions are showing on the rail below. */
  startedOpen?: boolean;
  /** One of those sessions is the one in view or chosen, so this row keeps
   * its hover fill as the group's head. */
  startedInView?: boolean;
  /** Shows the model as its provider's mark beside the branch, so the title
   * shares its row with the time and the card is a line shorter. */
  modelInFooter?: boolean;
  /** Stands in for the time, for a session with no state of its own to show. */
  statusLabel?: string;
  /** Names its project before the branch, where sessions span several. */
  project?: string;
  now: number;
  onSelect: (
    sessionId: string,
    event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  ) => void;
  onOpenWorkItem?: (item: LinkedWorkItem, sessionId: string) => void;
  onPrefetch?: (sessionId: string) => void;
  onPlaceOnPane?: (sessionId: string, targetId: string, edge: PaneEdge) => void;
  onListDrop?: (draggedId: string, target: SessionListDropTarget) => void;
  onListDropTargetChange?: (target: SessionListDropTarget | null) => void;
  onContextMenu?: (
    sessionId: string,
    e: ReactMouseEvent<HTMLDivElement>,
  ) => void;
  onArchive?: (sessionId: string, archived: boolean) => void;
  onRename?: (sessionId: string) => void;
  onDelete?: (sessionId: string) => void;
}) {
  const skipClickUntil = useRef(0);
  const prefetchTimer = useRef<number | null>(null);
  const previewAnchor = useRef<HTMLDivElement>(null);
  const previewCloseTimer = useRef<number | null>(null);
  const previewId = useId();
  const [previewOpen, setPreviewOpen] = useState(false);
  const orchestrationTooltipRootRef = useRef<HTMLDivElement>(null);
  const orchestrationTooltipId = useId();
  const [dragging, setDragging] = useState(false);
  const [orchestrationTooltipOpen, setOrchestrationTooltipOpen] =
    useState(false);
  const cancelPreviewClose = useCallback(() => {
    if (previewCloseTimer.current != null) {
      window.clearTimeout(previewCloseTimer.current);
      previewCloseTimer.current = null;
    }
  }, []);
  const closePreview = useCallback(() => {
    cancelPreviewClose();
    setPreviewOpen(false);
  }, [cancelPreviewClose]);
  const showPreview = () => {
    cancelPreviewClose();
    if (dense && !dragging) setPreviewOpen(true);
  };
  const schedulePreviewClose = () => {
    cancelPreviewClose();
    // Let the pointer cross the gap into the preview without closing it.
    previewCloseTimer.current = window.setTimeout(closePreview, 120);
  };
  useEffect(() => cancelPreviewClose, [cancelPreviewClose]);
  const orchestration = session.orchestration;
  const draft = !!session.draft;
  const orchestrationExpanded =
    !!orchestration && (isActive || isSelected || busy);
  // An orchestrator or /operator thread opens a rail of work below it.
  const expandable =
    dense &&
    !nested &&
    ((!!orchestration && !orchestrationExpanded) ||
      (startedCount > 0 && !startedOpen));
  const markHover = expandable ? " group-hover:hidden" : "";
  // Marked on the right like a linked issue or PR, in its mode's colour.
  const modeStyle = orchestration
    ? MODE_COMMAND_STYLES[ORCHESTRATOR_COMMAND.name]
    : startedCount > 0
      ? MODE_COMMAND_STYLES[OPERATOR_COMMAND.name]
      : undefined;
  const modeLabel = orchestration
    ? `Orchestrator, ${orchestration.tasks.length} ${
        orchestration.tasks.length === 1 ? "agent" : "agents"
      }`
    : `Operator, started ${startedCount} ${
        startedCount === 1 ? "session" : "sessions"
      }`;
  const modeBadge =
    dense && !nested && modeStyle ? (
      <span
        role="img"
        title={modeLabel}
        aria-label={modeLabel}
        data-session-mode={orchestration ? "orchestrator" : "operator"}
        className={`grid size-4 shrink-0 place-items-center ${modeStyle.className}`}
      >
        <modeStyle.Icon className="size-3" strokeWidth={1.75} />
      </span>
    ) : null;
  // Set once the card has painted, so only later changes animate.
  const cardShown = useRef(false);
  useEffect(() => {
    cardShown.current = true;
  }, []);
  const orchestrationDone =
    orchestration?.tasks.filter((task) => task.status === "completed").length ??
    0;
  const title = sessionDisplayTitle(session.title, session.harness);
  const gitLabel = session.worktreeRemoved
    ? NO_BRANCH_LABEL
    : formatGitLabel(session.repo, session.branch);
  const time = formatRelative(session.updatedAt, now);
  const headerRow = !(compact && !orchestrationExpanded) && !modelInFooter;
  const model =
    compact && !orchestrationExpanded
      ? null
      : sessionModelLabel(session.harness, session.model);
  const failed = done && !busy && !!failedError;
  const statusClass = needsApproval
    ? "text-amber-400"
    : busy
      ? "text-accent"
      : failed
        ? "text-rose-400"
        : done
        ? "text-emerald-400"
        : draft
          ? "text-content/55"
          : "text-content/45";
  const status = (
    <span
      className={`flex shrink-0 items-center gap-1 text-[11px] tabular-nums ${statusClass}`}
    >
      {needsApproval ? (
        <>
          <CircleAlert className="size-3" strokeWidth={1.75} />
          <span>{orchestration ? "Needs input" : "Need approval"}</span>
        </>
      ) : busy ? (
        <>
          <TerminalSpinner className="inline-block w-3 select-none text-center text-[11px] leading-none text-accent" />
          <span>Working...</span>
        </>
      ) : failed ? (
        <span
          data-session-failed
          title={failedError}
          className="flex items-center gap-1"
        >
          <CircleX className="size-3" strokeWidth={1.75} />
          <span>Failed</span>
        </span>
      ) : done ? (
        <>
          <Check className="size-3" strokeWidth={2.25} />
          <span>Done</span>
        </>
      ) : draft ? (
        <>
          <CircleDashed className="size-3" strokeWidth={1.75} />
          <span>Draft</span>
        </>
      ) : (
        <span>{statusLabel ?? time}</span>
      )}
    </span>
  );

  const linkedWorkItem = session.linkedWorkItem;
  const linkedUpdateDot = linkedUpdate ? (
    <span
      title={`Linked ${linkedWorkItem?.kind === "pr" ? "PR" : "issue"} updated since this session`}
      aria-label="Linked work item updated"
      className="size-1.5 shrink-0 rounded-full bg-accent"
    />
  ) : null;
  const workItemBadge = linkedWorkItem ? (
    <button
      type="button"
      data-no-drag
      data-tauri-drag-region="false"
      title={`Open ${linkedWorkItem.kind === "pr" ? "PR" : "issue"} #${linkedWorkItem.number} beside this session (${MOD}-click for GitHub)`}
      aria-label={`Open ${linkedWorkItem.kind === "pr" ? "PR" : "issue"} #${linkedWorkItem.number}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.metaKey || event.ctrlKey) {
          void openUrl(linkedWorkItem.url).catch(() => undefined);
          return;
        }
        if (onOpenWorkItem) onOpenWorkItem(linkedWorkItem, session.id);
        else void openUrl(linkedWorkItem.url).catch(() => undefined);
      }}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        event.stopPropagation();
        void openUrl(linkedWorkItem.url).catch(() => undefined);
      }}
      className="flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-0.5 text-[11px] tabular-nums text-accent hover:underline"
    >
      {linkedWorkItem.kind === "pr" ? (
        <GitPullRequest className="size-3" strokeWidth={1.75} />
      ) : (
        <CircleDot className="size-3" strokeWidth={1.75} />
      )}
      {dense ? null : <span>#{linkedWorkItem.number}</span>}
    </button>
  ) : null;

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      closePreview();
      onSelect(session.id, e);
      return;
    }
    if (e.key === "F2" && onRename) {
      e.preventDefault();
      onRename(session.id);
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && onDelete) {
      e.preventDefault();
      onDelete(session.id);
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Warm the transcript during the press. Opening stays on click so a
    // drag-to-pane gesture does not switch conversations.
    if (prefetchTimer.current != null) {
      window.clearTimeout(prefetchTimer.current);
      prefetchTimer.current = null;
    }
    onPrefetch?.(session.id);
    if (!onPlaceOnPane && !onListDrop) return;
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;
    let lastX = startX;
    let lastY = startY;
    let lastList: SessionListDropTarget | null = null;
    handle.setPointerCapture(pointerId);
    const restoreSelection = suppressTextSelection();

    const setListTarget = (next: SessionListDropTarget | null) => {
      if (lastList?.kind === next?.kind && lastList?.id === next?.id) return;
      lastList = next;
      onListDropTargetChange?.(next);
    };

    const onMove = (ev: PointerEvent) => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        active = true;
        setDragging(true);
        if (onPlaceOnPane) {
          setExternalPaneDrop({
            fromId: session.id,
            overId: null,
            edge: "left",
          });
        }
      }
      setListTarget(
        onListDrop
          ? sessionListDropFromPoint(ev.clientX, ev.clientY, session.id)
          : null,
      );
      if (!onPlaceOnPane) return;
      const over = paneDropFromPoint(ev.clientX, ev.clientY);
      if (!over || over.id === session.id) {
        setExternalPaneDrop({
          fromId: session.id,
          overId: over?.id === session.id ? session.id : null,
          edge: over?.edge ?? "left",
        });
        return;
      }
      setExternalPaneDrop({
        fromId: session.id,
        overId: over.id,
        edge: over.edge,
      });
    };

    const onUp = () => finish(true);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      finish(false);
    };

    function finish(commit: boolean) {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
      restoreSelection();
      setDragging(false);
      setExternalPaneDrop(null);
      setListTarget(null);
      try {
        handle.releasePointerCapture(pointerId);
      } catch {
        /* already released */
      }
      if (!active) return;
      skipClickUntil.current = performance.now() + 400;
      if (!commit) return;
      const listOver = onListDrop
        ? sessionListDropFromPoint(lastX, lastY, session.id)
        : null;
      if (listOver) {
        onListDrop?.(session.id, listOver);
        return;
      }
      const over = paneDropFromPoint(lastX, lastY);
      if (over && over.id !== session.id) {
        onPlaceOnPane?.(session.id, over.id, over.edge);
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
  };

  useEffect(
    () => () => {
      if (prefetchTimer.current != null) {
        window.clearTimeout(prefetchTimer.current);
        prefetchTimer.current = null;
      }
    },
    [onPrefetch, session.id],
  );

  const schedulePrefetch = () => {
    if (!onPrefetch || prefetchTimer.current != null) return;
    prefetchTimer.current = window.setTimeout(() => {
      prefetchTimer.current = null;
      onPrefetch(session.id);
    }, SESSION_PREFETCH_DELAY_MS);
  };

  const cancelScheduledPrefetch = () => {
    if (prefetchTimer.current == null) return;
    window.clearTimeout(prefetchTimer.current);
    prefetchTimer.current = null;
  };

  const archiveLabel = session.archived ? "Unarchive" : "Archive";
  // Expanding an orchestration card must not move its existing header. Keep
  // the collapsed top inset and give only the new detail area extra room at
  // the bottom.
  // Dense rows match the sidebar's 32px rows.
  // Dense rows hang their agents on a rail below the card instead.
  const cardPaddingY = dense
    ? "py-[3px]"
    : orchestrationExpanded
      ? compact
        ? "pb-2.5 pt-1.5"
        : "pb-2.5 pt-2"
      : compact
        ? "py-1.5"
        : "py-2";

  return (
    <>
      <div className="group relative">
        <div
          ref={previewAnchor}
          title={dense ? undefined : title}
          data-session-card={session.id}
          data-orchestration-card={orchestration ? "true" : undefined}
          data-session-selected={isSelected ? "true" : undefined}
          data-tauri-drag-region="false"
          onPointerDown={onPointerDown}
          onPointerDownCapture={closePreview}
          onPointerEnter={(event) => {
            schedulePrefetch();
            if (event.pointerType !== "touch") showPreview();
          }}
          onPointerLeave={() => {
            cancelScheduledPrefetch();
            if (previewOpen) schedulePreviewClose();
          }}
          onClick={(event) => {
            closePreview();
            if (performance.now() < skipClickUntil.current) return;
            onSelect(session.id, event);
          }}
          onContextMenu={(event) => {
            closePreview();
            onContextMenu?.(session.id, event);
          }}
          className={`relative border flex w-full cursor-default select-none touch-none flex-col rounded-md ${nested ? "px-1.5" : dense ? "px-2" : "px-2.5"} text-left ${cardPaddingY} ${
            dragging ? "opacity-40" : ""
          } ${
            dropTarget
              ? "text-content border-transparent"
              : isSelected
                ? `bg-accent/15 text-content ${draft ? "border-content/30 border-dashed" : "border-transparent"}`
                : needsApproval
                  ? "bg-content/20 text-content border-content/30 border-dashed"
                  : isActive
                    ? `bg-selection text-content ${draft ? "border-content/30 border-dashed" : "border-transparent"}`
                    : draft
                      ? "border-content/25 border-dashed text-content/80 hover:bg-content/5 hover:text-content"
                      : `text-content/80 hover:text-content border-transparent ${
                          orchestrationExpanded && !dense
                            ? "bg-content/5 hover:bg-content/10"
                            : startedInView
                              ? "bg-content/5"
                              : "hover:bg-content/5"
                        }`
          }`}
        >
          {dropTarget ? (
            <div className="pointer-events-none absolute inset-0 rounded-md bg-accent/20" />
          ) : null}
          <div
            role="button"
            tabIndex={0}
            aria-current={isActive ? "true" : undefined}
            aria-pressed={isSelected}
            data-session-select={session.id}
            aria-describedby={dense && previewOpen ? previewId : undefined}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) showPreview();
            }}
            onBlur={closePreview}
            onKeyDown={onKeyDown}
            onMouseDown={(event) => {
              if (event.button !== 0) return;
              // Shift-click can trigger :focus-visible. Mouse selection should
              // only highlight the card; Tab can still focus this button.
              event.preventDefault();
              // Clear prior focus too, so shortcuts cannot target another card.
              const focused = event.currentTarget.ownerDocument.activeElement;
              if (focused instanceof HTMLElement) focused.blur();
            }}
            className="rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-accent/50"
          >
            {dense ? (
              <span
                className={`relative flex min-w-0 items-center ${
                  nested ? "h-5 gap-1.5" : "h-6 gap-2"
                }`}
              >
                {/* A collapsed orchestrator or /operator thread shows a
                    chevron in its mark's place on hover: selecting it opens
                    the rail below. */}
                {expandable ? (
                  <span className="hidden size-4 shrink-0 place-items-center text-content/60 group-hover:grid">
                    <ChevronDown className="size-3.5" strokeWidth={1.75} />
                  </span>
                ) : null}
                {/* A working session spins in place of its provider's mark,
                  then shows a check until it is seen. */}
                {busy ? (
                  <span
                    className={`grid size-4 shrink-0 place-items-center${markHover}`}
                  >
                    <TerminalSpinner
                      aria-label="Working"
                      className="inline-block w-3.5 select-none text-center text-[11px] leading-none text-accent"
                    />
                  </span>
                ) : done ? (
                  <span
                    className={`grid size-4 shrink-0 place-items-center${markHover}`}
                  >
                    <Check
                      role="img"
                      aria-label="Done"
                      className="size-3.5 text-emerald-400"
                      strokeWidth={2.25}
                    />
                  </span>
                ) : (
                  <HarnessIcon
                    harness={session.harness}
                    className={`${nested ? "size-3.5" : "size-4"} shrink-0${markHover}`}
                  />
                )}
                {session.pinned ? (
                  <Pin
                    className="-mx-0.5 size-3.5 shrink-0 text-content/45"
                    strokeWidth={1.75}
                  />
                ) : null}
                <ParticleText
                  text={title}
                  className={`line-clamp-1 min-w-0 flex-1 leading-tight ${
                    nested
                      ? `text-[13px] ${
                          isActive || isSelected
                            ? "text-content"
                            : "text-content/55 group-hover:text-content/80"
                        }`
                      : "text-sm font-medium text-content"
                  }`}
                />
                <span className="flex shrink-0 items-center gap-1">
                  {linkedUpdateDot}
                  {workItemBadge}
                  {modeBadge}
                  {session.automationId ? (
                    <span
                      data-automation-icon
                      role="img"
                      title="Started by an automation"
                      aria-label="Started by an automation"
                      className="grid size-4 shrink-0 place-items-center text-amber-400"
                    >
                      <Zap className="size-3" strokeWidth={1.75} />
                    </span>
                  ) : null}
                  {onArchive ? (
                    <button
                      type="button"
                      data-no-drag
                      data-tauri-drag-region="false"
                      title={archiveLabel}
                      aria-label={`${archiveLabel} ${title}`}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onArchive(session.id, !session.archived);
                      }}
                      // Pulled right so its box sits as far from the card's
                      // right edge as from its top.
                      className="-mr-[3px] hidden size-5 place-items-center rounded-md text-content/50 hover:bg-content/10 hover:text-content group-focus-within:grid group-hover:grid"
                    >
                      <Archive className="size-3 shrink-0" strokeWidth={1.75} />
                    </button>
                  ) : null}
                  {/* A state worth noticing takes the time's place, as an icon
                    so the row keeps its alignment. */}
                  <span
                    className={`flex items-center text-[11px] tabular-nums text-content/40 ${
                      onArchive
                        ? "group-focus-within:hidden group-hover:hidden"
                        : ""
                    }`}
                  >
                    {needsApproval ? (
                      <CircleAlert
                        role="img"
                        aria-label={
                          orchestration ? "Needs input" : "Needs approval"
                        }
                        className="size-3.5 text-amber-400"
                        strokeWidth={1.75}
                      />
                    ) : draft ? (
                      <CircleDashed
                        role="img"
                        aria-label="Draft"
                        className="size-3.5"
                        strokeWidth={1.75}
                      />
                    ) : (statusLabel ?? time)}
                  </span>
                </span>
              </span>
            ) : null}
            {!dense && headerRow ? (
              <span className="relative flex items-center gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <HarnessIcon
                    harness={session.harness}
                    className="size-3.5 shrink-0"
                  />
                  <span className="min-w-0 truncate text-[11px] text-content/50">
                    {model}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {linkedUpdateDot}
                  {status}
                </span>
              </span>
            ) : null}
            {dense ? null : (
              <span
                className={`relative flex min-w-0 items-center gap-1.5 ${
                  headerRow ? "mt-1" : ""
                }`}
              >
                {session.pinned ? (
                  <Pin
                    className="size-3 shrink-0 text-content/45"
                    strokeWidth={1.75}
                  />
                ) : null}
                <ParticleText
                  text={title}
                  className="line-clamp-1 text-[13px] font-semibold leading-snug text-content"
                />
                {headerRow ? null : (
                  <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
                    {linkedUpdateDot}
                    {status}
                  </span>
                )}
              </span>
            )}
          </div>
          {orchestrationExpanded && !dense ? (
            <OrchestrationSidebarAgents
              leadId={session.id}
              summary={orchestration!}
            />
          ) : null}
          {dense ? null : (
            <span className="relative mt-1 flex items-center gap-2">
              {project && !gitLabel ? (
                <span
                  className="flex min-w-0 flex-1 items-center gap-1 text-[11px] text-content/45"
                  title={session.cwd}
                >
                  <Folder className="size-3 shrink-0" strokeWidth={1.75} />
                  <span className="min-w-0 truncate">{project}</span>
                </span>
              ) : gitLabel ? (
                <span
                  className="flex min-w-0 flex-1 items-center gap-1 text-[11px] text-content/45"
                  title={
                    session.worktreeCwd
                      ? `${gitLabel}\n${session.worktreeCwd}`
                      : gitLabel
                  }
                >
                  <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
                  <span className="min-w-0 truncate">
                    {project ? `${project} · ${gitLabel}` : gitLabel}
                  </span>
                </span>
              ) : (
                <span className="min-w-0 flex-1" />
              )}
              <span className="relative flex shrink-0 items-center gap-px">
                {/* Just the provider's mark; the model's name slides out beside
                it while the card is hovered or focused. */}
                {modelInFooter && model ? (
                  <span
                    title={model}
                    className="flex min-w-0 items-center text-[11px] text-content/50"
                  >
                    <span className="max-w-0 truncate pr-0 opacity-0 transition-[max-width,opacity,padding] duration-200 ease-out group-focus-within:max-w-32 group-focus-within:pr-1.5 group-focus-within:opacity-100 group-hover:max-w-32 group-hover:pr-1.5 group-hover:opacity-100 motion-reduce:transition-none">
                      {model}
                    </span>
                    <HarnessIcon
                      harness={session.harness}
                      className="size-3.5 shrink-0"
                    />
                  </span>
                ) : null}
                {onArchive ? (
                  <button
                    type="button"
                    data-no-drag
                    data-tauri-drag-region="false"
                    title={archiveLabel}
                    aria-label={`${archiveLabel} ${title}`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onArchive(session.id, !session.archived);
                    }}
                    className="pointer-events-none grid size-5 place-items-center rounded-md text-content/50 opacity-0 hover:bg-content/10 hover:text-content group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
                  >
                    <Archive className="size-3 shrink-0" strokeWidth={1.75} />
                  </button>
                ) : null}
                {workItemBadge}
                {session.automationId ? (
                  <span
                    data-automation-icon
                    role="img"
                    title="Started by an automation"
                    aria-label="Started by an automation"
                    className="grid size-5 -mr-1 shrink-0 place-items-center text-amber-400"
                  >
                    <Zap className="size-3" strokeWidth={1.75} />
                  </span>
                ) : null}
                {orchestration ? (
                  <div
                    ref={orchestrationTooltipRootRef}
                    className="relative shrink-0"
                    onMouseEnter={() => setOrchestrationTooltipOpen(true)}
                    onMouseLeave={() => setOrchestrationTooltipOpen(false)}
                  >
                    <button
                      type="button"
                      data-no-drag
                      data-tauri-drag-region="false"
                      data-orchestration-icon
                      aria-label={`Orchestrator, ${orchestration.tasks.length} ${
                        orchestration.tasks.length === 1
                          ? "subagent"
                          : "subagents"
                      }, ${orchestrationDone} done`}
                      aria-describedby={
                        orchestrationTooltipOpen
                          ? orchestrationTooltipId
                          : undefined
                      }
                      onPointerDown={(event) => event.stopPropagation()}
                      onFocus={() => setOrchestrationTooltipOpen(true)}
                      onBlur={() => setOrchestrationTooltipOpen(false)}
                      onClick={(event) => {
                        event.stopPropagation();
                        setOrchestrationTooltipOpen(false);
                        onSelect(session.id, event);
                      }}
                      className="grid size-5 shrink-0 place-items-center rounded-md text-fuchsia-300/65 hover:bg-content/10 hover:text-fuchsia-200/90"
                    >
                      <Share className="size-3" />
                    </button>
                  </div>
                ) : null}
              </span>
            </span>
          )}
        </div>
        {dense && previewOpen && previewAnchor.current ? (
          <SessionCardPreview
            anchor={previewAnchor.current}
            id={previewId}
            session={session}
            status={status}
            onClose={closePreview}
            onPointerEnter={cancelPreviewClose}
            onPointerLeave={schedulePreviewClose}
          />
        ) : null}
        {orchestration && orchestrationTooltipOpen ? (
          <Popover
            anchor={orchestrationTooltipRootRef}
            side="right"
            align="end"
            width={248}
            maxHeight={320}
            role="tooltip"
            id={orchestrationTooltipId}
            className="pointer-events-none overflow-y-auto p-2.5"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-semibold text-content/85">
                Subagents
              </span>
              <span className="shrink-0 text-[10px] tabular-nums text-content/45">
                {orchestrationDone}/{orchestration.tasks.length} done
              </span>
            </div>
            <div className="mt-1.5 flex flex-col gap-0.5">
              {orchestration.tasks.map((task) => {
                const label = orchestrationTaskLabel(task, orchestration);
                return (
                  <div
                    key={task.sessionId}
                    className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-1"
                  >
                    <HarnessIcon
                      harness={task.harness}
                      className="size-3.5 shrink-0 opacity-75"
                    />
                    <span className="min-w-0 flex-1 truncate text-[11px] text-content/75">
                      {task.title}
                    </span>
                    <span
                      className={`shrink-0 text-[10px] ${
                        task.needsInput ||
                        task.status === "failed" ||
                        task.status === "blocked" ||
                        task.status === "interrupted"
                          ? "text-amber-400"
                          : label === "Working"
                            ? "text-accent"
                            : task.status === "completed"
                              ? "text-emerald-400"
                              : "text-content/45"
                      }`}
                    >
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>
          </Popover>
        ) : null}
      </div>
      {/* Under the row, outside its highlight and its hover actions, like a
          tool step's rail. */}
      {orchestration && dense ? (
        // Opening under a row already on screen grows in and pushes the
        // list down; one the list loads with is simply there.
        <RevealHeight
          open={orchestrationExpanded}
          animateIn={cardShown.current}
        >
          {/* One item, padding and all, for the reveal to grow. */}
          <div>
            <OrchestrationSidebarAgents
              leadId={session.id}
              summary={orchestration}
              variant="tree"
            />
          </div>
        </RevealHeight>
      ) : null}
    </>
  );
});

function formatGitLabel(repo?: string, branch?: string): string {
  if (repo && branch) return `${repo}/${branch}`;
  return branch || repo || "";
}

function formatRelative(value: number, now: number): string {
  if (!Number.isFinite(value) || value <= 0) return "";
  const seconds = Math.max(0, Math.round((now - value) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest ? `${hours}h ${rest}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(new Date(value));
  } catch {
    return "";
  }
}
