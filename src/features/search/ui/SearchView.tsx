import { Folder, LoaderCircle, MessageSquare, Search } from "../../../shared/ui/icons";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { FileTypeIcon } from "../../files/ui/FileTypeIcon";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { MatchText } from "../../../shared/ui/MatchText";
import { ProjectLogoIcon } from "../../projects/ui/ProjectLogoIcon";
import { OverlayNav } from "../../../app/shell/TitleBar";
import { WindowControls } from "../../../app/shell/WindowControls";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import {
  conversationRowsFrom,
  flattenGrouped,
  groupHits,
  hitsFromContentMatches,
  hitsFromFileRanks,
  hitsFromSessionSearch,
  mergeHits,
  searchConversationTitles,
  searchRecentProjects,
  searchSessionMessages,
  type AppSearchHit,
  type SearchScope,
} from "../model/appSearch";
import {
  loadProjectFiles,
  peekProjectFiles,
  rankProjectFiles,
  recentOpenedFiles,
} from "../../files/model/fileIndex";
import { prettyCwd } from "../../../shared/lib/paths";
import { projectLabel } from "../../workspace/model/tabGroups";
import { IS_MAC } from "../../../platform/tauri/platform";
import { looksLikeProject, type RecentProject } from "../../projects/model/recents";
import { searchMachineChats } from "../../connections/model/machineSearch";
import {
  cancelProjectSearch,
  searchProject,
  type OpenFileFn,
} from "../model/search";
import { type Session } from "../../sessions/model/session";
import {
  cancelSessionSearch,
  searchSessions,
  type SessionSummary,
} from "../../sessions/data/sessionStore";

const SCOPES: { id: SearchScope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "conversations", label: "Conversations" },
  { id: "files", label: "Files" },
  { id: "projects", label: "Projects" },
];

type Props = {
  tabbed?: boolean;
  open: boolean;
  cwd: string;
  recents: RecentProject[];
  history: SessionSummary[];
  sessions: Session[];
  focusToken?: number;
  besideRail?: boolean;
  compactRail?: boolean;
  onClose: () => void;
  onToggleSidebar?: () => void;
  onOpenFile: OpenFileFn;
  onOpenSession: (sessionId: string, blockId?: string, query?: string) => void;
  onOpenProject: (path: string) => void;
  /** Chats in the archive are found too, and marked. */
  includeArchived?: boolean;
  /** Names the project a chat is in, and its machine. */
  placeOf?: (cwd: string) => string;
};

