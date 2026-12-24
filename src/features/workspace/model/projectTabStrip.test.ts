import { describe, expect, it } from "vitest";
import type { Session } from "../../sessions/model/session";
import { newTab, type WorkspaceTab } from "./layout";
import { groupTabsByProject, nextStripTab, planProjectStripTabClose, gatherProjectRuns, stripSlotTab, visibleStripTabs } from "./projectTabStrip";

function session(
  id: string,
  cwd: string,
  extra: Partial<Session> = {},
): Session {
  return {
    id,
    cwd,
    harness: "codex",
    title: "",
    blocks: [],
    busy: false,
    model: "",
    ...extra,
  };
}

function tab(id: string, sessionId = id): WorkspaceTab {
  return { ...newTab(sessionId), id };
}

const sessions = [
  session("a1", "/repos/alpha"),
  session("a2", "/repos/alpha", {
    worktreeCwd: "/repos/alpha-worktrees/feature",
    branch: "feature",
  }),
  session("a3", "/repos/alpha", {
    worktreeCwd: "/repos/alpha-worktrees/feature",
    branch: "feature",
  }),
  session("b1", "/repos/beta"),
  session("home", "~"),
  session("c1", "/repos/gamma"),
];
const workspaceOf = (entry: WorkspaceTab) => {
  const found = sessions.find((item) => item.id === entry.focusedId);
  return found ? (found.worktreeCwd ?? found.cwd) : null;
};
const flat = [tab("a1"), tab("b1"), tab("home"), tab("a2"), tab("c1")];

describe("groupTabsByProject", () => {
  it("orders groups by each project's first tab and keeps tabs in flat order", () => {
    const strip = groupTabsByProject(flat, sessions, workspaceOf);
    expect(strip.order.map((entry) => entry.id)).toEqual([
      "a1",
      "a2",
      "b1",
      "home",
      "c1",
    ]);
    expect(strip.groups.map((group) => [group.name, group.tabIds])).toEqual([
      ["alpha", ["a1", "a2"]],
      ["beta", ["b1"]],
      ["gamma", ["c1"]],
    ]);
    expect(strip.groups[0].path).toBe("/repos/alpha");
  });

  it("leaves a projectless tab ungrouped in place", () => {
    const strip = groupTabsByProject(flat, sessions, workspaceOf);
    expect(strip.placements.has("home")).toBe(false);
    expect(strip.groups.some((group) => group.tabIds.includes("home"))).toBe(
      false,
    );
  });

  it("carries the project and the worktree of a tab outside the main checkout", () => {
    const strip = groupTabsByProject(flat, sessions, workspaceOf);
    expect(strip.placements.get("a1")).toEqual({
      projectPath: "/repos/alpha",
      projectName: "alpha",
      worktree: null,
    });
    expect(strip.placements.get("a2")).toEqual({
      projectPath: "/repos/alpha",
      projectName: "alpha",
      worktree: "/repos/alpha-worktrees/feature",
    });
  });

  it("treats path spellings of one project as the same group", () => {
    const strip = groupTabsByProject(
      [tab("a1"), tab("slash")],
      [...sessions, session("slash", "/repos/alpha/")],
      () => null,
    );
    expect(strip.groups).toHaveLength(1);
    expect(strip.groups[0].tabIds).toEqual(["a1", "slash"]);
  });
});

