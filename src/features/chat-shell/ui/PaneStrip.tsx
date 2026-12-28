import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import type { ChatState } from "../model/chatGroups";
import type { DeckPane } from "../model/deck";
import { stackTop, stripDensity, stripRuns, type StripRun } from "../model/tabStack";
import { MOD } from "../../../platform/tauri/platform";
import type { ShellProject } from "./ChatSidebar";
import { HeadButton } from "./ChatSidebar";
import { ShellIcon, type ShellIconName } from "./ShellIcon";
import { StateDot, stateLabel } from "./StateDot";

export type StripTab = {
  id: string;
  title: string;
  state: ChatState;
  /** Set for tabs that are not chats; drawn in place of the dot. */
  icon?: ShellIconName;
  /** A page an agent works in, or waits to get back from the person. */
  agent?: "working" | "yours";
  projectKey?: string;
  projectPath?: string;
  /** A file opened with one click: the next one replaces it. */
  preview?: boolean;
  dirty?: boolean;
  closable: boolean;
};

export type PaneStripProps = {
  pane: DeckPane;
  tabs: readonly StripTab[];
  focused: boolean;
  projectOf: (path: string) => ShellProject | null;
  collapsed: ReadonlySet<string>;
  lastSeen: (id: string) => number;
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Where a dragged tab would land in this strip: before this tab, or at the end. */
  dropBefore?: string | "end";
  menuOpen: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onKeep: (id: string) => void;
  onFold: (key: string, folded: boolean) => void;
  onMenu: (tab: StripTab, x: number, y: number) => void;
  onPlus: (anchor: HTMLElement) => void;
  onDragStart: (tab: StripTab, event: ReactPointerEvent<HTMLElement>) => void;
};

/** The narrowest a tab gets, in pixels: its mark and the start of its name. */
const TAB_MIN = 88;
const ACTIVE_MIN = 128;
/** Narrower than this, a tab that is not open has no room for a close button beside its name. */
const SMALL_TAB = 108;

