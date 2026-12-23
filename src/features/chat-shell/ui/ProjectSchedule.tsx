import { useCallback, useEffect, useMemo, useState } from "react";
import { projectKey } from "../../../shared/lib/paths";
import {
  createManualAutomationRun, deleteAutomation, listAutomationRuns, listAutomations, newAutomationDraft, nextTriggersRunAt, peekAutomations, saveAutomation, setAutomationEnabled, subscribeAutomations,
  type Automation, type AutomationRun,
} from "../../automations/model/automations";
import { defaultSessionChoice, sessionModelLabel } from "../../sessions/model/models";
import { HARNESS_TITLE } from "../../sessions/model/session";
import { readSchedule, scheduleLabel, whenLabel } from "../model/scheduleText";
import { loadShellSettings } from "../model/shellSettings";
import { parseRemotePath } from "../../connections/model/remoteProjects";
import { machineName } from "../../connections/model/runsOn";
import { ExplorerMenu } from "../../files/ui/ExplorerMenu";
import { Filter } from "./AgentsPage";
import { HeadButton, type ShellProject } from "./ChatSidebar";
import { Switch } from "./SettingsPages";
import { ShellIcon } from "./ShellIcon";

const labelOf = (task: Automation) => {
  const triggers = task.triggers?.length ? task.triggers : [task as never as NonNullable<Automation["triggers"]>[number]];
  const first = triggers[0];
  const label = first.kind && first.kind !== "time" ? `When something happens on ${first.kind}` : scheduleLabel(first);
  return triggers.length > 1 ? `${label}, and ${triggers.length - 1} more` : label;
};
const RUN_TEXT: Record<AutomationRun["status"], string> = { pending: "Waiting to start", running: "Running now", succeeded: "Finished", failed: "Failed", skipped: "Skipped", cancelled: "Stopped" };

