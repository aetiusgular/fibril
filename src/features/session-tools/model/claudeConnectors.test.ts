import { beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => vi.fn(async () => []));
const state = vi.hoisted(() => ({ connectors: [] as unknown[] }));

vi.mock("../../../integrations/harness/providers/claude/claudeMcpStatus", () => ({
  probeClaudeMcpServers: probe,
}));
vi.mock("../../gateway-connectors/model/installed", () => ({
  installedState: () => state,
}));

import {
  loadClaudeConnectors,
  loadClaudeConnectorsAtStart,
} from "./claudeConnectors";

beforeEach(() => {
  probe.mockClear();
  state.connectors = [];
});

// The first two run before the account's list is known; after that it is fresh.
describe("Claude Code's connectors", () => {
  it("are left alone when the app opens", async () => {
    await loadClaudeConnectorsAtStart();
    expect(probe).not.toHaveBeenCalled();
  });

  it("are asked for at once where a connector was added here", async () => {
    state.connectors = [{ sessionName: "github" }];
    await loadClaudeConnectorsAtStart();
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("are asked for when the switches open, and not again right after", async () => {
    await loadClaudeConnectors({ providerAccountId: "work" });
    await loadClaudeConnectors({ providerAccountId: "work" });
    expect(probe).toHaveBeenCalledTimes(1);
  });
});
