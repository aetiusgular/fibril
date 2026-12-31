import { useEffect, useState } from "react";
import { parseRemotePath } from "../connections/model/remoteProjects";
import { prKey, prRefFromUrl } from "../pr-bar/model/prBar";
import { useOutboundCallAllowed } from "../settings/model/outboundCalls";
import { askMachine, OldProgram } from "../source-control/model/askMachine";
import type { PrWatch } from "./prNews";

const EVERY_MS = 60_000;
type Watches = readonly (PrWatch & { problem?: string })[];

/** The switch for news on a pull request, for a chat on a machine. The machine follows it itself, also while Fibril is closed. */
export function PrWatchThere({ cwd, chat, url }: { cwd: string; /** The chat's ID on the machine. */ chat?: string; url: string }) {
  const environmentId = parseRemotePath(cwd)?.environmentId;
  const ref = prRefFromUrl(url);
  const lookupsOn = useOutboundCallAllowed("github-lookups");
  /** Null until the machine has answered, and where its program is too old. */
  const [watches, setWatches] = useState<Watches | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setWatches(null);
    setProblem(null);
    if (!environmentId) return;
    let gone = false;
    const look = () => {
      if (document.hidden) return;
      askMachine<Watches>(environmentId, "prs.watch", "prs.list").then((found) => { if (!gone) setWatches(found); }, (reason) => { if (!gone && reason instanceof OldProgram) setWatches(null); });
    };
    look();
    const timer = window.setInterval(look, EVERY_MS);
    return () => { gone = true; window.clearInterval(timer); };
  }, [environmentId, chat, url]);
  if (!environmentId || !ref || !watches) return null;
  const watch = watches.find((one) => prKey(one) === prKey(ref));
  const change = async (on: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      setWatches(await askMachine<Watches>(environmentId, "prs.watch", "prs.watch", { sessionId: chat, ...ref, on }));
    } catch (reason) {
      setProblem(reason instanceof Error ? reason.message : String(reason));
    }
    setBusy(false);
  };
  const said = problem ?? watch?.problem;
  return (
    <div className="flex flex-col gap-1 px-1 text-[12px]">
      <label className="flex items-center gap-2" title="Failed and passed checks, comments, reviews, conflicts, and the merge come to the chat as a message, and the agent goes on. The machine looks itself, also while Fibril is closed.">
        <button
          type="button"
          role="switch"
          aria-label="Tell the agent what happens on this pull request"
          aria-checked={!!watch}
          disabled={busy || (!watch && (!chat || !lookupsOn))}
          onClick={() => void change(!watch)}
          className={`relative h-4 w-7 shrink-0 rounded-full transition-colors disabled:opacity-40 ${watch ? "bg-accent" : "bg-content/20"}`}
        >
          <span className={`absolute top-0.5 size-3 rounded-full bg-white transition-[left] ${watch ? "left-3.5" : "left-0.5"}`} />
        </button>
        <span className="flex-1">
          Tell the agent what happens on this pull request
          {watch && watch.chat !== chat ? <span className="text-content/45"> · another chat follows it</span> : null}
        </span>
      </label>
      {said ? <p role="alert" className="break-words text-red-400">{said}</p> : null}
    </div>
  );
}
