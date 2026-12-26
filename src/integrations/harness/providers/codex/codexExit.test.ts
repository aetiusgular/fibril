import { beforeEach, describe, expect, it, vi } from "vitest";

type Watcher = {
  exit: (code?: number | null) => void;
  stderr?: (text: string) => void;
};
const child = vi.hoisted(() => ({
  watcher: undefined as unknown,
  /** What the program does when Fibril first writes to it. */
  onWrite: undefined as undefined | (() => Promise<void>),
}));
const watcher = () => child.watcher as Watcher;

vi.mock("../../core/child", () => ({
  resolveCodexBinary: async () => ({ path: "/fake/codex" }),
  spawnChild: async () => undefined,
  killChild: async () => undefined,
  unwatchChild: () => undefined,
  watchChild: (
    _id: string,
    _line: unknown,
    exit: Watcher["exit"],
    stderr?: Watcher["stderr"],
  ) => {
    child.watcher = { exit, stderr };
  },
  writeChild: () => child.onWrite?.() ?? Promise.resolve(),
}));

const { bindCodexSession, sendCodexTurn, __codexTestReset } =
  await import("./codex");

const turn = () =>
  sendCodexTurn({
    sessionId: "s1",
    cwd: "/repo",
    model: "codex:gpt-5.4",
    modelSettings: {},
    runtimeMode: "supervised",
    text: "hello",
    attachments: [],
    onEvent: () => undefined,
  });

describe("why Codex did not start", () => {
  beforeEach(() => {
    __codexTestReset();
    child.onWrite = undefined;
  });

  it.each([false, true])(
    "says what the program printed, resumed: %s",
    async (resumed) => {
      if (resumed) bindCodexSession("s1", "thr_1", "/repo");
      child.onWrite = async () => {
        watcher().stderr?.("test: not today");
        watcher().exit(1);
      };
      await expect(turn()).rejects.toThrow(
        "Codex app-server exited: test: not today",
      );
    },
  );

  it("says it when the write fails before the end is known", async () => {
    child.onWrite = () => {
      setTimeout(() => {
        watcher().stderr?.("test: not today");
        watcher().exit(1);
      }, 20);
      return Promise.reject(new Error("Harness process is not running"));
    };
    await expect(turn()).rejects.toThrow(
      "Codex app-server exited: test: not today",
    );
  });

  it("says only that it ended where the program printed nothing", async () => {
    child.onWrite = async () => watcher().exit(1);
    await expect(turn()).rejects.toThrow(/^Codex app-server exited$/);
  });

  it("does not take a warning of a program that runs for the reason", async () => {
    child.onWrite = () => {
      watcher().stderr?.("warning: slow disk");
      return Promise.reject(new Error("harness write timed out"));
    };
    await expect(turn()).rejects.toThrow("harness write timed out");
  });
});
