import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  deckPanes, deckRects, dropDeckTab, edgeAt, focusedPane, MIN_PANE_SHARE, moveDeckTab, resizeDeckSplit,
  type Deck, type DeckEdge, type DeckPane, type Rect,
} from "../model/deck";
import { ExplorerMenu, type ExplorerMenuItem } from "../../files/ui/ExplorerMenu";
import type { ShellProject } from "./ChatSidebar";
import { PaneStrip, type StripTab } from "./PaneStrip";
import { StateDot } from "./StateDot";
import { ShellIcon } from "./ShellIcon";

const STRIP = 43;
/** Below this, in pixels, a pane shows the chat box without its extra rows. */
const LOW = 260;
/** What dragging a line leaves of a pane, in pixels: its tabs and a message box. */
const LEAST = { width: 240, height: 150 };
const pct = (value: number) => `${value * 100}%`;

type Drag = { tab: StripTab; x: number; y: number };
type Target =
  | { kind: "strip"; paneId: string; before?: string }
  | { kind: "pane"; paneId: string; edge: DeckEdge }
  | null;

export type DeckViewProps = {
  deck: Deck;
  tabs: readonly StripTab[];
  collapsed: ReadonlySet<string>;
  projectOf: (path: string) => ShellProject | null;
  lastSeen: (id: string) => number;
  plusPaneId?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  renderTab: (id: string, at: { visible: boolean; focused: boolean }) => ReactNode;
  onDeck: (change: (deck: Deck) => Deck) => void;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseMany: (ids: string[]) => void;
  onKeep: (id: string) => void;
  onFold: (key: string, folded: boolean) => void;
  onPlus: (paneId: string, anchor: HTMLElement) => void;
  onPopOut?: (id: string) => void;
  onSplitTerminal: (id: string) => void;
};