/** What runs on a schedule and what the last runs came to, for one project or for all of them. */
export function ProjectSchedule({ path: only, projects: all, projectOf, start, sayOf, onLaunch, onOpenChat, onEdit, onAddProject }: {
  /** One project's page. Without it, every project's tasks are listed and you pick where a new one goes. */
  path?: string;
  projects: readonly ShellProject[];
  projectOf: (cwd: string) => ShellProject | null;
  /** The project a new task goes to at first. */
  start?: string;
  /** The last thing a chat said, for a finished run's line. */
  sayOf: (sessionId: string) => string;
  onLaunch: (task: Automation, run: AutomationRun) => void | Promise<void>;
  onOpenChat: (sessionId: string) => void;
  onEdit: (id: string) => void;
  onAddProject?: () => void;
}) {
  const [picked, setPicked] = useState(start);
  // This computer starts the tasks, so a folder on another machine is out of their reach.
  const away = only ? parseRemotePath(only)?.environmentId : undefined;
  const projects = useMemo(() => all.filter((project) => !project.machine), [all]);
  const path = away ? undefined : (only ?? (projects.find((project) => project.path === picked) ?? projects[0])?.path);
  // In a repo a task works in its own worktree, so it never touches your files.
  const repo = !!path && !!projectOf(path)?.repo;
  const [tasks, setTasks] = useState<Automation[] | null>(peekAutomations);
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [line, setLine] = useState("");
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; task: Automation } | null>(null);
  const refresh = useCallback(() => {
    listAutomations().then(setTasks, (reason) => setError(String(reason)));
  }, []);
  useEffect(() => {
    refresh();
    return subscribeAutomations(refresh);
  }, [refresh]);
  const key = only ? projectKey(only) : null;
  const mine = useMemo(() => (tasks ?? []).filter((task) => !key || projectKey(task.cwd) === key).sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.nextRunAt - b.nextRunAt), [tasks, key]);
  const ids = mine.map((task) => `${task.id}:${task.updatedAt}:${task.lastRunAt ?? 0}:${task.lastRunStatus ?? ""}`).join();
  useEffect(() => {
    let on = true;
    void Promise.all(mine.map((task) => listAutomationRuns(task.id).catch(() => []))).then((lists) => on && setRuns(lists.flat().sort((a, b) => (b.startedAt ?? b.createdAt) - (a.startedAt ?? a.createdAt)).slice(0, 12)));
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);
  const act = (work: () => Promise<unknown>) => { setError(""); void work().then(refresh, (reason) => setError(reason instanceof Error ? reason.message : String(reason))); };
  const read = line.trim() ? readSchedule(line) : null;
  const choice = defaultSessionChoice(path ?? "");
  const add = () => {
    if (!path) return;
    if (!read) return setError("Start with when, for example: every weekday at 8:40, check that main is green.");
    act(async () => {
      await saveAutomation({
        ...newAutomationDraft(path, choice.harness, choice.model),
        name: read.name, prompt: read.prompt, triggers: [read.trigger], runtimeMode: loadShellSettings().access, workspaceMode: repo ? "worktree" : "current",
      });
      setLine("");
    });
  };
  const taskOf = (id: string) => mine.find((task) => task.id === id);
  /** On the page of all projects, whose task it is. */
  const owner = (cwd?: string) => {
    if (only || !cwd) return null;
    const project = projectOf(cwd);
    return (
      <>
        <span aria-hidden className="cs-project-mark mr-1.5 inline-block h-3 w-[3px] translate-y-[1.5px] rounded-sm" style={{ background: project?.color ?? "var(--color-cs-faint)" }} />
        {project?.name ?? cwd.split("/").pop()},{" "}
      </>
    );
  };
  if (!path && !away && tasks && !mine.length)
    return (
      <p className="pt-7 text-[13px] leading-[19px] text-cs-muted">
        A scheduled task works in a project, and there is none yet.
        <button type="button" onClick={onAddProject} className="mt-3 block h-8 cursor-default rounded-lg bg-cs-selected px-3.5 font-medium text-cs-text outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-cs-local">Open a folder</button>
      </p>
    );
  return (
    <div className="pb-12 pt-7">
      {away ? <p className="px-1 text-[13px] leading-[19px] text-cs-muted">Scheduled tasks are started by this computer, so for now they only work in projects that are on it. This one is on {machineName(away)}.</p> : null}
      {path ? <form onSubmit={(event) => { event.preventDefault(); add(); }} className="flex h-[52px] items-center gap-3 rounded-xl border border-cs-line bg-cs-raised pl-4 pr-2.5 focus-within:border-cs-local">
        <ShellIcon name="clock" size={16} className="text-cs-muted" />
        <input value={line} onChange={(event) => { setLine(event.target.value); setError(""); }} aria-label="Schedule a task" placeholder="Every weekday at 8:40, check that main is green and tell me what broke" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-cs-faint" />
        {only || projects.length < 2 ? null : <Filter label="Project" value={path} options={projects.map((project) => [project.path, project.name] as const)} onChange={setPicked} />}
        <button type="submit" disabled={!line.trim()} className="h-8 shrink-0 cursor-default rounded-lg bg-cs-selected px-3.5 text-[13px] font-medium outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-60">Schedule</button>
      </form> : null}
      <p className="min-h-[27px] px-1 pt-2 text-[13px] leading-[19px] text-cs-muted" role={error ? "alert" : "status"}>
        {error ? <span className="text-cs-wait">{error}</span> : read ? `${scheduleLabel(read.trigger)}, ${HARNESS_TITLE[choice.harness]} ${sessionModelLabel(choice.harness, choice.model)}${repo ? ", in its own worktree" : ""}. ${loadShellSettings().access === "full-access" ? "It will not ask before it acts." : "It asks first, so it can wait for you."}` : line.trim() ? "Start with when: every weekday at 8:40, mondays at 9:10, every 2 hours, tomorrow at noon." : ""}
      </p>
      <ul aria-label="Scheduled tasks" className={mine.length ? "border-t border-cs-line" : ""}>
        {mine.map((task) => (
          <li key={task.id} data-scheduled-task={task.id} className="group grid min-h-16 grid-cols-[minmax(0,1.9fr)_minmax(0,0.85fr)_minmax(0,0.6fr)_28px_32px] items-center gap-3 border-b border-cs-line py-2.5 text-[13px] leading-[19px]">
            <button type="button" onClick={() => onEdit(task.id)} className="min-w-0 cursor-default text-left outline-none focus-visible:underline">
              <span className={`block truncate text-sm font-medium ${task.enabled ? "" : "text-cs-muted"}`}>{task.name}</span>
              <span className="block truncate text-cs-muted">{owner(task.cwd)}{only ? labelOf(task) : labelOf(task).replace(/^./, (first) => first.toLowerCase())}</span>
            </button>
            <span className="truncate text-cs-muted">{HARNESS_TITLE[task.harness]}, {sessionModelLabel(task.harness, task.model)}</span>
            <span className="min-w-0 text-cs-muted">{task.enabled && Number.isFinite(task.nextRunAt) && task.nextRunAt > 0 ? <><span className="block text-xs text-cs-faint">Next run</span><span className="block truncate">{whenLabel(task.nextRunAt)}</span></> : task.enabled ? "On an event" : (task.triggers?.[0] ?? task).scheduleKind === "once" && task.lastRunAt ? "Done" : "Paused"}</span>
            <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"><HeadButton icon="more" label={`${task.name} actions`} onClick={(event) => { const at = event.currentTarget.getBoundingClientRect(); setMenu({ x: at.right - 180, y: at.bottom + 4, task }); }} /></span>
            <Switch label={`Run ${task.name}`} on={task.enabled} onChange={(on) => act(() => setAutomationEnabled(on ? { ...task, nextRunAt: nextTriggersRunAt(task.triggers ?? []) } : task, on))} />
          </li>
        ))}
      </ul>
      {tasks && !mine.length && !away ? <p className="py-3 text-[13px] leading-[19px] text-cs-muted">{only ? "Nothing is scheduled here. A task runs as a new chat in this project, while the app is open." : "Nothing is scheduled. A task runs as a new chat in its project, while the app is open."}</p> : null}
      {runs.length ? (
        <section aria-label="Last runs" className="pt-8">
          <h2 className="border-b border-cs-line pb-2 text-[13px] text-cs-faint">Last runs, each one is a chat</h2>
          <ul>
            {runs.map((run) => (
              <li key={run.id} className="border-b border-cs-line last:border-0">
                <button type="button" data-scheduled-run={run.status} disabled={!run.sessionId} onClick={() => run.sessionId && onOpenChat(run.sessionId)} className="grid h-10 w-full cursor-default grid-cols-[14px_200px_minmax(0,1fr)_110px] items-center gap-2 text-left text-[13px] outline-none enabled:hover:bg-cs-side focus-visible:bg-cs-side">
                  <span aria-hidden className={`size-2 rounded-full ${run.status === "failed" ? "bg-cs-bad" : run.status === "succeeded" ? "bg-cs-ok" : run.status === "running" ? "border-2 border-cs-text" : "border-2 border-cs-faint"}`} />
                  <span className="truncate">{taskOf(run.automationId)?.name}</span>
                  <span className="truncate text-cs-muted">{run.status === "failed" ? `Failed: ${run.error ?? "no reason given"}` : run.status === "skipped" || run.status === "cancelled" ? (run.error ?? RUN_TEXT[run.status]) : (run.sessionId && run.status === "succeeded" && sayOf(run.sessionId)) || RUN_TEXT[run.status]}</span>
                  <span className="text-right text-xs text-cs-faint">{whenLabel(run.startedAt ?? run.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {menu ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={190} ariaLabel={`${menu.task.name} actions`} onClose={() => setMenu(null)}
          items={[{ kind: "item", id: "run", label: "Run now" }, { kind: "item", id: "edit", label: "Edit" }, { kind: "sep" }, { kind: "item", id: "delete", label: "Delete, with its runs", danger: true }]}
          onPick={(id) => {
            const { task } = menu;
            setMenu(null);
            if (id === "run") act(async () => onLaunch(task, await createManualAutomationRun(task.id)));
            else if (id === "edit") onEdit(task.id);
            else act(() => deleteAutomation(task.id));
          }}
        />
      ) : null}
    </div>
  );
}

/** The sidebar's Scheduled page: every project's tasks in one list. */
export function SchedulePage({ onExamples, ...schedule }: Omit<Parameters<typeof ProjectSchedule>[0], "path"> & { onExamples: () => void }) {
  return (
    <div data-schedule-page className="cs-canvas cs-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-8 text-cs-text">
      <div className="mx-auto w-full max-w-[860px] pt-4">
        <header className="flex items-center gap-4">
          <h1 className="flex-1 text-[22px] font-medium leading-8 tracking-[-0.01em]">Scheduled</h1>
          <button type="button" onClick={onExamples} title="Ready-made tasks, and tasks that start on a pull request or another event" className="h-[34px] cursor-default rounded-lg px-3 text-[13px] text-cs-muted outline-none hover:bg-cs-selected hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Examples and events</button>
        </header>
        <ProjectSchedule {...schedule} />
      </div>
    </div>
  );
}
