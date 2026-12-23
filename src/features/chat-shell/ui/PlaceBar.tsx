import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { fuzzyMatch } from "../../../shared/lib/fuzzy";
import { prettyCwd } from "../../../shared/lib/paths";
import { LAYER } from "../../../shared/lib/layers";
import { Popover } from "../../../shared/ui/Popover";
import { useProjectBranchesState } from "../../source-control/hooks/useProjectBranches";
import { listWorktrees, type Worktree } from "../../source-control/model/worktrees";
import { shortAge } from "../model/chatGroups";
import { ProjectIcon } from "./ProjectIcon";
import { ShellIcon } from "./ShellIcon";
import { useShell } from "./ShellContext";

const PILL =
  "flex h-7 min-w-0 cursor-default items-center gap-1.5 rounded-[7px] px-2 text-[13px] text-cs-muted outline-none enabled:hover:bg-cs-selected enabled:hover:text-cs-text aria-expanded:bg-cs-selected aria-expanded:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local disabled:opacity-60";

/** The chat box's top line: which project, and which branch. */
export function PlaceBar({ sessionId, cwd, workCwd, branch, started, enabled, trailing, onClose }: {
  sessionId: string; cwd: string; workCwd: string; branch?: string;
  /** A chat keeps its folder once it has started. */
  started: boolean; enabled: boolean; trailing?: ReactNode; onClose: () => void;
}) {
  const shell = useShell()!;
  const project = shell.projectOf(cwd);
  const [open, setOpen] = useState<"project" | "branch" | null>(null);
  const place = useRef<HTMLButtonElement>(null);
  const line = useRef<HTMLButtonElement>(null);
  const state = useProjectBranchesState(workCwd || cwd, !!project?.repo);
  const current = branch || state.branches?.current || null;
  const close = () => {
    setOpen(null);
    onClose();
  };
  return (
    <div data-place-bar className="flex min-w-0 items-center gap-1 px-2 pt-2">
      <button
        ref={place} type="button" className={PILL} disabled={!enabled} aria-haspopup="listbox" aria-expanded={open === "project"}
        title={project ? project.path : "This chat has no project"} data-place-project
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen(open === "project" ? null : "project")}
      >
        {project ? <ProjectIcon project={project} size={14} /> : <ShellIcon name="chat" size={14} />}
        <span className="max-w-52 truncate">{project?.name ?? "No project"}</span>
        <ShellIcon name="down" size={12} className="text-cs-faint" />
      </button>
      {project?.repo ? (
        <button
          ref={line} type="button" className={`${PILL} font-mono text-xs`} disabled={!enabled} aria-haspopup="listbox" aria-expanded={open === "branch"}
          title={workCwd && workCwd !== cwd ? `Works in ${prettyCwd(workCwd)}` : "Branch"} data-place-branch
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setOpen(open === "branch" ? null : "branch")}
        >
          <ShellIcon name="branch" size={14} />
          <span className="max-w-60 truncate">{current ?? "no branch"}</span>
          <ShellIcon name="down" size={12} className="text-cs-faint" />
        </button>
      ) : null}
      <span className="flex-1" />
      {trailing}
      {open === "project" ? <ProjectMenu anchor={place.current!} sessionId={sessionId} current={project?.key} started={started} onClose={close} /> : null}
      {open === "branch" && project ? (
        <BranchMenu anchor={line.current!} sessionId={sessionId} cwd={cwd} current={current} started={started} onClose={close} />
      ) : null}
    </div>
  );
}

const ROW = "flex w-full cursor-default items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-cs-text outline-none";

/** Arrow keys and Return over a list whose first field keeps the focus. */
function useList(count: number, pick: (index: number) => void) {
  const [active, setActive] = useState(0);
  const at = Math.min(active, Math.max(count - 1, 0));
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive((at + (event.key === "ArrowDown" ? 1 : count - 1)) % Math.max(count, 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (count > 0) pick(at);
    }
  };
  return { at, setActive, onKeyDown };
}

