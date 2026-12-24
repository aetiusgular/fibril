// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTools } from "./ProjectTools";

vi.mock("../../features/source-control/hooks/useGitFileStatuses", () => ({
  useGitFileStatuses: () => ({ files: new Map(), dirs: new Map() }),
}));
vi.mock("../../features/files/ui/FileTree", () => ({
  FileTree: ({ cwd, rootLabel }: { cwd: string; rootLabel?: string }) => createElement("div", { "data-explorer-cwd": cwd }, rootLabel),
}));
vi.mock("../../features/source-control/ui/SourceControl", () => ({
  SourceControl: ({ cwd }: { cwd: string }) => createElement("div", { "data-changes-cwd": cwd }),
}));
vi.mock("../../features/source-control/ui/GitHistoryGraph", () => ({
  GitHistoryGraph: ({ cwd }: { cwd: string }) => createElement("div", { "data-history-cwd": cwd }),
}));

let host: HTMLDivElement;
let root: Root;
let props: ComponentProps<typeof ProjectTools>;
const show = (next: Partial<ComponentProps<typeof ProjectTools>>) => {
  props = { ...props, ...next };
  act(() => root.render(createElement(ProjectTools, props)));
};
const tree = () => host.querySelector<HTMLElement>("[data-explorer-cwd]");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(document.createElement("div"));
  const nothing = () => {};
  props = {
    host, tab: null, cwd: "/workspace/project", searching: false, searchFocusToken: 0,
    onSearching: nothing, onSearch: nothing, onOpenFile: nothing, onOpenTerminal: nothing, onFileMoved: nothing, onFileDeleted: nothing,
    onOpenDiff: nothing, onOpenAllChanges: nothing, onOpenCommit: nothing,
  };
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("the project's tools in the right panel", () => {
  it("builds nothing while the panel is closed", () => {
    show({ gitCwd: "/worktrees/first" });
    show({ gitCwd: "/worktrees/second" });
    expect(host.childElementCount).toBe(0);
  });

  it("keeps the tree behind another tab, and catches up when Files opens", () => {
    show({ tab: "files", gitCwd: "/worktrees/first", rootLabel: "first-branch" });
    const first = tree()!;
    first.scrollTop = 73;
    show({ tab: "changes", gitCwd: "/worktrees/second", rootLabel: "second-branch" });
    expect(host.querySelector("[data-changes-cwd]")?.getAttribute("data-changes-cwd")).toBe("/worktrees/second");
    expect(tree()).toBe(first);
    expect(first.scrollTop).toBe(73);
    expect(first.dataset.explorerCwd).toBe("/worktrees/first");
    show({ tab: "files" });
    expect(tree()!.dataset.explorerCwd).toBe("/worktrees/second");
    expect(tree()!.textContent).toBe("second-branch");
    expect(tree()).not.toBe(first);
  });

  it("follows a worktree switch while Files is open", () => {
    show({ tab: "files", gitCwd: "/worktrees/first" });
    show({ gitCwd: "/worktrees/second" });
    expect(tree()!.dataset.explorerCwd).toBe("/worktrees/second");
  });

  it("shows the history, and nothing where there is no project", () => {
    show({ tab: "graph" });
    expect(host.querySelector("[data-history-cwd]")).not.toBeNull();
    show({ cwd: "~" });
    expect(host.childElementCount).toBe(0);
  });
});
