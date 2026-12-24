import { describe, expect, it } from "vitest";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { chatState, groupChats, shortAge, type ChatState } from "./chatGroups";
import { BACKGROUND_DEFAULT, BACKGROUND_SWATCHES, chatTheme, contrast, hexToRgb, parseHex, projectMark } from "./chatTheme";
import {
  deckPanes, deckRects, dropDeckTab, edgeAt, focusedPane, moveDeckTab, newDeck, paneOfTab, parseDeck,
  resizeDeckSplit, selectDeckTab, showDeckTabBeside, splitDeckTab, syncDeck, tabAfterClose, visibleDeckTabs, type Deck,
} from "./deck";
import { stackTop, stripDensity, stripRuns } from "./tabStack";

const now = new Date(2026, 11, 22, 0, 10).getTime();
const row = (id: string, minutesAgo: number, more: Partial<SessionSummary> = {}): SessionSummary => ({
  id, cwd: "/p/a", harness: "pi", model: "m", runtimeMode: "approval-required" as SessionSummary["runtimeMode"],
  title: id, createdAt: 0, updatedAt: now - minutesAgo * 60_000, ...more,
});
const options = (states: Record<string, ChatState> = {}) => ({
  now, stateOf: (id: string) => states[id] ?? ("idle" as const),
  projectOf: (cwd: string) => ({ key: cwd, name: cwd.split("/").pop() ?? "" }),
});
const shape = (groups: ReturnType<typeof groupChats>) => groups.map((g) => [g.label, g.rows.map((r) => r.id)]);

describe("the chat list", () => {
  it("splits by calendar day, so late last night is yesterday", () => {
    const rows = [row("old", 60 * 24 * 60), row("late", 20), row("new", 5), row("week", 60 * 24 * 3)];
    expect(shape(groupChats(rows, "date", options()))).toEqual([
      ["Today", ["new"]], ["Yesterday", ["late"]], ["Previous 7 days", ["week"]], ["Older", ["old"]],
    ]);
  });
  it("leads with what needs you, then pinned, and drops archived chats", () => {
    const rows = [row("a", 1), row("b", 2, { pinned: true }), row("c", 3), row("gone", 1, { archived: true })];
    expect(shape(groupChats(rows, "date", options({ c: "needs" })))).toEqual([
      ["Needs you", ["c"]], ["Pinned", ["b"]], ["Today", ["a"]],
    ]);
  });
  it("groups every project's chats by project or by state", () => {
    const rows = [row("a", 1), row("b", 2, { cwd: "/p/b" }), row("c", 3)];
    expect(shape(groupChats(rows, "project", options()))).toEqual([["a", ["a", "c"]], ["b", ["b"]]]);
    expect(shape(groupChats(rows, "state", options({ c: "working", b: "done" }))).map((g) => g[0])).toEqual(["Working", "Done", "Seen"]);
  });
  it("reads one state per chat, the most urgent", () => {
    const sets = { needs: new Set(["a"]), working: new Set(["a", "b"]), done: new Set(["b", "c"]), failed: new Map([["d", "x"]]) };
    expect(["a", "b", "c", "d", "e"].map((id) => chatState(id, sets))).toEqual(["needs", "working", "done", "failed", "idle"]);
  });
  it("shortens ages", () => {
    expect([0, 4, 300, 60 * 24 * 3, 60 * 24 * 42].map((m) => shortAge(now - m * 60_000, now))).toEqual(["now", "4m", "5h", "3d", "6w"]);
  });
});

