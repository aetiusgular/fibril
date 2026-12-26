import { expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

import { readSession, sanitizeSessionForPersist } from "../../sessions/data/sessionStore";
import { pendingComposerSwitch } from "../../sessions/model/handoff";
import { newSession, type PendingHarnessSwitch } from "../../sessions/model/session";

const back = async (pendingSwitch: unknown) => {
  const session = { ...newSession("codex", "/repo", "codex:gpt"), blocks: [{ id: "u", role: "user" as const, text: "Hi" }], pendingSwitch: pendingSwitch as PendingHarnessSwitch };
  const saved = JSON.parse(JSON.stringify(sanitizeSessionForPersist(session)));
  invoke.mockResolvedValue(saved);
  return (await readSession(session.id))!;
};

// Seen on 25 December: Codex was picked, the app restarted, and Codex would have answered without a word about the chat.
it("remembers a switch that was picked but not sent when the app starts again", async () => {
  const picked = { from: "claude", fromModel: "claude:haiku", fromSettings: { effort: "high" }, fromProviderSessionId: "cc-1", recapOnly: true };
  const session = await back(picked);
  expect(session.pendingSwitch).toEqual(picked);
  expect(pendingComposerSwitch(session)).toEqual(picked);
});

it("does not take a broken one", async () => {
  for (const bad of [{ from: "nobody", fromModel: "x" }, { from: "claude" }, "x", 5]) expect((await back(bad)).pendingSwitch).toBeUndefined();
});
