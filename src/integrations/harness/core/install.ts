import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { HarnessId } from "../../../features/sessions/model/session";
import { IS_WIN } from "../../../platform/tauri/platform";
import { harnessSignedIn } from "./auth";
import { probeHarnessAvailability } from "./availability";
import { refreshHarnessCatalogs } from "./registry";
import { noteSignedIn } from "./signInState";

/**
 * The commands the app can run by itself, as each program's own page gives
 * them. Shown to the person; what runs is decided in `harness_install.rs`.
 */
const UNIX: Partial<Record<HarnessId, string>> = {
  claude: "curl -fsSL https://claude.ai/install.sh | bash",
  codex: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
  pi: "curl -fsSL https://pi.dev/install.sh | sh",
  opencode: "curl -fsSL https://opencode.ai/v2/install | bash",
  grok: "curl -fsSL https://x.ai/cli/install.sh | bash",
  omp: "curl -fsSL https://omp.sh/install | sh",
  fx: "curl -fsSL https://fx.sh/setup.sh | bash",
  devin: "curl -fsSL https://cli.devin.ai/install.sh | bash",
};
const WINDOWS: Partial<Record<HarnessId, string>> = {
  claude: "irm https://claude.ai/install.ps1 | iex",
  codex: "irm https://chatgpt.com/codex/install.ps1 | iex",
  pi: "irm https://pi.dev/install.ps1 | iex",
  devin: "irm https://static.devin.ai/cli/setup.ps1 | iex",
};

/** The official install command, or null when the app cannot install it. */
export function harnessInstallCommand(harness: HarnessId): string | null {
  return (IS_WIN ? WINDOWS : UNIX)[harness] ?? null;
}

export type InstallState =
  | { step: "installing"; line: string }
  | { step: "failed"; reason: string };

/** Kept here, not in a view: an install goes on when its card is closed. */
let states: Partial<Record<HarnessId, InstallState>> = {};
const listeners = new Set<() => void>();
const stopped = new Set<HarnessId>();

function set(harness: HarnessId, next: InstallState | undefined): void {
  states = { ...states, [harness]: next };
  for (const listener of listeners) listener();
}

export const getInstalls = () => states;

export function subscribeInstalls(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Asks a program whether it is signed in and remembers the answer. */
export async function checkSignedIn(harness: HarnessId): Promise<void> {
  const signedIn = await harnessSignedIn(harness);
  if (signedIn !== undefined) noteSignedIn(harness, signedIn);
}

/** Installs a program, then finds it, asks for its sign-in and its models. */
export async function installHarness(harness: HarnessId): Promise<void> {
  if (states[harness]?.step === "installing") return;
  stopped.delete(harness);
  set(harness, { step: "installing", line: "" });
  const unlisten = await listen<{ provider: string; line: string }>(
    "harness-install",
    ({ payload }) => {
      if (payload.provider === harness && states[harness]?.step === "installing")
        set(harness, { step: "installing", line: payload.line });
    },
  ).catch(() => () => undefined);
  try {
    await invoke("harness_install", { provider: harness });
    await probeHarnessAvailability({ force: true });
    await checkSignedIn(harness);
    set(harness, undefined);
    void refreshHarnessCatalogs([harness], { force: true });
  } catch (error) {
    set(
      harness,
      stopped.has(harness)
        ? undefined
        : { step: "failed", reason: error instanceof Error ? error.message : String(error) },
    );
  } finally {
    unlisten();
  }
}

export async function cancelInstall(harness: HarnessId): Promise<void> {
  stopped.add(harness);
  await invoke("harness_install_cancel", { provider: harness }).catch(() => undefined);
}

/** Test seam. */
export function resetInstalls(): void {
  states = {};
  stopped.clear();
}
