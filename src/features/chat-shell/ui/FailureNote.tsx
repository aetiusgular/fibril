import { createContext, useContext, useState, type ReactNode } from "react";
import { harnessAuthEnded, harnessLoginCommand, isHarnessAuthError, supportsHarnessLogin } from "../../../integrations/harness/core/authSupport";
import { connectionWords } from "../../../shared/lib/connectionWords";
import { parseRemotePath } from "../../connections/model/remoteProjects";
import { machineName } from "../../connections/model/runsOn";
import { HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { ShellIcon } from "./ShellIcon";
import { useShell } from "./ShellContext";
import { ConnectProvider, hasProviderSignIn } from "./ConnectProvider";
import { SignInHelp } from "./HarnessSetup";
import { useSignIn } from "./useSignIn";

/** Sends the last message again, where that can be done. */
export const RetryTurn = createContext<(() => void) | null>(null);

/** What the chat of a note runs on, for the ways on that need it. */
export type NoteChatValue = { harness: HarnessId; accountId?: string; cwd?: string; last: boolean };
export const NoteChat = createContext<NoteChatValue | null>(null);

/** Why a reply stopped, and the ways on from there. */
export function FailureNote({ text, embedded }: { text: string; embedded?: boolean }) {
  const retry = useContext(RetryTurn);
  const chat = useContext(NoteChat);
  const shell = useShell();
  if (!shell) {
    return (
      <div className={`${embedded ? "" : "px-4"} py-2 text-content/50`}>
        <pre className="min-w-0 whitespace-pre-wrap break-words">{text}</pre>
      </div>
    );
  }
  if (chat && supportsHarnessLogin(chat.harness) && isHarnessAuthError(text)) {
    return <SignInNote text={text} chat={chat} embedded={embedded} retry={retry} />;
  }
  if (chat?.last && hasProviderSignIn(chat.harness) && !(chat.cwd && parseRemotePath(chat.cwd)) && /\bno api key found\b|\bno models available\b|\buse \/login\b/i.test(text)) {
    return <ProviderNote harness={chat.harness} embedded={embedded} retry={retry} />;
  }
  const words = connectionWords(text);
  const said = text.trim() || "The agent stopped without saying why.";
  return (
    <Note
      embedded={embedded}
      lines={words ? [words, said] : [said]}
      ways={
        <>
          <SwitchModel />
          {retry ? <Way onClick={retry} main>Try again</Way> : null}
        </>
      }
    />
  );
}

/** Pi or OpenCode without a provider for the model: its own sign-in, in a window of the app. */
function ProviderNote({ harness, embedded, retry }: { harness: HarnessId; embedded?: boolean; retry: (() => void) | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Note tone="wait" embedded={embedded} lines={[`${HARNESS_TITLE[harness]} has no sign-in for this model.`]} ways={<><SwitchModel />{retry ? <Way onClick={retry}>Try again</Way> : null}<Way onClick={() => setOpen(true)} main>Sign in</Way></>} />
      {open ? <ConnectProvider harness={harness} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** A missing sign-in in the app's words: "run /login" names a command a chat does not have. */
function SignInNote({ text, chat, embedded, retry }: { text: string; chat: NoteChatValue; embedded?: boolean; retry: (() => void) | null }) {
  const shell = useShell();
  const signIn = useSignIn(chat.harness, chat.accountId);
  const name = HARNESS_TITLE[chat.harness];
  const there = chat.cwd ? parseRemotePath(chat.cwd) : null;
  const place = there ? ` on ${machineName(there.environmentId)}` : "";
  const typed = there ? harnessLoginCommand(chat.harness) : null;
  const refused = /\b(?:incorrect|invalid) api key\b/i.test(text) ? `The API key of ${name}${place} was refused.` : undefined;
  if (!chat.last) return <Note tone="wait" embedded={embedded} lines={[refused ?? `${name} was not signed in${place}.`]} />;
  if (signIn.step === "browser") {
    return <Note tone="wait" embedded={embedded} lines={[`Finish signing in to ${name} in your browser.`]} ways={<Way onClick={signIn.cancel}>Cancel</Way>} more={<SignInHelp harness={chat.harness} accountId={chat.accountId} />} />;
  }
  if (signIn.step === "done") {
    return <Note tone="ok" embedded={embedded} lines={[`Signed in to ${name}.`]} ways={retry ? <Way onClick={retry} main>Try again</Way> : null} />;
  }
  return (
    <Note
      tone="wait"
      embedded={embedded}
      lines={[refused ?? (harnessAuthEnded(text) ? `The sign-in of ${name}${place} has ended.` : `${name} is not signed in${place}.`), ...(signIn.trouble ? [signIn.trouble] : [])]}
      ways={
        <>
          <SwitchModel />
          {retry ? <Way onClick={retry}>Try again</Way> : null}
          {!there ? <Way onClick={signIn.start} main>Sign in</Way> : typed ? <Way onClick={() => shell?.signInThere(chat.cwd!, typed)} main>Sign in there</Way> : null}
        </>
      }
    />
  );
}

const TONES = {
  bad: { icon: "alert", ink: "text-cs-bad", box: "border-cs-bad/45 bg-[color-mix(in_srgb,var(--color-cs-bad)_7%,var(--cs-under,var(--color-cs-canvas)))]" },
  wait: { icon: "alert", ink: "text-cs-wait", box: "border-cs-wait/45 bg-[color-mix(in_srgb,var(--color-cs-wait)_7%,var(--cs-under,var(--color-cs-canvas)))]" },
  ok: { icon: "check", ink: "text-cs-ok", box: "border-cs-line" },
} as const;

function Note({ tone = "bad", lines, ways, more, embedded }: { tone?: keyof typeof TONES; lines: string[]; ways?: ReactNode; more?: ReactNode; embedded?: boolean }) {
  const look = TONES[tone];
  return (
    <div className={embedded ? "py-1.5" : "px-4 py-1.5"}>
      <div role={tone === "ok" ? "status" : "alert"} data-failure className={`flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 rounded-[10px] border px-3.5 py-1.5 font-sans text-[13px] leading-5 text-cs-text ${look.box}`}>
        <ShellIcon name={look.icon} size={15} className={`mt-1.5 shrink-0 ${look.ink}`} />
        <div className="cs-selectable cs-scroll max-h-40 min-w-0 flex-1 basis-56 overflow-y-auto whitespace-pre-wrap break-words py-1">
          {lines.map((line, at) => <p key={at} className={at ? "text-cs-muted" : undefined}>{line}</p>)}
        </div>
        {ways ? <span className="ml-auto flex min-w-0 flex-wrap justify-end gap-1.5">{ways}</span> : null}
        {more ? <div className="w-full">{more}</div> : null}
      </div>
    </div>
  );
}

function Way({ children, onClick, main }: { children: string; onClick: () => void; main?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`h-7 shrink-0 cursor-default rounded-md px-2.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${main ? "bg-cs-selected hover:bg-cs-line" : "text-cs-muted hover:bg-cs-selected hover:text-cs-text"}`}>{children}</button>
  );
}

const SwitchModel = () => <Way onClick={() => window.dispatchEvent(new Event("open_model_picker"))}>Switch model</Way>;
