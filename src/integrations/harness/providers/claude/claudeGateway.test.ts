import { describe, expect, it } from "vitest";
import {
  buildClaudeSpawnArgs,
  claudeMcpServers,
  claudeSettingsKey,
} from "./claudeProtocol";

const notion = {
  name: "notion-remote",
  command: "/usr/local/bin/docker",
  args: ["mcp", "gateway", "run", "--profile", "fibril_notion_remote"],
};
const hf = {
  name: "hugging-face",
  command: "/usr/local/bin/docker",
  args: ["mcp", "gateway", "run", "--profile", "fibril_hugging_face"],
};

describe("Docker gateway connectors for Claude Code", () => {
  it("builds one stdio server per connector", () => {
    expect({ mcpServers: claudeMcpServers([notion, hf]) }).toEqual({
      mcpServers: {
        "notion-remote": {
          type: "stdio",
          command: "/usr/local/bin/docker",
          args: [
            "mcp",
            "gateway",
            "run",
            "--profile",
            "fibril_notion_remote",
          ],
        },
        "hugging-face": {
          type: "stdio",
          command: "/usr/local/bin/docker",
          args: ["mcp", "gateway", "run", "--profile", "fibril_hugging_face"],
        },
      },
    });
    expect(claudeMcpServers([])).toBeNull();
    expect(
      claudeMcpServers([{ ...notion, name: "claude.ai Notion" }]),
    ).toBeNull();
  });

  it("does not start with them, because --mcp-config waits for every server the person has", () => {
    const args = buildClaudeSpawnArgs({ sessionId: "s1", gatewayConnectors: [notion] });
    expect(args).not.toContain("--mcp-config");
    expect(args).not.toContain("--strict-mcp-config");
    expect(args.join(" ")).not.toContain("notion-remote");
  });

  it("marks a start that gets the computer-use server, for the Rust side", () => {
    const env = (name: string) => {
      const args = buildClaudeSpawnArgs({ sessionId: "s1", gatewayConnectors: [{ ...notion, name }] });
      return JSON.parse(args[args.indexOf("--settings") + 1]).env.FIBRIL_COMPUTER_USE;
    };
    expect(env("fibril_computer_use")).toBe("1");
    expect(env("notion-remote")).toBeUndefined();
  });

  it("leaves them out of isolated helper calls and plain sessions", () => {
    const isolated = buildClaudeSpawnArgs({
      isolated: true,
      gatewayConnectors: [notion],
    });
    expect(isolated.join(" ")).not.toContain("notion-remote");
    expect(buildClaudeSpawnArgs({ sessionId: "s1" })).not.toContain(
      "--mcp-config",
    );
  });

  it("restarts the process when the set changes, not when it is reordered", () => {
    const key = (gatewayConnectors?: (typeof notion)[]) =>
      claudeSettingsKey({
        model: "claude-sonnet-4-6",
        runtimeMode: "supervised",
        gatewayConnectors,
      });
    expect(key([notion, hf])).toBe(key([hf, notion]));
    expect(key([notion])).not.toBe(key([notion, hf]));
    expect(key([])).toBe(key(undefined));
    expect(key([notion])).not.toBe(key(undefined));
  });
});
