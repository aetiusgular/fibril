import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { gitBranches, type ProjectFile } from "../../../platform/tauri/fs";
import { MOD } from "../../../platform/tauri/platform";
import { fuzzyMatch } from "../../../shared/lib/fuzzy";
import { LAYER } from "../../../shared/lib/layers";
import { Popover } from "../../../shared/ui/Popover";
import { loadProjectFiles, rankProjectFiles, recentOpenedFiles } from "../../files/model/fileIndex";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { sessionDisplayTitle } from "../../sessions/model/session";
import { shortAge, type ChatState } from "../model/chatGroups";
import type { ShellProject } from "./ChatSidebar";
import { HeadButton } from "./ChatSidebar";
import type { StripTab } from "./PaneStrip";
import { ProjectIcon } from "./ProjectIcon";
import { ShellIcon, type ShellIconName } from "./ShellIcon";
import { StateDot } from "./StateDot";

export type NewTabKind = "terminal" | "browser" | "markdown" | "emulator";
const KINDS: { id: NewTabKind; icon: ShellIconName; label: string }[] = [
  { id: "terminal", icon: "terminal", label: "New terminal" },
  { id: "browser", icon: "globe", label: "New browser tab" },
  { id: "markdown", icon: "filePlus", label: "New markdown file" },
  { id: "emulator", icon: "phone", label: "New mobile emulator" },
];
const HIDDEN_KEY = "fibril.plusRowHidden";
function loadHidden(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** What someone typed that should open as a page: a full address or a local port. */
export function typedUrl(text: string): string | null {
  const value = text.trim();
  if (/^https?:\/\/\S+$/i.test(value)) return value;
  if (/^(localhost|127\.0\.0\.1)(:\d{1,5})?(\/\S*)?$/i.test(value)) return `http://${value}`;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|org|net|dev|io|app|ai|co|sh|me)(\/\S*)?$/i.test(value) ? `https://${value}` : null;
}

export type NewTabMenuProps = {
  anchor: HTMLElement;
  projects: readonly ShellProject[];
  /** The project the row of icons opens in: the current tab's. */
  current: ShellProject | null;
  tabs: readonly StripTab[];
  chats: readonly SessionSummary[];
  openChatIds: ReadonlySet<string>;
  stateOf: (id: string) => ChatState;
  projectOf: (cwd: string) => ShellProject | null;
  onNewChat: (path: string | null) => void;
  onNewChatOnBranch: (path: string, branch: string) => void;
  onNew: (kind: NewTabKind, path: string | null) => void;
  onOpenTab: (id: string) => void;
  onOpenChat: (id: string) => void;
  onOpenFile: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onAddProject: () => void;
  onClose: (reason?: "escape" | "outside") => void;
};

type Row = { id: string; icon: ReactNode; label: string; note?: ReactNode; sub?: string; run: () => void; project?: ShellProject };

const ITEM = "flex shrink-0 cursor-default items-center text-left outline-none";

