import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { ShellIcon, type ShellIconName } from "../../chat-shell/ui/ShellIcon";
import { dateOf, kindOf, opens, sizeOf, type FileEntry, type Sort } from "../model/listing";
import { keysFor } from "../model/keyGate";
import { LOOKS, type Look, type SortBy } from "../model/looks";

const PICTURES = /\.(png|jpe?g|gif|webp|svg|heic|bmp|ico|tiff?)$/i;
export const iconOf = (entry: FileEntry): ShellIconName => (opens(entry) ? "folder" : PICTURES.test(entry.name) ? "image" : "file");

/** Rows drawn above and below what is on screen. */
const SPARE = 12;

/** The list of a folder: columns, order and row height come from the look, colors from the theme. */
export function FileRows({ list, entries, look, sort, onSort, chosen, lead, canChoose, naming, where, wide, label, many, onPress, onOpen, onMenu, onKey, empty }: {
  list: RefObject<HTMLDivElement | null>;
  entries: readonly FileEntry[];
  look: Look;
  sort: Sort;
  onSort: (by: SortBy) => void;
  chosen: ReadonlySet<string>;
  lead: string | null;
  canChoose: (entry: FileEntry) => boolean;
  /** The row being added or renamed, with its field. */
  naming: { path: string | null; field: ReactNode; folder: boolean } | null;
  /** The folder a found file is in, said after its name. */
  where: ((entry: FileEntry) => string) | null;
  /** Room for every column. */
  wide: boolean;
  label: string;
  many: boolean;
  onPress: (entry: FileEntry | null, event: MouseEvent) => void;
  onOpen: (entry: FileEntry) => void;
  onMenu: (entry: FileEntry | null, x: number, y: number) => void;
  onKey: (event: KeyboardEvent) => void;
  empty: ReactNode;
}) {
  const spec = LOOKS[look];
  const height = spec.row;
  const [view, setView] = useState({ top: 0, room: 600 });
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const read = () => setView((now) => (now.top === box.scrollTop && now.room === box.clientHeight ? now : { top: box.scrollTop, room: box.clientHeight }));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(box);
    box.addEventListener("scroll", read, { passive: true });
    return () => { watch.disconnect(); box.removeEventListener("scroll", read); };
  }, [list]);
  // The row last touched stays on screen while keys move it.
  const shownLead = useRef<string | null>(null);
  useEffect(() => {
    const box = list.current;
    if (!box || lead === shownLead.current) return;
    shownLead.current = lead;
    const at = lead === null ? -1 : entries.findIndex((entry) => entry.path === lead);
    if (at < 0) return;
    const top = at * height;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + height > box.scrollTop + box.clientHeight) box.scrollTop = top + height - box.clientHeight + 4;
  }, [lead, entries, height, list]);
  const from = Math.max(0, Math.floor(view.top / height) - SPARE);
  const to = Math.min(entries.length, Math.ceil((view.top + view.room) / height) + SPARE);
  const columns = wide ? spec.columns : spec.columns.filter((column) => column.by === (look === "ubuntu" ? "size" : "date"));
  const text = look === "mac" ? "text-xs" : "text-[13px]";
  const round = look === "mac" ? "rounded-[5px]" : look === "windows" ? "rounded" : "rounded-lg";
  const cell = (entry: FileEntry, by: SortBy) => (by === "date" ? dateOf(entry, look) : by === "size" ? sizeOf(entry, look) : kindOf(entry, look));
  const heading = (by: SortBy, name: string, end?: boolean) => (
    <button
      type="button" onClick={() => onSort(by)} aria-label={`Sort by ${name}`} aria-pressed={sort.by === by}
      className={`flex w-full min-w-0 cursor-default items-center gap-1 truncate outline-none hover:text-cs-text focus-visible:underline ${end ? "justify-end" : ""} ${look === "ubuntu" ? "font-semibold" : ""} ${sort.by === by ? "text-cs-text" : ""}`}
    >
      <span className="truncate">{name}</span>
      {sort.by === by ? <ShellIcon name="down" size={10} className={sort.down ? "" : "rotate-180"} /> : null}
    </button>
  );
  const index = lead === null ? -1 : entries.findIndex((entry) => entry.path === lead);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col px-2">
      <div className="flex h-7 shrink-0 items-center gap-3.5 border-b border-cs-line px-2.5 text-xs text-cs-muted">
        <span className="min-w-0 flex-1">{heading("name", "Name")}</span>
        {columns.map((column) => <span key={column.by} className="shrink-0" style={{ width: column.width }}>{heading(column.by, column.name, column.end)}</span>)}
      </div>
      {naming && naming.path === null ? (
        <div className="flex shrink-0 items-center gap-2 px-2.5 pt-1.5"><ShellIcon name={naming.folder ? "folder" : "file"} size={16} />{naming.field}</div>
      ) : null}
      <div
        ref={(element) => { list.current = element; keysFor(element, onKey); }} role="listbox" aria-label={label} aria-multiselectable={many} tabIndex={0} data-files-list
        aria-activedescendant={index >= from && index < to ? `files-row-${index}` : undefined}
        onMouseDown={(event) => { if (event.target === event.currentTarget || (event.target as HTMLElement).dataset.rowsRoom !== undefined) onPress(null, event); }}
        onContextMenu={(event) => { event.preventDefault(); if (event.target === event.currentTarget || (event.target as HTMLElement).dataset.rowsRoom !== undefined) onMenu(null, event.clientX, event.clientY); }}
        className="cs-scroll group/rows min-h-0 flex-1 overflow-y-auto overscroll-contain py-1 outline-none"
      >
        {entries.length === 0 ? empty : (
          <div data-rows-room style={{ height: entries.length * height, paddingTop: from * height }} className="box-border">
            {entries.slice(from, to).map((entry, at) => {
              const on = chosen.has(entry.path);
              const dim = !canChoose(entry) && !opens(entry);
              const place = from + at;
              return (
                <div
                  key={entry.path} id={`files-row-${place}`} role="option" aria-selected={on} aria-disabled={dim || undefined}
                  aria-label={[entry.name, opens(entry) ? "folder" : "", entry.repo ? "git repo" : ""].filter(Boolean).join(", ")}
                  aria-setsize={entries.length} aria-posinset={place + 1} title={entry.name} data-file-row={entry.name}
                  onMouseDown={(event) => { if (event.button === 0) onPress(entry, event); }}
                  onDoubleClick={() => onOpen(entry)}
                  onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onMenu(entry, event.clientX, event.clientY); }}
                  style={{ height }}
                  className={`flex cursor-default select-none items-center gap-3.5 px-2.5 ${round} ${on ? "bg-(--files-chosen) font-medium text-cs-text" : look === "mac" && place % 2 ? "bg-[color-mix(in_srgb,var(--color-cs-text)_3%,transparent)]" : ""} ${on ? "" : "hover:bg-cs-selected/60"} ${entry.path === lead ? "group-focus-visible/rows:ring-1 group-focus-visible/rows:ring-inset group-focus-visible/rows:ring-cs-local" : ""}`}
                >
                  <span className={`flex min-w-0 flex-1 items-center gap-2 ${dim || (entry.hidden && !on) ? "text-cs-faint" : ""}`}>
                    <ShellIcon name={iconOf(entry)} size={look === "ubuntu" ? 18 : 16} className={on ? "" : "text-cs-muted"} />
                    {naming?.path === entry.path ? naming.field : <span className="min-w-0 truncate text-[13px]">{entry.name}</span>}
                    {entry.repo ? <ShellIcon name="branch" size={12} className="text-cs-faint" /> : null}
                    {where && naming?.path !== entry.path ? <span className="min-w-0 shrink-[4] truncate text-xs font-normal text-cs-faint">{where(entry)}</span> : null}
                  </span>
                  {columns.map((column) => <span key={column.by} className={`shrink-0 truncate font-normal tabular-nums ${text} ${on ? "text-cs-text" : "text-cs-muted"} ${column.end ? "text-right" : ""}`} style={{ width: column.width }}>{cell(entry, column.by)}</span>)}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