describe("visibleStripTabs and cycling", () => {
  const strip = groupTabsByProject(flat, sessions, workspaceOf);
  const alphaKey = strip.groups[0].key;

  it("hides a collapsed group's tabs except the active one", () => {
    const visible = visibleStripTabs(strip, new Set([alphaKey]), "a2");
    expect(visible.map((entry) => entry.id)).toEqual([
      "a2",
      "b1",
      "home",
      "c1",
    ]);
    expect(
      visibleStripTabs(strip, new Set([alphaKey]), "b1").map(
        (entry) => entry.id,
      ),
    ).toEqual(["b1", "home", "c1"]);
    expect(visibleStripTabs(strip, new Set(), "b1")).toBe(strip.order);
  });

  it("ignores a saved fold while only one project is open", () => {
    const single = groupTabsByProject(
      [tab("a1"), tab("a2")],
      sessions,
      workspaceOf,
    );
    expect(visibleStripTabs(single, new Set([alphaKey]), "a2")).toBe(
      single.order,
    );
  });

  it("steps next and previous over the visible order, wrapping", () => {
    const visible = visibleStripTabs(strip, new Set([alphaKey]), "b1");
    expect(nextStripTab(visible, "b1", 1)?.id).toBe("home");
    expect(nextStripTab(visible, "b1", -1)?.id).toBe("c1");
    expect(nextStripTab(visible, "c1", 1)?.id).toBe("b1");
    expect(nextStripTab(visible, "a1", 1)).toBeUndefined();
  });

  it("maps digit slots onto the visible order with the last slot at the end", () => {
    const visible = visibleStripTabs(strip, new Set([alphaKey]), "b1");
    expect(stripSlotTab(visible, 0)?.id).toBe("b1");
    expect(stripSlotTab(visible, 2)?.id).toBe("c1");
    expect(stripSlotTab(visible, -1)?.id).toBe("c1");
    expect(stripSlotTab(visible, 9)).toBeUndefined();
  });
});

const items = [
  { id: "a1", projectPath: "/repos/alpha" },
  { id: "a2", projectPath: "/repos/alpha" },
  { id: "b1", projectPath: "/repos/beta" },
  { id: "home" },
  { id: "c1", projectPath: "/repos/gamma" },
  { id: "c2", projectPath: "/repos/gamma" },
];

describe("gatherProjectRuns", () => {
  const ids = (list: readonly { id: string }[]) => list.map((item) => item.id);

  it("moves an app tab past the project whose chats it was opened between", () => {
    const strip = [
      { id: "a1", projectPath: "/w/a" },
      { id: "notes" },
      { id: "b1", projectPath: "/w/b" },
      { id: "a2", projectPath: "/w/a" },
    ];
    expect(ids(gatherProjectRuns(strip))).toEqual(["a1", "a2", "notes", "b1"]);
  });

  it("keeps the opening order while the strip holds one project", () => {
    const strip = [
      { id: "a1", projectPath: "/w/a" },
      { id: "notes" },
      { id: "a2", projectPath: "/w/a" },
    ];
    expect(ids(gatherProjectRuns(strip))).toEqual(["a1", "notes", "a2"]);
  });
});

describe("planProjectStripTabClose", () => {
  it("lands on the project's own neighbour while it has one", () => {
    expect(
      planProjectStripTabClose({
        tabs: flat,
        sessions,
        closingTabId: "a2",
        worktreeOf: () => null,
      }),
    ).toEqual({ action: "close", nextActiveTabId: "a1" });
  });

  it("lands on the strip neighbour when the project's last tab closes", () => {
    expect(
      planProjectStripTabClose({
        tabs: flat,
        sessions,
        closingTabId: "b1",
        worktreeOf: () => null,
      }),
    ).toEqual({ action: "close", nextActiveTabId: "a2" });
    expect(
      planProjectStripTabClose({
        tabs: flat,
        sessions,
        closingTabId: "home",
        worktreeOf: () => null,
      }),
    ).toEqual({ action: "close", nextActiveTabId: "b1" });
  });

  it("steps right when the closing tab opens the strip", () => {
    expect(
      planProjectStripTabClose({
        tabs: [tab("b1"), tab("a1")],
        sessions,
        closingTabId: "b1",
        worktreeOf: () => null,
      }),
    ).toEqual({ action: "close", nextActiveTabId: "a1" });
  });

  it("stays with the worktree's own tab before leaving it", () => {
    const plan = planProjectStripTabClose({
      tabs: [tab("a1"), tab("b1"), tab("a2"), tab("a3")],
      sessions,
      closingTabId: "a3",
      worktreeOf: workspaceOf,
    });
    expect(plan).toEqual({ action: "close", nextActiveTabId: "a2" });
  });

  it("keeps the sole tab", () => {
    expect(
      planProjectStripTabClose({
        tabs: [tab("a1")],
        sessions,
        closingTabId: "a1",
      }),
    ).toEqual({ action: "keep" });
    expect(
      planProjectStripTabClose({
        tabs: flat,
        sessions,
        closingTabId: "missing",
      }),
    ).toEqual({ action: "keep" });
  });
});
