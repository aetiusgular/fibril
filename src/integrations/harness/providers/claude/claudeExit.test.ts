import { beforeEach, describe, expect, it, vi } from "vitest";

type Watcher = {
  line: (text: string) => void;
  exit: (code?: number | null) => void;
  stderr?: (text: string) => void;
};
const child = vi.hoisted(() => ({
  watcher: undefined as unknown,
  /** What the program does when Fibril first writes to it. */
  onWrite: undefined as undefined | (() => Promise<void>),
}));
const watcher = () => child.watcher as Watcher;

vi.mock("../../core/existingDirs", () => ({
  existingDirs: async (dirs?: readonly string[]) => [...(dirs ?? [])],
}));
vi.mock("../../core/child", () => ({
  resolveClaudeBinary: async () => ({ path: "/fake/claude" }),
  spawnChild: async () => undefined,
  killChild: async () => undefined,
  unwatchChild: () => undefined,
  watchChild: (
    _id: string,
    line: Watcher["line"],
    exit: Watcher["exit"],
    stderr?: Watcher["stderr"],
  ) => {
    child.watcher = { line, exit, stderr };
  },
  writeChild: () => child.onWrite?.() ?? Promise.resolve(),
}));

const { bindClaudeSession, sendClaudeTurn, __claudeTestReset } =
  await import("./claude");

const turn = () =>
  sendClaudeTurn({
    sessionId: "s1",
    cwd: "/repo",
    model: "claude:claude-sonnet-5",
    runtimeMode: "supervised",
    text: "hello",
    attachments: [],
    onEvent: () => undefined,
  });
const notRunning = () =>
  Promise.reject(new Error("Harness process is not running"));

describe("why Claude Code did not start", () => {
  beforeEach(() => {
    __claudeTestReset();
    child.onWrite = undefined;
  });

  it.each([false, true])(
    "says what the program printed, resumed: %s",
    async (resumed) => {
      if (resumed) bindClaudeSession("s1", "sess_1", "/repo");
      // The write fails first; the end and its last line come after it.
      child.onWrite = () => {
        setTimeout(() => {
          watcher().stderr?.("test: not today");
          watcher().exit(1);
        }, 20);
        return notRunning();
      };
      await expect(turn()).rejects.toThrow(
        "Claude Code exited: test: not today",
      );
    },
  );

  it("says it too when the write still went through", async () => {
    child.onWrite = async () => {
      watcher().stderr?.("test: not today");
      watcher().exit(1);
    };
    await expect(turn()).rejects.toThrow("Claude Code exited: test: not today");
  });

  it("keeps the first error where the program printed nothing", async () => {
    child.onWrite = () => {
      watcher().exit(1);
      return notRunning();
    };
    await expect(turn()).rejects.toThrow("Harness process is not running");
  });

  it("does not take a warning of a program that runs for the reason", async () => {
    child.onWrite = () => {
      watcher().stderr?.("warning: slow disk");
      return Promise.reject(new Error("harness write timed out"));
    };
    await expect(turn()).rejects.toThrow("harness write timed out");
  });
});
