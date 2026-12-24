/**
 * How the window splits. Every pane holds its own row of tabs, from any
 * project, and shows one of them. There is one deck per window.
 *
 * Tabs themselves live in App; the deck only says which pane each one is in.
 */
export type DeckPane = { kind: "pane"; id: string; tabIds: string[]; activeId: string };
export type DeckSplit = {
  kind: "split";
  id: string;
  dir: "row" | "column";
  /** Shares of the space, one per child, adding up to 1. */
  sizes: number[];
  children: DeckNode[];
};
export type DeckNode = DeckPane | DeckSplit;
export type Deck = { root: DeckNode; focusedId: string };
export type DeckEdge = "left" | "right" | "top" | "bottom" | "center";
export type Rect = { x: number; y: number; w: number; h: number };

export const MIN_PANE_SHARE = 0.12;
let counter = 0;
const nextId = (kind: string) => `${kind}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

export function deckPane(tabIds: readonly string[], activeId?: string): DeckPane {
  return {
    kind: "pane",
    id: nextId("pane"),
    tabIds: [...tabIds],
    activeId: activeId && tabIds.includes(activeId) ? activeId : (tabIds[0] ?? ""),
  };
}

export function newDeck(tabIds: readonly string[], activeId?: string): Deck {
  const root = deckPane(tabIds, activeId);
  return { root, focusedId: root.id };
}

export function deckPanes(node: DeckNode): DeckPane[] {
  return node.kind === "pane" ? [node] : node.children.flatMap(deckPanes);
}

export function paneOfTab(deck: Deck, tabId: string): DeckPane | undefined {
  return deckPanes(deck.root).find((pane) => pane.tabIds.includes(tabId));
}

export function focusedPane(deck: Deck): DeckPane {
  const panes = deckPanes(deck.root);
  return panes.find((pane) => pane.id === deck.focusedId) ?? panes[0];
}

/** Each pane's active tab: what is on screen. */
export function visibleDeckTabs(deck: Deck): Set<string> {
  return new Set(deckPanes(deck.root).map((pane) => pane.activeId).filter(Boolean));
}

export function mapPanes(node: DeckNode, change: (pane: DeckPane) => DeckPane): DeckNode {
  if (node.kind === "pane") return change(node);
  const children = node.children.map((child) => mapPanes(child, change));
  return children.every((child, i) => child === node.children[i]) ? node : { ...node, children };
}

/** Drops empty panes and splits of one, and gives their space to the rest. */
function prune(node: DeckNode): DeckNode | null {
  if (node.kind === "pane") return node.tabIds.length > 0 ? node : null;
  const kept: { child: DeckNode; size: number }[] = [];
  node.children.forEach((child, i) => {
    const next = prune(child);
    if (!next) return;
    // A split inside one that runs the same way is the same row.
    if (next.kind === "split" && next.dir === node.dir)
      next.children.forEach((inner, j) =>
        kept.push({ child: inner, size: node.sizes[i] * next.sizes[j] }),
      );
    else kept.push({ child: next, size: node.sizes[i] });
  });
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0].child;
  const total = kept.reduce((sum, entry) => sum + entry.size, 0);
  const sizes = kept.map((entry) => entry.size / total);
  const same =
    kept.length === node.children.length && kept.every((entry, i) => entry.child === node.children[i]);
  return same ? node : { ...node, children: kept.map((entry) => entry.child), sizes };
}

function settle(deck: Deck, root: DeckNode): Deck {
  const next = prune(root) ?? { ...focusedPane(deck), tabIds: [], activeId: "" };
  const panes = deckPanes(next);
  const focusedId = panes.some((pane) => pane.id === deck.focusedId) ? deck.focusedId : panes[0].id;
  return next === deck.root && focusedId === deck.focusedId ? deck : { root: next, focusedId };
}

/** The tab that takes over when `gone` leaves: the next one, else the one before. */
function successor(pane: DeckPane, gone: ReadonlySet<string>): string {
  const at = pane.tabIds.indexOf(pane.activeId);
  const after = pane.tabIds.slice(at + 1).find((id) => !gone.has(id));
  if (after) return after;
  return pane.tabIds.slice(0, Math.max(at, 0)).reverse().find((id) => !gone.has(id)) ?? "";
}

function without(node: DeckNode, gone: ReadonlySet<string>): DeckNode {
  return mapPanes(node, (pane) => {
    if (!pane.tabIds.some((id) => gone.has(id))) return pane;
    return {
      ...pane,
      tabIds: pane.tabIds.filter((id) => !gone.has(id)),
      activeId: gone.has(pane.activeId) ? successor(pane, gone) : pane.activeId,
    };
  });
}

/**
 * Follows App's tabs: closed ones leave, new ones join the focused pane, and
 * App's active tab is on screen with its pane focused. New tabs keep App's
 * order, so one opened beside another lands beside it.
 */
export function syncDeck(deck: Deck, tabIds: readonly string[], activeTabId: string): Deck {
  const open = new Set(tabIds);
  const placed = deckPanes(deck.root).flatMap((pane) => pane.tabIds);
  const gone = new Set(placed.filter((id) => !open.has(id)));
  let root = gone.size > 0 ? without(deck.root, gone) : deck.root;
  const known = new Set(placed);
  const fresh = tabIds.filter((id) => !known.has(id));
  if (fresh.length > 0) {
    const target = focusedPane({ root, focusedId: deck.focusedId }).id;
    root = mapPanes(root, (pane) => {
      if (pane.id !== target) return pane;
      const next = [...pane.tabIds];
      for (const id of fresh) {
        const before = tabIds.slice(0, tabIds.indexOf(id)).reverse().find((other) => next.includes(other));
        next.splice(before ? next.indexOf(before) + 1 : next.length, 0, id);
      }
      return { ...pane, tabIds: next, activeId: pane.activeId || next[0] };
    });
  }
  let next = settle(deck, root);
  if (activeTabId && open.has(activeTabId)) next = selectDeckTab(next, activeTabId);
  return next;
}

/** Where to go when this tab closes: on in its pane, or to what another pane shows when the pane closes with it. */
export function tabAfterClose(deck: Deck, tabId: string): string | undefined {
  return focusedPane(settle(deck, without(deck.root, new Set([tabId])))).activeId || undefined;
}

export function selectDeckTab(deck: Deck, tabId: string): Deck {
  const pane = paneOfTab(deck, tabId);
  if (!pane) return deck;
  if (pane.activeId === tabId && deck.focusedId === pane.id) return deck;
  return {
    root: mapPanes(deck.root, (entry) => (entry.id === pane.id ? { ...entry, activeId: tabId } : entry)),
    focusedId: pane.id,
  };
}

/** Moves a tab within its pane or into another one, before `beforeId` or to the end. */
export function moveDeckTab(deck: Deck, tabId: string, paneId: string, beforeId?: string): Deck {
  if (!paneOfTab(deck, tabId) || tabId === beforeId) return deck;
  if (!deckPanes(deck.root).some((pane) => pane.id === paneId)) return deck;
  const lifted = without(deck.root, new Set([tabId]));
  const root = mapPanes(lifted, (pane) => {
    if (pane.id !== paneId) return pane;
    const at = beforeId ? pane.tabIds.indexOf(beforeId) : -1;
    const tabIds = [...pane.tabIds];
    tabIds.splice(at < 0 ? tabIds.length : at, 0, tabId);
    return { ...pane, tabIds, activeId: tabId };
  });
  return settle({ ...deck, focusedId: paneId }, root);
}

/** Moves a tab that nobody sees in its pane into the pane being used. One on screen stays where it is. */
export function bringDeckTab(deck: Deck, tabId: string): Deck {
  const from = paneOfTab(deck, tabId);
  const here = focusedPane(deck);
  return !from || from.id === here.id || from.activeId === tabId ? deck : moveDeckTab(deck, tabId, here.id);
}

/** Drops a tab on a pane: its middle adds the tab there, an edge splits that side off. */
export function dropDeckTab(deck: Deck, tabId: string, paneId: string, edge: DeckEdge): Deck {
  const target = deckPanes(deck.root).find((pane) => pane.id === paneId);
  if (!target || !paneOfTab(deck, tabId)) return deck;
  if (edge === "center") return target.tabIds.includes(tabId) ? selectDeckTab(deck, tabId) : moveDeckTab(deck, tabId, paneId);
  // A pane's only tab has nothing to split away from.
  if (target.tabIds.length === 1 && target.tabIds[0] === tabId) return deck;
  const fresh = deckPane([tabId]);
  const dir = edge === "left" || edge === "right" ? "row" : "column";
  const first = edge === "left" || edge === "top";
  const place = (node: DeckNode): DeckNode => {
    if (node.kind === "pane")
      return node.id !== paneId
        ? node
        : {
            kind: "split",
            id: nextId("split"),
            dir,
            sizes: [0.5, 0.5],
            children: first ? [fresh, node] : [node, fresh],
          };
    return { ...node, children: node.children.map(place) };
  };
  const root = place(without(deck.root, new Set([tabId])));
  return settle({ root, focusedId: fresh.id }, root);
}

const keepShown = (deck: Deck, tabId: string): Deck => ({
  ...deck,
  root: mapPanes(deck.root, (pane) => (pane.tabIds.includes(tabId) ? { ...pane, activeId: tabId } : pane)),
});

/** Puts a tab that just opened in a new pane beside another, which stays on screen. */
export function splitDeckTab(deck: Deck, tabId: string, besideId: string, edge: DeckEdge): Deck {
  const from = paneOfTab(deck, besideId);
  return from ? keepShown(dropDeckTab(deck, tabId, from.id, edge), besideId) : deck;
}

/** Shows a tab next to another: in the next pane, or in a new one at its side when it has none. The other stays on screen. */
export function showDeckTabBeside(deck: Deck, tabId: string, besideId: string, edge: DeckEdge = "right"): Deck {
  const from = paneOfTab(deck, besideId);
  if (!from || paneOfTab(deck, tabId)?.id !== from.id) return deck;
  const panes = deckPanes(deck.root);
  const other = panes[(panes.findIndex((pane) => pane.id === from.id) + 1) % panes.length];
  return other.id === from.id ? splitDeckTab(deck, tabId, besideId, edge) : keepShown(moveDeckTab(deck, tabId, other.id), besideId);
}

/**
 * Puts the page a chat's agent opens where the chat is: beside it while the
 * chat is on screen, and next to its tab while it is not. It never comes in
 * front of the tab you use, since it was not you who opened it.
 */
export function showAgentPage(deck: Deck, tabId: string, chatTabId: string): Deck {
  const chat = paneOfTab(deck, chatTabId);
  if (!chat) return deck;
  const onScreen = chat.activeId === chatTabId;
  const shown = new Map(deckPanes(deck.root).map((pane) => [pane.id, pane.activeId]));
  const root = mapPanes(without(deck.root, new Set([tabId])), (pane) => {
    if (pane.id !== chat.id) return pane;
    const tabIds = [...pane.tabIds];
    tabIds.splice(tabIds.indexOf(chatTabId) + 1, 0, tabId);
    return { ...pane, tabIds };
  });
  const behind = settle(deck, root);
  const next = onScreen ? showDeckTabBeside(behind, tabId, chatTabId) : behind;
  return {
    root: mapPanes(next.root, (pane) => {
      const was = shown.get(pane.id);
      const comes = onScreen && pane.activeId === tabId && pane.id !== deck.focusedId;
      return !comes && was && pane.tabIds.includes(was) ? { ...pane, activeId: was } : pane;
    }),
    focusedId: deckPanes(next.root).some((pane) => pane.id === deck.focusedId) ? deck.focusedId : next.focusedId,
  };
}

/** `least`: the smallest share a pane keeps, where the two together have room for it. */
export function resizeDeckSplit(deck: Deck, splitId: string, index: number, share: number, least = MIN_PANE_SHARE): Deck {
  const change = (node: DeckNode): DeckNode => {
    if (node.kind === "pane") return node;
    if (node.id !== splitId) return { ...node, children: node.children.map(change) };
    const pair = node.sizes[index] + node.sizes[index + 1];
    const first = Math.min(Math.max(share, Math.min(least, pair / 2)), pair - Math.min(least, pair / 2));
    const sizes = [...node.sizes];
    sizes[index] = first;
    sizes[index + 1] = pair - first;
    return { ...node, sizes };
  };
  return { ...deck, root: change(deck.root) };
}

/** Where everything sits, in fractions of the deck. */
export function deckRects(root: DeckNode): {
  panes: Map<string, Rect>;
  dividers: { splitId: string; index: number; dir: "row" | "column"; rect: Rect; span: Rect }[];
} {
  const panes = new Map<string, Rect>();
  const dividers: { splitId: string; index: number; dir: "row" | "column"; rect: Rect; span: Rect }[] = [];
  const walk = (node: DeckNode, rect: Rect) => {
    if (node.kind === "pane") {
      panes.set(node.id, rect);
      return;
    }
    let offset = 0;
    node.children.forEach((child, i) => {
      const size = node.sizes[i];
      const own =
        node.dir === "row"
          ? { x: rect.x + offset * rect.w, y: rect.y, w: size * rect.w, h: rect.h }
          : { x: rect.x, y: rect.y + offset * rect.h, w: rect.w, h: size * rect.h };
      walk(child, own);
      offset += size;
      if (i < node.children.length - 1)
        dividers.push({
          splitId: node.id,
          index: i,
          dir: node.dir,
          rect:
            node.dir === "row"
              ? { x: own.x + own.w, y: rect.y, w: 0, h: rect.h }
              : { x: rect.x, y: own.y + own.h, w: rect.w, h: 0 },
          // The two neighbours' space, for turning a pointer into a share.
          span: rect,
        });
    });
  };
  walk(root, { x: 0, y: 0, w: 1, h: 1 });
  return { panes, dividers };
}

/** Which part of a pane a dragged tab is over. The outer quarter of each side splits. */
export function edgeAt(rect: Rect, x: number, y: number): DeckEdge {
  const fx = (x - rect.x) / rect.w;
  const fy = (y - rect.y) / rect.h;
  const near = Math.min(fx, 1 - fx, fy, 1 - fy);
  if (near > 0.25) return "center";
  if (near === fx) return "left";
  if (near === 1 - fx) return "right";
  return near === fy ? "top" : "bottom";
}

/** A saved deck, or null when it is not one. Tab ids are checked by `syncDeck`. */
export function parseDeck(value: unknown): Deck | null {
  const seen = new Set<string>();
  const node = (raw: unknown, depth: number): DeckNode | null => {
    if (!raw || typeof raw !== "object" || depth > 8) return null;
    const it = raw as Record<string, unknown>;
    if (it.kind === "pane" && typeof it.id === "string" && Array.isArray(it.tabIds)) {
      const tabIds = it.tabIds.filter((id): id is string => typeof id === "string" && !seen.has(id));
      tabIds.forEach((id) => seen.add(id));
      return {
        kind: "pane",
        id: it.id,
        tabIds,
        activeId: typeof it.activeId === "string" && tabIds.includes(it.activeId) ? it.activeId : (tabIds[0] ?? ""),
      };
    }
    if (it.kind !== "split" || typeof it.id !== "string" || !Array.isArray(it.children)) return null;
    const children = it.children.map((child) => node(child, depth + 1));
    if (children.length < 2 || children.some((child) => !child)) return null;
    const raws = Array.isArray(it.sizes) ? it.sizes : [];
    const sizes = children.map((_, i) => (typeof raws[i] === "number" && raws[i] > 0 && Number.isFinite(raws[i]) ? raws[i] : 1));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    return {
      kind: "split",
      id: it.id,
      dir: it.dir === "column" ? "column" : "row",
      sizes: sizes.map((size) => size / total),
      children: children as DeckNode[],
    };
  };
  if (!value || typeof value !== "object") return null;
  const raw = value as { root?: unknown; focusedId?: unknown };
  const root = node(raw.root, 0);
  if (!root) return null;
  const panes = deckPanes(root);
  return {
    root,
    focusedId: panes.some((pane) => pane.id === raw.focusedId) ? (raw.focusedId as string) : panes[0].id,
  };
}
