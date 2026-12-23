import { useEffect, useState, type ReactNode } from "react";
import { copyText } from "../../../platform/tauri/clipboard";
import { openPathWithDefaultApp, revealPath } from "../../../platform/tauri/fs";
import { HeadButton } from "../../chat-shell/ui/ChatSidebar";
import type { ShellIconName } from "../../chat-shell/ui/ShellIcon";
import { REVEAL_LABEL } from "../../file-cards/ui/FileCard";
import { isRemoteProjectPath } from "../../projects/model/recents";
import { ExplorerMenu, type ExplorerMenuItem } from "./ExplorerMenu";

export type FileView = { id: string; label: string };

/** The line above an open file: where it is, how you look at it, and the rest behind More. */
export function FileHead({ path, relative, status, failed, views, view, onView, button, more = [], onMore, children }: {
  path: string; relative: string; status?: string; failed?: boolean;
  views: FileView[]; view: string; onView: (id: string) => void;
  button?: { icon: ShellIconName; label: string; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void };
  more?: ExplorerMenuItem[]; onMore?: (id: string) => void; children?: ReactNode;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(""), 5_000);
    return () => window.clearTimeout(timer);
  }, [note]);
  const act = (work: Promise<unknown>, bad: string, good = "") => void work.then(() => setNote(good), () => setNote(bad));
  const remote = isRemoteProjectPath(path);
  const pick = (id: string) => {
    setMenu(null);
    if (id === "copy") act(copyText(path), "The path could not be copied.", "Path copied");
    else if (id === "reveal") act(revealPath(path), "It could not be shown.");
    else if (id === "open") act(openPathWithDefaultApp(path), "It could not be opened.");
    else onMore?.(id);
  };
  return (
    <header data-file-head className="flex h-[38px] shrink-0 items-center gap-2 border-b border-cs-line bg-cs-canvas pl-4 pr-2 font-sans text-cs-text">
      <span title={path} className="cs-selectable min-w-0 flex-1 truncate font-mono text-[13px] text-cs-muted">{relative}</span>
      <span role="status" title={status} className={`max-w-64 shrink-0 truncate text-xs ${failed && !note ? "text-cs-bad" : "text-cs-faint"}`}>{note || status}</span>
      {button ? <HeadButton icon={button.icon} label={button.label} size={14} onClick={button.onClick} /> : null}
      {children}
      {views.length > 1 ? (
        <div role="tablist" aria-label="View" className="flex shrink-0 rounded-lg border border-cs-line p-[2px]">
          {views.map(({ id, label }) => (
            <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => onView(id)} className={`h-[22px] cursor-default rounded-md px-2.5 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local ${view === id ? "bg-cs-selected font-medium" : "text-cs-muted hover:text-cs-text"}`}>{label}</button>
          ))}
        </div>
      ) : null}
      <HeadButton icon="more" label="More" onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ x: box.right - 210, y: box.bottom + 4 }); }} />
      {menu ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={210} ariaLabel="File" onClose={() => setMenu(null)} onPick={pick}
          items={[...more, ...(more.length ? [{ kind: "sep" as const }] : []), { kind: "item", id: "copy", label: "Copy path" }, { kind: "item", id: "reveal", label: REVEAL_LABEL, disabled: remote }, { kind: "item", id: "open", label: "Open in its own app", disabled: remote }]}
        />
      ) : null}
    </header>
  );
}
