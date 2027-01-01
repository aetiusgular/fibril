import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ExplorerMenu, type ExplorerMenuItem } from "../../files/ui/ExplorerMenu";
import { MOD } from "../../../platform/tauri/platform";
import { prettyCwd } from "../../../shared/lib/paths";
import { useMachineAway } from "../../connections/model/connections";
import { parseRemotePath } from "../../connections/model/remoteProjects";
import { machineName } from "../../connections/model/runsOn";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { sessionDisplayTitle } from "../../sessions/model/session";
import { formatReminderTime, reminderTime } from "../../sessions/model/sessionReminders";
import { sessionReminderPresets } from "../../sessions/ui/sessionReminderPresets";
import { groupChats, shortAge, type ChatGroupBy, type ChatState } from "../model/chatGroups";
import { BotsSection, type BotActions } from "../../bots/ui/BotsSection";
import { botAt, useBots } from "../../bots/model/bots";
import { ProjectIcon } from "./ProjectIcon";
import { ShellIcon, type ShellIconName } from "./ShellIcon";
import { StateDot } from "./StateDot";

export type ShellProject = {
  path: string;
  key: string;
  name: string;
  /** Already adjusted to stay visible on the background. */
  color: string;
  repo: boolean;
  /** A picture picked for it, in place of the folder or repo icon. */
  logo?: string | null;
  /** The machine it is on, where that is not this computer. */
  machine?: string;
};
export type ShellPage = "chat" | "new" | "search" | "agents" | "projects" | "artifacts" | "scheduled";

const GROUP_KEY = "fibril.chatGroupBy";
const FOLDED_KEY = "fibril.foldedProjects";
const PAGE = 60;
/** How many of a project's chats stand under it. The rest are on its page. */
const UNDER_PROJECT = 10;
const GROUP_LABEL: Record<ChatGroupBy, string> = { date: "by date", project: "by project", state: "by state" };

function loadGroupBy(): ChatGroupBy {
  try {
    const saved = localStorage.getItem(GROUP_KEY);
    return saved === "project" || saved === "state" ? saved : "date";
  } catch {
    return "date";
  }
}

function loadFolded(): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

export type ChatSidebarProps = {
  /** Told which chats are listed, in the order they are seen, to step through them. */
  onOrder?: (ids: readonly string[]) => void;
  page: ShellPage;
  chats: readonly SessionSummary[];
  stateOf: (id: string) => ChatState;
  projectOf: (cwd: string) => ShellProject | null;
  projects: readonly ShellProject[];
  bots?: BotActions;
  /** The project whose page is open. */
  openProjectKey?: string;
  activeChatId?: string;
  needsCount: number;
  trafficLights: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  usage: ReactNode;
  onGoBack: () => void;
  onGoForward: () => void;
  onToggle: () => void;
  onNewChat: () => void;
  onSearch: () => void;
  onAgents: () => void;
  onProjects: () => void;
  onArtifacts: () => void;
  onScheduled: () => void;
  onOpenProject: (path: string) => void;
  onNewChatIn: (path: string) => void;
  onAddProject: () => void;
  onRemoveProject: (path: string) => void;
  onOpenChat: (id: string) => void;
  onPrefetchChat?: (id: string) => void;
  onRenameChat: (id: string, title: string) => void;
  onPinChat: (id: string, pinned: boolean) => void;
  onArchiveChat: (id: string) => void;
  onSaveChat: (id: string) => void;
  /** When you are to be reminded of a chat, if you are. */
  remindAt?: (id: string) => number | undefined;
  /** Sets a reminder for a chat, or takes it away. */
  onRemindChat: (id: string, at: number | null) => void;
  /** Shows the chats that were archived. */
  onArchived: () => void;
  onDeleteChat: (id: string) => void;
  onSettings: () => void;
  /** Takes the place above the foot where a line of news can go. */
  newsRef?: (place: HTMLDivElement | null) => void;
};

const ROW =
  "group/row flex h-[30px] w-full shrink-0 cursor-default items-center rounded-[7px] px-2.5 text-left text-[13px] leading-[18px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local";
const row = (on: boolean) =>
  `${ROW} ${on ? "bg-cs-selected font-medium text-cs-text" : "text-cs-text/85 hover:bg-cs-selected/55"}`;