/** The window's panes: each has its own tabs, and any tab can go in any of them. */
export function DeckView(props: DeckViewProps) {
  const { deck, tabs, onDeck, onSelect } = props;
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [target, setTarget] = useState<Target>(null);
  const [menu, setMenu] = useState<{ tab: StripTab; paneId: string; x: number; y: number } | null>(null);
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const panes = deckPanes(deck.root);
  const { panes: rects, dividers } = deckRects(deck.root);
  const focused = focusedPane(deck);
  const paneOf = new Map(panes.flatMap((pane) => pane.tabIds.map((id) => [id, pane] as const)));
  const single = panes.length === 1;

  // Kept as one string, so dragging an edge only draws again when a pane crosses the line.
  const [low, setLow] = useState("");
  const heights = panes.map((pane) => `${pane.id}:${rects.get(pane.id)!.h}`).join(" ");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const all = el.clientHeight;
      setLow(heights.split(" ").flatMap((entry) => {
        const at = entry.lastIndexOf(":");
        return all && Number(entry.slice(at + 1)) * all - STRIP < LOW ? [entry.slice(0, at)] : [];
      }).join(" "));
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [heights]);
  const isLow = new Set(low.split(" "));

  // Going to a chat of a folded project opens the project. Not when the chat
  // came up by itself, at the start or because the one before it was closed.
  const { collapsed, onFold } = props;
  const shown = useRef<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const before = shown.current;
    shown.current = new Map(panes.map((pane) => [pane.id, pane.activeId]));
    for (const pane of panes) {
      const last = before.get(pane.id);
      const key = byId.get(pane.activeId)?.projectKey;
      if (last && last !== pane.activeId && byId.has(last) && key && collapsed.has(key)) onFold(key, false);
    }
  });

  // The cursor does not stay behind in another pane, where typing would still land.
  useEffect(() => {
    const at = document.activeElement;
    const tab = at?.closest<HTMLElement>("[data-workspace-tab]");
    if (tab && tab.dataset.workspaceTab !== focused.activeId) (at as HTMLElement).blur();
  }, [focused.activeId]);

  const targetAt = useCallback((x: number, y: number): Target => {
    const el = document.elementFromPoint(x, y);
    const strip = el?.closest<HTMLElement>("[data-pane-strip]");
    if (strip) {
      const paneId = strip.dataset.paneStrip!;
      for (const tab of strip.querySelectorAll<HTMLElement>("[data-strip-tab]")) {
        const r = tab.getBoundingClientRect();
        if (x < r.left + r.width / 2) return { kind: "strip", paneId, before: tab.dataset.stripTab };
      }
      return { kind: "strip", paneId };
    }
    for (const area of box.current?.querySelectorAll<HTMLElement>("[data-pane-area]") ?? []) {
      const r = area.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
        return { kind: "pane", paneId: area.dataset.paneArea!, edge: edgeAt({ x: r.left, y: r.top, w: r.width, h: r.height }, x, y) };
    }
    return null;
  }, []);

  const startDrag = useCallback(
    (tab: StripTab, event: ReactPointerEvent<HTMLElement>) => {
      const from = { x: event.clientX, y: event.clientY };
      let live = false;
      let last: Target = null;
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        window.removeEventListener("keydown", key, true);
        setDrag(null);
        setTarget(null);
      };
      const move = (e: PointerEvent) => {
        if (!live && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return;
        live = true;
        e.preventDefault();
        last = targetAt(e.clientX, e.clientY);
        setDrag({ tab, x: e.clientX, y: e.clientY });
        setTarget(last);
      };
      const up = () => {
        stop();
        if (!live) return;
        // The release also clicks the tab under it; that click is the drag's.
        const swallow = (e: MouseEvent) => e.stopPropagation();
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
        if (!last) return;
        const to = last;
        onDeck((current) =>
          to.kind === "strip" ? moveDeckTab(current, tab.id, to.paneId, to.before) : dropDeckTab(current, tab.id, to.paneId, to.edge),
        );
        onSelect(tab.id);
      };
      const cancel = () => stop();
      const key = (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        stop();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
      window.addEventListener("keydown", key, true);
    },
    [onDeck, onSelect, targetAt],
  );

  const corner = (test: (rect: Rect) => boolean) => panes.find((pane) => test(rects.get(pane.id)!))?.id;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.001;
  const topLeft = corner((r) => near(r.x, 0) && near(r.y, 0));
  const topRight = corner((r) => near(r.x + r.w, 1) && near(r.y, 0));

  const dropRect = (() => {
    if (!drag || target?.kind !== "pane") return null;
    const r = rects.get(target.paneId);
    if (!r) return null;
    const half = { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5], center: [0, 0, 1, 1] }[target.edge];
    return { r, half };
  })();

  return (
    <div ref={box} data-deck className="absolute inset-0 overflow-hidden">
      {panes.map((pane) => {
        const r = rects.get(pane.id)!;
        return (
          <div
            key={pane.id}
            data-deck-pane={pane.id}
            className="pointer-events-none absolute flex flex-col"
            style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }}
          >
            <div className="pointer-events-auto">
              <PaneStrip
                pane={pane}
                tabs={pane.tabIds.flatMap((id) => byId.get(id) ?? [])}
                focused={pane.id === focused.id}
                projectOf={props.projectOf}
                collapsed={props.collapsed}
                lastSeen={props.lastSeen}
                leading={pane.id === topLeft ? props.leading : undefined}
                trailing={
                  <>
                    {single ? null : <PaneMore pane={pane} onMenu={(x, y) => {
                      const tab = byId.get(pane.activeId);
                      if (tab) setMenu({ tab, paneId: pane.id, x, y });
                    }} />}
                    {pane.id === topRight ? props.trailing : null}
                  </>
                }
                dropBefore={drag && target?.kind === "strip" && target.paneId === pane.id ? (target.before ?? "end") : undefined}
                menuOpen={props.plusPaneId === pane.id}
                onSelect={onSelect}
                onClose={props.onClose}
                onKeep={props.onKeep}
                onFold={props.onFold}
                onMenu={(tab, x, y) => setMenu({ tab, paneId: pane.id, x, y })}
                onPlus={(anchor) => props.onPlus(pane.id, anchor)}
                onDragStart={startDrag}
              />
            </div>
            <div data-pane-area={pane.id} className="min-h-0 flex-1" />
          </div>
        );
      })}
      {/* Every open tab stays mounted, in App's order, so moving one between
          panes never restarts a terminal or loses a scroll position. */}
      {tabs.map((tab) => {
        const pane = paneOf.get(tab.id);
        const r = pane && rects.get(pane.id);
        const visible = !!pane && pane.activeId === tab.id;
        return (
          <div
            key={tab.id}
            data-workspace-tab={tab.id}
            data-low={(visible && isLow.has(pane.id)) || undefined}
            aria-hidden={!visible}
            onPointerDownCapture={visible && pane.id !== focused.id ? () => onSelect(tab.id) : undefined}
            onFocusCapture={visible && pane.id !== focused.id ? () => onSelect(tab.id) : undefined}
            className={visible ? "cs-canvas absolute flex min-h-0 min-w-0 flex-col overflow-hidden" : "hidden"}
            style={visible && r ? { left: pct(r.x), top: `calc(${pct(r.y)} + ${STRIP}px)`, width: pct(r.w), height: `calc(${pct(r.h)} - ${STRIP}px)` } : undefined}
          >
            {props.renderTab(tab.id, { visible, focused: visible && pane.id === focused.id })}
          </div>
        );
      })}
      {dividers.map((divider) => (
        <Divider key={`${divider.splitId}:${divider.index}`} divider={divider} deck={deck} box={box} onDeck={onDeck} />
      ))}
      {dropRect ? (
        <div
          data-deck-drop={target?.kind === "pane" ? target.edge : ""}
          className="pointer-events-none absolute z-40 p-2 transition-[left,top,width,height] duration-100"
          style={{
            left: pct(dropRect.r.x + dropRect.half[0] * dropRect.r.w),
            top: `calc(${pct(dropRect.r.y)} + ${STRIP}px + (${pct(dropRect.r.h)} - ${STRIP}px) * ${dropRect.half[1]})`,
            width: pct(dropRect.r.w * dropRect.half[2]),
            height: `calc((${pct(dropRect.r.h)} - ${STRIP}px) * ${dropRect.half[3]})`,
          }}
        >
          <div className="size-full rounded-[10px] border-2 border-cs-local bg-cs-local/15" />
        </div>
      ) : null}
      {drag ? <DragGhost drag={drag} color={drag.tab.projectPath ? props.projectOf(drag.tab.projectPath)?.color : undefined} /> : null}
      {menu ? (
        <TabMenu
          {...menu} deck={deck} collapsed={props.collapsed}
          onClose={() => setMenu(null)}
          onPick={(id) => {
            const { tab, paneId } = menu;
            setMenu(null);
            const pane = panes.find((entry) => entry.id === paneId);
            const at = pane?.tabIds.indexOf(tab.id) ?? -1;
            if (id === "close") props.onClose(tab.id);
            else if (id === "others") props.onCloseMany(pane?.tabIds.filter((other) => other !== tab.id) ?? []);
            else if (id === "right") props.onCloseMany(pane?.tabIds.slice(at + 1) ?? []);
            else if (id === "split-right" || id === "split-down") {
              onDeck((current) => dropDeckTab(current, tab.id, paneId, id === "split-right" ? "right" : "bottom"));
              onSelect(tab.id);
            } else if (id === "fold" && tab.projectKey) props.onFold(tab.projectKey, !props.collapsed.has(tab.projectKey));
            else if (id === "terminal") props.onSplitTerminal(tab.id);
            else if (id === "pop") props.onPopOut?.(tab.id);
            else if (id === "keep") props.onKeep(tab.id);
          }}
          canPopOut={!!props.onPopOut}
        />
      ) : null}
    </div>
  );
}

