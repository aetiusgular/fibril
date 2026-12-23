import { createContext, useContext } from "react";
import { connectionWords } from "../../../shared/lib/connectionWords";
import { ShellIcon } from "./ShellIcon";
import { useShell } from "./ShellContext";

/** Sends the last message again, where that can be done. */
export const RetryTurn = createContext<(() => void) | null>(null);

/** Why a reply stopped, and the ways on from there. */
export function FailureNote({ text, embedded }: { text: string; embedded?: boolean }) {
  const retry = useContext(RetryTurn);
  const shell = useShell();
  if (!shell) {
    return (
      <div className={`${embedded ? "" : "px-4"} py-2 text-content/50`}>
        <pre className="min-w-0 whitespace-pre-wrap break-words">{text}</pre>
      </div>
    );
  }
  const words = connectionWords(text);
  const said = text.trim() || "The agent stopped without saying why.";
  const button = "h-7 shrink-0 cursor-default rounded-md px-2.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-cs-local";
  return (
    <div className={embedded ? "py-1.5" : "px-4 py-1.5"}>
      <div role="alert" data-failure className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 rounded-[10px] border border-cs-bad/45 bg-[color-mix(in_srgb,var(--color-cs-bad)_7%,var(--cs-under,var(--color-cs-canvas)))] px-3.5 py-2.5 font-sans text-[13px] leading-5 text-cs-text">
        <ShellIcon name="alert" size={15} className="mt-0.5 shrink-0 text-cs-bad" />
        <div className="cs-selectable cs-scroll max-h-40 min-w-0 flex-1 basis-56 overflow-y-auto whitespace-pre-wrap break-words">
          {words ? <p>{words}</p> : null}
          <p className={words ? "text-cs-muted" : undefined}>{said}</p>
        </div>
        <span className="ml-auto flex gap-1.5">
          <button type="button" onClick={() => window.dispatchEvent(new Event("open_model_picker"))} className={`${button} text-cs-muted hover:bg-cs-selected hover:text-cs-text`}>Switch model</button>
          {retry ? <button type="button" onClick={retry} className={`${button} bg-cs-selected hover:bg-cs-line`}>Try again</button> : null}
        </span>
      </div>
    </div>
  );
}
