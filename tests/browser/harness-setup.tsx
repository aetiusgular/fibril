import { useState } from "react";
import { createRoot } from "react-dom/client";
import { noteSignedIn } from "../../src/integrations/harness/core/signInState";
import type { HarnessId } from "../../src/features/sessions/model/session";
import "../../src/styles/index.css";

/**
 * A computer without agents. The programs are played: `window.setup` says what
 * was asked of them and moves them on. Everything of the app is real.
 */
type Args = Record<string, unknown>;
const PARAMS = new URLSearchParams(location.search);
const has = new Set((PARAMS.get("has") ?? "").split(",").filter(Boolean));
const signedIn = new Set((PARAMS.get("in") ?? "").split(",").filter(Boolean));
const calls: [string, Args | undefined][] = [];
const callbacks = new Map<number, (event: unknown) => void>();
const listeners = new Map<string, number[]>();
let next = 1;
let endInstall: ((error?: string) => void) | undefined;
let child = "";
let installing = "";

const emit = (event: string, payload: unknown) =>
  listeners.get(event)?.forEach((id) => callbacks.get(id)?.({ event, id, payload }));

const row = (value: string, displayName: string) => ({ value, resolvedModel: value, displayName, description: "" });

async function invoke(command: string, args?: Args): Promise<unknown> {
  calls.push([command, args]);
  if (command === "plugin:event|listen") {
    const { event, handler } = args as { event: string; handler: number };
    listeners.set(event, [...(listeners.get(event) ?? []), handler]);
    return handler;
  }
  if (command.startsWith("plugin:")) return null;
  const found = /^harness_resolve_(\w+)$/.exec(command)?.[1];
  if (found) {
    if (has.has(found)) return { path: `/bin/${found}` };
    throw new Error(`${found} not found`);
  }
  if (command === "harness_install") {
    installing = args!.provider as string;
    return new Promise<void>((resolve, reject) => {
      endInstall = (error) => {
        if (error) return reject(error);
        has.add(installing);
        resolve();
      };
    });
  }
  if (command === "harness_install_cancel") return endInstall?.("terminated");
  if (command === "harness_exec") {
    const line = (args!.args as string[]).join(" ");
    if (line === "auth status") return JSON.stringify({ loggedIn: signedIn.has("claude") });
    if (line === "login status") {
      if (signedIn.has("codex")) return "Logged in using ChatGPT";
      throw "Not logged in";
    }
    return "2.1.358";
  }
  if (command === "harness_spawn") {
    const id = args!.sessionId as string;
    if (id.startsWith("fibril-provider-login-")) child = id;
    return 1;
  }
  if (command === "harness_write") {
    const { sessionId, line } = args as { sessionId: string; line: string };
    if (line.includes("list_models")) {
      const models = [row("haiku", "Haiku 5.5"), ...(signedIn.has("claude") ? [row("opus", "Opus 5.6"), row("fable", "Fable 5.2")] : [])];
      emit("harness-stdout", { sessionId, lines: [JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "fibril_list_models", response: { models } } })] });
    } else if (line.includes("initialize")) {
      emit("harness-stdout", { sessionId, lines: [JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "fibril_init", response: {} } })] });
    }
    return null;
  }
  if (command === "home_dir" || command === "fs_home_dir") return "/home/ada";
  return null;
}

Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: (callback: (event: unknown) => void) => {
      callbacks.set(next, callback);
      return next++;
    },
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
  setup: {
    calls,
    says: (line: string) => emit("harness-install", { provider: installing, line }),
    installed: (error?: string) => endInstall?.(error),
    prints: (line: string) => emit("harness-stdout", { sessionId: child, lines: [line] }),
    out: (id: string) => noteSignedIn(id as HarnessId, false),
    signsIn: (id: string) => {
      signedIn.add(id);
      emit("harness-exit", { sessionId: child, code: 0, pid: 1 });
    },
  },
});

const [{ HarnessSetup }, { HarnessMenu }, { HarnessSettings }, { ShellContext }, { registerBuiltinHarnesses }, { probeHarnessAvailability }, { startHarnessBridge }] = await Promise.all([
  import("../../src/features/chat-shell/ui/HarnessSetup"),
  import("../../src/features/chat-shell/ui/HarnessMenu"),
  import("../../src/features/chat-shell/ui/SettingsHarnesses"),
  import("../../src/features/chat-shell/ui/ShellContext"),
  import("../../src/integrations/harness/core/register"),
  import("../../src/integrations/harness/core/availability"),
  import("../../src/integrations/harness/core/child"),
]);
startHarnessBridge();
registerBuiltinHarnesses();
await probeHarnessAvailability();

function Page() {
  const [chosen, setChosen] = useState<{ harness: HarnessId; model: string }>({ harness: (PARAMS.get("harness") as HarnessId) ?? "claude", model: "" });
  return (
    <ShellContext.Provider value={{ addHarness: () => undefined } as never}>
      <div className="chat-shell min-h-screen bg-cs-canvas p-6 font-sans text-cs-text" data-chat-shell>
        {PARAMS.has("settings") ? (
          <div className="mx-auto max-w-3xl"><HarnessSettings /></div>
        ) : (
          <div className="mx-auto mt-[380px] max-w-2xl">
            <HarnessSetup key={chosen.harness} harness={chosen.harness} className="mb-2" onPick={(harness, model) => setChosen({ harness, model })} />
            <div className="flex justify-end rounded-lg border border-cs-line p-3">
              <HarnessMenu harness={chosen.harness} model={chosen.model} onChange={(harness, model) => setChosen({ harness, model })} onSettings={() => undefined} onClose={() => undefined} />
            </div>
          </div>
        )}
      </div>
    </ShellContext.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);
