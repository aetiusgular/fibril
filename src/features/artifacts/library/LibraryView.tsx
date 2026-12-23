import { useEffect, useMemo, useRef, useState } from "react";
import { IS_MAC } from "../../../platform/tauri/platform";
import { readTextFile, revealPath } from "../../../platform/tauri/fs";
import { OverlayNav } from "../../../app/shell/TitleBar";
import { WindowControls } from "../../../app/shell/WindowControls";
import { displayPath } from "../../../shared/lib/paths";
import { File, LoaderCircle, Search } from "../../../shared/ui/icons";
import { FileTypeIcon } from "../../files/ui/FileTypeIcon";
import { formatRelativeTime } from "../../inbox/model/githubTasks";
import { AgentMarkdown } from "../../sessions/ui/AgentMarkdown";
import { deleteArtifact } from "../artifacts";
import { ArtifactContent, useArtifact } from "../ui/ArtifactContent";
import { LIBRARY_KIND_LABELS, type LibraryKind } from "./artifactKind";
import { filterLibrary, type LibraryItem } from "./library";
import { useLibrary } from "./useLibrary";

type Props = {
  tabbed?: boolean;
  active?: boolean;
  besideRail?: boolean;
  compactRail?: boolean;
  /** The project whose chats are listed. */
  cwd: string;
  onClose: () => void;
  onToggleSidebar: () => void;
  onOpenFile: (path: string) => void;
  onOpenSession: (sessionId: string) => void;
};

