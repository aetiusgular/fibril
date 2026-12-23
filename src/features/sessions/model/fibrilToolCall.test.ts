import { describe, expect, it } from "vitest";
import type { Block } from "./session";
import { fibrilToolCall, fibrilWorkSummary } from "./fibrilToolCall";

function shell(text: string): Block {
  return { id: text, role: "tool", text, tool: { kind: "shell" } };
}

describe("Fibril CLI tool calls", () => {
  it("recognizes app actions with absolute, quoted, or bare executables", () => {
    expect(
      fibrilToolCall(
        shell(
          "/repo/target/debug/Fibril.app/Contents/MacOS/fibril app notes.list --json '{}'",
        ),
      )?.label,
    ).toBe("List notes");
    expect(
      fibrilToolCall(
        shell(
          "'/Applications/Fibril App/fibril' app folders.move --input -",
        ),
      )?.label,
    ).toBe("Move a session");
    expect(
      fibrilToolCall(
        shell('"C:\\Program Files\\Fibril\\fibril.exe" app notes.list'),
      )?.label,
    ).toBe("List notes");
    // What the app itself is called, installed on a Mac and on Windows.
    for (const program of [
      "/Applications/Fibril.app/Contents/MacOS/fibril",
      '"C:\\Program Files\\Fibril\\fibril.exe"',
      "fibril",
    ])
      expect(fibrilToolCall(shell(`${program} app notes.list`))?.label).toBe("List notes");
    expect(fibrilToolCall(shell("fibrils app notes.list"))).toBeUndefined();
    expect(fibrilToolCall(shell("fibril app --help"))?.label).toBe(
      "View CLI commands",
    );
    expect(
      fibrilToolCall(shell("fibril app sessions.read --json '{}'"))?.label,
    ).toBe("Read a session");
    expect(
      fibrilToolCall(shell("fibril app sessions.send --json '{}'"))?.label,
    ).toBe("Continue a session");
    expect(
      fibrilToolCall(shell("fibril app sessions.draft --json '{}'"))?.label,
    ).toBe("Save a draft");
    for (const [action, label] of [
      ["sessions.stop", "Stop a session"],
      ["sessions.archive", "Archive a session"],
      ["sessions.delete", "Delete a session"],
    ]) {
      expect(
        fibrilToolCall(shell(`fibril app ${action} --json '{}'`))?.label,
      ).toBe(label);
    }
    expect(
      fibrilToolCall(shell("fibril app notes.write --input -"))?.label,
    ).toBe("Write a note");
    expect(
      fibrilToolCall({
        id: "generic",
        role: "tool",
        text: "Run command:",
        tool: { kind: "other", title: "fibril app sessions.start" },
      })?.label,
    ).toBe("Start a session");
    expect(
      fibrilToolCall({
        id: "codex-action",
        role: "tool",
        text: "List",
        tool: {
          kind: "execute",
          preview: { kind: "shell", title: "fibril app notes.list" },
        },
      })?.label,
    ).toBe("List notes");
  });

  it("does not restyle unrelated commands or text mentioning the CLI", () => {
    expect(
      fibrilToolCall(shell("echo fibril app notes.list")),
    ).toBeUndefined();
    expect(fibrilToolCall(shell("fibril control list"))).toBeUndefined();
    expect(
      fibrilToolCall({
        id: "prose",
        role: "assistant",
        text: "fibril app notes.list",
      }),
    ).toBeUndefined();
  });

  it("does not compact compound shell commands or hide a longer shell preview", () => {
    for (const command of [
      "fibril app notes.list && echo extra",
      "fibril app notes.list; echo extra",
      "fibril app notes.list | cat",
      "fibril app notes.list\necho extra",
      "fibril app notes.list --json \"$(echo extra)\"",
    ]) {
      expect(fibrilToolCall(shell(command))).toBeUndefined();
    }
    expect(
      fibrilToolCall({
        id: "short-title",
        role: "tool",
        text: "fibril app notes.list",
        tool: {
          kind: "shell",
          title: "fibril app notes.list",
          preview: {
            kind: "shell",
            title: "fibril app notes.list && echo extra",
          },
        },
      }),
    ).toBeUndefined();
    expect(
      fibrilToolCall(
        shell("fibril app sessions.send --json '{\"prompt\":\"a; b\"}'"),
      )?.command,
    ).toBe("fibril app sessions.send --json '{\"prompt\":\"a; b\"}'");
  });

  it("names a group only when all its tool calls use Fibril", () => {
    const calls = [
      shell("fibril app --help"),
      shell("fibril app notes.list"),
    ];
    expect(fibrilWorkSummary(calls, true)).toBe("Using Fibril");
    expect(fibrilWorkSummary(calls, false)).toBe("Used Fibril");
    expect(
      fibrilWorkSummary([...calls, shell("git status")], true),
    ).toBeUndefined();
  });
});