function PaneMore({ pane, onMenu }: { pane: DeckPane; onMenu: (x: number, y: number) => void }) {
  return (
    <div className="flex shrink-0 items-center px-2">
      <button
        type="button"
        aria-label="Pane actions"
        title="Pane actions"
        data-pane-more={pane.id}
        data-tauri-drag-region="false"
        onClick={(event) => {
          const r = event.currentTarget.getBoundingClientRect();
          onMenu(r.right - 200, r.bottom + 4);
        }}
        className="grid size-7 cursor-default place-items-center rounded-md text-cs-muted hover:bg-cs-selected hover:text-cs-text"
      >
        <ShellIcon name="more" />
      </button>
    </div>
  );
}

function TabMenu({ tab, paneId, x, y, deck, collapsed, canPopOut, onPick, onClose }: {
  tab: StripTab; paneId: string; x: number; y: number; deck: Deck; collapsed: ReadonlySet<string>;
  canPopOut: boolean; onPick: (id: string) => void; onClose: () => void;
}) {
  const pane = deckPanes(deck.root).find((entry) => entry.id === paneId);
  const count = pane?.tabIds.length ?? 0;
  const at = pane?.tabIds.indexOf(tab.id) ?? 0;
  const isFolded = !!tab.projectKey && collapsed.has(tab.projectKey);
  const items: ExplorerMenuItem[] = [
    ...(tab.preview ? [{ kind: "item" as const, id: "keep", label: "Keep open" }] : []),
    { kind: "item", id: "split-right", label: "Split right", disabled: count < 2 },
    { kind: "item", id: "split-down", label: "Split down", disabled: count < 2 },
    ...(tab.icon === "terminal" ? [{ kind: "item" as const, id: "terminal", label: "Another terminal beside" }] : []),
    ...(canPopOut ? [{ kind: "item" as const, id: "pop", label: "Move to new window" }] : []),
    ...(tab.projectKey ? [{ kind: "item" as const, id: "fold", label: isFolded ? "Unfold this project" : "Fold this project" }] : []),
    { kind: "sep" },
    { kind: "item", id: "close", label: "Close", disabled: !tab.closable },
    { kind: "item", id: "others", label: "Close others", disabled: count < 2 },
    { kind: "item", id: "right", label: "Close to the right", disabled: at >= count - 1 },
  ];
  return <ExplorerMenu x={x} y={y} width={200} items={items} ariaLabel={`Actions for ${tab.title}`} onPick={onPick} onClose={onClose} />;
}