/** What this project's chats made: a list beside a reader. */
export function LibraryView({
  tabbed,
  active = true,
  besideRail,
  compactRail,
  cwd,
  onClose,
  onToggleSidebar,
  onOpenFile,
  onOpenSession,
}: Props) {
  const { items, loading, error, refresh } = useLibrary(cwd, active);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LibraryKind | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const kinds = useMemo(
    () => [...new Set(items.map((item) => item.kind))],
    [items],
  );
  const shownKind = kind && kinds.includes(kind) ? kind : null;
  const visible = useMemo(
    () => filterLibrary(items, query, shownKind),
    [items, query, shownKind],
  );
  const selected =
    visible.find((item) => item.key === selectedKey) ?? visible[0];

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  return (
    <div
      role="region"
      aria-label="Artifacts"
      data-app-artifacts
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      {tabbed ? null : (
        <div
          data-app-view-header
          className="flex h-10 shrink-0 select-none items-center border-b border-stroke"
          data-tauri-drag-region="deep"
        >
          {IS_MAC && compactRail ? <div className="w-4 shrink-0" /> : null}
          {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
          {besideRail ? null : (
            <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
          )}
          <span className="min-w-0 flex-1 truncate px-3 text-[13px]">
            Artifacts
          </span>
          {IS_MAC ? null : <WindowControls />}
        </div>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="flex h-full min-h-0 w-72 shrink-0 flex-col border-r border-stroke">
          <label className="relative flex h-9 shrink-0 items-center border-b border-stroke px-2">
            <Search className="pointer-events-none absolute left-4 size-3 opacity-50" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search artifacts"
              aria-label="Search artifacts"
              spellCheck={false}
              className="h-7 w-full rounded-md bg-transparent pl-7 pr-2 text-[12px] outline-none placeholder:text-content/40"
            />
          </label>
          {kinds.length > 1 ? (
            <div
              role="group"
              aria-label="Type"
              className="flex shrink-0 flex-wrap gap-1 border-b border-stroke p-2"
            >
              {[null, ...kinds].map((entry) => (
                <button
                  key={entry ?? "all"}
                  type="button"
                  aria-pressed={shownKind === entry}
                  onClick={() => setKind(entry)}
                  className={`rounded-md px-2 py-0.5 text-[11px] ${
                    shownKind === entry
                      ? "bg-content/12 text-content"
                      : "text-content/55 hover:bg-content/7 hover:text-content"
                  }`}
                >
                  {entry ? LIBRARY_KIND_LABELS[entry] : "All"}
                </button>
              ))}
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-none">
            {error ? (
              <p role="alert" className="px-3 py-2 text-[12px] text-content/60">
                {error}
              </p>
            ) : loading && items.length === 0 ? (
              <div
                role="status"
                aria-label="Loading artifacts"
                className="flex justify-center py-10 text-content/40"
              >
                <LoaderCircle className="size-4 animate-spin" />
              </div>
            ) : visible.length === 0 ? (
              <p className="px-3 py-2 text-[12px] text-content/50">
                {items.length > 0
                  ? "No artifacts match your search."
                  : "Nothing yet. Documents, pages and sheets your chats make show up here."}
              </p>
            ) : (
              <ul className="flex flex-col gap-0.5 p-1.5">
                {visible.map((item) => (
                  <li key={item.key}>
                    <LibraryRow
                      item={item}
                      active={item.key === selected?.key}
                      onSelect={() => setSelectedKey(item.key)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {selected ? (
          <LibraryReader
            key={selected.key}
            item={selected}
            cwd={cwd}
            onOpenFile={onOpenFile}
            onOpenSession={onOpenSession}
            onDeleted={refresh}
          />
        ) : (
          <div className="flex-1" />
        )}
      </div>
    </div>
  );
}

function LibraryRow({
  item,
  active,
  onSelect,
}: {
  item: LibraryItem;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      data-library-item={item.key}
      aria-current={active || undefined}
      onClick={onSelect}
      className={`flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left ${
        active ? "bg-content/10" : "hover:bg-content/5"
      }`}
    >
      {item.path ? (
        <FileTypeIcon name={item.title} isDir={false} />
      ) : (
        <File className="size-4 shrink-0 text-content/50" strokeWidth={1.75} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px]">{item.title}</span>
        <span className="block truncate text-[11px] text-content/45">
          {LIBRARY_KIND_LABELS[item.kind]}
          {item.sessionTitle ? ` · ${item.sessionTitle}` : ""}
        </span>
      </span>
      <span className="shrink-0 text-[11px] text-content/40">
        {formatRelativeTime(new Date(item.updatedAt).toISOString())}
      </span>
    </button>
  );
}

const ACTION =
  "shrink-0 rounded-md px-2 py-1 text-[12px] text-content/60 hover:bg-content/8 hover:text-content";

function LibraryReader({
  item,
  cwd,
  onOpenFile,
  onOpenSession,
  onDeleted,
}: {
  item: LibraryItem;
  cwd: string;
  onOpenFile: (path: string) => void;
  onOpenSession: (sessionId: string) => void;
  onDeleted: () => void;
}) {
  const { path, sessionId, artifactId } = item;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <section
      aria-label={item.title}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-stroke px-3">
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium">
          {item.title}
        </h2>
        {sessionId ? (
          <button
            type="button"
            className={ACTION}
            onClick={() => onOpenSession(sessionId)}
          >
            Go to chat
          </button>
        ) : null}
        {path ? (
          <>
            <button
              type="button"
              className={ACTION}
              onClick={() =>
                void revealPath(path).catch(() =>
                  setFailed("Could not show this file."),
                )
              }
            >
              Show in folder
            </button>
            <button
              type="button"
              className={ACTION}
              onClick={() => onOpenFile(path)}
            >
              Open in tab
            </button>
          </>
        ) : null}
        {artifactId ? (
          <button
            type="button"
            className={ACTION}
            onClick={() => {
              if (!window.confirm(`Delete “${item.title}”?`)) return;
              void deleteArtifact(artifactId).then(onDeleted, () =>
                setFailed("Could not delete this artifact."),
              );
            }}
          >
            Delete
          </button>
        ) : null}
      </div>
      {failed ? (
        <p role="alert" className="px-4 py-2 text-[12px] text-content/60">
          {failed}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-none px-5 py-4">
        {artifactId ? (
          <SavedArtifact id={artifactId} onOpenFile={onOpenFile} />
        ) : path ? (
          <FileOnDisk item={item} path={path} cwd={cwd} onOpenFile={onOpenFile} />
        ) : null}
      </div>
    </section>
  );
}

function SavedArtifact({
  id,
  onOpenFile,
}: {
  id: string;
  onOpenFile: (path: string) => void;
}) {
  const { artifact, loaded, error } = useArtifact(id);
  if (artifact)
    return <ArtifactContent artifact={artifact} onOpenFile={onOpenFile} />;
  return (
    <p role="status" className="text-[13px] text-content/50">
      {error ??
        (loaded ? "This document is no longer available." : "Loading document…")}
    </p>
  );
}

/** Notes and text read here; every other type opens in the file tab's viewer. */
function FileOnDisk({
  item,
  path,
  cwd,
  onOpenFile,
}: {
  item: LibraryItem;
  path: string;
  cwd: string;
  onOpenFile: (path: string) => void;
}) {
  const readable = item.kind === "note" || item.kind === "text";
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!readable) return;
    let live = true;
    readTextFile(path).then(
      (body) => live && setText(body),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [path, readable, item.updatedAt]);
  if (readable && text !== null)
    return item.kind === "note" ? (
      <AgentMarkdown text={text} cwd={cwd} onOpenFile={onOpenFile} />
    ) : (
      <pre className="whitespace-pre-wrap break-words font-mono text-[12px]">
        {text}
      </pre>
    );
  if (readable && !failed)
    return (
      <p role="status" className="text-[13px] text-content/50">
        Loading document…
      </p>
    );
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
      <FileTypeIcon name={item.title} isDir={false} size={40} />
      <p className="text-[13px] text-content/60">{displayPath(path, cwd)}</p>
      <button
        type="button"
        onClick={() => onOpenFile(path)}
        className="rounded-md bg-content/10 px-3 py-1.5 text-[13px] hover:bg-content/15"
      >
        Open {LIBRARY_KIND_LABELS[item.kind].toLowerCase()}
      </button>
    </div>
  );
}
