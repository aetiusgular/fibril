import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { copyText } from "../../../platform/tauri/clipboard";
import { openPathWithDefaultApp, readTextFile, revealPath } from "../../../platform/tauri/fs";
import { LAYER } from "../../../shared/lib/layers";
import { libraryKind } from "../../artifacts/library/artifactKind";
import { REVEAL_LABEL } from "../../file-cards/ui/FileCard";
import { saveCopyOf } from "../../file-cards/model/saveCopy";
import { BinaryFileView } from "../../files/ui/BinaryFileView";
import { ExplorerMenu, type ExplorerMenuItem } from "../../files/ui/ExplorerMenu";
import { PdfFileView } from "../../files/ui/PdfFileView";
import { SandboxFrame } from "../../sandbox-frame/ui/SandboxFrame";
import { useMarkdownMode } from "../../sessions/ui/MarkdownModeToggle";
import { artifactName, parseSheet, restoreVersion, useFileTime, useVersions } from "../model/artifacts";
import { whenLabel } from "../model/scheduleText";
import { HeadButton } from "./ChatSidebar";
import { ShellIcon } from "./ShellIcon";

/** Something a chat made, to look at: its versions, its source, and ways to take it along. */
export function ArtifactPane({ path, cwd, visible, editor, onClose }: {
  path: string; cwd: string; visible: boolean;
  /** The file's own editor, for its source. */
  editor: ReactNode;
  onClose: () => void;
}) {
  const kind = libraryKind(path);
  const versions = useVersions(path);
  const time = useFileTime(path, visible);
  const [mode, setMode] = useMarkdownMode(path);
  const [old, setOld] = useState<number | null>(null);
  const [big, setBig] = useState(false);
  const [menu, setMenu] = useState<{ kind: "versions" | "more"; x: number; y: number } | null>(null);
  const [note, setNote] = useState("");
  const box = useRef<HTMLElement>(null);
  useEffect(() => { setOld(null); setNote(""); }, [path]);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(""), 6_000);
    return () => window.clearTimeout(timer);
  }, [note]);
  const picked = versions.find((version) => version.n === old);
  const shown = picked?.path ?? path;
  const latest = versions[versions.length - 1]?.n ?? 1;
  const code = kind === "page" || (kind === "spreadsheet" && !/\.xlsx$/i.test(path));
  const source = code && mode === "source";
  const act = (work: Promise<unknown>, failed: string) => void work.catch(() => setNote(failed));
  const pick = (id: string) => {
    const from = menu?.kind;
    setMenu(null);
    if (from === "versions") setOld(id === "now" ? null : Number(id));
    else if (id === "browser") act(openPathWithDefaultApp(shown), "It could not be opened.");
    else if (id === "reveal") act(revealPath(path), "It could not be shown.");
    else if (id === "copy") act(copyText(path).then(() => setNote("Path copied.")), "It could not be copied.");
  };
  const more: ExplorerMenuItem[] = [
    { kind: "item", id: "browser", label: kind === "page" ? "Open in your browser" : "Open in its own app" },
    { kind: "item", id: "reveal", label: REVEAL_LABEL },
    { kind: "item", id: "copy", label: "Copy path" },
  ];
  const at = (event: React.MouseEvent<HTMLElement>) => event.currentTarget.getBoundingClientRect();
  return (
    <section
      ref={box} data-artifact-pane={path} aria-label={artifactName(path)}
      onKeyDown={(event) => { if (big && event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); setBig(false); } }}
      className={big ? "fixed inset-0 flex flex-col bg-(--cs-solid-side) font-sans text-cs-text" : "flex h-full min-h-0 flex-col bg-cs-side font-sans text-cs-text"}
      style={big ? { zIndex: LAYER.dialog } : undefined}
    >
      <header className="@container flex h-[46px] shrink-0 items-center gap-2 border-b border-cs-line pl-4 pr-2.5" data-tauri-drag-region={big ? "deep" : undefined}>
        <h1 className="min-w-0 truncate text-[13px] font-medium" title={path}>{artifactName(path)}</h1>
        {versions.length > 1 ? (
          <button type="button" aria-haspopup="menu" aria-label={`Version ${old ?? latest}`} onClick={(event) => setMenu({ kind: "versions", x: at(event).left, y: at(event).bottom + 4 })} className="flex h-7 shrink-0 cursor-default items-center gap-2 rounded-md px-1.5 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">
            v{old ?? latest}<ShellIcon name="down" size={11} />
          </button>
        ) : null}
        <span role="status" className="min-w-0 flex-1 truncate text-right text-xs text-cs-muted">{note}</span>
        {code ? (
          <div role="tablist" aria-label="View" className="flex shrink-0 cs-well rounded-lg p-[3px]">
            {(["preview", "source"] as const).map((id) => (
              <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)} className={`h-[23px] cursor-default rounded-md px-2.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${mode === id ? "bg-cs-selected font-medium" : "text-cs-muted hover:text-cs-text"}`}>{id === "preview" ? "Preview" : "Code"}</button>
            ))}
          </div>
        ) : null}
        <HeadButton icon="download" label="Save a copy" onClick={() => void saveCopyOf(shown).then((result) => setNote(result.status === "saved" ? `Saved to ${result.path}` : result.status === "error" ? "The copy could not be saved." : ""))} />
        <HeadButton icon="expand" label={big ? "Back to the pane" : "Fill the window"} active={big} onClick={() => { setBig(!big); box.current?.focus(); }} />
        <HeadButton icon="more" label="More" onClick={(event) => setMenu({ kind: "more", x: at(event).right - 200, y: at(event).bottom + 4 })} />
        <HeadButton icon="x" label="Close" size={14} onClick={() => (big ? setBig(false) : onClose())} />
      </header>
      {picked ? (
        <div className="flex h-9 shrink-0 items-center gap-3 border-b border-cs-line px-4 text-[13px] text-cs-muted">
          <span className="flex-1">Version {picked.n} of {latest}, {whenLabel(picked.at)}</span>
          <button type="button" onClick={() => act(restoreVersion(path, picked.n).then(() => { setOld(null); setNote(`Version ${picked.n} is back.`); }), "It could not be brought back.")} className="cursor-default font-medium text-cs-text outline-none hover:underline focus-visible:underline">Bring it back</button>
          <button type="button" onClick={() => setOld(null)} className="cursor-default outline-none hover:text-cs-text focus-visible:underline">Latest</button>
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1">
        {source && !picked ? <div className="cs-canvas absolute inset-0">{editor}</div> : source ? <Source path={shown} /> : (
          <div className="absolute inset-0 p-4">
            <div className="h-full overflow-hidden rounded-lg">
              {kind === "page" ? <Page key={shown} path={shown} time={time} title={artifactName(path)} live={visible} /> : kind === "pdf" ? <PdfFileView key={`${shown}:${time}`} path={shown} /> : kind === "spreadsheet" ? <Sheet path={shown} time={time} /> : <BinaryFileView path={shown} cwd={cwd} visible={visible} />}
            </div>
          </div>
        )}
      </div>
      {menu ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={menu.kind === "versions" ? 264 : 200} ariaLabel={menu.kind === "versions" ? "Versions" : "More"} onClose={() => setMenu(null)} onPick={pick}
          items={menu.kind === "more" ? more : [...versions].reverse().map((version, index) => ({ kind: "item" as const, id: index ? String(version.n) : "now", label: `Version ${version.n}${index ? "" : ", the latest"}`, shortcut: whenLabel(version.at) }))}
        />
      ) : null}
    </section>
  );
}

