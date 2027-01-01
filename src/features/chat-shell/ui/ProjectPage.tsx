import { useEffect, useMemo, useState, type ReactNode } from "react";
import { prettyCwd } from "../../../shared/lib/paths";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { HARNESS_TITLE, sessionDisplayTitle } from "../../sessions/model/session";
import { sessionModelLabel } from "../../sessions/model/models";
import { projectKey } from "../../../shared/lib/paths";
import { shortAge, type ChatState } from "../model/chatGroups";
import { Filter } from "./AgentsPage";
import { HeadButton, type ShellProject } from "./ChatSidebar";
import { ProjectIcon } from "./ProjectIcon";
import { ShellIcon } from "./ShellIcon";
import { StateDot, stateLabel } from "./StateDot";

export type ProjectTab = "chats" | "instructions" | "scheduled" | "files";
const TABS: { id: ProjectTab; label: string }[] = [
  { id: "chats", label: "Chats" },
  { id: "instructions", label: "Instructions" },
  { id: "scheduled", label: "Scheduled" },
  { id: "files", label: "Files" },
];

/** One project: its chats, its instructions, what it runs on a schedule, and its files. */
export function ProjectPage({ path, project, chats, stateOf, tab, onTab, composer, pinned, onPin, onMenu, onOpenChat, lineOf, projectOf, stepOf, instructions, scheduled, files }: {
  path: string;
  project: ShellProject | null;
  chats: readonly SessionSummary[];
  stateOf: (id: string) => ChatState;
  tab: ProjectTab;
  onTab: (tab: ProjectTab) => void;
  composer: ReactNode;
  pinned: boolean;
  onPin: () => void;
  onMenu: (x: number, y: number) => void;
  onOpenChat: (id: string) => void;
  /** What a chat's last reply said, in a line. */
  lineOf: (id: string) => string;
  /** The project a chat is listed under, where that is not simply its folder. */
  projectOf?: (cwd: string) => ShellProject | null;
  /** The step a chat at work is on. */
  stepOf?: (id: string) => string;
  instructions: ReactNode;
  scheduled: ReactNode;
  files: ReactNode;
}) {
  const name = project?.name ?? path.split("/").pop() ?? path;
  const wide = tab === "scheduled" || tab === "files";
  return (
    <div data-project-page={project?.key ?? path} className="cs-canvas cs-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-8 text-cs-text">
      <div className={`mx-auto flex w-full max-w-[860px] flex-col pt-4 ${wide ? "min-h-0 flex-1" : "pb-12"}`}>
        <header className="flex shrink-0 items-center gap-3">
          <ProjectIcon project={project} size={21} />
          <h1 className="text-[22px] font-medium leading-8 tracking-[-0.01em]">{name}</h1>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-cs-faint">{prettyCwd(path)}</span>
          <HeadButton icon="pin" label={pinned ? "Unpin project" : "Keep project on top"} active={pinned} onClick={onPin} />
          <HeadButton icon="more" label="Project actions" onClick={(event) => {
            const r = event.currentTarget.getBoundingClientRect();
            onMenu(r.right - 210, r.bottom + 4);
          }} />
        </header>
        <div role="tablist" aria-label={name} className="mt-4 flex shrink-0 gap-6 border-b border-cs-line">
          {TABS.map((entry) => (
            <button
              key={entry.id} type="button" role="tab" aria-selected={entry.id === tab} onClick={() => onTab(entry.id)}
              className={`-mb-px cursor-default border-b-2 pb-2.5 pt-1.5 text-sm leading-[22px] outline-none focus-visible:text-cs-local ${
                entry.id === tab ? "border-cs-text font-medium text-cs-text" : "border-transparent text-cs-muted hover:text-cs-text"
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
        {tab === "chats" ? (
          <>
            {/* Its lists of files and skills open over the chats below. */}
            <div className="relative z-10 pt-7">{composer}</div>
            <ProjectChats projectOf={projectOf} stepOf={stepOf} chats={chats} projectId={project?.key ?? projectKey(path)} stateOf={stateOf} lineOf={lineOf} onOpenChat={onOpenChat} />
          </>
        ) : tab === "instructions" ? instructions : tab === "scheduled" ? scheduled : files}
      </div>
    </div>
  );
}

function ProjectChats({ chats, projectId, projectOf, stepOf, stateOf, lineOf, onOpenChat }: {
  projectOf?: (cwd: string) => ShellProject | null;
  stepOf?: (id: string) => string;
  lineOf: (id: string) => string;
  chats: readonly SessionSummary[]; projectId: string; stateOf: (id: string) => ChatState; onOpenChat: (id: string) => void;
}) {
  const [branch, setBranch] = useState("");
  const [harness, setHarness] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const mine = useMemo(
    () => chats.filter((chat) => !chat.archived && (projectOf ? projectOf(chat.cwd)?.key : projectKey(chat.cwd)) === projectId).sort((a, b) => b.updatedAt - a.updatedAt),
    [chats, projectId, projectOf],
  );
  const branches = [...new Set(mine.flatMap((chat) => chat.branch ?? []))];
  const harnesses = [...new Set(mine.map((chat) => chat.harness))];
  const shown = mine.filter(
    (chat) =>
      (!branch || chat.branch === branch) &&
      (!harness || chat.harness === harness) &&
      (!query || sessionDisplayTitle(chat.title, chat.harness).toLowerCase().includes(query.toLowerCase())),
  );
  return (
    <section aria-label="Chats in this project">
      <div className="flex h-12 items-end gap-3 border-b border-cs-line pb-2 text-[13px] text-cs-muted">
        <span className="flex-1">{shown.length === 1 ? "1 chat" : `${shown.length} chats`}</span>
        {branches.length > 1 ? <Filter label="Branch" value={branch} all="All branches" options={branches.map((name) => [name, name])} onChange={setBranch} /> : null}
        {harnesses.length > 1 ? <Filter label="Harness" value={harness} all="All harnesses" options={harnesses.map((id) => [id, HARNESS_TITLE[id]])} onChange={setHarness} /> : null}
        {query === null ? (
          <HeadButton icon="search" label="Find a chat" onClick={() => setQuery("")} />
        ) : (
          <input
            autoFocus value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Find a chat" placeholder="Find a chat"
            onKeyDown={(event) => event.key === "Escape" && setQuery(null)} onBlur={() => query === "" && setQuery(null)}
            className="h-7 w-44 rounded-md bg-cs-raised px-2.5 text-cs-text outline-none placeholder:text-cs-faint"
          />
        )}
      </div>
      <ul>
        {shown.map((chat) => {
          const state = stateOf(chat.id);
          const said = state === "idle" || state === "done" ? lineOf(chat.id) : state === "working" ? (stepOf?.(chat.id) ?? "") : "";
          return (
            <li key={chat.id} className="border-b border-cs-line last:border-0">
              <button
                type="button" data-project-chat={chat.id} onClick={() => onOpenChat(chat.id)}
                className="grid w-full cursor-default grid-cols-[14px_minmax(0,1fr)_150px_150px_44px] items-center gap-2 py-2.5 text-left outline-none hover:bg-cs-side focus-visible:bg-cs-side"
              >
                <StateDot state={state} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium leading-5">{sessionDisplayTitle(chat.title, chat.harness)}</span>
                  {/* A state reads like a sentence. What was said stays as it was written: a path may start it. */}
                  <span className={`block truncate text-[13px] leading-[19px] ${said ? "" : "first-letter:uppercase"} ${state === "needs" ? "text-cs-wait" : "text-cs-muted"}`}>
                    {said || stateLabel(state) || sessionModelLabel(chat.harness, chat.model)}
                  </span>
                </span>
                <span className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-cs-muted">
                  {chat.branch ? (
                    <>
                      <ShellIcon name="branch" size={13} className="text-cs-faint" />
                      <span className="truncate">{chat.branch}</span>
                    </>
                  ) : null}
                </span>
                <span className="truncate text-[13px] text-cs-muted">{HARNESS_TITLE[chat.harness]}</span>
                <span className="text-right text-xs tabular-nums text-cs-faint">{shortAge(chat.updatedAt, now)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 ? <p className="py-6 text-[13px] text-cs-muted">{mine.length === 0 ? "No chats here yet. Start one above." : "No chat matches."}</p> : null}
    </section>
  );
}