describe("panes with their own tabs", () => {
  const layout = (deck: Deck) => deckPanes(deck.root).map((pane) => [pane.tabIds.join(""), pane.activeId]);
  const base = () => newDeck(["a", "b", "c"], "a");
  it("splits a tab off to the side it was dropped on", () => {
    const deck = dropDeckTab(base(), "b", focusedPane(base()).id, "right");
    expect(layout(deck)).toEqual([["abc", "a"]]); // another deck's pane id: nothing moves
    const start = base();
    const split = dropDeckTab(start, "b", start.focusedId, "right");
    expect(layout(split)).toEqual([["ac", "a"], ["b", "b"]]);
    expect(focusedPane(split).activeId).toBe("b");
    expect([...visibleDeckTabs(split)]).toEqual(["a", "b"]);
    const left = dropDeckTab(start, "c", start.focusedId, "left");
    expect(layout(left)).toEqual([["c", "c"], ["ab", "a"]]);
  });
  it("makes four panes, flattens a third column into the row, and closes back to one", () => {
    const start = newDeck(["a", "b", "c", "d"], "a");
    let deck = dropDeckTab(start, "b", start.focusedId, "right");
    deck = dropDeckTab(deck, "c", paneOfTab(deck, "a")!.id, "bottom");
    deck = dropDeckTab(deck, "d", paneOfTab(deck, "b")!.id, "bottom");
    expect(deckPanes(deck.root)).toHaveLength(4);
    const row3 = dropDeckTab(dropDeckTab(start, "b", start.focusedId, "right"), "c", start.focusedId, "right");
    expect(row3.root.kind === "split" && row3.root.children.map((c) => c.kind)).toEqual(["pane", "pane", "pane"]);
    expect(layout(syncDeck(deck, ["a"], "a"))).toEqual([["a", "a"]]);
  });
  it("does nothing when a pane's only tab is dropped on its own edge", () => {
    const deck = newDeck(["a"], "a");
    expect(dropDeckTab(deck, "a", deck.focusedId, "right")).toBe(deck);
  });
  it("moves a tab into another pane, and an emptied pane goes away", () => {
    const start = base();
    const split = dropDeckTab(start, "b", start.focusedId, "right");
    const back = dropDeckTab(split, "b", paneOfTab(split, "a")!.id, "center");
    expect(layout(back)).toEqual([["acb", "b"]]);
    expect(layout(moveDeckTab(start, "c", start.focusedId, "a"))).toEqual([["cab", "c"]]);
  });
  it("follows the app's tabs: new ones join the focused pane, closed ones hand over", () => {
    const start = base();
    const split = dropDeckTab(start, "b", start.focusedId, "right");
    const added = syncDeck(split, ["a", "b", "x", "c"], "x");
    expect(layout(added)).toEqual([["ac", "a"], ["bx", "x"]]);
    expect(layout(syncDeck(added, ["b", "x", "c"], "x"))).toEqual([["c", "c"], ["bx", "x"]]);
    expect(syncDeck(added, ["a", "b", "x", "c"], "x")).toBe(added);
    const elsewhere = syncDeck(added, ["a", "b", "x", "c"], "c");
    expect(focusedPane(elsewhere).activeId).toBe("c");
  });
  it("shows a chat opened from another beside it, with both on screen", () => {
    // One pane: a new one at its side.
    const alone = syncDeck(newDeck(["a"], "a"), ["a", "new"], "new");
    const beside = showDeckTabBeside(alone, "new", "a");
    expect(layout(beside)).toEqual([["a", "a"], ["new", "new"]]);
    expect(focusedPane(beside).activeId).toBe("new");
    expect(showDeckTabBeside(alone, "new", "a", "bottom").root).toMatchObject({ kind: "split", dir: "column" });
    // Two: the other one takes it, and its tabs stay.
    const start = base();
    const two = selectDeckTab(dropDeckTab(start, "b", start.focusedId, "right"), "a");
    const opened = syncDeck(two, ["a", "new", "b", "c"], "new");
    expect(layout(showDeckTabBeside(opened, "new", "a"))).toEqual([["ac", "a"], ["bnew", "new"]]);
    // One that is in another pane already stays there.
    expect(showDeckTabBeside(two, "b", "a")).toBe(two);
  });
  it("keeps the chat you were in on screen when a new one opens in a pane beside it", () => {
    const start = selectDeckTab(base(), "a");
    const opened = syncDeck(start, ["a", "new", "b", "c"], "new");
    const split = splitDeckTab(opened, "new", "a", "right");
    expect(layout(split)).toEqual([["abc", "a"], ["new", "new"]]);
    expect(focusedPane(split).activeId).toBe("new");
  });
  it("stays in the pane when a tab closes, and leaves what other panes show alone", () => {
    const start = base();
    const split = dropDeckTab(start, "b", start.focusedId, "right");
    const two = syncDeck(split, ["a", "b", "x", "c"], "x");
    expect(layout(two)).toEqual([["ac", "a"], ["bx", "x"]]);
    expect(tabAfterClose(two, "x")).toBe("b");
    expect(tabAfterClose(selectDeckTab(two, "a"), "a")).toBe("c");
    // The last tab of a pane takes the pane with it; the other one keeps its tab.
    const left = selectDeckTab(syncDeck(two, ["a", "x", "c"], "x"), "x");
    expect(tabAfterClose(left, "x")).toBe("a");
    expect(tabAfterClose(newDeck(["a"], "a"), "a")).toBeUndefined();
  });
  it("keeps a pane usable when a divider is pushed past it", () => {
    const start = base();
    const split = dropDeckTab(start, "b", start.focusedId, "right");
    const wide = resizeDeckSplit(split, split.root.id, 0, 0.99);
    expect(wide.root.kind === "split" && wide.root.sizes.map((s) => +s.toFixed(2))).toEqual([0.88, 0.12]);
    const rects = deckRects(wide.root);
    expect([...rects.panes.values()].reduce((sum, r) => sum + r.w, 0)).toBeCloseTo(1);
    expect(rects.dividers).toHaveLength(1);
    // The smallest share comes from the width a pane needs, whatever the window's is.
    const sizes = (deck: Deck) => (deck.root.kind === "split" ? deck.root.sizes.map((s) => +s.toFixed(2)) : []);
    expect(sizes(resizeDeckSplit(split, split.root.id, 0, 0.99, 0.3))).toEqual([0.7, 0.3]);
    // With too little room for two, neither is pushed below its half.
    expect(sizes(resizeDeckSplit(split, split.root.id, 0, 0.01, 0.8))).toEqual([0.5, 0.5]);
  });
  it("splits near an edge and joins in the middle", () => {
    const r = { x: 100, y: 0, w: 400, h: 200 };
    expect([edgeAt(r, 110, 100), edgeAt(r, 490, 100), edgeAt(r, 300, 10), edgeAt(r, 300, 195), edgeAt(r, 300, 100)])
      .toEqual(["left", "right", "top", "bottom", "center"]);
  });
  it("reads back what it saved, and refuses what is not a deck", () => {
    const start = base();
    const split = selectDeckTab(dropDeckTab(start, "b", start.focusedId, "right"), "a");
    expect(parseDeck(JSON.parse(JSON.stringify(split)))).toEqual(split);
    for (const bad of [null, 3, {}, { root: { kind: "split", id: "s", children: [] } }, { root: { kind: "pane" } }]) expect(parseDeck(bad)).toBeNull();
    const twice = { root: { kind: "split", id: "s", dir: "row", sizes: [1, -4], children: [{ kind: "pane", id: "1", tabIds: ["a"] }, { kind: "pane", id: "2", tabIds: ["a", "b"] }] } };
    expect(deckPanes(parseDeck(twice)!.root).map((p) => p.tabIds)).toEqual([["a"], ["b"]]);
  });
});