const machineOf = (cwd: string) => parseRemotePath(cwd)?.environmentId;
/** Marks what is on another machine. The row's title says which. */
export function OnMachine({ machine }: { machine: string }) {
  const away = useMachineAway(machine);
  const says = `On ${machineName(machine)}${away ? ", which can’t be reached right now" : ""}`;
  return (
    <span role="img" aria-label={says} title={says} className={`grid shrink-0 place-items-center ${away ? "text-cs-wait" : "text-cs-faint"}`}>
      <ShellIcon name="machine" size={12} />
    </span>
  );
}

function Reminder({ at }: { at: number }) {
  const says = `Reminder on ${formatReminderTime(at)}`;
  return (
    <span role="img" aria-label={says} title={says} className="grid shrink-0 place-items-center text-cs-faint">
      <ShellIcon name="clock" size={12} />
    </span>
  );
}

function NavRow({ icon, label, end, wait, on, onClick }: {
  icon: ShellIconName; label: string; end?: string; wait?: boolean; on: boolean; onClick: () => void;
}) {
  return (
    <button type="button" aria-current={on ? "page" : undefined} onClick={onClick} className={`${row(on)} gap-2.5`}>
      <ShellIcon name={icon} className={on ? "text-cs-text" : "text-cs-muted"} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {end ? (
        <span className={`text-xs ${wait ? "font-semibold text-cs-wait" : "font-normal text-cs-faint"}`}>{end}</span>
      ) : null}
    </button>
  );
}