export function SearchView({
  tabbed = false,
  open,
  cwd,
  recents,
  history,
  sessions,
  focusToken = 0,
  besideRail = false,
  compactRail = false,
  onClose,
  onToggleSidebar,
  onOpenFile,
  onOpenSession,
  onOpenProject,
  includeArchived = false,
  placeOf = projectLabel,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const activeProjectSearchId = useRef<string | null>(null);
  const activeSessionOwner = useRef<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [active, setActive] = useState(0);
  const [files, setFiles] = useState(() => peekProjectFiles(cwd) ?? []);
  const [contentHits, setContentHits] = useState<AppSearchHit[]>([]);
  const [remoteHits, setRemoteHits] = useState<AppSearchHit[]>([]);
  const [machineHits, setMachineHits] = useState<AppSearchHit[]>([]);
  const [contentTruncated, setContentTruncated] = useState(false);
  const [sessionTruncated, setSessionTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inProject = looksLikeProject(cwd);
  const trimmed = query.trim();
  const truncated = contentTruncated || sessionTruncated;

  useEffect(() => {
    if (!open || tabbed) return;
    setQuery("");
    setScope("all");
    setActive(0);
    setContentHits([]);
    setRemoteHits([]);
    setMachineHits([]);
    setContentTruncated(false);
    setSessionTruncated(false);
    setError(null);
  }, [open, tabbed]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      // What was looked for before is there to see, and gone when you type.
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, focusToken]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!looksLikeProject(cwd)) {
      setFiles([]);
      return;
    }
    const cached = peekProjectFiles(cwd);
    if (cached) setFiles(cached);
    let cancelled = false;
    void loadProjectFiles(cwd).then((next) => {
      if (!cancelled) setFiles(next);
    });
    return () => {
      cancelled = true;
    };
  }, [cwd, open]);

  const conversationRows = useMemo(
    () => conversationRowsFrom(history, sessions),
    [history, sessions],
  );
  const fileHits = useMemo(
    () =>
      trimmed && inProject
        ? hitsFromFileRanks(
            rankProjectFiles(files, trimmed, recentOpenedFiles(cwd), 40),
          )
        : [],
    [cwd, files, inProject, trimmed],
  );
  const titleHits = useMemo(
    () => (trimmed ? searchConversationTitles(conversationRows, trimmed) : []),
    [conversationRows, trimmed],
  );
  const liveMessageHits = useMemo(
    () =>
      trimmed
        ? searchSessionMessages(
            sessions.map((session) => ({
              id: session.id,
              cwd: session.cwd,
              harness: session.harness,
              title: session.title,
              updatedAt: Date.now(),
              blocks: session.blocks,
            })),
            trimmed,
          )
        : [],
    [sessions, trimmed],
  );
  const projectHits = useMemo(
    () => (trimmed ? searchRecentProjects(recents, trimmed) : []),
    [recents, trimmed],
  );

  useEffect(() => {
    if (!open || !trimmed) {
      setRemoteHits([]);
      setMachineHits([]);
      setContentHits([]);
      setSessionTruncated(false);
      setContentTruncated(false);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const jobs: Promise<void>[] = [];
      const wantSessions = scope === "all" || scope === "conversations";
      const wantFiles = scope === "all" || scope === "files";

      if (wantSessions) {
        const searchOwner = crypto.randomUUID();
        activeSessionOwner.current = searchOwner;
        setLoading(true);
        jobs.push(
          searchMachineChats(trimmed).then(
            ({ hits }) => {
              if (!cancelled)
                setMachineHits(
                  hitsFromSessionSearch(
                    hits.filter((hit) => includeArchived || !hit.archived),
                  ),
                );
            },
            () => {
              if (!cancelled) setMachineHits([]);
            },
          ),
          searchSessions({ query: trimmed, searchOwner, includeArchived })
            .then((result) => {
              if (cancelled) return;
              setRemoteHits(hitsFromSessionSearch(result.hits));
              setSessionTruncated(result.truncated);
            })
            .catch(() => {
              if (cancelled) return;
              setRemoteHits([]);
              setSessionTruncated(false);
            })
            .finally(() => {
              if (activeSessionOwner.current === searchOwner) {
                activeSessionOwner.current = null;
              }
            }),
        );
      } else {
        setRemoteHits([]);
        setMachineHits([]);
        setSessionTruncated(false);
      }

      if (wantFiles && looksLikeProject(cwd)) {
        const searchId = crypto.randomUUID();
        activeProjectSearchId.current = searchId;
        setLoading(true);
        jobs.push(
          searchProject({
            cwd,
            query: trimmed,
            searchId,
          })
            .then((result) => {
              if (cancelled) return;
              setContentHits(hitsFromContentMatches(result.matches));
              setContentTruncated(result.truncated);
              setError(null);
            })
            .catch((err: unknown) => {
              if (cancelled) return;
              setContentHits([]);
              setContentTruncated(false);
              setError(err instanceof Error ? err.message : String(err));
            })
            .finally(() => {
              if (activeProjectSearchId.current === searchId) {
                activeProjectSearchId.current = null;
              }
            }),
        );
      } else {
        setContentHits([]);
        setContentTruncated(false);
      }

      void Promise.all(jobs).then(() => {
        if (!cancelled) setLoading(false);
      });
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      const searchOwner = activeSessionOwner.current;
      activeSessionOwner.current = null;
      if (searchOwner) {
        void cancelSessionSearch(searchOwner).catch(() => undefined);
      }
      const searchId = activeProjectSearchId.current;
      activeProjectSearchId.current = null;
      if (searchId) {
        void cancelProjectSearch(cwd, searchId).catch(() => undefined);
      }
    };
  }, [cwd, includeArchived, open, scope, trimmed]);

  const hits = useMemo(() => {
    if (!trimmed) return [];
    return flattenGrouped(
      groupHits(
        mergeHits(
          titleHits,
          liveMessageHits,
          remoteHits,
          machineHits,
          fileHits,
          contentHits,
          projectHits,
        ),
        scope,
      ),
    );
  }, [
    contentHits,
    fileHits,
    liveMessageHits,
    machineHits,
    projectHits,
    remoteHits,
    scope,
    titleHits,
    trimmed,
  ]);

  const activeHit = hits[active] ?? null;

  useEffect(() => {
    setActive(0);
  }, [trimmed, scope]);

  useEffect(() => {
    if (active >= hits.length) setActive(0);
  }, [active, hits.length]);

  const openHit = (hit: AppSearchHit | null) => {
    if (!hit) return;
    if (hit.kind === "file") {
      onOpenFile(hit.path, undefined, { exact: true });
    } else if (hit.kind === "content") {
      onOpenFile(
        hit.path,
        { line: hit.line, column: hit.column },
        { exact: true },
      );
    } else if (hit.kind === "conversation") {
      onOpenSession(hit.sessionId);
    } else if (hit.kind === "message") {
      onOpenSession(hit.sessionId, hit.blockId, trimmed);
    } else onOpenProject(hit.path);
    onClose();
  };

  const onQueryKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (hits.length === 0) return;
      setActive((index) => (index + 1) % hits.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (hits.length === 0) return;
      setActive((index) => (index - 1 + hits.length) % hits.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      openHit(activeHit);
    }
  };

  if (!open) return null;

  const empty = !trimmed;
  const noResults = !empty && hits.length === 0 && !loading;
  const limitNotice = truncated ? (
    <p className="px-2.5 py-1 text-[11px] text-content/45">
      Results limited to the first matches
    </p>
  ) : null;

  return (
    <div
      role="search"
      aria-label="Search"
      data-app-search
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      <div
        className="flex h-10 shrink-0 select-none items-center border-b border-stroke"
        data-tauri-drag-region="deep"
      >
        {!tabbed && IS_MAC && compactRail ? <div className="w-4 shrink-0" /> : null}
        {!tabbed && IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
        {tabbed || besideRail ? null : (
          <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
        )}
        <label className="flex min-w-0 flex-1 items-center gap-2 px-3 text-content/50">
          <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onQueryKeyDown}
            placeholder="Search everything..."
            aria-label="Search"
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            data-tauri-drag-region="false"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-content outline-none select-text placeholder:text-content/40"
          />
          {loading ? (
            <LoaderCircle
              className="size-3.5 shrink-0 animate-spin text-content/35"
              strokeWidth={1.75}
            />
          ) : null}
        </label>
        {!tabbed && !IS_MAC ? <WindowControls /> : null}
      </div>

      <div className="flex h-9 shrink-0 items-center gap-px border-b border-stroke px-3">
        {SCOPES.map((item) => {
          const selected = scope === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={selected}
              // The arrow keys and Enter stay with the field.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setScope(item.id)}
              className={`rounded-md px-2 py-1 text-[12px] ${
                selected
                  ? "bg-selection text-content"
                  : "text-content/50 hover:bg-content/5 hover:text-content"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div
        ref={lockOverscroll}
        className={
          empty
            ? "flex min-h-0 flex-1 items-center justify-center overflow-y-auto overscroll-none"
            : "min-h-0 flex-1 overflow-y-auto overscroll-none px-1.5 py-1.5"
        }
      >
        {empty ? (
          <EmptyState />
        ) : error && hits.length === 0 ? (
          <p className="px-2 py-1.5 text-[12px] text-red-400">{error}</p>
        ) : noResults ? (
          <>
            <p className="px-2 py-1.5 text-[12px] text-content/50">No results</p>
            {limitNotice}
          </>
        ) : (
          <>
            {limitNotice}
            <ResultList
              hits={hits}
              active={active}
              query={trimmed}
              placeOf={placeOf}
              onActive={setActive}
              onOpen={openHit}
            />
          </>
        )}
      </div>
    </div>
  );
}

const EMPTY_DOT_COLS = 27;
const EMPTY_DOT_ROWS = 19;

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center px-6 pb-24">
      <div className="relative mb-2 grid h-48 w-72 place-items-center">
        <div
          className="grid gap-[7px] opacity-[0.14] [mask-image:radial-gradient(ellipse_72%_68%_at_50%_50%,#000_18%,transparent_76%)]"
          style={{
            gridTemplateColumns: `repeat(${EMPTY_DOT_COLS}, minmax(0, 1fr))`,
          }}
        >
          {Array.from(
            { length: EMPTY_DOT_COLS * EMPTY_DOT_ROWS },
            (_, index) => (
              <span
                key={index}
                className="mx-auto size-[3px] rounded-full bg-content"
              />
            ),
          )}
        </div>
        <div className="absolute grid size-14 place-items-center rounded-2xl bg-content/6 backdrop-blur-sm">
          <Search className="size-6 text-content/50" strokeWidth={1.75} />
        </div>
      </div>

      <p className="max-w-xs text-center text-[13px] text-content/45">
        Find files, conversations, messages, and projects.
      </p>
    </div>
  );
}

function ResultList({
  hits,
  active,
  query,
  placeOf,
  onActive,
  onOpen,
}: {
  hits: AppSearchHit[];
  active: number;
  query: string;
  placeOf: (cwd: string) => string;
  onActive: (index: number) => void;
  onOpen: (hit: AppSearchHit) => void;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);
  const pointer = useRef({ x: Number.NaN, y: Number.NaN, allow: false });
  const fromPointer = useRef(false);

  useEffect(() => {
    pointer.current.allow = false;
  }, [hits]);

  useEffect(() => {
    if (fromPointer.current) {
      fromPointer.current = false;
      return;
    }
    pointer.current.allow = false;
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onListMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (
      event.clientX === pointer.current.x &&
      event.clientY === pointer.current.y
    ) {
      return;
    }
    pointer.current = { x: event.clientX, y: event.clientY, allow: true };
  };

  const onRowEnter = (index: number) => {
    if (!pointer.current.allow) return;
    fromPointer.current = true;
    onActive(index);
  };

  return (
    <div
      role="listbox"
      aria-label="Search results"
      onMouseMove={onListMouseMove}
    >
      {hits.map((hit, index) => {
        const highlighted = index === active;
        const row = rowCopy(hit, query, placeOf);
        return (
          <button
            key={hit.id}
            ref={highlighted ? activeRef : undefined}
            type="button"
            role="option"
            aria-selected={highlighted}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => onRowEnter(index)}
            onClick={() => onOpen(hit)}
            className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] leading-none ${
              highlighted ? "bg-selection text-content" : "text-content"
            }`}
          >
            <span className="grid size-4 shrink-0 place-items-center">
              {row.icon}
            </span>
            <span className="min-w-0 flex-1 truncate leading-label">{row.title}</span>
            {row.meta ? (
              <span
                className={`min-w-0 max-w-[45%] truncate leading-label text-content/40 ${row.path ? "font-mono text-[11px]" : "text-[12px]"}`}
              >
                {row.meta}
              </span>
            ) : null}
            {row.archived ? (
              <span className="shrink-0 rounded bg-content/8 px-1.5 py-1 text-[11px] text-content/50">
                archived
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function rowCopy(
  hit: AppSearchHit,
  query: string,
  placeOf: (cwd: string) => string,
): {
  icon: ReactNode;
  title: ReactNode;
  meta: string;
  path?: boolean;
  archived?: boolean;
} {
  if (hit.kind === "conversation") {
    return {
      icon: <HarnessIcon harness={hit.harness} className="size-3.5" />,
      title: <MatchText text={hit.title} positions={hit.positions} active />,
      meta: placeOf(hit.cwd),
      archived: hit.archived,
    };
  }
  if (hit.kind === "message") {
    return {
      icon: (
        <MessageSquare
          className="size-3.5 text-content/55"
          strokeWidth={1.75}
        />
      ),
      title: <Highlight text={withoutMarks(hit.preview, query) || hit.title} query={query} />,
      meta: hit.title,
      archived: hit.archived,
    };
  }
  if (hit.kind === "file") {
    return {
      icon: <FileTypeIcon name={hit.name} isDir={false} size={16} />,
      title: (
        <MatchText text={hit.name} positions={namePositions(hit)} active />
      ),
      meta: hit.relative,
      path: true,
    };
  }
  if (hit.kind === "content") {
    return {
      icon: <FileTypeIcon name={hit.name} isDir={false} size={16} />,
      title: <Highlight text={hit.preview} query={query} />,
      meta: `${hit.relative}:${hit.line}`,
      path: true,
    };
  }
  return {
    icon: (
      <ProjectLogoIcon
        path={hit.path}
        className="size-3.5 rounded-sm"
        fallback={Folder}
      />
    ),
    title: <MatchText text={hit.name} positions={hit.positions} active />,
    meta: prettyCwd(hit.path),
    path: true,
  };
}

/** A message in one line: its bold and code marks only stay when they are part of what was asked for. */
const withoutMarks = (text: string, query: string) => (/\*\*|`/.test(query) ? text : text.replace(/\*\*|`/g, ""));

function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{text}</>;
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  if (index < 0) return <>{text}</>;
  const end = index + needle.length;
  return (
    <>
      {text.slice(0, index)}
      <span className="text-accent">{text.slice(index, end)}</span>
      {text.slice(end)}
    </>
  );
}

function namePositions(hit: {
  name: string;
  relative: string;
  positions: number[];
}) {
  const offset = Math.max(0, hit.relative.length - hit.name.length);
  return hit.positions
    .map((index) => index - offset)
    .filter((index) => index >= 0 && index < hit.name.length);
}