function ProjectMenu({ anchor, sessionId, current, started, onClose }: {
  anchor: HTMLElement; sessionId: string; current?: string; started: boolean; onClose: () => void;
}) {
  const shell = useShell()!;
  const [query, setQuery] = useState("");
  const rows = [
    ...shell.projects.filter((project) => !query.trim() || fuzzyMatch(query.trim(), project.name)),
    ...(query.trim() ? [] : [null]),
  ];
  const pick = (index: number) => {
    const project = rows[index];
    onClose();
    if ((project?.key ?? undefined) !== current) shell.moveChat(sessionId, project?.path ?? null);
  };
  const { at, setActive, onKeyDown } = useList(rows.length, pick);
  return (
    <Popover anchor={anchor} side="bottom" align="start" gap={6} width={300} layer={LAYER.popover} rounded="rounded-xl" onDismiss={onClose} onKeyDown={onKeyDown} role="dialog" aria-label="Project">
      <div className="flex max-h-[min(420px,60vh)] flex-col bg-cs-raised p-1.5">
        <SearchRow value={query} onChange={setQuery} placeholder={started ? "Start a chat in another project" : "Find a project"} />
        <div role="listbox" aria-label="Projects" className="cs-scroll min-h-0 overflow-y-auto border-t border-cs-line pt-1.5">
          {rows.map((project, i) => (
            <button
              key={project?.key ?? "none"} type="button" role="option" aria-selected={i === at} onPointerMove={() => setActive(i)} onClick={() => pick(i)}
              className={`${ROW} h-9 ${i === at ? "bg-cs-selected" : ""}`}
            >
              {project ? <ProjectIcon project={project} /> : <ShellIcon name="chat" className="text-cs-muted" />}
              <span className="min-w-0 flex-1 truncate">{project?.name ?? "No project"}</span>
              {(project?.key ?? undefined) === current ? <ShellIcon name="check" size={15} /> : null}
            </button>
          ))}
        </div>
        <button
          type="button" onClick={() => { onClose(); shell.addProject(); }}
          className={`${ROW} mt-1.5 h-9 border-t border-cs-line text-cs-muted hover:text-cs-text`}
        >
          <ShellIcon name="plus" />
          Open a folder as a project
        </button>
      </div>
    </Popover>
  );
}

function SearchRow({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <label className="flex h-10 shrink-0 items-center gap-2.5 px-2.5 text-cs-faint">
      <ShellIcon name="search" size={15} />
      <input
        autoFocus value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-cs-text outline-none placeholder:text-cs-faint"
      />
    </label>
  );
}

type BranchRow = { kind: "branch"; name: string; note: string; needs: boolean; current: boolean } | { kind: "new"; name: string };