describe("folded projects", () => {
  it("gathers a pane's tabs by project and leaves the rest alone", () => {
    const tabs = [{ id: "1", projectKey: "a" }, { id: "2" }, { id: "3", projectKey: "b" }, { id: "4", projectKey: "a" }];
    expect(stripRuns(tabs).map((r) => [r.key, r.tabs.map((t) => t.id).join("")])).toEqual([["a", "14"], [null, "2"], ["b", "3"]]);
  });
  it("puts what needs you on top, then working, then done, then the last one seen", () => {
    const seen = (id: string) => ({ a: 5, b: 9 })[id] ?? 0;
    const tab = (id: string, state: ChatState) => ({ id, state });
    expect(stackTop([tab("a", "idle"), tab("b", "idle")], seen).id).toBe("b");
    expect(stackTop([tab("b", "idle"), tab("a", "done")], seen).id).toBe("a");
    expect(stackTop([tab("b", "done"), tab("a", "working")], seen).id).toBe("a");
    expect(stackTop([tab("b", "working"), tab("a", "needs")], seen).id).toBe("a");
  });
  it("shortens stacks when a split leaves no room", () => {
    expect(stripDensity(1100, { openTabs: 2, stacks: 2 })).toBe("full");
    expect(stripDensity(560, { openTabs: 2, stacks: 2 })).toBe("short");
  });
});

describe("one background color", () => {
  it("keeps text at 4.5:1 and marks at 3:1 on every surface, for the whole color cube", () => {
    const steps = [0, 26, 51, 85, 102, 119, 128, 153, 187, 204, 230, 255];
    const failures: string[] = [];
    const check = (hex: string) => {
      const { tokens } = chatTheme(hex);
      const surfaces = ["canvas", "side", "raised", "selected"].map((n) => hexToRgb(tokens[n]));
      const low = (n: string) => Math.min(...surfaces.map((s) => contrast(hexToRgb(tokens[n]), s)));
      // Negated, so a missing color (NaN) fails too.
      for (const n of ["text", "muted"]) if (!(low(n) >= 4.5)) failures.push(`${hex} ${n} ${low(n)}`);
      for (const n of ["faint", "wait", "ok", "bad", "local"]) if (!(low(n) >= 3)) failures.push(`${hex} ${n} ${low(n)}`);
      const mark = hexToRgb(projectMark("#5b7fe0", tokens));
      if (!surfaces.every((s) => contrast(mark, s) >= 3)) failures.push(`${hex} project`);
    };
    for (const r of steps) for (const g of steps) for (const b of steps) check(`#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`);
    BACKGROUND_SWATCHES.forEach(check);
    expect(failures).toEqual([]);
  });
  it("paints the picked color itself and the drawn palette by default", () => {
    expect(chatTheme("#12241d").tokens.canvas).toBe("#12241d");
    expect(chatTheme(BACKGROUND_DEFAULT).tokens.raised).toBe("#212327");
    expect([chatTheme("#efe6d8").light, chatTheme("#152038").light]).toEqual([true, false]);
  });
  it("takes a color however it is pasted, and nothing else", () => {
    expect(["#1A2b3C", " 1a2b3c ", "#abc"].map(parseHex)).toEqual(["#1a2b3c", "#1a2b3c", "#aabbcc"]);
    expect(["red", "#12345", "#1234567", "", "#12 456"].map(parseHex)).toEqual([null, null, null, null, null]);
  });
});
