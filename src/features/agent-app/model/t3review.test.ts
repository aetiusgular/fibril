// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { newSession } from "../../sessions/model/session";
import { setHarnessModels } from "../../sessions/model/models";
import { handleAgentApp, type AgentAppHost } from "./agentApp";

vi.mock("../../../integrations/harness/core/availability", () => ({ isHarnessAvailable: (id: string) => id === "codex" }));

it("hands work to no session that may do more than the chat it came from", async () => {
  setHarnessModels("codex", [{ id: "codex:test", harness: "codex", name: "Test model" }]);
  const source = { ...newSession("codex", "/tmp/project", "codex:test"), id: "lead", runtimeMode: "auto" as const };
  const start = vi.fn(async () => {});
  await handleAgentApp(source, "one", "sessions.start", { prompt: "Build it", report: true, runtimeMode: "full-access" }, { start } as unknown as AgentAppHost).catch(() => undefined);
  expect(start).not.toHaveBeenCalledWith(expect.objectContaining({ runtimeMode: "full-access" }), expect.anything());
});
