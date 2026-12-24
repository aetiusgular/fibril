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

type Size = { w: number; h: number };
/** About the room the picture gets, in px: what keeps the cursor one size over windows of any size. */
const ROOM = { w: 270, h: 288 };

/** The agent's cursor over the picture. The drawing is fitted as the picture is, and glides between two looks. */
function Cursor({ at, size }: { at: { x: number; y: number }; size: Size }) {
  const scale = Math.max(size.w / ROOM.w, size.h / ROOM.h);
  return (
    <svg aria-hidden data-live-cursor viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="xMidYMid meet" className="pointer-events-none absolute inset-0 size-full">
      <g className="transition-transform duration-500 ease-out motion-reduce:transition-none" style={{ transform: `translate(${at.x * size.w}px, ${at.y * size.h}px) scale(${scale})` }}>
        <path d="M0 0 L0 16 L4.4 12 L7.2 18.4 L10.2 17.1 L7.4 10.9 L13 10.6 Z" fill="var(--color-cs-local)" stroke="white" strokeWidth={1.4} strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export function LiveApp({ chatId, frame }: { chatId: string; frame: LiveFrame }) {
  const [size, setSize] = useState<Size | null>(null);
  return (
    <PanelSection title={`Live, ${frame.app}`}>
      <div className="px-2" data-live-app={frame.app}>
        <div className="relative flex overflow-hidden rounded-lg border border-cs-line bg-cs-raised">
          <img src={frame.src} alt={`${frame.title ?? frame.app}, as it looks now`} title={frame.title} draggable={false} onLoad={(event) => { const { naturalWidth: w, naturalHeight: h } = event.currentTarget; if (w !== size?.w || h !== size.h) setSize({ w, h }); }} className="max-h-72 w-full object-contain" />
          {frame.cursor && size ? <Cursor at={frame.cursor} size={size} /> : null}
        </div>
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
