// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { sessionToolsInput } from "../../session-tools/model/harnessInput";
import { buildClaudeSpawnArgs, claudeSettingsKey } from "../../../integrations/harness/providers/claude/claudeProtocol";
import { modelSettingsOnly, OWN_CHROME_KEY, ownChromeOn, resetOwnChromeCache, sanitizeChats, setOwnChrome, taskOwnChrome, withTaskOwnChrome } from "./ownChrome";

beforeEach(() => {
  localStorage.clear();
  resetOwnChromeCache();
});

describe("Use my Chrome", () => {
  it("is off until a chat turns it on, and for that chat alone", () => {
    expect(ownChromeOn({ harness: "claude", id: "a" })).toBe(false);
    setOwnChrome("a", true);
    expect(ownChromeOn({ harness: "claude", id: "a" })).toBe(true);
    expect(ownChromeOn({ harness: "claude", id: "b" })).toBe(false);
    expect(ownChromeOn({ harness: "claude" })).toBe(false);
    resetOwnChromeCache();
    expect(ownChromeOn({ harness: "claude", id: "a" })).toBe(true);
    setOwnChrome("a", false);
    expect(localStorage.getItem(OWN_CHROME_KEY)).toBe("[]");
  });

  it("reaches Claude Code and Pi only", () => {
    setOwnChrome("a", true);
    expect(ownChromeOn({ harness: "codex", id: "a" })).toBe(false);
    expect(sessionToolsInput({ harness: "claude", id: "a" }, "/p").ownChrome).toBe(true);
    expect(sessionToolsInput({ harness: "claude", id: "b" }, "/p")).not.toHaveProperty("ownChrome");
    expect(sessionToolsInput({ harness: "pi", id: "a" }, "/p").ownChrome).toBe(true);
    expect(sessionToolsInput({ harness: "codex", id: "a" }, "/p")).not.toHaveProperty("ownChrome");
  });

  it("starts Claude Code with --chrome, never the app's own helper calls, and restarts on a change", () => {
    const base = { settings: {} } as Parameters<typeof buildClaudeSpawnArgs>[0];
    expect(buildClaudeSpawnArgs({ ...base, chrome: true })).toContain("--chrome");
    expect(buildClaudeSpawnArgs(base)).not.toContain("--chrome");
    expect(buildClaudeSpawnArgs({ ...base, chrome: true, isolated: true })).not.toContain("--chrome");
    const key = { model: "m", runtimeMode: "supervised" as const };
    expect(claudeSettingsKey({ ...key, chrome: true })).not.toBe(claudeSettingsKey(key));
  });

  it("stays with a task and out of what the model is given", () => {
    const settings = withTaskOwnChrome({ effort: "high" }, true);
    expect(taskOwnChrome(settings)).toBe(true);
    expect(modelSettingsOnly(settings)).toEqual({ effort: "high" });
    expect(withTaskOwnChrome(settings, false)).toEqual({ effort: "high" });
    expect(taskOwnChrome({ effort: "high" })).toBe(false);
    expect(modelSettingsOnly(undefined)).toEqual({});
  });

  it("reads nothing but chat names from storage", () => {
    expect(sanitizeChats({ a: 1 })).toEqual([]);
    expect(sanitizeChats(["a", "a", 1, "", "x".repeat(201)])).toEqual(["a"]);
  });
});
