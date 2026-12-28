import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { harnessLoginProgress, submitHarnessLoginCode, subscribeHarnessLogin, supportsHarnessLogin } from "../../../integrations/harness/core/auth";
import { getHarnessAvailabilitySnapshot, hasProbedHarnessAvailability, isHarnessAvailable, subscribeHarnessAvailability } from "../../../integrations/harness/core/availabilityState";
import { cancelInstall, checkSignedIn, getInstalls, harnessInstallCommand, installHarness, subscribeInstalls } from "../../../integrations/harness/core/install";
import { getSignedIn, subscribeSignedIn } from "../../../integrations/harness/core/signInState";
import { copyText } from "../../../platform/tauri/clipboard";
import { getModelSnapshot, modelsFor, preferredModelId, subscribeModels } from "../../sessions/model/models";
import { HARNESSES, HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { isYours, modelPlace } from "../model/modelPlace";
import { ConnectProvider, hasProviderSignIn } from "./ConnectProvider";
import { useShell } from "./ShellContext";
import { useSignIn } from "./useSignIn";

const BUTTON = "h-7 shrink-0 cursor-default rounded-md px-2.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-cs-local";
const MAIN = `${BUTTON} bg-cs-selected text-cs-text hover:bg-cs-line`;
const QUIET = `${BUTTON} text-cs-muted hover:bg-cs-selected hover:text-cs-text`;

/** What a program on this computer still needs before a chat can use it. */
export function useHarnessNeeds(harness: HarnessId): "install" | "sign-in" | null {
  useSyncExternalStore(subscribeHarnessAvailability, getHarnessAvailabilitySnapshot, getHarnessAvailabilitySnapshot);
  useSyncExternalStore(subscribeModels, getModelSnapshot, getModelSnapshot);
  const signedIn = useSyncExternalStore(subscribeSignedIn, getSignedIn, getSignedIn)[harness];
  const available = isHarnessAvailable(harness);
  useEffect(() => {
    if (!available) return;
    void checkSignedIn(harness);
    // Signed in from somewhere else, while this window was in the background.
    const look = () => { if (getSignedIn()[harness] === false) void checkSignedIn(harness); };
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [harness, available]);
  if (harness === "acp") return null;
  if (!available) return hasProbedHarnessAvailability() ? "install" : null;
  if (signedIn !== false) return null;
  // Codex needs no account for models of your own.
  return harness === "codex" && modelsFor(harness).some((model) => isYours(modelPlace(model))) ? null : "sign-in";
}

/** What a computer without any agent is offered beside the one that is chosen. */
const FIRST: readonly HarnessId[] = ["claude", "codex", "pi", "opencode"];

/** Installs a program and signs in to it from where it is missing, without a terminal. */
export function HarnessSetup({ harness, className = "", onPick, onConnect }: {
  harness: HarnessId; className?: string;
  /** Takes another agent for the chat, offered while none is installed. */
  onPick?: (harness: HarnessId, model: string) => void;
  /** Opens the sign-in to a provider somewhere that outlives this card, such as a menu's. */
  onConnect?: (harness: HarnessId) => void;
}) {
  const needs = useHarnessNeeds(harness);
  const signIn = useSignIn(harness);
  const install = useSyncExternalStore(subscribeInstalls, getInstalls, getInstalls)[harness];
  const [connecting, setConnecting] = useState(false);
  const shell = useShell();
  const name = HARNESS_TITLE[harness];
  if (connecting) return <ConnectProvider harness={harness} onClose={() => setConnecting(false)} />;
  if (!needs && !install && signIn.step !== "browser") return null;
  const box = (lines: ReactNode, ways: ReactNode, more?: ReactNode) => (
    <div role="status" data-harness-setup={harness} className={`rounded-[10px] border border-cs-line px-3.5 py-2 font-sans text-[13px] leading-5 text-cs-text ${className}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-40">{lines}</div>
        <span className="ml-auto flex flex-wrap justify-end gap-1.5">{ways}</span>
      </div>
      {more}
    </div>
  );
  if (install?.step === "installing") {
    return box(
      <><p>Installing {name}…</p>{install.line ? <p className="truncate text-cs-muted" title={install.line}>{install.line}</p> : null}</>,
      <button type="button" className={QUIET} onClick={() => void cancelInstall(harness)}>Cancel</button>,
    );
  }
  if (needs === "install") {
    const command = harnessInstallCommand(harness);
    return box(
      <>
        <p>{name} isn't installed on this computer.</p>
        {install?.step === "failed" ? <p role="alert" className="cs-selectable break-words text-cs-wait">{install.reason}</p> : null}
        {command ? <p className="truncate text-cs-muted" title={command}>Runs its own installer: <span className="font-mono text-xs">{command}</span></p> : null}
      </>,
      command
        ? <button type="button" className={MAIN} onClick={() => void installHarness(harness)}>{install?.step === "failed" ? "Try again" : `Install ${name}`}</button>
        : <button type="button" className={MAIN} onClick={() => shell?.addHarness()}>How to install it</button>,
      onPick && !HARNESSES.some(isHarnessAvailable) ? (
        <p className="mt-1.5 flex flex-wrap items-center border-t border-cs-line pt-1.5 text-cs-muted">
          <span className="mr-1">Or start with</span>
          {FIRST.filter((id) => id !== harness).map((id) => <button key={id} type="button" className={QUIET} onClick={() => onPick(id, preferredModelId(id))}>{HARNESS_TITLE[id]}</button>)}
        </p>
      ) : null,
    );
  }
  if (signIn.step === "browser") return box(<p>Finish signing in to {name} in your browser.</p>, <button type="button" className={QUIET} onClick={signIn.cancel}>Cancel</button>, <SignInHelp harness={harness} />);
  return box(
    <><p>{name} is not signed in.</p>{signIn.trouble ? <p role="alert" className="cs-selectable break-words text-cs-wait">{signIn.trouble}</p> : null}</>,
    supportsHarnessLogin(harness)
      ? <button type="button" className={MAIN} onClick={signIn.start}>Sign in</button>
      : hasProviderSignIn(harness) ? <button type="button" className={MAIN} onClick={() => (onConnect ? onConnect(harness) : setConnecting(true))}>Sign in</button> : null,
  );
}

/** For a sign-in that waits: the page again, and a place for the code it can show. */
export function SignInHelp({ harness, accountId }: { harness: HarnessId; accountId?: string }) {
  const at = useSyncExternalStore(subscribeHarnessLogin, () => harnessLoginProgress(harness, accountId), () => undefined);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!at?.url) return null;
  const url = at.url;
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim()) return;
    void submitHarnessLoginCode(harness, code, accountId).then(() => { setSent(true); setCode(""); }, () => undefined);
  };
  return (
    <div data-sign-in-help className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1.5 border-t border-cs-line pt-2 text-cs-muted">
      <span className="mr-auto">No page?</span>
      <button type="button" className={QUIET} onClick={() => void openUrl(url).catch(() => undefined)}>Open page</button>
      <button type="button" className={QUIET} onClick={() => void copyText(url).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy link"}</button>
      {at.takesCode ? (
        <form onSubmit={send} className="flex w-full items-center gap-1.5">
          <input value={code} onChange={(event) => { setCode(event.target.value); setSent(false); }} aria-label="Code from the page" placeholder={sent ? "Checking the code…" : "If the page shows a code, paste it here"} autoComplete="off" spellCheck={false} className="h-7 min-w-0 flex-1 rounded-md border border-cs-line bg-transparent px-2.5 text-[13px] text-cs-text outline-none placeholder:text-cs-faint focus:border-cs-local" />
          <button type="submit" disabled={!code.trim()} className={`${MAIN} disabled:opacity-50`}>Use the code</button>
        </form>
      ) : null}
    </div>
  );
}
