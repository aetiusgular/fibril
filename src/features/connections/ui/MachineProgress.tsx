import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef, useState } from "react";
import type { useMachineSetup } from "../hooks/useMachineSetup";

const MAIN = "h-[30px] shrink-0 cursor-default rounded-lg bg-cs-text px-3 text-[13px] font-medium text-cs-canvas outline-none focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40";
const LINE = "h-[30px] shrink-0 cursor-default rounded-lg border border-cs-line px-3 text-[13px] outline-none hover:bg-cs-raised focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40";
const QUIET = "h-[30px] shrink-0 cursor-default rounded-lg px-3 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40";
const FIELD = "h-9 w-full rounded-lg border border-cs-line bg-cs-side px-3 text-[13px] outline-none placeholder:text-cs-faint focus:border-cs-local";
const WORDS = "cs-selectable whitespace-pre-wrap break-words rounded-lg bg-cs-side p-3 font-mono text-xs leading-[18px]";

/** The page a server's words name. Only over HTTPS, and never opened unasked. */
export const pageIn = (words: string): string | undefined => /https:\/\/[^\s"'<>]+/.exec(words)?.[0].replace(/[.,;:)\]]+$/, "");

/** What the setup is doing, and what SSH asks on the way. */
export function MachineProgress({ setup }: { setup: ReturnType<typeof useMachineSetup> }) {
  const { job, answering } = setup;
  const prompt = job?.prompt;
  const page = prompt ? undefined : (job?.page ?? undefined);
  const address = page && pageIn(page);
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setText("");
    if (prompt || address) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [prompt?.id, address]);
  const send = (answer: string) => { setText(""); void setup.answer(answer); };
  return (
    <div ref={box} className="flex flex-col gap-3 text-[13px] text-cs-text">
      <p role="status" className="flex items-center gap-2.5"><span aria-hidden className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-cs-line border-t-cs-text" />{address ? "Waiting for you to open a page. SSH on the machine says:" : (job?.message ?? "Connecting…")}</p>
      {address ? <p className={WORDS}>{page}</p> : null}
      {prompt ? (
        <>
          <p className={WORDS}>{prompt.message}</p>
          {prompt.confirm ? null : (
            <input
              key={prompt.id} autoFocus type="password" aria-label="SSH password or passphrase" autoComplete="off" disabled={answering} value={text} onChange={(event) => setText(event.target.value)} className={FIELD}
              onKeyDown={(event) => { if (event.key !== "Enter" || event.nativeEvent.isComposing) return; event.preventDefault(); send(text); }}
            />
          )}
        </>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={setup.cancel} className={QUIET}>Stop</button>
        {prompt?.confirm ? <button type="button" disabled={answering} onClick={() => send("no")} className={LINE}>Do not trust it</button> : null}
        {prompt ? <button type="button" disabled={answering} onClick={() => send(prompt.confirm ? "yes" : text)} className={MAIN}>{prompt.confirm ? "Trust it and go on" : "Go on"}</button> : null}
        {address ? <button type="button" title={address} onClick={() => void openUrl(address).catch((reason) => setup.setError(String(reason)))} className={MAIN}>Open the page</button> : null}
      </div>
    </div>
  );
}
