// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
import { newSession } from "../../sessions/model/session";
import { UnusedWorktrees } from "./UnusedWorktrees";

it("says which worktree stays for an open chat, before and after, and minds no chat whose worktree is gone", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  invoke.mockImplementation(async (command: string) => (command === "git_worktrees_unused" ? ["/w/a", "/w/b"].map((path) => ({ path, branch: "b", usedAt: 1, ours: true, keep: null })) : undefined));
  const container = document.createElement("div");
  const root = createRoot(container);
  const chat = (worktreeCwd: string, more = {}) => ({ ...newSession("codex", "/p", "codex:test"), worktreeCwd, ...more });
  const onRemove = vi.fn(async () => undefined);
  await act(async () => root.render(createElement(UnusedWorktrees, { cwd: "/p", liveSessions: [chat("/w/a/packages/x"), chat("/w/b", { worktreeRemoved: true })], onRemove, onRemoved: () => undefined })));
  await act(async () => container.querySelector("button")!.click());
  const [a, b] = [...container.querySelectorAll("li")].map((one) => one.textContent);
  expect(a).toContain("An open chat works in it, so it stays.");
  expect(b).not.toContain("open chat");
  await act(async () => container.querySelector("button")!.click());
  expect(onRemove.mock.calls).toEqual([["/p", "/w/b", false, true]]);
  expect(container.querySelector("[role=alert]")!.textContent).toBe("a stays. An open chat works in it.");
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
