// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import type { ChatState } from "../model/chatGroups";
import type { ShellProject } from "./ChatSidebar";
import { ProjectPage } from "./ProjectPage";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("lists the runs of a task shown here among the project's chats, with what they are doing", async () => {
  const derm: ShellProject = { path: "/work/derm", key: "/work/derm", name: "derm", color: "#888", repo: false };
  const other = { ...derm, path: "/work/kit", key: "/work/kit", name: "kit" };
  const chat = (id: string, cwd: string, updatedAt: number): SessionSummary => ({ id, cwd, harness: "claude", model: "claude:opus", runtimeMode: "auto", title: "derm auto driver", createdAt: 1, updatedAt });
  const states: Record<string, ChatState> = { run: "working", before: "done", asks: "needs" };
  const open = vi.fn();
  await act(async () => root.render(createElement(ProjectPage, {
    path: derm.path, project: derm, tab: "chats", onTab: vi.fn(), composer: null, pinned: false, onPin: vi.fn(), onMenu: vi.fn(), onOpenChat: open,
    chats: [chat("run", "remote://vm/results", 9), chat("asks", "remote://vm/results", 8), chat("before", "remote://vm/results", 5), chat("own", derm.path, 3), chat("else", other.path, 7)],
    projectOf: (cwd: string) => (cwd === other.path ? other : derm), stateOf: (id: string) => states[id] ?? "idle",
    stepOf: () => "Reading the handover", lineOf: () => "Nothing to report.", instructions: null, scheduled: null, files: null,
  })));
  const rows = [...host.querySelectorAll<HTMLElement>("[data-project-chat]")];
  expect(rows.map((row) => row.dataset.projectChat)).toEqual(["run", "asks", "before", "own"]);
  expect(rows[0].textContent).toContain("Reading the handover");
  expect(rows[1].textContent).not.toContain("Reading the handover");
  expect(rows[2].textContent).toContain("Nothing to report.");
  await act(async () => rows[0].click());
  expect(open).toHaveBeenCalledExactlyOnceWith("run");
});