export function PaneStrip(props: PaneStripProps) {
  const { tabs, pane, collapsed } = props;
  const strip = useRef<HTMLDivElement>(null);
  const room = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const runs = stripRuns(tabs);
  const folded = (run: StripRun<StripTab>) => !!run.key && collapsed.has(run.key);
  // The chat on screen is the one looked at last.
  const lastSeen = (id: string) => (id === pane.activeId ? Infinity : props.lastSeen(id));
  const stacks = runs.filter(folded).length;
  const openTabs = runs.filter((run) => !folded(run)).reduce((n, run) => n + run.tabs.length, 0);
  const density = stripDensity(width, { openTabs, stacks });

  useEffect(() => {
    strip.current?.querySelector(`[data-strip-tab="${CSS.escape(pane.activeId)}"], [data-project-stack][aria-current]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pane.activeId, tabs.length, collapsed]);

  return (
    <div
      data-pane-strip={pane.id}
      data-tauri-drag-region="deep"
      className="flex h-[43px] w-full shrink-0 select-none items-stretch border-b border-cs-line bg-cs-side-glass"
    >
      {props.leading}
      <div ref={room} className="flex min-w-0 flex-1 items-stretch">
      <div
        ref={strip}
        role="tablist"
        aria-label="Open tabs"
        onWheel={(event) => {
          if (event.deltaX === 0 && strip.current) strip.current.scrollLeft += event.deltaY;
        }}
        className="scrollbar-none flex min-w-0 items-stretch gap-3.5 overflow-x-auto overflow-y-hidden pl-2"
      >
        {runs.map((run) => {
          const project = run.path ? props.projectOf(run.path) : null;
          const key = run.key ?? run.tabs[0].id;
          if (folded(run) && run.key)
            return (
              <ProjectStack
                key={key} tabs={run.tabs} project={project} lastSeen={lastSeen} short={density === "short"}
                active={run.tabs.some((tab) => tab.id === pane.activeId)}
                onOpen={() => {
                  const top = stackTop(run.tabs, lastSeen);
                  props.onFold(run.key!, false);
                  props.onSelect(top.id);
                }}
                onMenu={(x, y) => props.onMenu(stackTop(run.tabs, lastSeen), x, y)}
              />
            );
          return (
            <div
              key={key}
              data-strip-run={run.key ?? ""}
              className="flex shrink border-b-2 transition-[border-color] duration-150"
              style={{
                // Its tabs shrink this far and no further; past that the strip scrolls.
                minWidth: run.tabs.reduce((sum, tab) => sum + (tab.id === pane.activeId ? ACTIVE_MIN : TAB_MIN), 0),
                borderColor: !project
                  ? "transparent"
                  : `var(--cs-run-line, ${props.focused ? project.color : `color-mix(in srgb, ${project.color} 45%, transparent)`})`,
              }}
            >
              {run.tabs.map((tab) => (
                <TabButton
                  key={tab.id} tab={tab} active={tab.id === pane.activeId} focused={props.focused} project={project}
                  drop={props.dropBefore === tab.id}
                  onSelect={(event) => {
                    if (event.altKey && run.key) props.onFold(run.key, true);
                    else props.onSelect(tab.id);
                  }}
                  onClose={() => props.onClose(tab.id)}
                  onKeep={() => props.onKeep(tab.id)}
                  onMenu={(x, y) => props.onMenu(tab, x, y)}
                  onDragStart={(event) => props.onDragStart(tab, event)}
                />
              ))}
            </div>
          );
        })}
        {props.dropBefore === "end" ? <span className="my-2 w-0.5 shrink-0 rounded-full bg-cs-local" /> : null}
      </div>
        {/* Outside the scrolling part, so it stays in reach however many tabs there are. */}
        <div className="flex shrink-0 items-center pl-3.5">
          <button
            type="button"
            aria-label={`New tab (${MOD}T)`}
            title={`New tab (${MOD}T)`}
            aria-haspopup="dialog"
            aria-expanded={props.menuOpen}
            data-plus-menu-button
            data-tauri-drag-region="false"
            onClick={(event) => props.onPlus(event.currentTarget)}
            className={`grid size-7 cursor-default place-items-center rounded-[7px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local ${
              props.menuOpen ? "bg-cs-selected text-cs-text" : "text-cs-muted hover:bg-cs-selected hover:text-cs-text"
            }`}
          >
            <ShellIcon name="plus" />
          </button>
        </div>
      </div>
      {props.trailing}
    </div>
  );
}

const AGENT_NOTE = { working: "an agent is using this page", yours: "an agent waits for this page" };

function TabButton({ tab, active, focused, project, drop, onSelect, onClose, onKeep, onMenu, onDragStart }: {
  tab: StripTab; active: boolean; focused: boolean; project: ShellProject | null; drop: boolean;
  onSelect: (event: React.MouseEvent) => void; onClose: () => void; onKeep: () => void;
  onMenu: (x: number, y: number) => void; onDragStart: (event: ReactPointerEvent<HTMLElement>) => void;
}) {
  const note = tab.agent ? AGENT_NOTE[tab.agent] : stateLabel(tab.state);
  return (
    <div
      data-strip-tab={tab.id}
      data-tauri-drag-region="false"
      onPointerEnter={(event) => { event.currentTarget.toggleAttribute("data-small", event.currentTarget.offsetWidth < SMALL_TAB); }}
      onPointerDown={(event) => {
        if (event.button === 0 && !(event.target as Element).closest("[data-tab-close]")) onDragStart(event);
      }}
      onAuxClick={(event) => {
        if (event.button === 1 && tab.closable) onClose();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(event.clientX, event.clientY);
      }}
      style={{ minWidth: active ? ACTIVE_MIN : TAB_MIN }}
      // The others give way first. No factor is below 1: a tab alone in its run
      // would then take up only that share of the overflow and stick out of it.
      className={`group/tab relative flex h-10 max-w-[220px] items-center ${active ? "shrink bg-cs-raised" : "shrink-[2.5]"}`}
    >
      {drop ? <span className="absolute inset-y-1 left-0 z-10 w-0.5 rounded-full bg-cs-local" /> : null}
      <button
        type="button"
        role="tab"
        aria-selected={active}
        title={`${tab.title}${project ? `, in ${project.name}` : ""}${note ? ` (${note})` : ""}`}
        onClick={onSelect}
        onDoubleClick={tab.preview ? onKeep : undefined}
        className={`flex h-full min-w-0 flex-1 cursor-default items-center gap-2 pl-3 text-[13px] leading-[18px] outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cs-local ${
          active ? `pr-8 font-medium ${focused ? "text-cs-text" : "text-cs-text/80"}` : `${tab.dirty ? "pr-8" : tab.closable ? "pr-3 group-focus-within/tab:pr-8 group-hover/tab:pr-8 group-data-[small]/tab:!pr-3" : "pr-3"} text-cs-muted hover:text-cs-text`
        }`}
      >
        {tab.agent && tab.icon ? (
          <span role="img" aria-label={note} className={`shrink-0 ${tab.agent === "working" ? "text-cs-local" : "text-cs-wait"}`}><ShellIcon name={tab.icon} size={14} /></span>
        ) : tab.icon ? <ShellIcon name={tab.icon} size={14} /> : <StateDot state={tab.state} />}
        <span className={`min-w-0 truncate ${tab.preview ? "italic" : ""}`}>{tab.title}</span>
      </button>
      {tab.closable ? (
        <button
          type="button"
          data-tab-close
          aria-label={`Close ${tab.title}${tab.dirty ? ", unsaved changes" : ""}`}
          onClick={onClose}
          className={`absolute right-2 grid size-5 cursor-default place-items-center rounded text-cs-faint outline-none hover:bg-cs-selected hover:text-cs-text focus-visible:opacity-100 ${
            // On a small tab it would be under the pointer that only wants the tab.
            active || tab.dirty ? "" : "opacity-0 group-hover/tab:opacity-100 group-data-[small]/tab:hidden"
          }`}
        >
          {tab.dirty ? <span className="size-2 rounded-full bg-cs-muted" /> : <ShellIcon name="x" size={12} />}
        </button>
      ) : null}
    </div>
  );
}

/** A folded project: a small stack of cards with its most urgent tab on top. */
function ProjectStack({ tabs, project, lastSeen, short, active, onOpen, onMenu }: {
  tabs: readonly StripTab[]; project: ShellProject | null; lastSeen: (id: string) => number; short: boolean;
  /** One of its tabs is on screen. */
  active: boolean;
  onOpen: () => void; onMenu: (x: number, y: number) => void;
}) {
  const top = stackTop(tabs, lastSeen);
  const color = project?.color ?? "var(--color-cs-faint)";
  const width = short ? 42 : 172;
  const tint = `color-mix(in srgb, ${color} 22%, var(--cs-solid-raised))`;
  const ink = `color-mix(in srgb, ${color} 45%, var(--color-cs-text))`;
  const note = stateLabel(top.state);
  const cards = Math.min(tabs.length, 3);
  const alsoDone = tabs.some((tab) => tab !== top && tab.state === "done");
  return (
    <button
      type="button"
      data-project-stack={project?.key ?? ""}
      data-tauri-drag-region="false"
      aria-current={active || undefined}
      aria-label={`Open ${project?.name ?? "project"}, ${tabs.length} ${tabs.length === 1 ? "tab" : "tabs"}. On top: ${top.title}${note ? `, ${note}` : ""}${alsoDone ? ". Another one finished" : ""}`}
      title={`${project?.name ?? "Project"}: ${top.title}${note ? ` (${note})` : ""}`}
      onClick={onOpen}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(event.clientX, event.clientY);
      }}
      className="group/stack relative h-[42px] shrink-0 cursor-default outline-none"
      style={{ width: width + 8 }}
    >
      {cards > 2 ? <span aria-hidden className="absolute left-2 top-[3px] h-[30px] rounded-[7px] border border-cs-line bg-(--cs-solid-side) transition-transform duration-150 group-hover/stack:translate-x-0.5" style={{ width }} /> : null}
      {cards > 1 ? <span aria-hidden className="absolute left-1 top-1.5 h-[30px] rounded-[7px] border border-cs-line bg-(--cs-solid-raised) transition-transform duration-150 group-hover/stack:translate-x-px" style={{ width }} /> : null}
      <span
        className={`absolute left-0 top-[9px] flex h-8 items-center rounded-[7px] border border-cs-line group-focus-visible/stack:ring-1 group-focus-visible/stack:ring-cs-local ${
          short ? "justify-center gap-1.5" : "gap-2 pl-2.5 pr-2"
        }`}
        style={{ width, background: short ? tint : `color-mix(in srgb, var(--color-cs-text) ${active ? 11 : 4}%, var(--cs-solid-raised))`, borderBottom: `2px solid var(--cs-run-line, ${color})` }}
      >
        <StateDot state={top.state} />
        {short ? null : <span className={`min-w-0 flex-1 truncate text-left text-[13px] leading-[18px] ${active ? "font-medium text-cs-text" : "text-cs-text/85"}`}>{top.title}</span>}
        <span
          data-stack-count
          className={`grid h-[18px] place-items-center rounded-[5px] text-xs font-semibold tabular-nums ${short ? "min-w-2" : "min-w-[18px] px-1"}`}
          style={{ background: short ? undefined : tint, color: ink }}
        >
          {tabs.length}
        </span>
        {alsoDone && !short ? <span aria-hidden data-stack-done className="size-[7px] shrink-0 rounded-full bg-cs-ok" /> : null}
      </span>
    </button>
  );
}

export { HeadButton };
