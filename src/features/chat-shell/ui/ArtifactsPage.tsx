import { useEffect, useMemo, useRef, useState } from "react";
import { getArtifact } from "../../artifacts/artifacts";
import { LIBRARY_KIND_LABELS } from "../../artifacts/library/artifactKind";
import type { LibraryItem } from "../../artifacts/library/library";
import { useLibrary } from "../../artifacts/library/useLibrary";
import { readBinaryFile, readTextFile } from "../../../platform/tauri/fs";
import { sniffImageMime } from "../../files/model/filePreview";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { ARTIFACT_TABS, artifactName, parseSheet } from "../model/artifacts";
import { shortAge } from "../model/chatGroups";
import { Filter } from "./AgentsPage";
import type { ShellProject } from "./ChatSidebar";
import { ShellIcon } from "./ShellIcon";

/** Everything chats made, in every project, newest first. */
export function ArtifactsPage({ active, chats, projectOf, onOpen }: {
  active: boolean; chats: readonly SessionSummary[]; projectOf: (cwd: string) => ShellProject | null; onOpen: (item: LibraryItem) => void;
}) {
  const { items, loading, error } = useLibrary(undefined, active, chats);
  const [tab, setTab] = useState("All");
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const rows = useMemo(() => items.map((item) => ({ item, project: item.cwd ? projectOf(item.cwd) : null, name: item.artifactId ? item.title : artifactName(item.path ?? item.title) })), [items, projectOf]);
  const kinds = ARTIFACT_TABS.find(([name]) => name === tab)?.[1];
  const needle = query.trim().toLowerCase();
  const shown = rows.filter((row) => (!kinds || kinds.includes(row.item.kind)) && (!project || row.project?.key === project) && (!needle || `${row.name} ${row.item.title} ${row.project?.name ?? ""} ${row.item.sessionTitle ?? ""}`.toLowerCase().includes(needle)));
  const projects = [...new Map(rows.flatMap((row) => (row.project ? [[row.project.key, row.project.name] as [string, string]] : []))).entries()];
  const now = Date.now();
  return (
    <div data-artifacts-page className="@container cs-scroll flex min-h-0 flex-1 flex-col overflow-y-auto bg-cs-canvas px-8 text-cs-text">
      <div className="mx-auto w-full max-w-[1020px] pb-12 pt-4">
        <header className="flex items-center gap-4">
          <h1 className="flex-1 text-[22px] font-medium leading-8 tracking-[-0.01em]">Artifacts</h1>
          <label className="flex h-[34px] w-60 items-center gap-2.5 rounded-lg bg-cs-raised px-3 text-cs-faint">
            <ShellIcon name="search" size={14} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find an artifact" aria-label="Find an artifact" className="min-w-0 flex-1 bg-transparent text-[13px] text-cs-text outline-none placeholder:text-cs-faint" />
          </label>
        </header>
        <div className="flex h-7 items-center pb-0 pt-10">
          <div role="tablist" aria-label="Kind" className="flex flex-1 gap-1.5">
            {ARTIFACT_TABS.map(([name]) => (
              <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)} className={`h-7 cursor-default rounded-md px-2.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${tab === name ? "bg-cs-selected" : "text-cs-muted hover:text-cs-text"}`}>{name}</button>
            ))}
          </div>
          {projects.length > 1 ? <Filter label="Project" value={project} all="All projects" options={projects} onChange={setProject} /> : null}
        </div>
        <ul aria-label="Artifacts" className="grid grid-cols-4 gap-x-5 gap-y-7 pt-12 @max-4xl:grid-cols-3 @max-2xl:grid-cols-2">
          {shown.map(({ item, project: owner, name }) => (
            <li key={item.key} className="min-w-0">
              <button type="button" data-artifact-tile={item.key} title={item.sessionTitle ? `From ${item.sessionTitle}` : item.title} onClick={() => onOpen(item)} className="group block w-full cursor-default text-left outline-none">
                <span className="block aspect-[240/148] w-full overflow-hidden rounded-[10px] border border-cs-line bg-cs-side group-hover:border-cs-faint group-focus-visible:border-cs-local"><Thumb item={item} /></span>
                <span className="block truncate pt-2.5 text-sm font-medium leading-[22px]">{name}</span>
                <span className="flex items-center gap-1.5 text-[13px] leading-[22px] text-cs-muted">
                  {owner ? <span aria-hidden className="h-3 w-[3px] shrink-0 rounded-sm" style={{ background: owner.color }} /> : null}
                  <span className="min-w-0 flex-1 truncate">{owner ? `${owner.name}, ${LIBRARY_KIND_LABELS[item.kind].toLowerCase()}` : LIBRARY_KIND_LABELS[item.kind]}</span>
                  <span className="shrink-0 text-xs text-cs-faint">{shortAge(item.updatedAt, now)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {error ? <p role="alert" className="text-[13px] text-cs-wait">{error}</p>
          : !shown.length ? <p className="text-[13px] text-cs-muted">{loading ? "Looking through your chats…" : items.length ? "Nothing matches." : "Nothing yet. Pages, notes, sheets, images and PDFs your chats make show up here."}</p>
          : <p className="pt-7 text-[13px] text-cs-faint">Everything here is a file on your machine. Nothing is uploaded unless you publish it.</p>}
      </div>
    </div>
  );
}

const Bars = ({ widths }: { widths: number[] }) => (
  <span aria-hidden className="flex h-full flex-col justify-center gap-[9px] px-5">
    {widths.map((width, at) => <span key={at} className={`rounded-sm ${at ? "h-1.5 bg-cs-line" : "h-[9px] bg-cs-faint opacity-60"}`} style={{ width: `${width}%` }} />)}
  </span>
);
type Peek = { image?: string; lines?: string[]; cells?: string[][] };
/** A real look inside: the picture, the first lines, or the first cells. Read once it is near the screen. */
function Thumb({ item }: { item: LibraryItem }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [peek, setPeek] = useState<Peek | null>(null);
  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setNear(true); watch.disconnect(); } }, { rootMargin: "300px" });
    if (box.current) watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let on = true;
    let url = "";
    const read = async (): Promise<Peek> => {
      if (item.kind === "image" && item.path) {
        const bytes = await readBinaryFile(item.path);
        const mime = sniffImageMime(bytes);
        if (!mime) return {};
        url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
        return { image: url };
      }
      const text = item.artifactId ? ((await getArtifact(item.artifactId))?.body ?? "") : item.path && !["pdf", "video", "audio", "presentation"].includes(item.kind) ? await readTextFile(item.path) : "";
      if (item.kind === "spreadsheet") return /\.xlsx$/i.test(item.path ?? "") ? {} : { cells: parseSheet(text.slice(0, 4_000), /\.tsv$/i.test(item.path ?? "") ? "\t" : ",", 6).map((row) => row.slice(0, 4)) };
      return { lines: textLines(text.slice(0, 200_000), item.kind === "page") };
    };
    read().then((next) => (on ? setPeek(next) : url && URL.revokeObjectURL(url)), () => on && setPeek({}));
    return () => { on = false; if (url) URL.revokeObjectURL(url); };
  }, [near, item.key, item.path, item.artifactId, item.kind, item.updatedAt]);
  const lines = peek?.lines?.length ? peek.lines : null;
  return (
    <span ref={box} aria-hidden className="block h-full w-full">
      {peek?.image ? <img src={peek.image} alt="" className="h-full w-full object-cover" />
        : lines ? (
          <span className="block px-5 pt-5">
            <span className="block truncate text-[13px] font-semibold leading-[18px]">{lines[0]}</span>
            {lines.slice(1, 7).map((line, at) => <span key={at} className="mt-[3px] block truncate text-[9.5px] leading-[13px] text-cs-muted">{line}</span>)}
          </span>
        ) : peek?.cells?.length ? (
          <span className="grid h-full content-center gap-px px-5" style={{ gridTemplateColumns: `repeat(${Math.max(1, peek.cells[0].length)}, minmax(0, 1fr))` }}>
            {peek.cells.flatMap((row, line) => Array.from({ length: Math.max(1, peek.cells![0].length) }, (_, at) => <span key={`${line}.${at}`} className={`h-4 truncate px-1.5 text-[9px] leading-4 ${line ? "bg-cs-raised text-cs-muted" : "bg-cs-selected font-medium"}`}>{row[at] ?? ""}</span>))}
          </span>
        ) : item.kind === "image" || item.kind === "video" ? <span className="grid h-full place-items-center text-cs-faint"><ShellIcon name="image" size={24} /></span>
        : <Bars widths={[46, 90, 82, 60]} />}
    </span>
  );
}
/** The words of a page or note, without its markup. */
export function textLines(text: string, page: boolean): string[] {
  const plain = page
    ? text.replace(/<(script|style|head|svg)\b[\s\S]*?<\/\1>/gi, "\n").replace(/<\/?(?:p|div|h[1-6]|li|tr|br|section|header|table|ul|ol|article|main|footer|nav)\b[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, "  ").replace(/<[^>]+>/g, "")
      .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'" })[name] ?? " ")
    : text.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^\s*(?:#{1,6}|[-*+>])\s+/gm, "").replace(/\*\*|__|`/g, "").replace(/^\|?[\s|:-]*-{3}[\s|:-]*$/gm, "").replace(/^\s*\|(.*)\|\s*$/gm, (_, row: string) => row.split("|").join("  "));
  return plain.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 8);
}