function useText(path: string, time: number) {
  const [state, setState] = useState<{ text?: string; error?: string }>({});
  useEffect(() => {
    let on = true;
    readTextFile(path).then((text) => on && setState({ text }), (error) => on && setState({ error: String(error) }));
    return () => { on = false; };
  }, [path, time]);
  return state;
}
const Problem = ({ children }: { children: ReactNode }) => <p role="alert" className="p-4 text-[13px] text-cs-muted">{children}</p>;

function Page({ path, time, title, live }: { path: string; time: number; title: string; live: boolean }) {
  const { text, error } = useText(path, time);
  if (error) return <Problem>This page could not be read. {error}</Problem>;
  // Only while shown, so its scripts stop when you look at something else.
  return text === undefined || !live ? null : <SandboxFrame html={text} title={title} className="h-full rounded-lg bg-white" />;
}
function Source({ path }: { path: string }) {
  const { text, error } = useText(path, 0);
  return error ? <Problem>{error}</Problem> : <pre className="cs-canvas cs-scroll cs-selectable absolute inset-0 overflow-auto whitespace-pre p-4 font-mono text-xs leading-5">{text}</pre>;
}
function Sheet({ path, time }: { path: string; time: number }) {
  const { text, error } = useText(path, time);
  const rows = useMemo(() => (text === undefined ? [] : parseSheet(text, /\.tsv$/i.test(path) ? "\t" : ",")), [text, path]);
  if (/\.xlsx$/i.test(path)) return <Problem>An Excel workbook opens in its own app. Use More, Open in its own app.</Problem>;
  if (error) return <Problem>This sheet could not be read. {error}</Problem>;
  if (text !== undefined && !rows.length) return <Problem>This sheet is empty.</Problem>;
  const width = Math.max(0, ...rows.slice(0, 200).map((row) => row.length));
  const numeric = (cell: string) => /^[-+]?[$€£]?[\d,]*\.?\d+%?$/.test(cell.trim());
  const [head, ...body] = rows;
  return (
    <div className="cs-canvas cs-scroll cs-selectable h-full overflow-auto rounded-lg border border-cs-line">
      <table className="min-w-full border-separate border-spacing-0 text-[13px] tabular-nums">
        <thead><tr>{Array.from({ length: width }, (_, at) => <th key={at} className="sticky top-0 border-b border-r border-cs-line bg-(--cs-solid-raised) px-3 py-1.5 text-left font-medium last:border-r-0">{head?.[at] ?? ""}</th>)}</tr></thead>
        <tbody>{body.map((row, line) => <tr key={line}>{Array.from({ length: width }, (_, at) => <td key={at} className={`max-w-[360px] truncate border-b border-r border-cs-line px-3 py-1.5 last:border-r-0 ${numeric(row[at] ?? "") ? "text-right" : ""}`} title={row[at]}>{row[at] ?? ""}</td>)}</tr>)}</tbody>
      </table>
      {rows.length >= 2_000 ? <p className="px-3 py-2 text-[13px] text-cs-muted">The first 2,000 rows are shown. The file has the rest.</p> : null}
    </div>
  );
}
