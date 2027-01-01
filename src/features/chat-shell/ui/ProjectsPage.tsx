import { useEffect, useMemo, useState, type ReactNode } from "react";
import { prettyCwd } from "../../../shared/lib/paths";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { shortAge } from "../model/chatGroups";
import { HeadButton, OnMachine, type ShellProject } from "./ChatSidebar";
import { ProjectIcon } from "./ProjectIcon";
import { ShellIcon } from "./ShellIcon";

/** Every project, pinned or not, and the ones taken out of the sidebar. */
export function ProjectsPage({ projects, removed, pinned, openedAt, chats, projectOf, onOpen, onPin, onMenu, onPutBack, onNew }: {
  projects: readonly ShellProject[];
  /** Taken out of the sidebar. Their folders and chats are still there. */
  removed: readonly ShellProject[];
  /** The keys of the pinned ones. */
  pinned: ReadonlySet<string>;
  /** When a project was last opened, by its key. */
  openedAt: ReadonlyMap<string, number>;
  chats: readonly SessionSummary[];
  projectOf: (cwd: string) => ShellProject | null;
  onOpen: (path: string) => void;
  onPin: (path: string) => void;
  onMenu: (path: string, x: number, y: number) => void;
  onPutBack: (path: string) => void;
  onNew: () => void;
}) {
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const used = useMemo(() => {
    const found = new Map<string, { count: number; at: number }>();
    for (const chat of chats) {
      const key = chat.archived || chat.sidebarHidden ? undefined : projectOf(chat.cwd)?.key;
      if (key === undefined) continue;
      const known = found.get(key) ?? { count: 0, at: 0 };
      found.set(key, { count: known.count + 1, at: Math.max(known.at, chat.updatedAt) });
    }
    return found;
  }, [chats, projectOf]);
  const lastUsed = (key: string) => Math.max(used.get(key)?.at ?? 0, openedAt.get(key) ?? 0);
  const needle = query.trim().toLowerCase();
  const found = (list: readonly ShellProject[]) => list.filter((project) => !needle || `${project.name} ${prettyCwd(project.path)}`.toLowerCase().includes(needle));
  const shown = found(projects);
  const top = shown.filter((project) => pinned.has(project.key));
  const rest = shown.filter((project) => !pinned.has(project.key)).sort((a, b) => lastUsed(b.key) - lastUsed(a.key));
  const gone = found(removed);

  const row = (project: ShellProject, inSidebar: boolean) => {
    const count = used.get(project.key)?.count ?? 0;
    const at = lastUsed(project.key);
    const on = pinned.has(project.key);
    return (
      <li key={project.key} data-projects-row={project.key} className="group/row relative flex items-center rounded-[9px] pr-2 hover:bg-cs-selected/55">
        <button
          type="button" onClick={() => onOpen(project.path)}
          onContextMenu={(event) => {
            if (!inSidebar) return;
            event.preventDefault();
            onMenu(project.path, event.clientX, event.clientY);
          }}
          className="flex h-[54px] min-w-0 flex-1 cursor-default items-center gap-3.5 rounded-[9px] px-3 text-left outline-none focus-visible:ring-1 focus-visible:ring-cs-local"
        >
          <ProjectIcon project={project} size={18} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-sm font-medium leading-5">
              <span className="truncate">{project.name}</span>
              {project.machine ? <OnMachine machine={project.machine} /> : null}
            </span>
            <span title={prettyCwd(project.path)} className="block truncate font-mono text-xs leading-[18px] text-cs-faint">{prettyCwd(project.path)}</span>
          </span>
          <span className="w-16 shrink-0 text-right text-[13px] text-cs-muted">{count === 0 ? "" : count === 1 ? "1 chat" : `${count} chats`}</span>
          <span className="w-10 shrink-0 text-right text-xs tabular-nums text-cs-faint">{at ? shortAge(at, now) : ""}</span>
        </button>
        <span className="flex w-[104px] shrink-0 items-center justify-end gap-1">
          {inSidebar ? (
            <>
              <HeadButton icon="pin" label={`${on ? "Unpin" : "Pin"} ${project.name}`} active={on} onClick={() => onPin(project.path)} />
              <HeadButton icon="more" label={`Actions for ${project.name}`} onClick={(event) => {
                const r = event.currentTarget.getBoundingClientRect();
                onMenu(project.path, r.right - 210, r.bottom + 4);
              }} />
            </>
          ) : (
            <button type="button" aria-label={`Put ${project.name} back`} onClick={() => onPutBack(project.path)} className="h-7 cursor-default rounded-md px-2.5 text-[13px] text-cs-muted outline-none hover:bg-cs-selected hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Put back</button>
          )}
        </span>
      </li>
    );
  };
  const section = (label: string, list: readonly ShellProject[], inSidebar: boolean, note?: ReactNode) =>
    list.length ? (
      <section aria-label={label} className="pt-7">
        <h2 className="flex h-7 items-center gap-2 px-3 text-[13px] text-cs-muted">{label}<span className="text-cs-faint">{list.length}</span></h2>
        {note}
        <ul className="flex flex-col gap-px">{list.map((project) => row(project, inSidebar))}</ul>
      </section>
    ) : null;

  return (
    <div data-projects-page className="cs-canvas cs-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-8 text-cs-text">
      <div className="mx-auto w-full max-w-[860px] pb-12 pt-4">
        <header className="flex items-center gap-3">
          <h1 className="flex-1 text-[22px] font-medium leading-8 tracking-[-0.01em]">Projects</h1>
          <label className="flex h-[34px] w-60 min-w-0 items-center gap-2.5 rounded-lg bg-cs-raised px-3 text-cs-faint">
            <ShellIcon name="search" size={14} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a project" aria-label="Find a project" className="min-w-0 flex-1 bg-transparent text-[13px] text-cs-text outline-none placeholder:text-cs-faint" />
          </label>
          <button type="button" onClick={onNew} className="flex h-[34px] shrink-0 cursor-default items-center gap-2 rounded-lg bg-cs-raised px-3 text-[13px] outline-none hover:bg-cs-selected focus-visible:ring-1 focus-visible:ring-cs-local">
            <ShellIcon name="plus" size={14} />New project
          </button>
        </header>
        {section("Pinned", top, true)}
        {section(top.length ? "Not pinned" : "All projects", rest, true)}
        {section("Removed from the sidebar", gone, false, <p className="px-3 pb-2 text-xs leading-[18px] text-cs-faint">Their folders and chats are still there.</p>)}
        {shown.length + gone.length === 0 ? (
          <p className="px-3 pt-10 text-[13px] text-cs-muted">{needle ? "Nothing matches." : "No projects yet. Open a folder to start one."}</p>
        ) : null}
      </div>
    </div>
  );
}
