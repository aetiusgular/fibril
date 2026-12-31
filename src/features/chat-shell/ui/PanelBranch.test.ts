// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../source-control/hooks/useProjectBranches", () => ({
  useProjectBranchesState: () => ({ branches: { current: "main", branches: ["main", "fix-login"].map((name) => ({ name, remote: null })) } }),
}));
vi.mock("../../source-control/model/worktrees", async (original) => ({
  ...(await original<object>()),
  listWorktrees: async () => ({ worktrees: [{ path: "/code/kit", branch: "main", isMain: true }, { path: "/code/kit-worktrees/fix", branch: "fix-login", isMain: false, sessionIds: ["there"] }] }),
}));
import { PanelBranch } from "./PlaceBar";
import { ShellContext, type ShellContextValue } from "./ShellContext";

const shell = { chats: [], projectOf: () => null, stateOf: () => "", chatOnBranch: vi.fn(async () => undefined), newChatOnBranch: vi.fn(async () => undefined) };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const open = async (started: boolean) => {
  await act(async () => root.render(createElement(ShellContext.Provider, { value: shell as unknown as ShellContextValue }, createElement(PanelBranch, { branch: "main", chat: { id: "s", cwd: "/code/kit", started } }))));
  await act(async () => host.querySelector<HTMLButtonElement>("[data-panel-branch]")!.click());
};
const press = (text: string) => act(async () => [...document.querySelectorAll<HTMLButtonElement>("[data-branch-menu] button")].find((one) => one.textContent?.startsWith(text))!.click());

it("moves an unused chat to another worktree from the panel", async () => {
  await open(false);
  expect(document.querySelector("[data-branch-menu]")?.textContent).toContain("fix-loginworktree, 1 chat");
  await press("fix-login");
  expect(shell.chatOnBranch).toHaveBeenCalledWith("s", "fix-login", false);
  expect(document.querySelector("[data-branch-menu]")).toBeNull();
});

it("asks before it opens another chat, when this one has begun", async () => {
  await open(true);
  await press("fix-login");
  expect(shell.chatOnBranch).not.toHaveBeenCalled();
  await press("Start empty");
  expect(shell.newChatOnBranch).toHaveBeenCalledWith("s", "fix-login", false, false);
});

it("makes a new worktree from a typed name", async () => {
  await open(false);
  const field = document.querySelector<HTMLInputElement>("[data-branch-menu] input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "try-it");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("New branch try-it");
  expect(shell.chatOnBranch).toHaveBeenCalledWith("s", "try-it", true);
});