/** The plus menu: pick a project first. The model is picked in the chat box. */
export function NewTabMenu(props: NewTabMenuProps) {
  const { projects, tabs, chats, current } = props;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [side, setSide] = useState<{ project: ShellProject; anchor: HTMLElement } | null>(null);
  const [hidden, setHidden] = useState(loadHidden);
  const [customize, setCustomize] = useState(false);
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const now = Date.now();
  const text = query.trim();
  const currentPath = current?.path;
  useEffect(() => {
    if (!text || !currentPath) return;
    let live = true;
    void loadProjectFiles(currentPath).then((found) => {
      if (live) setFiles(found);
    }, () => undefined);
    return () => {
      live = false;
    };
  }, [text !== "", currentPath]);

  const done = (run: () => void) => () => {
    props.onClose();
    run();
  };
  const openIn = (key: string) => tabs.filter((tab) => tab.projectKey === key).length;
  const projectRow = (project: ShellProject): Row => {
    const count = openIn(project.key);
    return {
      id: `project:${project.key}`, project, label: project.name,
      icon: <ProjectIcon project={project} size={17} />,
      note: (
        <span className="flex gap-3 text-xs text-cs-muted">
          {count > 0 ? <span>{count} open</span> : null}
          {project.key === current?.key ? <span className="text-cs-faint">{MOD}N</span> : null}
        </span>
      ),
      run: done(() => props.onNewChat(project.path)),
    };
  };
  const rows: Row[] = useMemo(() => {
    if (!text)
      return [
        ...projects.map(projectRow),
        {
          id: "none", label: "No project", icon: <ShellIcon name="chat" size={17} className="text-cs-muted" />,
          note: current ? null : <span className="text-xs text-cs-faint">{MOD}N</span>, run: done(() => props.onNewChat(null)),
        },
      ];
    const hit = (label: string) => fuzzyMatch(text, label);
    const best = <T,>(items: readonly T[], label: (item: T) => string, max: number) =>
      items
        .flatMap((item) => {
          const match = hit(label(item));
          return match ? [{ item, score: match.score }] : [];
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, max)
        .map((entry) => entry.item);
    const url = typedUrl(text);
    const chatTitle = (chat: SessionSummary) => sessionDisplayTitle(chat.title, chat.harness);
    return [
      ...(url
        ? [{ id: "url", label: url, sub: "Open page", icon: <ShellIcon name="globe" size={17} className="text-cs-muted" />, run: done(() => props.onOpenUrl(url)) }]
        : []),
      ...best(tabs, (tab) => tab.title, 5).map((tab): Row => ({
        id: `tab:${tab.id}`, label: tab.title, sub: "Open tab",
        icon: <span className="grid size-[17px] place-items-center">{tab.icon ? <ShellIcon name={tab.icon} size={15} className="text-cs-muted" /> : <StateDot state={tab.state} />}</span>,
        run: done(() => props.onOpenTab(tab.id)),
      })),
      ...best(projects, (project) => project.name, 4).map((project) => ({ ...projectRow(project), sub: "New chat in" })),
      ...best(chats.filter((chat) => !props.openChatIds.has(chat.id) && !chat.archived), chatTitle, 6).map((chat): Row => ({
        id: `chat:${chat.id}`, label: chatTitle(chat), sub: props.projectOf(chat.cwd)?.name ?? "Chat",
        icon: <ShellIcon name="chat" size={16} color={props.projectOf(chat.cwd)?.color} className="text-cs-muted" />,
        note: <span className="text-xs text-cs-faint">{shortAge(chat.updatedAt, now)}</span>,
        run: done(() => props.onOpenChat(chat.id)),
      })),
      ...rankProjectFiles(files, text, recentOpenedFiles(currentPath ?? ""), 6).map((file): Row => ({
        id: `file:${file.path}`, label: file.name, sub: file.relative,
        icon: <ShellIcon name="file" size={16} className="text-cs-muted" />, run: done(() => props.onOpenFile(file.path)),
      })),
    ];
    // Rebuilt on every keystroke and tab change; the callbacks are App's stable ones.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, projects, tabs, chats, files]);
  useEffect(() => setActive(0), [text]);
  const at = Math.min(active, rows.length - 1);

  const openSide = (row: Row | undefined, focus = false) => {
    if (!row?.project) return setSide(null);
    const anchor = list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.id)}"]`);
    if (anchor) setSide({ project: row.project, anchor });
    if (focus) requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-plus-side] button")?.focus());
  };
  const onKey = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSide(null);
      setActive((at + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % Math.max(rows.length, 1));
    } else if (event.key === "ArrowRight" && rows[at]?.project && !text) {
      event.preventDefault();
      openSide(rows[at], true);
    } else if (event.key === "Enter") {
      event.preventDefault();
      rows[at]?.run();
    }
  };
  useEffect(() => {
    list.current?.querySelector(`[data-row="${CSS.escape(rows[at]?.id ?? "")}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at, rows]);

  return (
    <>
      <Popover
        anchor={props.anchor} side="bottom" align="center" gap={8} width={440} rounded="rounded-xl"
        role="dialog" aria-label="New tab" data-plus-menu
        ignore="[data-plus-side],[data-plus-menu-button]"
        onDismiss={props.onClose}
        onKeyDown={onKey}
      >
        <div className="flex max-h-[min(640px,80vh)] flex-col bg-cs-raised text-cs-text">
          <div className="flex h-[46px] shrink-0 items-center border-b border-cs-line px-4">
            <input
              autoFocus value={query} onChange={(event) => setQuery(event.target.value)}
              aria-label="Search open tabs, history, files, URLs, projects"
              placeholder="Search open tabs, history, files, URLs, projects"
              className="w-full bg-transparent text-sm outline-none placeholder:text-cs-faint"
            />
          </div>
          <div className="flex h-[50px] shrink-0 items-center gap-1 border-b border-cs-line px-2">
            {KINDS.filter((kind) => customize || !hidden.has(kind.id)).map((kind) => {
              const off = hidden.has(kind.id);
              return (
                <button
                  key={kind.id} type="button" title={customize ? `${off ? "Show" : "Hide"} ${kind.label.slice(4)}` : kind.label}
                  aria-label={kind.label} aria-pressed={customize ? !off : undefined}
                  onClick={() => {
                    if (!customize) return done(() => props.onNew(kind.id, current?.path ?? null))();
                    const next = new Set(hidden);
                    if (off) next.delete(kind.id);
                    else next.add(kind.id);
                    setHidden(next);
                    try {
                      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
                    } catch {
                      // Kept until the menu closes.
                    }
                  }}
                  className={`grid h-[34px] w-11 cursor-default place-items-center rounded-lg outline-none hover:bg-cs-selected focus-visible:ring-1 focus-visible:ring-cs-local ${off ? "opacity-35" : "text-cs-text/85"} ${customize && !off ? "ring-1 ring-cs-line" : ""}`}
                >
                  <ShellIcon name={kind.icon} size={18} />
                </button>
              );
            })}
            <span className="min-w-0 flex-1 truncate pr-2 text-right text-xs text-cs-faint">
              {customize ? "Pick what shows here" : `Open in ${current?.name ?? "no project"}`}
            </span>
            <span className="flex h-[34px] items-center border-l border-cs-line pl-2">
              <HeadButton icon={customize ? "check" : "gear"} label={customize ? "Done" : "Choose what this row shows"} active={customize} onClick={() => setCustomize(!customize)} />
            </span>
          </div>
          <div ref={list} role="listbox" aria-label={text ? "Results" : "Projects"} className="cs-scroll flex min-h-0 flex-col gap-px overflow-y-auto p-1.5">
            {text ? null : <div className="flex h-7 shrink-0 items-center pl-2.5 text-xs font-medium text-cs-faint">New chat in</div>}
            {rows.map((row, i) => (
              <div
                key={row.id} data-row={row.id} role="option" aria-selected={i === at}
                onPointerMove={() => {
                  if (i !== at) setActive(i);
                  if (row.project && side?.project.key !== row.project.key) openSide(row);
                  else if (!row.project && side) setSide(null);
                }}
                className={`${ITEM} h-10 w-full rounded-lg ${i === at ? "bg-cs-selected" : ""}`}
              >
                <button type="button" tabIndex={-1} onClick={row.run} className={`${ITEM} h-full min-w-0 flex-1 gap-3 pl-2.5`}>
                  {row.icon}
                  <span className={`min-w-0 truncate text-sm ${i === at ? "font-medium" : ""}`}>{row.label}</span>
                  {row.sub ? <span className="min-w-0 flex-1 truncate text-xs text-cs-faint">{row.sub}</span> : <span className="flex-1" />}
                  {row.note}
                </button>
                {row.project ? (
                  <button
                    type="button" tabIndex={-1} aria-label={`More for ${row.label}`} aria-expanded={side?.project.key === row.project.key}
                    onClick={() => openSide(row, true)}
                    className={`${ITEM} h-full w-9 justify-center ${i === at ? "text-cs-text" : "text-cs-faint"}`}
                  >
                    <ShellIcon name="right" size={14} />
                  </button>
                ) : (
                  <span className="w-2.5" />
                )}
              </div>
            ))}
            {rows.length === 0 ? <p className="px-2.5 py-3 text-[13px] text-cs-muted">Nothing matches “{text}”.</p> : null}
          </div>
          <button
            type="button" onClick={done(props.onAddProject)}
            className={`${ITEM} h-[46px] w-full gap-3 border-t border-cs-line px-4 text-sm text-cs-muted hover:text-cs-text focus-visible:bg-cs-selected`}
          >
            <ShellIcon name="plus" />
            Open a folder as a project
          </button>
        </div>
      </Popover>
      {side ? (
        <ProjectSide
          key={side.project.key} {...props} project={side.project} anchor={side.anchor} now={now}
          onBack={() => {
            setSide(null);
            document.querySelector<HTMLElement>("[data-plus-menu] input")?.focus();
          }}
        />
      ) : null}
    </>
  );
}

const SIDE = `${ITEM} h-[34px] w-full gap-2.5 rounded-[7px] px-2.5 text-[13px] text-cs-text hover:bg-cs-selected focus-visible:bg-cs-selected`;

function ProjectSide({ project, anchor, now, onBack, ...props }: NewTabMenuProps & { project: ShellProject; now: number; onBack: () => void }) {
  const [branches, setBranches] = useState<{ current: string | null; names: string[] } | null>(null);
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState("");
  useEffect(() => {
    let live = true;
    if (project.repo)
      void gitBranches(project.path).then((found) => {
        if (live) setBranches({ current: found.current, names: found.branches.map((branch) => branch.name) });
      }, () => undefined);
    return () => {
      live = false;
    };
  }, [project.path, project.repo]);
  const recent = props.chats.filter((chat) => !chat.archived && props.projectOf(chat.cwd)?.key === project.key).slice(0, 4);
  const run = (act: () => void) => () => {
    props.onClose();
    act();
  };
  const names = (branches?.names ?? []).filter((name) => name !== branches?.current && fuzzyMatch(filter || "", name) !== null);
  return (
    <Popover
      anchor={anchor} side="right" align="start" gap={12} width={310} layer={LAYER.submenu} rounded="rounded-xl" data-plus-side
      role="menu" aria-label={project.name}
      onKeyDown={(event) => {
        event.stopPropagation();
        const all = [...event.currentTarget.querySelectorAll<HTMLElement>("button,input")];
        const i = all.indexOf(document.activeElement as HTMLElement);
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          all[(i + (event.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
        } else if ((event.key === "ArrowLeft" && document.activeElement?.tagName !== "INPUT") || event.key === "Escape") {
          event.preventDefault();
          if (picking) setPicking(false);
          else onBack();
        }
      }}
    >
      <div className="flex max-h-[70vh] flex-col bg-cs-raised p-1.5">
        {picking ? (
          <>
            <button type="button" className={SIDE} onClick={() => setPicking(false)}>
              <ShellIcon name="back" size={15} className="text-cs-muted" />
              <span className="flex-1">New chat on another branch</span>
            </button>
            <input
              autoFocus value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Find a branch" placeholder="Find a branch"
              className="mx-2.5 my-1 h-8 bg-transparent text-[13px] text-cs-text outline-none placeholder:text-cs-faint"
            />
            <div className="cs-scroll min-h-0 overflow-y-auto border-t border-cs-line pt-1">
              {names.map((name) => (
                <button key={name} type="button" className={`${SIDE} font-mono text-xs`} onClick={run(() => props.onNewChatOnBranch(project.path, name))}>
                  <ShellIcon name="branch" size={13} className="text-cs-muted" />
                  <span className="truncate">{name}</span>
                </button>
              ))}
              {names.length === 0 ? <p className="px-2.5 py-2 text-xs leading-[18px] text-cs-faint">{branches ? "No other branches." : "Reading branches…"}</p> : null}
            </div>
          </>
        ) : (
          <>
            <button type="button" role="menuitem" className={SIDE} onClick={run(() => props.onNewChat(project.path))}>
              <ShellIcon name="new" size={15} className="text-cs-muted" />
              <span className="flex-1">New chat</span>
              {branches?.current ? (
                <span className="flex min-w-0 max-w-32 items-center gap-1 font-mono text-xs text-cs-muted">
                  <ShellIcon name="branch" size={12} className="text-cs-faint" />
                  <span className="truncate">{branches.current}</span>
                </span>
              ) : null}
            </button>
            {project.repo ? (
              <button type="button" role="menuitem" className={SIDE} onClick={() => setPicking(true)}>
                <ShellIcon name="branch" size={15} className="text-cs-muted" />
                <span className="flex-1">New chat on another branch</span>
                <ShellIcon name="right" size={13} className="text-cs-faint" />
              </button>
            ) : null}
            <button type="button" role="menuitem" className={SIDE} onClick={run(() => props.onNew("terminal", project.path))}>
              <ShellIcon name="terminal" size={15} className="text-cs-muted" />
              <span className="flex-1">New terminal</span>
            </button>
            <button type="button" role="menuitem" className={SIDE} onClick={run(() => props.onNew("browser", project.path))}>
              <ShellIcon name="globe" size={15} className="text-cs-muted" />
              <span className="flex-1">New browser tab</span>
            </button>
            {recent.length > 0 ? (
              <>
                <div className="mt-1 h-px shrink-0 bg-cs-line" />
                <div className="flex h-8 shrink-0 items-center pl-2.5 pt-1 text-xs font-medium text-cs-faint">Recent chats</div>
                {recent.map((chat) => {
                  const open = props.openChatIds.has(chat.id);
                  const state = props.stateOf(chat.id);
                  return (
                    <button key={chat.id} type="button" role="menuitem" className={`${SIDE} h-8`} onClick={run(() => props.onOpenChat(chat.id))}>
                      <span className="min-w-0 flex-1 truncate">{sessionDisplayTitle(chat.title, chat.harness)}</span>
                      {state === "idle" ? null : <StateDot state={state} />}
                      <span className="text-xs text-cs-faint">{open ? "open" : shortAge(chat.updatedAt, now)}</span>
                    </button>
                  );
                })}
              </>
            ) : null}
          </>
        )}
      </div>
    </Popover>
  );
}