function ChatSidebarView(props: ChatSidebarProps) {
  const { stateOf, projectOf } = props;
  const bots = useBots();
  // A bot's chats stand under Bots.
  const chats = useMemo(() => (bots.length ? props.chats.filter((entry) => !botAt(entry.cwd, bots)) : props.chats), [props.chats, bots]);
  const [by, setBy] = useState<ChatGroupBy>(loadGroupBy);
  const [now, setNow] = useState(() => Date.now());
  const [shown, setShown] = useState(PAGE);
  const [folded, setFolded] = useState(loadFolded);
  const [renaming, setRenaming] = useState<{ id: string; under: boolean } | null>(null);
  const [menu, setMenu] = useState<
    | { kind: "chat"; id: string; under: boolean; x: number; y: number }
    | { kind: "project"; path: string; x: number; y: number }
    | { kind: "group"; anchor: HTMLElement }
    | null
  >(null);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const groups = useMemo(
    () =>
      groupChats(chats, by, {
        now,
        stateOf,
        projectOf: (cwd) => projectOf(cwd) ?? { key: "", name: "No project" },
      }),
    [chats, by, now, stateOf, projectOf],
  );
  const underProject = useMemo(() => {
    const found = new Map<string, SessionSummary[]>();
    for (const entry of chats) {
      const key = entry.archived || entry.sidebarHidden ? undefined : projectOf(entry.cwd)?.key;
      if (key === undefined) continue;
      const known = found.get(key);
      if (known) known.push(entry);
      else found.set(key, [entry]);
    }
    for (const entries of found.values()) entries.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
    return found;
  }, [chats, projectOf]);
  const toggleFold = (key: string) => {
    const next = new Set(folded);
    if (!next.delete(key)) next.add(key);
    setFolded(next);
    try {
      localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
    } catch {
      // Kept for this window only.
    }
  };
  const { onOrder } = props;
  useEffect(() => onOrder?.(groups.flatMap((group) => group.rows.map((entry) => entry.id))), [groups, onOrder]);
  let budget = shown;
  const visible = groups.flatMap((group) => {
    const rows = group.rows.slice(0, Math.max(budget, 0));
    budget -= group.rows.length;
    return rows.length > 0 ? [{ ...group, rows }] : [];
  });
  const more = budget < 0;
  const loadMore = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more || !loadMore.current) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setShown((n) => n + PAGE);
    });
    seen.observe(loadMore.current);
    return () => seen.disconnect();
  }, [more, shown]);

  // The open chat is in view once, however it was opened.
  const list = useRef<HTMLDivElement>(null);
  const open = props.page === "chat" ? props.activeChatId : undefined;
  const broughtTo = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!open || broughtTo.current === open) return;
    const at = groups.flatMap((group) => group.rows).findIndex((entry) => entry.id === open);
    if (at < 0) return;
    if (at >= shown) return setShown(at + PAGE);
    broughtTo.current = open;
    const id = CSS.escape(open);
    const place = list.current;
    (place?.querySelector(`[data-project-chat="${id}"]`) ?? place?.querySelector(`[data-chat-row="${id}"]`))?.scrollIntoView({ block: "nearest" });
  }, [open, groups, shown]);

  const chat = menu?.kind === "chat" ? chats.find((entry) => entry.id === menu.id) : undefined;
  const reminder = chat && props.remindAt?.(chat.id);
  const chatItems: ExplorerMenuItem[] = [
    { kind: "item", id: "rename", label: "Rename" },
    { kind: "item", id: "pin", label: chat?.pinned ? "Unpin" : "Pin" },
    { kind: "item", id: "archive", label: "Archive" },
    { kind: "sep" },
    { kind: "item", id: "save", label: "Save as Markdown…" },
    // Reminders are kept on this computer and know only the chats that are here.
    ...(!chat || machineOf(chat.cwd)
      ? []
      : reminder
        ? [{ kind: "item" as const, id: "forget", label: "Cancel reminder", description: formatReminderTime(reminder) }]
        : [{ kind: "item" as const, id: "remind", label: "Remind me", submenu: sessionReminderPresets() }]),
    { kind: "sep" },
    { kind: "item", id: "delete", label: "Delete", danger: true },
  ];

  const chatRow = (entry: SessionSummary, under: boolean) => {
    const project = projectOf(entry.cwd);
    const state = stateOf(entry.id);
    const on = props.page === "chat" && props.activeChatId === entry.id;
    const title = sessionDisplayTitle(entry.title, entry.harness);
    const machine = machineOf(entry.cwd);
    const remindAt = props.remindAt?.(entry.id);
    if (renaming?.id === entry.id && renaming.under === under)
      return (
        <RenameRow
          key={entry.id}
          title={title}
          color={under ? undefined : project?.color}
          onDone={(next) => {
            setRenaming(null);
            if (next && next !== title) props.onRenameChat(entry.id, next);
          }}
        />
      );
    return (
      <button
        key={entry.id}
        type="button"
        {...(under ? { "data-project-chat": entry.id } : { "data-chat-row": entry.id })}
        title={`${title}${project ? `, in ${project.name}` : ""}${machine ? `, on ${machineName(machine)}` : ""}`}
        aria-current={on ? "page" : undefined}
        onClick={() => props.onOpenChat(entry.id)}
        onPointerEnter={() => props.onPrefetchChat?.(entry.id)}
        onDoubleClick={() => setRenaming({ id: entry.id, under })}
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu({ kind: "chat", id: entry.id, under, x: event.clientX, y: event.clientY });
        }}
        className={`${row(on)} gap-2`}
      >
        {under ? (
          entry.automationId ? (
            <span role="img" aria-label="Started by a scheduled task" title="Started by a scheduled task" className="grid shrink-0 place-items-center text-cs-wait">
              <ShellIcon name="bolt" size={12} />
            </span>
          ) : null
        ) : (
          <span aria-hidden className="cs-project-mark h-3.5 w-[3px] shrink-0 rounded-sm" style={{ background: project?.color ?? "transparent" }} />
        )}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {machine ? <OnMachine machine={machine} /> : null}
        {remindAt ? <Reminder at={remindAt} /> : null}
        {state === "idle" ? (
          <span className="shrink-0 text-xs font-normal tabular-nums text-cs-faint">{shortAge(entry.updatedAt, now)}</span>
        ) : (
          <StateDot state={state} />
        )}
      </button>
    );
  };

  return (
    <aside
      data-chat-sidebar
      aria-label="Chats and projects"
      className="flex h-full w-[268px] shrink-0 select-none flex-col border-r border-cs-line bg-cs-side-glass text-cs-text"
    >
      <div data-tauri-drag-region="deep" className="flex h-11 shrink-0 items-center gap-1 pl-4 pr-2">
        {props.trafficLights ? <span className="w-[60px] shrink-0" /> : null}
        <span className="flex-1" />
        <HeadButton icon="side" label={`Hide sidebar (${MOD}B)`} onClick={props.onToggle} />
        <HeadButton icon="back" label="Back" disabled={!props.canGoBack} onClick={props.onGoBack} />
        <HeadButton icon="fwd" label="Forward" disabled={!props.canGoForward} onClick={props.onGoForward} />
      </div>
      <nav aria-label="Pages" className="flex shrink-0 flex-col gap-px px-2 pt-1">
        <NavRow icon="new" label="New chat" end={`${MOD}N`} on={props.page === "new"} onClick={props.onNewChat} />
        <NavRow icon="search" label="Search" end={`${MOD}K`} on={props.page === "search"} onClick={props.onSearch} />
        <NavRow
          icon="agents" label="Agents" wait on={props.page === "agents"} onClick={props.onAgents}
          end={props.needsCount > 0 ? String(props.needsCount) : undefined}
        />
        <NavRow icon="folder" label="Projects" on={props.page === "projects"} onClick={props.onProjects} />
        <NavRow icon="artifact" label="Artifacts" on={props.page === "artifacts"} onClick={props.onArtifacts} />
        <NavRow icon="clock" label="Scheduled" on={props.page === "scheduled"} onClick={props.onScheduled} />
      </nav>
      <div ref={list} className="cs-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-3">
        {props.bots ? <BotsSection {...props.bots} chats={props.chats} stateOf={stateOf} openKey={props.openProjectKey} activeChatId={props.page === "chat" ? props.activeChatId : undefined} /> : null}
        <section aria-label="Projects" className="flex flex-col gap-px px-2 pt-[18px]">
          <div className="flex h-6 items-center pl-2.5 pr-1.5">
            <h2 className="flex-1 text-xs font-medium text-cs-faint">Projects</h2>
            <HeadButton icon="plus" size={14} label="New project" onClick={props.onAddProject} />
          </div>
          {props.projects.map((project) => {
            const on = props.openProjectKey === project.key;
            const mine = underProject.get(project.key) ?? [];
            const open = mine.length > 0 && !folded.has(project.key);
            return (
              <div key={project.key} className="flex flex-col gap-px">
                <div className="group/project relative">
                  <button
                    type="button"
                    data-project-row={project.key}
                    title={prettyCwd(project.path)}
                    aria-current={on ? "page" : undefined}
                    onClick={() => props.onOpenProject(project.path)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setMenu({ kind: "project", path: project.path, x: event.clientX, y: event.clientY });
                    }}
                    className={`${row(on)} gap-2.5 ${mine.length > 0 ? "pr-8" : ""}`}
                  >
                    <ProjectIcon project={project} />
                    <span className="min-w-0 flex-1 truncate">{project.name}</span>
                    {project.machine ? <OnMachine machine={project.machine} /> : null}
                  </button>
                  {mine.length > 0 ? (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`Chats in ${project.name}`}
                      title={open ? "Hide its chats" : "Show its chats"}
                      onClick={() => toggleFold(project.key)}
                      className={`absolute right-1.5 top-[3px] grid size-6 cursor-default place-items-center rounded-md text-cs-faint outline-none hover:text-cs-text focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-cs-local ${
                        open ? "opacity-0 group-hover/project:opacity-100" : ""
                      }`}
                    >
                      <ShellIcon name={open ? "down" : "right"} size={14} />
                    </button>
                  ) : null}
                </div>
                {open ? (
                  <div role="group" aria-label={`${project.name} chats`} data-project-chats={project.key} className="ml-[17px] flex flex-col gap-px border-l border-cs-line pl-1.5">
                    {mine.slice(0, UNDER_PROJECT).map((entry) => chatRow(entry, true))}
                    {mine.length > UNDER_PROJECT ? (
                      <button type="button" onClick={() => props.onOpenProject(project.path)} className={`${ROW} text-cs-faint hover:text-cs-text`}>
                        View all
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
          {props.projects.length === 0 ? (
            <p className="px-2.5 py-1 text-xs leading-[18px] text-cs-faint">Open a folder to start one.</p>
          ) : null}
        </section>
        <section aria-label="Chats" className="flex flex-col px-2 pt-[18px]">
          <div className="flex h-6 items-center px-2.5">
            <h2 className="flex-1 text-xs font-medium text-cs-faint">Chats</h2>
            <button
              type="button"
              aria-haspopup="menu"
              aria-label={`Group chats, now ${GROUP_LABEL[by]}`}
              onClick={(event) => setMenu({ kind: "group", anchor: event.currentTarget })}
              className="flex cursor-default items-center gap-0.5 rounded text-xs text-cs-faint hover:text-cs-text"
            >
              {GROUP_LABEL[by]}
              <ShellIcon name="down" size={12} />
            </button>
          </div>
          {visible.map((group) => (
            <div key={group.id} data-chat-group={group.id} className="flex flex-col gap-px pb-2">
              <h3 className={`flex h-6 items-center px-2.5 text-xs font-normal ${group.needs ? "text-cs-wait" : "text-cs-faint"}`}>
                {group.label}
              </h3>
              {group.rows.map((entry) => chatRow(entry, false))}
            </div>
          ))}
          {groups.length === 0 ? (
            <p className="px-2.5 py-1 text-xs leading-[18px] text-cs-faint">Chats you start show up here.</p>
          ) : null}
          {more ? <div ref={loadMore} aria-hidden className="h-px" /> : null}
        </section>
      </div>
      {/* News that can wait, such as updates for the harnesses. */}
      <div ref={props.newsRef} className="shrink-0 px-2" />
      <footer className="flex h-12 shrink-0 items-center gap-2.5 border-t border-cs-line pl-[18px] pr-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">{props.usage}</div>
        <HeadButton icon="gear" label={`Settings (${MOD},)`} onClick={props.onSettings} />
      </footer>
      {menu?.kind === "chat" && chat ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={200} items={chatItems}
          ariaLabel={`Actions for ${chat.title}`}
          onClose={() => setMenu(null)}
          onPick={(id) => {
            setMenu(null);
            if (id === "rename") setRenaming({ id: chat.id, under: menu.under });
            else if (id === "pin") props.onPinChat(chat.id, !chat.pinned);
            else if (id === "archive") props.onArchiveChat(chat.id);
            else if (id === "save") props.onSaveChat(chat.id);
            else if (id === "forget") props.onRemindChat(chat.id, null);
            else if (id.startsWith("reminder:")) {
              const at = reminderTime(id);
              if (at !== null) props.onRemindChat(chat.id, at);
            }
            else if (id === "delete") props.onDeleteChat(chat.id);
          }}
        />
      ) : null}
      {menu?.kind === "project" ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={210}
          items={[
            { kind: "item", id: "new", label: "New chat here" },
            { kind: "item", id: "open", label: "Open project page" },
            { kind: "sep" },
            { kind: "item", id: "remove", label: "Remove from sidebar" },
          ]}
          ariaLabel="Project actions"
          onClose={() => setMenu(null)}
          onPick={(id) => {
            setMenu(null);
            if (id === "new") props.onNewChatIn(menu.path);
            else if (id === "open") props.onOpenProject(menu.path);
            else if (id === "remove") props.onRemoveProject(menu.path);
          }}
        />
      ) : null}
      {menu?.kind === "group" ? (
        <ExplorerMenu
          anchor={menu.anchor} width={170}
          items={[
            ...(["date", "project", "state"] as const).map((id) => ({ kind: "item" as const, id, label: GROUP_LABEL[id].replace("by", "By"), checked: by === id })),
            { kind: "sep" },
            { kind: "item", id: "archived", label: "Archived chats…" },
          ]}
          ariaLabel="Group chats"
          onClose={() => setMenu(null)}
          onPick={(id) => {
            setMenu(null);
            if (id === "archived") return props.onArchived();
            setBy(id as ChatGroupBy);
            try {
              localStorage.setItem(GROUP_KEY, id);
            } catch {
              // Kept for this window only.
            }
          }}
        />
      ) : null}
    </aside>
  );
}

export const ChatSidebar = memo(ChatSidebarView);

export function HeadButton({ icon, label, size = 16, active, disabled, onClick }: {
  icon: ShellIconName; label: string; size?: number; active?: boolean; disabled?: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      data-tauri-drag-region="false"
      onClick={onClick}
      className={`grid size-6 shrink-0 cursor-default place-items-center rounded-md outline-none focus-visible:ring-1 focus-visible:ring-cs-local disabled:opacity-40 ${
        active ? "bg-cs-selected text-cs-text" : "text-cs-muted enabled:hover:bg-cs-selected enabled:hover:text-cs-text"
      }`}
    >
      <ShellIcon name={icon} size={size} />
    </button>
  );
}

function RenameRow({ title, color, onDone }: { title: string; color?: string; onDone: (title: string | null) => void }) {
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <div className={`${ROW} gap-2 bg-cs-selected`}>
      <span aria-hidden className="h-3.5 w-[3px] shrink-0 rounded-sm" style={{ background: color ?? "transparent" }} />
      <input
        autoFocus
        aria-label="Chat name"
        defaultValue={title}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => finish(event.currentTarget.value.trim() || null)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter" && !event.nativeEvent.isComposing) finish(event.currentTarget.value.trim() || null);
          else if (event.key === "Escape") finish(null);
        }}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-cs-text outline-none"
      />
    </div>
  );
}
