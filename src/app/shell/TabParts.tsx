import {
  DashboardSquare,
  Settings,
} from "../../shared/ui/icons";
import {
  type ReactNode,
} from "react";
import type { HarnessId } from "../../features/sessions/model/session";
import {
  type MonoState,
} from "../../features/monos/model/mono";
import {
  type AppView,
} from "../../features/workspace/model/appViewTabs";

export type Tab = {
  id: string;
  appView?: AppView;
  /** A Mono open as a tab; its name is the title. */
  mono?: { mascot: string; color: string; status: MonoState["status"] };
  /** Project folder name, e.g. `agent-terminal`. */
  project: string;
  /** Focused conversation title; empty for a fresh session. */
  title: string;
  /** Other conversation titles in this tab, focused session omitted. */
  more: string[];
  sessionCount: number;
  harnesses: HarnessId[];
  /** Harnesses with an in-flight turn in this tab. */
  busyHarnesses: HarnessId[];
  /** Harnesses with a finished response that has not been focused yet. */
  doneHarnesses?: HarnessId[];
  /** Open file basenames, active files first. */
  files: string[];
  /** Split layout with more than one pane in this tab. */
  multiPane?: boolean;
  /** Focus is on a file/terminal pane rather than a conversation pane. */
  fileFocused?: boolean;
  /** The sole pane is a fresh conversation with no user turn or open file. */
  blank?: boolean;
  /** Explicit tab group; absent means ungrouped. */
  groupId?: string;
  dirty?: boolean;
  terminal?: boolean;
  /** File id when the whole tab is one preview file; double-click pins it. */
  previewFileId?: string;
  /** Project folder path; the strip groups tabs by it when asked to. */
  projectPath?: string;
  /** Branch or folder of the worktree the tab runs in, outside the main checkout. */
  worktree?: string;
};

export function titleTabClosable(tab: Tab, tabCount: number): boolean {
  return tabCount > 1 || !tab.blank;
}

export function IconButton({
  label,
  active,
  accent,
  disabled,
  onClick,
  onOpenContextMenu,
  children,
}: {
  label: string;
  active?: boolean;
  accent?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  onOpenContextMenu?: (x: number, y: number) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active || accent}
      aria-disabled={disabled}
      data-tauri-drag-region="false"
      onClick={() => {
        if (disabled) return;
        onClick?.();
      }}
      onContextMenu={
        onOpenContextMenu
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              if (disabled) return;
              event.currentTarget.focus();
              onOpenContextMenu(event.clientX, event.clientY);
            }
          : undefined
      }
      onKeyDown={
        onOpenContextMenu
          ? (event) => {
              if (
                event.key !== "ContextMenu" &&
                !(event.shiftKey && event.key === "F10")
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              if (disabled) return;
              event.currentTarget.focus();
              const rect = event.currentTarget.getBoundingClientRect();
              onOpenContextMenu(rect.left, rect.bottom);
            }
          : undefined
      }
      className={`grid size-6 place-items-center rounded-md ${
        disabled
          ? "text-content/25"
          : accent
            ? "text-accent hover:bg-content/10"
            : active
              ? "text-content hover:bg-content/10"
              : "text-content/50 hover:bg-content/10 hover:text-content"
      }`}
    >
      {children}
    </button>
  );
}

/** A Mono's overview toggle and settings, beside its conversation. */
export function MonoViewActions({
  name,
  overviewOpen,
  onToggleOverview,
  onOpenSettings,
  className = "",
}: {
  name: string;
  overviewOpen: boolean;
  onToggleOverview?: () => void;
  onOpenSettings?: () => void;
  className?: string;
}) {
  return (
    <div className={`flex items-center gap-1 ${className}`}>
      {onToggleOverview ? (
        <button
          type="button"
          aria-pressed={overviewOpen}
          title={overviewOpen ? "Hide overview" : "Show overview"}
          data-tauri-drag-region="false"
          onClick={onToggleOverview}
          className={`flex h-6 items-center gap-1.5 rounded-md px-2 text-[12px] ${
            overviewOpen
              ? "bg-content/10 text-content"
              : "bg-content/5 text-content/70 hover:bg-content/8 hover:text-content"
          }`}
        >
          <DashboardSquare className="size-3.5" strokeWidth={1.75} />
          Overview
        </button>
      ) : null}
      {onOpenSettings ? (
        <IconButton label={`${name} settings`} onClick={onOpenSettings}>
          <Settings className="size-3.5" strokeWidth={1.75} />
        </IconButton>
      ) : null}
    </div>
  );
}