function DragGhost({ drag, color }: { drag: Drag; color?: string }) {
  return (
    <div
      data-drag-ghost
      className="pointer-events-none fixed z-50 flex h-10 max-w-60 items-center gap-2 rounded-lg bg-(--cs-solid-raised) px-3.5 text-[13px] font-medium text-cs-text shadow-[0_12px_32px_#0000008c]"
      style={{ left: drag.x - 24, top: drag.y - 20, borderBottom: `2px solid ${color ?? "transparent"}` }}
    >
      {drag.tab.icon ? <ShellIcon name={drag.tab.icon} size={14} /> : <StateDot state={drag.tab.state} />}
      <span className="truncate">{drag.tab.title}</span>
    </div>
  );
}

function Divider({ divider, deck, box, onDeck }: {
  divider: ReturnType<typeof deckRects>["dividers"][number]; deck: Deck; box: React.RefObject<HTMLDivElement | null>;
  onDeck: DeckViewProps["onDeck"];
}) {
  const row = divider.dir === "row";
  const [active, setActive] = useState(false);
  const { rect, span, splitId, index } = divider;
  const find = (node: Deck["root"]): number[] => (node.kind === "pane" ? [] : node.id === splitId ? node.sizes : node.children.map(find).find((s) => s.length > 0) ?? []);
  const sizes = find(deck.root);
  const before = sizes.slice(0, index).reduce((sum, size) => sum + size, 0);
  const live = useRef({ before, span });
  useLayoutEffect(() => {
    live.current = { before, span };
  });
  useEffect(() => {
    if (!active) return;
    const move = (event: PointerEvent) => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const { span: s, before: b } = live.current;
      const at = row ? ((event.clientX - r.left) / r.width - s.x) / s.w : ((event.clientY - r.top) / r.height - s.y) / s.h;
      const least = row ? LEAST.width / (r.width * s.w) : LEAST.height / (r.height * s.h);
      onDeck((current) => resizeDeckSplit(current, splitId, index, at - b, Math.max(MIN_PANE_SHARE, least)));
    };
    const up = () => setActive(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [active, box, index, onDeck, row, splitId]);
  const step = (by: number) => onDeck((current) => resizeDeckSplit(current, splitId, index, sizes[index] + by));
  return (
    <div
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label="Resize panes"
      aria-valuenow={Math.round((sizes[index] ?? 0) * 100)}
      tabIndex={0}
      data-deck-divider
      onPointerDown={(event) => {
        event.preventDefault();
        setActive(true);
      }}
      onDoubleClick={() => onDeck((current) => resizeDeckSplit(current, splitId, index, (sizes[index] + sizes[index + 1]) / 2))}
      onKeyDown={(event) => {
        const less = row ? "ArrowLeft" : "ArrowUp";
        const more = row ? "ArrowRight" : "ArrowDown";
        if (event.key !== less && event.key !== more) return;
        event.preventDefault();
        step(event.key === less ? -0.02 : 0.02);
      }}
      className={`group/divider absolute z-30 outline-none ${row ? "-ml-1 w-2 cursor-col-resize" : "-mt-1 h-2 cursor-row-resize"}`}
      style={row ? { left: pct(rect.x), top: pct(rect.y), height: pct(rect.h) } : { left: pct(rect.x), top: pct(rect.y), width: pct(rect.w) }}
    >
      <span className={`absolute bg-cs-line transition-colors group-hover/divider:bg-cs-local group-focus-visible/divider:bg-cs-local ${active ? "bg-cs-local" : ""} ${row ? "inset-y-0 left-1 w-px" : "inset-x-0 top-1 h-px"}`} />
    </div>
  );
}
