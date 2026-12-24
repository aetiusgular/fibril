import { useEffect, useState } from "react";
import { PanelSection } from "../../session-panel/ui/PanelSection";
import { chatGrants, chatRunning, revokeApp, showApp, stopComputerUse, stopWatching, useComputerUseVersion, watchApp, type LiveFrame } from "../model/client";

/** Between two pictures, while the agent works and while it does not. */
const SOON = 600;
const LATER = 3000;

const BUTTON = "cursor-default rounded-md border border-cs-line px-2 py-0.5 text-xs text-cs-text outline-none hover:bg-cs-raised focus-visible:ring-1 focus-visible:ring-cs-local";

/** The picture of the app an agent works in, renewed for as long as somebody looks. */
export function useLiveApp(chatId: string, busy: boolean, visible: boolean): LiveFrame | null {
  useComputerUseVersion();
  const on = visible && chatRunning(chatId);
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  useEffect(() => {
    if (!on) { setFrame(null); return; }
    let gone = false;
    let timer = 0;
    const next = async () => {
      // Nobody sees a window that is hidden.
      const now = document.hidden ? undefined : await watchApp(chatId);
      if (gone) return;
      if (now !== undefined) setFrame(now);
      timer = window.setTimeout(next, busy ? SOON : LATER);
    };
    void next();
    return () => { gone = true; window.clearTimeout(timer); };
  }, [chatId, on, busy]);
  useEffect(() => (on ? () => stopWatching(chatId) : undefined), [chatId, on]);
  return on ? frame : null;
}

export function LiveApp({ chatId, frame }: { chatId: string; frame: LiveFrame }) {
  return (
    <PanelSection title={`Live, ${frame.app}`}>
      <div className="px-2" data-live-app={frame.app}>
        <img src={frame.src} alt={`${frame.title ?? frame.app}, as it looks now`} title={frame.title} draggable={false} className="max-h-72 w-full rounded-lg border border-cs-line bg-cs-raised object-contain" />
        <div className="flex flex-wrap items-center gap-1.5 pt-2">
          <button type="button" className={BUTTON} onClick={() => showApp(chatId)}>Bring to front</button>
          <button type="button" className={BUTTON} onClick={() => void stopComputerUse(chatId)}>Stop</button>
        </div>
      </div>
    </PanelSection>
  );
}

/** What the person allowed, with a way back. */
export function AllowedApps({ chatId }: { chatId: string }) {
  useComputerUseVersion();
  const grants = chatGrants(chatId);
  if (grants.length === 0) return null;
  return (
    <PanelSection title="Apps this chat may use">
      <ul className="flex flex-col gap-1 px-2">
        {grants.map((grant) => (
          <li key={grant.approvalId} title={grant.bundleId} className="flex min-w-0 items-center gap-2 text-[13px]">
            <span className="min-w-0 flex-1 truncate">{grant.appName ?? grant.bundleId}</span>
            <button type="button" className={BUTTON} aria-label={`Take away ${grant.appName ?? grant.bundleId}`} onClick={() => void revokeApp(chatId, grant.bundleId)}>Take away</button>
          </li>
        ))}
      </ul>
    </PanelSection>
  );
}
