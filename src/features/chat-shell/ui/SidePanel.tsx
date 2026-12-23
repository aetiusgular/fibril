import type { ReactNode } from "react";
import { PANEL_TABS, type PanelTab } from "../model/sessionTab";
import { ShellIcon, type ShellIconName } from "./ShellIcon";
import { HeadButton } from "./ChatSidebar";

const ICONS: Record<PanelTab, ShellIconName> = { session: "list", files: "file", graph: "clock", changes: "branch", checks: "check" };

/** The panel beside the chat: five tabs, the open one spelled out. */
export function SidePanel({ tab, onTab, onHide, trailing, children }: {
  tab: PanelTab; onTab: (tab: PanelTab) => void; onHide: () => void; trailing?: ReactNode; children: ReactNode;
}) {
  return (
    <div data-side-panel={tab} className="flex min-h-0 flex-1 flex-col bg-cs-side-glass font-sans text-cs-text">
      <div className="flex h-[43px] shrink-0 items-center border-b border-cs-line pl-2" data-tauri-drag-region="deep">
        <div role="tablist" aria-label="Side panel" className="flex min-w-0 flex-1 items-center gap-0.5">
          {PANEL_TABS.map((entry) => {
            const active = entry.id === tab;
            return (
              <button
                key={entry.id} type="button" role="tab" aria-selected={active} aria-label={entry.label} title={active ? undefined : entry.label}
                onClick={() => onTab(entry.id)}
                className={`flex h-7 cursor-default items-center gap-1.5 rounded-md px-[7px] text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local ${active ? "min-w-0 bg-cs-selected font-medium" : "shrink-0 text-cs-muted hover:text-cs-text"}`}
              >
                <ShellIcon name={ICONS[entry.id]} size={15} />
                {active ? <span className="min-w-0 truncate">{entry.label}</span> : null}
              </button>
            );
          })}
        </div>
        <div className="flex items-center px-1.5"><HeadButton icon="side" label="Hide side panel" active onClick={onHide} /></div>
        {trailing}
      </div>
      {children}
    </div>
  );
}
