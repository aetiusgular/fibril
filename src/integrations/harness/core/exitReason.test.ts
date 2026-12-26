import { describe, expect, it } from "vitest";
import { exitReason } from "./exitReason";

describe("why Pi stopped", () => {
  it("says the last thing Pi printed, without its colors", () => {
    expect(exitReason("Pi", ["warning: slow disk", "\u001b[31mModel rig/nano was not found\u001b[39m", "  "])).toBe("Pi exited: Model rig/nano was not found");
  });
  it("picks the error over the advice printed after it", () => {
    // What Pi 1.11.0 printed on 22 Dec 2026 with no models set up.
    const printed = [
      'Error: Model "rig/nano" not found. Use --list-models to see available models.',
      "Warning: No models available. Use /login to log into a provider via OAuth or API key. See:",
      "  /lib/pi-coding-agent/docs/providers.md",
      "  /lib/pi-coding-agent/docs/models.md",
    ];
    expect(exitReason("Pi", printed)).toBe('Pi exited: Model "rig/nano" not found. Use --list-models to see available models.');
    expect(exitReason("Pi", printed.slice(1))).toContain("No models available");
  });
  it("leaves out links, titles and other controls of a terminal", () => {
    const printed = ["\u001b]0;title\u0007\u001b]8;;https://example.com\u001b\\not\u001b]8;;\u0007 today\u0000\u202e\r"];
    expect(exitReason("Codex", printed)).toBe("Codex exited: not today");
  });
  it("says only that it exited when it printed nothing", () => expect(exitReason("Pi", [])).toBe("Pi exited"));
  it("keeps a long line short", () => expect(exitReason("Pi", ["x".repeat(900)]).length).toBeLessThan(320));
});
