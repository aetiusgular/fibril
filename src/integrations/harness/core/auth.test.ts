import { beforeEach, describe, expect, it, vi } from "vitest";

const child = vi.hoisted(() => ({
  killChild: vi.fn(async () => undefined),
  spawnChild: vi.fn(async () => undefined),
  unwatchChild: vi.fn(),
  watchChild: vi.fn(),
  resolveClaudeBinary: vi.fn(async () => ({ path: "/bin/claude" })),
  resolveCodexBinary: vi.fn(async () => ({ path: "/bin/codex" })),
  resolveCursorBinary: vi.fn(async () => ({ path: "/bin/agent" })),
  resolveGrokBinary: vi.fn(async () => ({ path: "/bin/grok" })),
  resolveFxBinary: vi.fn(async () => ({ path: "/bin/fx" })),
  execChild: vi.fn(async (): Promise<string> => ""),
}));

vi.mock("./child", () => child);
vi.mock("../../../platform/tauri/fs", () => ({ homeDir: vi.fn(async () => "/home/alice") }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ label: "test-window" }),
}));

import {
  cancelHarnessLogin,
  harnessLoginArgs,
  harnessSignedIn,
  isHarnessAuthError,
  latestTurnNeedsHarnessLogin,
  loginHarness,
  resetHarnessLoginState,
  supportsHarnessLogin,
} from "./auth";

beforeEach(() => {
  resetHarnessLoginState();
  vi.clearAllMocks();
});

