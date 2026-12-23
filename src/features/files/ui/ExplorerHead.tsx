import { useEffect, useMemo, useRef, useState } from "react";
import { basename } from "../../../platform/tauri/fs";
import { parentPath } from "../../../shared/lib/paths";
import { HeadButton } from "../../chat-shell/ui/ChatSidebar";
import { useShell } from "../../chat-shell/ui/ShellContext";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";
import { cancelProjectSearch, searchProject, type OpenFileFn, type ProjectSearchMatch } from "../../search/model/search";
import { useProjectBranches } from "../../source-control/hooks/useProjectBranches";
import type { ProjectFile } from "../../../platform/tauri/fs";
import { loadProjectFiles, peekProjectFiles, rankProjectFiles, recentOpenedFiles } from "../model/fileIndex";

/** The top of the explorer in the chat layout: which project and branch, and one box for names and contents. */
export function ExplorerHead({ cwd, name, query, onQuery, onCollapse, onRefresh, onMenu, onBrowse }: {
  cwd: string; name: string; query: string; onQuery: (query: string) => void;
  onCollapse: () => void; onRefresh: () => void; onMenu: (x: number, y: number) => void; onBrowse?: () => void;
}) {
  const project = useShell()?.projectOf(cwd);
  const branches = useProjectBranches(cwd, true);
  return (
    <div role="toolbar" aria-label="Explorer" className="shrink-0 px-4 pb-3 pt-3 font-sans text-cs-text">
      <div className="flex h-7 items-center gap-2.5">
        <ShellIcon name={project?.repo ?? !!branches ? "repo" : "folder"} size={15} color={project?.color} />
        <span title={cwd} className="min-w-0 truncate text-[13.5px] font-medium">{name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-cs-faint">{branches?.current ?? ""}</span>
        <HeadButton icon="collapse" label="Close every folder" size={14} onClick={onCollapse} />
        <HeadButton icon="refresh" label="Read the folder again" size={14} onClick={onRefresh} />
        {onBrowse ? <HeadButton icon="expand" label="Open in the files window" size={13} onClick={onBrowse} /> : null}
        <HeadButton icon="more" label="Folder actions" size={14} onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); onMenu(box.right - 228, box.bottom + 4); }} />
      </div>
      <label className="mt-2 flex h-8 items-center gap-2.5 rounded-lg border border-cs-line px-3 focus-within:border-cs-local">
        <ShellIcon name="search" size={13} className="text-cs-muted" />
        <input aria-label="Search names or contents" placeholder="Search names or contents" value={query} spellCheck={false} onChange={(event) => onQuery(event.target.value)} onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape") { onQuery(""); event.currentTarget.blur(); } }} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-cs-faint" />
        {query ? <button type="button" aria-label="Clear" onClick={() => onQuery("")} className="grid size-5 cursor-default place-items-center rounded text-cs-muted outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local"><ShellIcon name="x" size={11} /></button> : null}
      </label>
    </div>
  );
}

/** Files whose name fits, then the lines that hold the words, by file. */
export function ExplorerResults({ cwd, query, onOpenFile }: { cwd: string; query: string; onOpenFile: OpenFileFn }) {
  const words = query.trim();
  const [files, setFiles] = useState<ProjectFile[]>(() => peekProjectFiles(cwd) ?? []);
  const [found, setFound] = useState<{ words: string; lines: ProjectSearchMatch[]; more: boolean; error?: string } | null>(null);
  const turn = useRef(0);
  useEffect(() => {
    let on = true;
    void loadProjectFiles(cwd).then((next) => on && setFiles(next), () => undefined);
    return () => { on = false; };
  }, [cwd]);
  useEffect(() => {
    const mine = ++turn.current;
    const searchId = crypto.randomUUID();
    const timer = window.setTimeout(() => {
      searchProject({ cwd, query: words, searchId }).then(
        ({ matches, truncated }) => mine === turn.current && setFound({ words, lines: matches, more: truncated }),
        (error) => mine === turn.current && setFound({ words, lines: [], more: false, error: String(error) }),
      );
    }, 180);
    return () => { window.clearTimeout(timer); void cancelProjectSearch(cwd, searchId).catch(() => undefined); };
  }, [cwd, words]);
  const names = useMemo(() => rankProjectFiles(files, words, recentOpenedFiles(cwd)).slice(0, 20), [files, words, cwd]);
  const groups = useMemo(() => {
    const byFile = new Map<string, ProjectSearchMatch[]>();
    for (const line of found?.lines ?? []) byFile.set(line.path, [...(byFile.get(line.path) ?? []), line]);
    return [...byFile].slice(0, 80);
  }, [found]);
  const label = "px-4 pb-1 pt-3 text-[12.5px] text-cs-faint";
  const row = "flex h-7 w-full cursor-default items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-cs-selected/55 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cs-local";
  return (
    <div className="cs-scroll min-h-0 flex-1 overflow-y-auto pb-4 font-sans text-cs-text">
      {names.length ? <p className={`${label} pt-0`}>Names</p> : null}
      <div className="px-2">
        {names.map((file) => (
          <button key={file.path} type="button" title={file.relative} onClick={() => onOpenFile(file.path, undefined, { exact: true })} className={row}>
            <ShellIcon name="file" size={13} className="shrink-0 text-cs-muted" />
            <span className="shrink-0 truncate">{basename(file.path)}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-cs-faint">{parentPath(file.relative) === "." ? "" : parentPath(file.relative)}</span>
          </button>
        ))}
      </div>
      <p role="status" className={label}>{!found || found.words !== words ? "Looking inside files" : found.error ? `The search failed. ${found.error}` : found.lines.length ? `Contents${found.more ? ", the first matches" : ""}` : names.length ? "Nothing inside the files" : "Nothing found"}</p>
      {found?.words === words ? groups.map(([path, lines]) => (
        <div key={path} className="px-2 pb-1.5">
          <p title={lines[0].relative} className="truncate px-2 py-1 text-[13px] text-cs-muted">{lines[0].relative}</p>
          {lines.slice(0, 12).map((line) => (
            <button key={`${line.line}:${line.column}`} type="button" onClick={() => onOpenFile(path, { line: line.line, column: line.column }, { exact: true })} className={row}>
              <span className="w-8 shrink-0 text-right font-mono text-[11.5px] tabular-nums text-cs-faint">{line.line}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{line.preview.trim()}</span>
            </button>
          ))}
          {lines.length > 12 ? <p className="px-2 pl-12 text-xs text-cs-faint">{lines.length - 12} more in this file</p> : null}
        </div>
      )) : null}
    </div>
  );
}
