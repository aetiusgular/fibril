import { useEffect, useMemo, useState } from "react";
import { homeDir } from "../../../platform/tauri/fs";
import { killPty, type PtyCommand } from "../../../platform/tauri/pty";
import * as child from "../../../integrations/harness/core/child";
import { checkSignedIn } from "../../../integrations/harness/core/install";
import { refreshHarnessCatalogs } from "../../../integrations/harness/core/registry";
import { Modal } from "../../../shared/ui/Modal";
import { HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { TerminalView } from "../../terminal/ui/TerminalView";

/** Pi signs in to one provider at a time; these are from its docs, subscriptions.md and providers.md. */
const PI: [id: string, name: string, how: string, key?: boolean][] = [
  ["openai-codex", "ChatGPT", "With your plan"],
  ["github-copilot", "GitHub Copilot", "With your plan"],
  ["google-ai-ultra", "Google AI Ultra", "With your plan"],
  ["xai", "SuperGrok or X Premium", "With your plan"],
  ["kimi-coding", "Kimi Code", "With your plan"],
  ["openrouter", "OpenRouter", "With your account"],
  ["anthropic", "Anthropic", "API key", true],
  ["openai", "OpenAI", "API key", true],
];

/** The programs whose sign-in asks questions, so it needs a place to answer. */
export const hasProviderSignIn = (harness: HarnessId) => harness === "pi" || harness === "opencode";

const RESOLVE: Partial<Record<HarnessId, () => Promise<{ path: string }>>> = { pi: () => child.resolvePiBinary(), opencode: () => child.resolveOpenCodeBinary() };

/** A program's own sign-in to a model provider, in a window of the app. */
export function ConnectProvider({ harness, onClose }: { harness: HarnessId; onClose: () => void }) {
  const [args, setArgs] = useState<string[] | null>(harness === "opencode" ? ["auth", "login"] : null);
  const [ended, setEnded] = useState<number | null | undefined>(undefined);
  const name = HARNESS_TITLE[harness];
  const close = () => {
    // It can have been signed in and not have said so.
    void refreshHarnessCatalogs([harness], { force: true });
    void checkSignedIn(harness);
    onClose();
  };
  return (
    <Modal title={`Sign in to a provider for ${name}`} description={args ? "This is the program's own sign-in. Answer it here." : "Pick what you have. You can add more later."} onClose={close}>
      {args ? (
        <div className="p-4 pt-2">
          <Program key={args.join(" ")} harness={harness} args={args} onEnd={(code) => { setEnded(code); void refreshHarnessCatalogs([harness], { force: true }); void checkSignedIn(harness); }} />
          <div className="flex items-center justify-end gap-2 pt-3 text-[13px]">
            {ended !== undefined ? <span role="status" className="mr-auto text-cs-muted">{ended === 0 ? "Done." : "It ended without a sign-in."}</span> : null}
            {harness === "pi" ? <button type="button" className="h-7 rounded-md px-2.5 text-cs-muted hover:bg-cs-selected hover:text-cs-text" onClick={() => { setArgs(null); setEnded(undefined); }}>Another provider</button> : null}
            <button type="button" className="h-7 rounded-md bg-cs-selected px-2.5 font-medium" onClick={close}>{ended === 0 ? "Done" : "Close"}</button>
          </div>
        </div>
      ) : (
        <ul aria-label="Providers" className="px-2 pb-3 pt-1">
          {PI.map(([id, title, how, key]) => (
            <li key={`${id}-${how}`}>
              <button type="button" onClick={() => setArgs(["auth", "login", id, ...(key ? ["--api-key"] : [])])} className="flex h-10 w-full cursor-default items-center gap-3 rounded-lg px-2.5 text-left text-[13px] outline-none hover:bg-cs-selected/55 focus-visible:ring-1 focus-visible:ring-cs-local">
                <span className="flex-1 font-medium">{title}</span><span className="text-cs-muted">{how}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function Program({ harness, args, onEnd }: { harness: HarnessId; args: string[]; onEnd: (code: number | null) => void }) {
  const id = useMemo(() => `fibril-connect-${crypto.randomUUID()}`, []);
  const [ready, setReady] = useState<{ cwd: string; command: PtyCommand } | null>(null);
  const [trouble, setTrouble] = useState("");
  useEffect(() => {
    let on = true;
    Promise.all([RESOLVE[harness]!(), homeDir()]).then(
      ([{ path }, cwd]) => { if (on) setReady({ cwd, command: { program: path, args } }); },
      (error: unknown) => { if (on) setTrouble(error instanceof Error ? error.message : String(error)); },
    );
    return () => { on = false; void killPty(id).catch(() => undefined); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (trouble) return <p role="alert" className="text-[13px] text-cs-wait">{trouble}</p>;
  return <div data-connect-program className="h-[300px] overflow-hidden rounded-lg border border-cs-line p-2">{ready ? <TerminalView id={id} cwd={ready.cwd} active command={ready.command} onEnd={onEnd} /> : null}</div>;
}
