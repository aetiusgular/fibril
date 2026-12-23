import { useEffect, useState, useSyncExternalStore } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { isRemoteProjectPath } from "../../projects/model/recents";
import { checkDuration, checkStateLabel, fetchGithubPrChecks, isHttpUrl, sortChecks, type GithubPrCheckState, type GithubPrChecks } from "../../inbox/model/githubPrChecks";
import { prRefFromUrl } from "../../pr-bar/model/prBar";
import { useOutboundCallAllowed } from "../../settings/model/outboundCalls";
import { usePrStatus } from "../../source-control/ui/GitChangesPanel";
import { latestVerify, subscribeVerify, verifyState, verifyVersion } from "../../verify/model/verifyStore";
import { VerifyCardView } from "../../verify/ui/VerifyCard";
import { useProjectBranches } from "../../source-control/hooks/useProjectBranches";
import type { Session } from "../../sessions/model/session";
import { ShellIcon } from "./ShellIcon";
import { PanelBlock } from "./SessionTab";

const TONE: Record<GithubPrCheckState, string> = { pass: "text-cs-ok", fail: "text-cs-bad", pending: "text-cs-wait", cancel: "text-cs-faint", skipping: "text-cs-faint", unknown: "text-cs-faint" };
/** How often checks are read again while one of them still runs. */
const POLL_MS = 20_000;

/** The branch's checks on GitHub, and the app's own check of a running preview. */
export function ChecksTab({ cwd, branch: chatBranch, session, onSourceControl, onSend }: {
  cwd: string; branch?: string; session: Session | null; onSourceControl: () => void; onSend: (text: string) => boolean | void;
}) {
  const remote = isRemoteProjectPath(cwd);
  // A chat knows its branch once it has worked; until then, and beside a file, git does.
  const known = useProjectBranches(remote ? "" : cwd, !chatBranch);
  const branch = chatBranch ?? known?.current ?? undefined;
  const status = usePrStatus(remote ? "" : cwd, branch);
  const pr = status.pr;
  const ref = pr ? prRefFromUrl(pr.url) : null;
  const allowed = useOutboundCallAllowed("github-lookups");
  const [read, setRead] = useState<{ checks: GithubPrChecks | null; error: string | null; loading: boolean }>({ checks: null, error: null, loading: false });
  const [asked, setAsked] = useState(0);
  const key = ref ? `${ref.repo}#${ref.number}` : "";
  useEffect(() => {
    if (!ref || (!allowed && asked === 0)) return;
    let gone = false;
    let timer: number | undefined;
    const load = () => {
      setRead((now) => ({ ...now, loading: true }));
      fetchGithubPrChecks(cwd, ref.repo, ref.number).then(
        (checks) => {
          if (gone) return;
          setRead({ checks, error: null, loading: false });
          if (allowed && checks.checks.some((check) => check.state === "pending")) timer = window.setTimeout(load, POLL_MS);
        },
        (error: unknown) => !gone && setRead((now) => ({ ...now, error: String(error), loading: false })),
      );
    };
    load();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, asked, allowed]);
  useSyncExternalStore(subscribeVerify, verifyVersion, verifyVersion);
  const preview = session ? latestVerify(session.id, session.blocks) : undefined;
  const checking = !!session && verifyState(session.id).checking === true;
  const checks = read.checks ? sortChecks(read.checks.checks) : [];
  return (
    <div data-checks-tab className="cs-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 text-sm">
      <PanelBlock
        title={pr ? `Pull request ${pr.number}` : "Pull request"}
        side={pr ? <button type="button" onClick={() => { status.reload(); setAsked((n) => n + 1); }} className="cursor-default outline-none hover:text-cs-text focus-visible:underline">{read.loading ? "Checking…" : "Check now"}</button> : null}
      >
        {!pr ? (
          <div className="text-[13px] leading-5 text-cs-muted">
            <p>{branch ? <>No pull request for <span className="font-mono text-xs text-cs-text">{branch}</span> yet. Its checks show up here.</> : "This folder is not a git repo, so there are no checks."}</p>
            {branch ? <button type="button" onClick={onSourceControl} className="mt-2 h-7 cursor-default rounded-md bg-cs-raised px-2.5 text-cs-text outline-none hover:bg-cs-selected focus-visible:ring-1 focus-visible:ring-cs-local">Open source control</button> : null}
          </div>
        ) : read.error ? (
          <p className="break-words text-[13px] leading-5 text-cs-bad">{read.error}</p>
        ) : checks.length === 0 ? (
          <p className="text-[13px] leading-5 text-cs-muted">{read.checks ? "This pull request has no checks." : read.loading ? "Reading the checks…" : "GitHub lookups are off. Press Check now to read them once."}</p>
        ) : (
          checks.map((check, index) => (
            <button
              key={`${check.workflow}/${check.name}/${index}`} type="button" disabled={!isHttpUrl(check.url)} title={checkStateLabel(check.state)}
              onClick={() => isHttpUrl(check.url) && void openUrl(check.url)}
              className="-mx-2 flex h-8 min-w-0 cursor-default items-center gap-3 rounded-md px-2 text-left outline-none enabled:hover:bg-cs-raised focus-visible:ring-1 focus-visible:ring-cs-local"
            >
              <ShellIcon name={check.state === "pass" ? "check" : check.state === "fail" ? "x" : "clock"} size={14} className={TONE[check.state]} />
              <span className="min-w-0 flex-1 truncate">{check.name}<span className="sr-only">, {checkStateLabel(check.state)}</span></span>
              <span className="shrink-0 text-xs tabular-nums text-cs-faint">{checkDuration(check.startedAt, check.completedAt) ?? ""}</span>
            </button>
          ))
        )}
      </PanelBlock>
      {preview || checking ? (
        <PanelBlock title="Preview">
          <div className="-mx-4"><VerifyCardView result={preview} checking={checking} busy={!!session?.busy} onSend={onSend} /></div>
        </PanelBlock>
      ) : null}
    </div>
  );
}
