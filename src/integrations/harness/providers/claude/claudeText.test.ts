import { beforeEach, expect, it, vi } from "vitest";

let onLine: ((line: string) => void) | undefined;
const writeChild = vi.fn(async () => undefined);
vi.mock("../../core/child", () => ({
  resolveClaudeBinary: async () => ({ path: "/fake/claude" }),
  spawnChild: async () => {
    queueMicrotask(() => emit({ type: "system", subtype: "init" }));
  },
  killChild: async () => undefined,
  unwatchChild: () => undefined,
  watchChild: (_id: string, line: (text: string) => void) => {
    onLine = line;
  },
  writeChild,
}));

const { runClaudeTextPrompt } = await import("./claudeText");
const { generateClaudeSessionTitle } = await import("./claudeTitle");

const emit = (rec: Record<string, unknown>) => onLine?.(JSON.stringify(rec));
const answer = (text: string, failed?: { error?: string }) => {
  emit({ type: "assistant", ...failed, message: { content: [{ type: "text", text }] } });
  emit({ type: "result", subtype: "success", is_error: !!failed, result: text });
};
const asked = () => vi.waitFor(() => expect(writeChild).toHaveBeenCalledOnce());

beforeEach(() => writeChild.mockClear());

it("gives back what Claude answered", async () => {
  const run = runClaudeTextPrompt({ cwd: "/repo", prompt: "Name this chat" });
  await asked();
  answer("Fix the login page");
  await expect(run).resolves.toBe("Fix the login page");
});

it.each([
  ["a missing sign-in", "Not logged in · Please run /login", { error: "authentication_failed" }],
  ["a reached limit", "You've hit your limit · resets 3am", { error: "rate_limit" }],
  // Before Claude Code marked the message itself, only the result told.
  ["a failed request of an older Claude Code", "API Error: 529 Overloaded", {}],
])("does not take %s for an answer", async (_name, text, failed) => {
  const run = runClaudeTextPrompt({ cwd: "/repo", prompt: "Write a commit message" });
  const outcome = expect(run).rejects.toThrow(text);
  await asked();
  answer(text, failed);
  await outcome;
});

it("leaves a chat's title alone when Claude Code is not signed in", async () => {
  const title = generateClaudeSessionTitle({ sessionId: "s1", cwd: "/repo", message: "Say hi" });
  await asked();
  answer("Not logged in · Please run /login", { error: "authentication_failed" });
  await expect(title).resolves.toBeNull();
});