describe("harness login", () => {
  it("advertises only deterministic account login commands", () => {
    expect(harnessLoginArgs("claude")).toEqual(["auth", "login"]);
    expect(harnessLoginArgs("codex")).toEqual(["login"]);
    expect(harnessLoginArgs("cursor")).toEqual(["login"]);
    expect(harnessLoginArgs("grok")).toEqual(["login", "--oauth"]);
    expect(harnessLoginArgs("fx")).toEqual(["login", "vercel"]);
    expect(supportsHarnessLogin("opencode")).toBe(false);
    expect(supportsHarnessLogin("pi")).toBe(false);
    expect(supportsHarnessLogin("omp")).toBe(false);
  });

  it("recognizes provider authentication failures without matching unrelated errors", () => {
    expect(
      isHarnessAuthError(
        "Authentication required\n\nGrok Build is not signed in. Run `grok login` in a terminal.",
      ),
    ).toBe(true);
    expect(isHarnessAuthError("Claude sign-in expired")).toBe(true);
    expect(isHarnessAuthError("Provider request timed out")).toBe(false);
  });

  it("knows a missing or ended sign-in by what Claude Code and Codex print for it", () => {
    for (const text of [
      "Not logged in · Please run /login",
      "Login expired · Please run /login",
      "Invalid API key · Please run /login",
      "OAuth token revoked · Please run /login",
      "Please run /login · API Error: 401 OAuth token has expired",
      "Failed to authenticate: OAuth session expired and could not be refreshed",
      "Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.",
      "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses, cf-ray: 1, request id: 2",
      "unexpected status 401 Unauthorized: Your authentication token has been invalidated., url: https://chatgpt.com/backend-api/codex/responses, cf-ray: 1",
    ]) {
      expect(isHarnessAuthError(text), text).toBe(true);
    }
  });

  it("leaves a refused key of another model server alone: no sign-in would help", () => {
    for (const text of [
      "unexpected status 401 Unauthorized: Missing API key, url: http://127.0.0.1:8081/v1/responses",
      "Invalid API key · Fix external API key",
      "unexpected status 429 Too Many Requests, url: https://api.openai.com/v1/responses",
    ]) {
      expect(isHarnessAuthError(text), text).toBe(false);
    }
  });

  it("only carries an authentication failure through its current turn", () => {
    const error = {
      role: "system" as const,
      notice: "error" as const,
      text: "Grok Build is not signed in.",
    };
    expect(latestTurnNeedsHarnessLogin([error])).toBe(true);
    expect(
      latestTurnNeedsHarnessLogin([
        error,
        { role: "user", text: "Retry this", notice: undefined },
      ]),
    ).toBe(false);
  });

  it("launches Claude's official login command and waits for success", async () => {
    const login = loginHarness("claude");
    await vi.waitFor(() => expect(child.watchChild).toHaveBeenCalledOnce());
    expect(child.spawnChild).toHaveBeenCalledWith(
      "fibril-provider-login-test-window-claude",
      "/bin/claude",
      ["auth", "login"],
      "/home/alice",
      undefined,
      "claude",
    );

    const onExit = child.watchChild.mock.calls[0]?.[2] as
      ((code: number | null) => void) | undefined;
    onExit?.(0);
    await expect(login).resolves.toBeUndefined();
  });

  it("isolates a named Codex account during sign-in", async () => {
    const login = loginHarness("codex", "account-work");
    await vi.waitFor(() => expect(child.watchChild).toHaveBeenCalledOnce());
    expect(child.spawnChild).toHaveBeenCalledWith(
      "fibril-provider-login-test-window-codex-account-work",
      "/bin/codex",
      ["login"],
      "/home/alice",
      { provider: "codex", id: "account-work" },
      "codex",
    );

    const onExit = child.watchChild.mock.calls[0]?.[2] as
      | ((code: number | null) => void)
      | undefined;
    onExit?.(0);
    await expect(login).resolves.toBeUndefined();
  });

  it("deduplicates repeated login clicks", async () => {
    const first = loginHarness("codex");
    const second = loginHarness("codex");
    expect(second).toBe(first);
    await vi.waitFor(() => expect(child.watchChild).toHaveBeenCalledOnce());

    const onExit = child.watchChild.mock.calls[0]?.[2] as
      ((code: number | null) => void) | undefined;
    onExit?.(0);
    await first;
    expect(child.spawnChild).toHaveBeenCalledOnce();
  });

  it("gives up on a sign-in that still waits for the browser, and can start another", async () => {
    await cancelHarnessLogin("codex");
    expect(child.killChild).not.toHaveBeenCalled();
    const login = loginHarness("codex");
    const outcome = expect(login).rejects.toThrow("given up");
    await vi.waitFor(() => expect(child.spawnChild).toHaveBeenCalledOnce());
    child.killChild.mockClear();
    // A program that is killed here is not heard from again: nothing tells of
    // its end, so the wait has to end by itself.
    await cancelHarnessLogin("codex");
    expect(child.killChild).toHaveBeenCalledWith("fibril-provider-login-test-window-codex");
    await outcome;
    void loginHarness("codex").catch(() => undefined);
    await vi.waitFor(() => expect(child.spawnChild).toHaveBeenCalledTimes(2));
  });

  it("asks Claude Code and Codex themselves whether they are signed in", async () => {
    child.execChild.mockResolvedValueOnce('{ "loggedIn": false, "authMethod": "none" }');
    await expect(harnessSignedIn("claude")).resolves.toBe(false);
    expect(child.execChild).toHaveBeenLastCalledWith("/bin/claude", ["auth", "status"], undefined, "claude");
    child.execChild.mockResolvedValueOnce('{ "loggedIn": true, "authMethod": "claude.ai" }');
    await expect(harnessSignedIn("claude")).resolves.toBe(true);
    await expect(harnessSignedIn("codex")).resolves.toBe(true);
    expect(child.execChild).toHaveBeenLastCalledWith("/bin/codex", ["login", "status"], undefined, "codex");
    child.execChild.mockRejectedValueOnce("Not logged in");
    await expect(harnessSignedIn("codex")).resolves.toBe(false);
  });

  it("does not guess when a program does not say whether it is signed in", async () => {
    child.execChild.mockRejectedValueOnce(new Error("timed out"));
    await expect(harnessSignedIn("codex")).resolves.toBeUndefined();
    child.execChild.mockResolvedValueOnce("unknown command: auth");
    await expect(harnessSignedIn("claude")).resolves.toBeUndefined();
    child.execChild.mockClear();
    await expect(harnessSignedIn("pi")).resolves.toBeUndefined();
    expect(child.execChild).not.toHaveBeenCalled();
  });

  it("does not invent one login flow for multi-provider harnesses", async () => {
    await expect(loginHarness("opencode")).rejects.toThrow(
      "does not offer a single browser sign-in flow",
    );
    expect(child.spawnChild).not.toHaveBeenCalled();
  });
});