function BranchMenu({ anchor, sessionId, cwd, current, started, onClose }: {
  anchor: HTMLElement; sessionId: string; cwd: string; current: string | null; started: boolean; onClose: () => void;
}) {
  const shell = useShell()!;
  const { branches } = useProjectBranchesState(cwd, true);
  const [trees, setTrees] = useState<Worktree[]>([]);
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<{ name: string; create: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    void listWorktrees(cwd).then((found) => live && setTrees(found.worktrees), () => undefined);
    return () => {
      live = false;
    };
  }, [cwd]);
  const text = query.trim();
  const home = shell.projectOf(cwd);
  const mainBranch = branches?.current ?? "main";
  const rows = useMemo<BranchRow[]>(() => {
    const now = Date.now();
    const mine = shell.chats.filter((chat) => !chat.archived && shell.projectOf(chat.cwd)?.key === home?.key);
    const list = (branches?.branches ?? []).filter((entry) => !entry.remote).map((entry): BranchRow & { kind: "branch" } => {
      const on = mine.filter((chat) => chat.branch === entry.name);
      const needs = on.some((chat) => shell.stateOf(chat.id) === "needs");
      const tree = trees.find((item) => item.branch === entry.name && !item.missing);
      const last = Math.max(0, ...on.map((chat) => chat.updatedAt));
      const count = on.length === 1 ? "1 chat" : `${on.length} chats`;
      const age = shortAge(last, now);
      return {
        kind: "branch", name: entry.name, current: entry.name === current, needs,
        note: needs ? `${count}, needs you` : tree?.isMain ? `checked out in ${prettyCwd(tree.path)}` : on.length > 0 ? `${count}, ${age === "now" ? "now" : `${age} ago`}` : "no chats",
      };
    });
    list.sort((a, b) => Number(b.current) - Number(a.current));
    const found = text ? list.filter((row) => fuzzyMatch(text, row.name)) : list;
    const taken = (branches?.branches ?? []).some((entry) => entry.name === text);
    return [...found, ...(taken ? [] : [{ kind: "new" as const, name: text }])];
  }, [branches, trees, text, current, shell, home?.key]);

  const go = async (act: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await act();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };
  const pick = (index: number) => {
    const row = rows[index];
    if (!row || busy) return;
    if (row.kind === "branch" && row.current) return onClose();
    if (row.kind === "new" && !row.name) {
      setError("Type a name for the new branch first.");
      field.current?.focus();
      return;
    }
    const create = row.kind === "new";
    if (started) setAsking({ name: row.name, create });
    else void go(() => shell.chatOnBranch(sessionId, row.name, create));
  };
  const { at, setActive, onKeyDown } = useList(rows.length, pick);
  return (
    <Popover anchor={anchor} side="bottom" align="start" gap={6} width={420} rounded="rounded-xl" onDismiss={onClose} onKeyDown={asking ? undefined : onKeyDown} role="dialog" aria-label="Branch" data-branch-menu>
      <div className="flex max-h-[min(460px,64vh)] flex-col bg-cs-raised p-1.5">
        {asking ? (
          <div className="flex flex-col gap-3 p-3">
            <div>
              <h3 className="text-sm font-medium leading-[22px] text-cs-text">Open a chat on {asking.name}?</h3>
              <p className="text-[13px] leading-[18px] text-cs-muted">This chat stays on {current ?? "its branch"}. A chat keeps one working folder for its whole life.</p>
            </div>
            <div className="flex gap-2">
              <button
                autoFocus type="button" disabled={busy} onClick={() => void go(() => shell.newChatOnBranch(sessionId, asking.name, asking.create, true))}
                className="h-[30px] cursor-default rounded-lg bg-cs-text px-3 text-[13px] font-medium text-cs-canvas outline-none focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-60"
              >
                Bring a recap
              </button>
              <button
                type="button" disabled={busy} onClick={() => void go(() => shell.newChatOnBranch(sessionId, asking.name, asking.create, false))}
                className="h-[30px] cursor-default rounded-lg bg-cs-selected px-3 text-[13px] font-medium text-cs-text outline-none focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-60"
              >
                Start empty
              </button>
            </div>
          </div>
        ) : (
          <>
            <label className="flex h-10 shrink-0 items-center gap-2.5 px-2.5 text-cs-faint">
              <ShellIcon name="search" size={15} />
              <input
                ref={field} autoFocus value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); setError(null); }}
                placeholder="Find a branch, or type a new name" aria-label="Find a branch, or type a new name"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-cs-text outline-none placeholder:text-cs-faint"
              />
            </label>
            <div role="listbox" aria-label="Branches" className="cs-scroll min-h-0 overflow-y-auto border-t border-cs-line pt-1.5">
              {rows.map((row, i) =>
                row.kind === "branch" ? (
                  <button
                    key={row.name} type="button" role="option" aria-selected={i === at} disabled={busy} onPointerMove={() => setActive(i)} onClick={() => pick(i)}
                    className={`${ROW} h-[34px] ${i === at ? "bg-cs-selected" : ""}`}
                  >
                    <ShellIcon name="branch" size={13} className="text-cs-muted" />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{row.name}</span>
                    <span className={`max-w-48 shrink-0 truncate text-[13px] ${row.needs ? "text-cs-wait" : "text-cs-faint"}`}>{row.note}</span>
                    <span className="w-4">{row.current ? <ShellIcon name="check" size={15} /> : null}</span>
                  </button>
                ) : (
                  <button
                    key="new" type="button" role="option" aria-selected={i === at} disabled={busy} onPointerMove={() => setActive(i)} onClick={() => pick(i)}
                    className={`mt-1.5 flex w-full cursor-default flex-col rounded-lg border-t border-cs-line px-2.5 py-2 text-left outline-none ${i === at ? "bg-cs-selected" : ""}`}
                  >
                    <span className="flex items-center gap-2.5 text-[13px] text-cs-text">
                      <ShellIcon name="plus" size={14} />
                      {row.name ? <>New branch <span className="font-mono text-xs">{row.name}</span> from {mainBranch}</> : `New branch from ${mainBranch}`}
                    </span>
                    <span className="pl-6 text-[13px] leading-[18px] text-cs-muted">{started ? "Opens a new chat in its own worktree" : "This chat gets its own worktree"}</span>
                  </button>
                ),
              )}
            </div>
          </>
        )}
        {error ? <p role="alert" className="px-2.5 py-2 text-xs leading-[18px] text-cs-bad">{error}</p> : null}
        {busy ? <p role="status" className="px-2.5 py-2 text-xs text-cs-muted">Setting up its folder…</p> : null}
      </div>
    </Popover>
  );
}
