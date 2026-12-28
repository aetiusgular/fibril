// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HarnessId } from "../../sessions/model/session";

const auth = vi.hoisted(() => ({ signedIn: vi.fn(), start: vi.fn(), cancel: vi.fn(async () => undefined) }));
vi.mock("../../../integrations/harness/core/auth", async (original) => ({
  ...(await original<typeof import("../../../integrations/harness/core/auth")>()),
  harnessSignedIn: auth.signedIn,
  loginHarness: auth.start,
  cancelHarnessLogin: auth.cancel,
}));
vi.mock("../../../integrations/harness/core/availability", () => ({ probeHarnessAvailability: async () => undefined }));
vi.mock("../../../integrations/harness/core/availabilityState", async (original) => ({
  ...(await original<typeof import("../../../integrations/harness/core/availabilityState")>()),
  isHarnessAvailable: (id: HarnessId) => ["claude", "codex"].includes(id),
}));
vi.mock("../../../integrations/harness/core/child", async (original) => ({
  ...(await original<typeof import("../../../integrations/harness/core/child")>()),
  inspectHarnessBinary: async () => ({ path: "/bin/x", version: "1.2.3" }),
}));
vi.mock("../../providers/model/rateLimitsFetch", () => ({
  fetchClaudeRateLimits: vi.fn(async () => ({ provider: "claude", status: "ok" })),
  fetchCodexRateLimits: vi.fn(async () => ({ provider: "codex", status: "ok" })),
  fetchDevinRateLimits: vi.fn(),
  fetchOpencodeGoRateLimits: vi.fn(),
}));
const { resetSignedIn } = await import("../../../integrations/harness/core/signInState");
const { HarnessSettings } = await import("./SettingsHarnesses");
const { clearCachedRateLimits, setCachedRateLimits } = await import("../../providers/model/rateLimitsCache");
const { unavailableRateLimits } = await import("../../providers/model/rateLimits");

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  resetSignedIn();
  auth.signedIn.mockReset();
  auth.start.mockReset();
  clearCachedRateLimits();
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
const show = () => act(async () => root.render(createElement(HarnessSettings)));
const row = (id: HarnessId) => container.querySelector<HTMLElement>(`[data-harness-row="${id}"]`)!;
const button = (id: HarnessId, name: string) => [...row(id).querySelectorAll("button")].find((one) => one.textContent === name);

it("says which program is not signed in, and signs in from its row", async () => {
  let there = false;
  auth.signedIn.mockImplementation(async (id: HarnessId) => (id === "claude" ? there : true));
  let finish!: () => void;
  auth.start.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  await show();
  expect(row("claude").textContent).toContain("Not signed in");
  expect(row("codex").textContent).toContain("Your ChatGPT account");
  expect(button("codex", "Sign in")).toBeUndefined();
  await act(async () => button("claude", "Sign in")!.click());
  expect(auth.start).toHaveBeenCalledWith("claude", undefined);
  expect(row("claude").textContent).toContain("Finish in your browser");
  expect(button("claude", "Cancel")).toBeDefined();
  there = true;
  await act(async () => finish());
  expect(row("claude").textContent).toContain("Your Claude account");
  expect(button("claude", "Set up")).toBeDefined();
});

it("says why a sign-in failed", async () => {
  auth.signedIn.mockResolvedValue(false);
  auth.start.mockRejectedValue(new Error("Port 1455 is already in use"));
  await show();
  await act(async () => button("codex", "Sign in")!.click());
  expect(row("codex").textContent).toContain("Port 1455 is already in use");
  expect(button("codex", "Sign in")).toBeDefined();
});

it("goes by what is known of the plan when a program does not say", async () => {
  auth.signedIn.mockResolvedValue(undefined);
  await show();
  expect(row("claude").textContent).toContain("Your Claude account");
  await act(async () => setCachedRateLimits("claude", "default", unavailableRateLimits("claude", "Claude not signed in")));
  expect(row("claude").textContent).toContain("Not signed in");
});
