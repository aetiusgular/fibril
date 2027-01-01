import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { projectKey } from "../../../shared/lib/paths";
import {
  createManualAutomationRun, deleteAutomation, listAutomationRuns, listAutomations, newAutomationDraft, nextTriggersRunAt, peekAutomations, ranLate, saveAutomation, setAutomationEnabled, subscribeAutomations,
  type Automation, type AutomationRun, type IfBusy,
} from "../../automations/model/automations";
import { botAt, botTaskPrompt } from "../../bots/model/bots";
import { saveMachineBotTask } from "../../bots/model/createBot";
import { defaultSessionChoice, sessionModelLabel } from "../../sessions/model/models";
import { HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { readSchedule, scheduleRefusal, triggersLabel, whenLabel } from "../model/scheduleText";
import { loadShellSettings } from "../model/shellSettings";
import { knownRemoteMachine } from "../../connections/model/connections";
import { useMachineModels } from "../../connections/model/machineModels";
import { changeMachineTask, deleteMachineTask, enableMachineTask, machineTask, machineTaskHasChat, machineTaskLine, runMachineTask, saveMachineTask, useMachineTasks } from "../../connections/model/machineTasks";
import { startingModel } from "../../connections/model/remoteModels";
import { parseRemotePath, remoteProjectFor } from "../../connections/model/remoteProjects";
import { machineName } from "../../connections/model/runsOn";
import { showTaskIn, useShownTasks } from "../../projects/model/shownTasks";
import { ExplorerMenu } from "../../files/ui/ExplorerMenu";
import { LOCAL_MODEL_SOURCE, ModelSourceContext } from "../../sessions/ui/modelSource";
import { Filter } from "./AgentsPage";
import { HeadButton, type ShellProject } from "./ChatSidebar";
import { HarnessMenu } from "./HarnessMenu";
import { Switch } from "./SettingsPages";
import { ShellIcon } from "./ShellIcon";
import { TaskDialog } from "./TaskDialog";

const labelOf = (task: Automation) => {
  const triggers = task.triggers?.length ? task.triggers : [task as never as NonNullable<Automation["triggers"]>[number]];
  const first = triggers[0];
  if (triggers.every(({ kind }) => !kind || kind === "time")) return triggersLabel(triggers);
  const label = first.kind && first.kind !== "time" ? `When something happens on ${first.kind}` : triggersLabel([first]);
  return triggers.length > 1 ? `${label}, and ${triggers.length - 1} more` : label;
};
/** The field has one line, and would join the words at each break. */
const flat = (text = "") => text.replace(/\s+/g, " ").trim();
/** Longer than this, or with lines of its own, a task does not fit in the field. */
const LINE_FITS = 300;
/** For a task that was not made from a line. */
const lineOf = (task: Automation) => `${labelOf(task)}, ${task.prompt}`;
const goesOnBy = ({ byItself }: Automation) => !!(byItself?.limit || byItself?.restart);
const RUN_TEXT: Record<AutomationRun["status"], string> = { pending: "Waiting to start", running: "Running now", succeeded: "Finished", failed: "Failed", skipped: "Skipped", cancelled: "Stopped" };

/** What runs on a schedule and what the last runs came to, for one project or for all of them. */
export function ProjectSchedule({ path: only, projects: all, projectOf, start, sayOf, needsYou, onLaunch, onOpenChat, onEdit, onAddProject }: {
  /** One project's page. Without it, every project's tasks are listed and you pick where a new one goes. */
  path?: string;
  projects: readonly ShellProject[];
  projectOf: (cwd: string) => ShellProject | null;
  /** The project a new task goes to at first. */
  start?: string;
  /** The last thing a chat said, for a finished run's line. */
  sayOf: (sessionId: string) => string;
  /** Whether a chat waits for an answer: its run goes on only then. */
  needsYou: (sessionId: string) => boolean;
  onLaunch: (task: Automation, run: AutomationRun) => void | Promise<void>;
  onOpenChat: (sessionId: string) => void;
  onEdit: (id: string) => void;
  onAddProject?: () => void;
}) {
  const [picked, setPicked] = useState(start);
  const theirs = useMachineTasks();
  // A machine starts the tasks of its own projects, as soon as its program knows how to.
  const old = only ? parseRemotePath(only)?.environmentId : undefined;
  const outdated = old && theirs.old.has(old) ? old : undefined;
  const projects = useMemo(() => all.filter(({ path }) => !theirs.old.has(parseRemotePath(path)?.environmentId ?? "")), [all, theirs.old]);
  /** A task on a machine that is being changed in the line it was made with. */
  const [changing, setChanging] = useState<Automation | null>(null);
  /** The one that is open now, for a save that ends after another was opened. */
  const open = useRef(changing);
  open.current = changing;
  /** Each task as it was when it was opened here, or last saved here, and the save on its way. */
  const bases = useRef(new Map<string, { task: Automation; line: string; save?: Promise<unknown> }>());
  // A task that is changed stays where it is, whatever is picked for a new one.
  const path = changing ? changing.cwd : outdated ? undefined : (only ?? (projects.find((project) => project.path === picked) ?? projects[0])?.path);
  const machine = path ? parseRemotePath(path)?.environmentId : undefined;
  // In a repo a task works in its own worktree, so it never touches your files.
  const repo = changing ? changing.workspaceMode === "worktree" : !!path && !!projectOf(path)?.repo;
  const [tasks, setTasks] = useState<Automation[] | null>(peekAutomations);
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [line, setLine] = useState("");
  /** The form with a field for each thing: for a new task, or for one on a machine. */
  const [form, setForm] = useState<{ prompt?: string; task?: Automation } | null>(null);
  const typed = useRef(line);
  typed.current = line;
  const [ifBusy, setIfBusy] = useState<IfBusy>("another");
  /** The command that decides whether a run starts. */
  const [onlyIf, setOnlyIf] = useState<string>();
  /** Whether a run on a machine goes on after a usage limit and after a restart. */
  const [goesOn, setGoesOn] = useState(false);
  const [trouble, setTrouble] = useState<{ text: string; machine?: string }>();
  const error = trouble?.text;
  const setError = (text: string, machine?: string) => setTrouble(text ? { text, machine } : undefined);
  // A machine that gave no answer has given one since.
  useEffect(() => setTrouble((trouble) => (trouble?.machine && !theirs.away.has(trouble.machine) ? undefined : trouble)), [theirs.away]);
  const [menu, setMenu] = useState<{ x: number; y: number; task: Automation } | null>(null);
  const refresh = useCallback(() => {
    listAutomations().then(setTasks, (reason) => setTrouble({ text: String(reason) }));
  }, []);
  useEffect(() => {
    refresh();
    return subscribeAutomations(refresh);
  }, [refresh]);
  const key = only ? projectKey(only) : null;
  const shownIn = useShownTasks();
  /** The project a machine's task was put under, while that is among the projects here. */
  const putIn = useCallback((id: string) => {
    const under = machineTask(id) && shownIn[id] ? projectKey(shownIn[id]) : undefined;
    return under ? all.find((project) => projectKey(project.path) === under) : undefined;
  }, [shownIn, all]);
  const mine = useMemo(() => [...(tasks ?? []), ...theirs.tasks].filter((task) => !key || projectKey(putIn(task.id)?.path ?? task.cwd) === key).sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.nextRunAt - b.nextRunAt), [tasks, theirs.tasks, key, putIn]);
  useEffect(() => {
    let on = true;
    void Promise.all(mine.filter((task) => !machineTask(task.id)).map((task) => listAutomationRuns(task.id).catch(() => []))).then((lists) => on && setRuns(lists.flat()));
    return () => { on = false; };
    // Read again at every change: a run can get its chat while its task stays the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, key]);
  const act = (work: () => Promise<unknown>, on?: string) => { setError(""); void work().then(refresh, (reason) => setError(reason instanceof Error ? reason.message : String(reason), on)); };
  const { lastRuns, runsOf } = useMemo(() => {
    const ofMachines = theirs.runs.filter((run) => mine.some((task) => task.id === run.automationId));
    const all = [...runs, ...ofMachines].sort((a, b) => (b.startedAt ?? b.createdAt) - (a.startedAt ?? a.createdAt));
    const runsOf = new Map<string, AutomationRun[]>(mine.map(({ id }) => [id, []]));
    for (const run of all) runsOf.get(run.automationId)?.push(run);
    return { lastRuns: all.slice(0, 12), runsOf };
  }, [runs, theirs.runs, mine]);
  const read = line.trim() ? readSchedule(line) : null;
  const there = useMachineModels(machine ? knownRemoteMachine(machine) : undefined, machine && path ? remoteProjectFor(path)?.projectId : undefined);
  const source = there.source ?? LOCAL_MODEL_SOURCE;
  const [chosen, setChosen] = useState<{ of: string; harness: HarnessId; model: string; settings?: Record<string, string> }>();
  /** A bot's task runs in its chat, with the agent and the access of that chat. */
  const bot = botAt(path);
  const usual = bot ?? defaultSessionChoice(path ?? "");
  const choice = (() => {
    if (chosen && chosen.of === path) return chosen;
    if (!machine) return { harness: usual.harness, model: usual.model, settings: undefined };
    const has = (id: HarnessId) => (there.harnesses as readonly HarnessId[]).includes(id);
    const harness = has(usual.harness) ? usual.harness : has("pi") ? "pi" : (there.harnesses[0] ?? usual.harness);
    return { harness, model: startingModel(machine, harness, source.modelsFor(harness), usual.model)?.id ?? "", settings: undefined };
  })();
  const stop = () => { setChanging(null); setChosen(undefined); setIfBusy("another"); setOnlyIf(undefined); setGoesOn(false); setLine(""); setError(""); };
  // Deleted while it was being changed: saving would make it anew.
  const gone = !!changing && !theirs.tasks.some((task) => task.id === changing.id);
  useEffect(() => { if (gone) stop(); }, [gone]);
  /** Why a machine's task can't be changed here, when its folder is no project on this computer. */
  const notHere = (task: Automation) => {
    if (putIn(task.id)) return "";
    const key = projectKey(task.cwd);
    if ((only && projectKey(only) === key) || botAt(task.cwd) || all.some((project) => projectKey(project.path) === key)) return "";
    const at = parseRemotePath(task.cwd);
    return `${task.name} works in ${at?.hostPath ?? task.cwd}${at ? ` on ${machineName(at.environmentId)}` : ""}, which is not among your projects here. Open that folder as a project first. Nothing was changed.`;
  };
  const saveChange = async (id: string, line: string, read: NonNullable<ReturnType<typeof readSchedule>>) => {
    const base = bases.current.get(id)!;
    // What is typed on while a save is on its way goes after it.
    await base.save?.catch(() => undefined);
    const { task, line: opened } = base;
    let now: Partial<Automation> = {};
    const same = choice.harness === task.harness && choice.model === task.model && (choice.settings ?? task.modelSettings) === task.modelSettings;
    await changeMachineTask(task.id, (kept) => {
      const times = JSON.stringify(kept.triggers ?? [kept.trigger]);
      if (kept.line !== opened || kept.name !== task.name || kept.prompt !== task.prompt || times !== JSON.stringify(task.triggers))
        throw new Error(`${task.name} was changed on another computer meanwhile. Nothing was saved. Open it again.`);
      // A name or a prompt that was not made from the line stays, unless other words are typed.
      const was = readSchedule(flat(kept.line || lineOf(task)));
      // Read again, "tomorrow" would be another day.
      const sameTimes = !!was && triggersLabel(was.triggers) === triggersLabel(read.triggers);
      const words = flat(was?.prompt ?? kept.prompt) !== flat(read.prompt);
      const next = {
        line: line.trim(),
        ...(sameTimes ? {} : { triggers: read.triggers }),
        name: words && was?.name === kept.name ? read.name : kept.name,
        prompt: words ? (bot ? botTaskPrompt(read, read.prompt) : read.prompt) : kept.prompt,
        ...(same ? {} : { harness: choice.harness, model: choice.model, modelSettings: choice.settings ?? {} }),
        ...(bot && ifBusy !== (task.ifBusy ?? "another") ? { ifBusy } : {}),
        ...((onlyIf?.trim() ?? "") === (task.onlyIf ?? "") ? {} : { onlyIf: onlyIf?.trim() || undefined }),
        ...(goesOn === goesOnBy(task) ? {} : { byItself: goesOn ? { ...kept.byItself, limit: true, restart: true } : kept.byItself?.later ? { later: true } : undefined }),
      };
      now = { name: next.name, prompt: next.prompt, ...(next.triggers ? { triggers: next.triggers } : {}), ...(same ? {} : { harness: choice.harness, model: choice.model, modelSettings: choice.settings ?? {} }), ...("ifBusy" in next ? { ifBusy } : {}), ...("byItself" in next ? { byItself: next.byItself } : {}), ...("onlyIf" in next ? { onlyIf: next.onlyIf } : {}) };
      return next;
    });
    base.task = { ...task, ...now };
    base.line = line.trim();
  };
  const add = () => {
    if (!path) return;
    if (!line.trim()) return setForm({});
    const missing = changing && notHere(changing);
    if (missing) return setError(missing);
    if (!read) return setError(scheduleRefusal(line));
    if (!choice.model) return setError(`${machine ? machineName(machine) : HARNESS_TITLE[choice.harness]} has not said yet which models it has. Try again in a moment.`);
    const access = bot?.access ?? loadShellSettings().access;
    act(async () => {
      if (changing) {
        const base = bases.current.get(changing.id)!;
        const save = saveChange(changing.id, line, read);
        base.save = save;
        await save.finally(() => { if (base.save === save) base.save = undefined; });
      }
      else if (machine && bot) await saveMachineBotTask(bot, line, read, undefined, ifBusy, onlyIf?.trim());
      else if (machine)
        await saveMachineTask({
          cwd: path, name: read.name, prompt: read.prompt, line: line.trim(), triggers: read.triggers,
          harness: choice.harness, model: choice.model, modelSettings: choice.settings ?? {}, runtimeMode: access, ownWorktree: repo,
          ...(goesOn ? { byItself: { limit: true, restart: true } } : {}), ...(onlyIf?.trim() ? { onlyIf: onlyIf.trim() } : {}),
        });
      else
        await saveAutomation({
          ...newAutomationDraft(path, choice.harness, choice.model),
          ...(choice.settings ? { modelSettings: choice.settings } : {}),
          name: read.name, prompt: read.prompt, triggers: read.triggers, runtimeMode: access, workspaceMode: repo ? "worktree" : "current", ...(bot ? { ifBusy } : {}), ...(onlyIf?.trim() ? { onlyIf: onlyIf.trim() } : {}),
        });
      // Something else can be open by now, or more was typed.
      if (open.current?.id !== changing?.id) return;
      if (typed.current === line) stop();
      else if (changing) setChanging(bases.current.get(changing.id)!.task);
    }, machine);
  };
  /** "Tomorrow" was a day when it was typed. As long as the times stay, so does that day. */
  const timesNow = (read: NonNullable<ReturnType<typeof readSchedule>>) => {
    const label = triggersLabel(read.triggers);
    const was = changing && readSchedule(flat(machineTaskLine(changing.id) || lineOf(changing)));
    return was && triggersLabel(was.triggers) === label ? labelOf(changing) : label;
  };
  /** One on a machine is changed here, in the words it was made with. One on this computer has a page. */
  const edit = (task: Automation) => {
    if (!machineTask(task.id)) return onEdit(task.id);
    const missing = notHere(task);
    if (missing) { stop(); return setError(missing); }
    const words = machineTaskLine(task.id);
    // One that was made in the form, or is too long for one line.
    if (!words || words.length > LINE_FITS) { stop(); return setForm({ task }); }
    setChanging(task);
    setChosen({ of: task.cwd, harness: task.harness, model: task.model, settings: task.modelSettings });
    setIfBusy(task.ifBusy ?? "another");
    setOnlyIf(task.onlyIf);
    setGoesOn(goesOnBy(task));
    // With a save on its way, what it saves is what counts.
    if (!bases.current.get(task.id)?.save) bases.current.set(task.id, { task, line: machineTaskLine(task.id) ?? "" });
    setLine(flat(machineTaskLine(task.id) || lineOf(task)));
    setError("");
  };
  const taskOf = (id: string) => mine.find((task) => task.id === id);
  const waits = (run: AutomationRun) => run.status === "running" && !!run.sessionId && needsYou(run.sessionId);
  const wordsFor = (run: AutomationRun) => {
    if (waits(run)) return "Needs you";
    if (run.status === "failed") return `Failed: ${run.error || "no reason given"}`;
    if (run.status === "skipped" || run.status === "cancelled") return run.error ?? RUN_TEXT[run.status];
    return (run.sessionId && run.status === "succeeded" && sayOf(run.sessionId)) || RUN_TEXT[run.status];
  };
  /** The run for which a task needs the person: one that waits, or the newest if it failed. */
  const needOf = (task: Automation) => {
    const its = runsOf.get(task.id) ?? [];
    return its.find(waits) ?? (task.enabled && its[0]?.status === "failed" ? its[0] : undefined);
  };
  const rows = mine.map((task) => {
    const need = needOf(task);
    return { task, need, group: need ? "Needs you" : task.enabled ? "Active" : "Paused" };
  });
  const groups = ["Needs you", "Active", "Paused"].map((name) => ({ name, rows: rows.filter(({ group }) => group === name) })).filter(({ rows }) => rows.length);
  const headed = groups.length > 1 || groups[0]?.name === "Needs you";
  /** On the page of all projects, whose task it is. */
  const owner = (task: Automation) => {
    if (only) return null;
    const { cwd } = task;
    const put = putIn(task.id);
    const project = put ?? projectOf(cwd);
    const on = put ? machineTask(task.id)?.environmentId : project?.machine;
    return (
      <>
        <span aria-hidden className="cs-project-mark mr-1.5 inline-block h-3 w-[3px] translate-y-[1.5px] rounded-sm" style={{ background: project?.color ?? "var(--color-cs-faint)" }} />
        {project?.name ?? cwd.split("/").pop()}{on ? ` on ${machineName(on)}` : ""},{" "}
      </>
    );
  };
  /** Where a machine's task can be listed. It works where it did, whatever is picked. */
  const places = (task: Automation) => {
    const at = machineTask(task.id);
    const local = at ? all.filter((project) => !project.machine) : [];
    if (!at || !local.length) return [];
    const put = putIn(task.id);
    return [{
      kind: "item" as const, id: "in", label: "Show in project",
      submenu: [
        ...local.map((project) => ({ kind: "item" as const, id: `in:${project.path}`, label: project.name, checked: project === put })),
        { kind: "item" as const, id: "in:", label: `Its own folder on ${machineName(at.environmentId)}`, checked: !put },
      ],
    }];
  };
  const needLine = (task: Automation, run: AutomationRun) => {
    const { sessionId } = run;
    const words = waits(run) ? "Waits for your answer" : wordsFor(run);
    const look = `min-w-0 truncate ${waits(run) ? "text-cs-wait" : "text-cs-bad"}`;
    return sessionId
      ? <button type="button" title={words} aria-label={`Open the chat of ${task.name}: ${words}`} onClick={() => onOpenChat(sessionId)} className={`${look} cursor-default text-left outline-none focus-visible:underline`}>{words}</button>
      : <span title={words} className={look}>{words}</span>;
  };
  if (!path && !outdated && tasks && !mine.length)
    return (
      <p className="pt-7 text-[13px] leading-[19px] text-cs-muted">
        A scheduled task works in a project, and there is none yet.
        <button type="button" onClick={onAddProject} className="mt-3 block h-8 cursor-default rounded-lg bg-cs-selected px-3.5 font-medium text-cs-text outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-cs-local">Open a folder</button>
      </p>
    );
  return (
    <div className="pb-12 pt-7">
      {outdated ? <p className="text-[13px] leading-[19px] text-cs-muted">The program on {machineName(outdated)} is from an earlier Fibril and cannot start tasks yet. Update it under Settings, Machines.</p> : null}
      {path ? <form onSubmit={(event) => { event.preventDefault(); add(); }} className="flex h-[52px] items-center gap-3 rounded-xl border border-cs-line bg-cs-raised pl-4 pr-2.5 focus-within:border-cs-local">
        <ShellIcon name="clock" size={16} className="text-cs-muted" />
        <input value={line} onChange={(event) => { setLine(event.target.value); setError(""); }} aria-label="Schedule a task" placeholder="Every weekday at 8:40, check that main is green and tell me what broke" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-cs-faint" />
        {only || changing || projects.length < 2 ? null : <Filter label="Project" value={path} options={projects.map((project) => [project.path, project.machine ? `${project.name} on ${machineName(project.machine)}` : project.name] as const)} onChange={setPicked} />}
        {changing ? <button type="button" onClick={stop} className="h-8 shrink-0 cursor-default rounded-lg px-2.5 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local">Cancel</button> : null}
        <button type="submit" className="h-8 shrink-0 cursor-default rounded-lg bg-cs-selected px-3.5 text-[13px] font-medium outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-cs-local">{changing ? "Save" : line.trim() ? "Schedule" : "New task"}</button>
      </form> : null}
      {path || error ? <div className="@container flex min-h-[44px] items-start gap-3 px-1 pb-3 pt-2">
        <p className="min-w-0 flex-1 pt-1 text-[13px] leading-[19px] text-cs-muted" role={error ? "alert" : "status"}>
          {error ? <span className="text-cs-wait">{error}</span> : read ? `${timesNow(read)}${machine ? `, started by ${machineName(machine)}, also while this computer is off` : ""}${repo ? `${machine ? "," : ""} in its own worktree` : ""}.${bot ? ` ${bot.name} does it in its chat and stays quiet when there is nothing to tell.` : ""} ${(changing?.runtimeMode ?? bot?.access ?? loadShellSettings().access) === "full-access" ? "It will not ask before it acts." : "It asks first, so it can wait for you."}${changing && choice.harness !== changing.harness && machineTaskHasChat(changing.id) ? ` With ${HARNESS_TITLE[choice.harness]} it goes on in a new chat. The one it had stays as it is.` : ""}` : line.trim() ? scheduleRefusal(line) : ""}
        </p>
        {path && line.trim() && !read && !changing ? <button type="button" onClick={() => setForm({ prompt: line.trim() })} className="h-7 shrink-0 cursor-default rounded-md px-2 text-[13px] text-cs-text underline outline-none focus-visible:ring-1 focus-visible:ring-cs-local">Use the form</button> : null}
        {path && line.trim() && !bot ? (
          <ModelSourceContext.Provider value={source}>
            <HarnessMenu
              harness={choice.harness} model={choice.model} values={choice.settings} project={path} allowed={machine ? there.harnesses : undefined}
              onChange={(harness, model) => setChosen({ of: path, harness, model })}
              onSettings={(settings) => setChosen({ ...choice, of: path, settings })}
              onClose={() => undefined}
            />
          </ModelSourceContext.Provider>
        ) : null}
        {machine && line.trim() && !bot ? <Filter label="After a usage limit or a restart" value={goesOn ? "on" : "stop"} options={[["stop", "Cut off: stop"], ["on", "Cut off: go on by itself"]]} onChange={(value) => setGoesOn(value === "on")} /> : null}
        {path && line.trim() && bot ? <Filter label={`If ${bot.name}’s chat is busy`} value={ifBusy} options={[["another", "Busy: another chat"], ["skip", "Busy: skip the run"]]} onChange={(value) => setIfBusy(value as IfBusy)} /> : null}
        {path && line.trim() && onlyIf === undefined ? <button type="button" onClick={() => setOnlyIf("")} title="A command that runs first. The agent starts only when it ends with 0" className="h-7 shrink-0 cursor-default rounded-md px-2 text-[13px] text-cs-muted outline-none hover:bg-cs-selected hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Check first</button> : null}
      </div> : null}
      {path && line.trim() && onlyIf !== undefined ? <label className="flex items-center gap-3 px-1 pb-4 text-[13px] leading-[19px] text-cs-muted">
        <span className="shrink-0">Start only if this command ends with 0</span>
        <input autoFocus={!onlyIf} value={onlyIf} onChange={(event) => setOnlyIf(event.target.value)} aria-label="Check before a run" spellCheck={false} maxLength={4000} placeholder='test -n "$(git log --since=1.day --oneline)"' className="h-8 min-w-0 flex-1 rounded-lg border border-cs-line bg-cs-raised px-2.5 font-mono text-[12px] text-cs-text outline-none placeholder:text-cs-faint focus:border-cs-local" />
        <button type="button" onClick={() => setOnlyIf(undefined)} className="h-7 shrink-0 cursor-default rounded-md px-2 outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Remove</button>
      </label> : null}
      <ul aria-label="Scheduled tasks" className={mine.length && !headed ? "border-t border-cs-line" : ""}>
        {/* One list, so that a row which goes to another group keeps the focus. */}
        {groups.flatMap(({ name, rows }) => [
          headed ? <li key={name} className="pt-8 first:pt-0"><h2 className="border-b border-cs-line pb-2 text-[13px] text-cs-faint">{name}</h2></li> : null,
          ...rows.map(({ task, need }) => (
            <li key={task.id} data-scheduled-task={task.id} className="group grid min-h-16 grid-cols-[minmax(0,1.9fr)_minmax(0,0.85fr)_minmax(0,0.6fr)_28px_32px] items-center gap-3 border-b border-cs-line py-2.5 text-[13px] leading-[19px]">
              <div className="min-w-0">
                <button type="button" onClick={() => edit(task)} className="block w-full cursor-default text-left outline-none focus-visible:underline">
                  <span className={`block truncate text-sm font-medium ${task.enabled ? "" : "text-cs-muted"}`}>{task.name}</span>
                  {need ? null : <span className="block truncate text-cs-muted">{owner(task)}{only ? `${labelOf(task)}${putIn(task.id) ? `, on ${machineName(machineTask(task.id)!.environmentId)}` : ""}` : labelOf(task).replace(/^./, (first) => first.toLowerCase())}</span>}
                </button>
                {need ? <div className="flex gap-1 text-cs-muted">{only ? null : <span className="max-w-[50%] shrink-0 truncate">{owner(task)}</span>}{needLine(task, need)}</div> : null}
              </div>
              <span className="truncate text-cs-muted">{HARNESS_TITLE[task.harness]}, {sessionModelLabel(task.harness, task.model)}</span>
              <span className="min-w-0 text-cs-muted">{task.enabled && Number.isFinite(task.nextRunAt) && task.nextRunAt > 0 ? <><span className="block text-xs text-cs-faint">Next run</span><span className="block truncate">{whenLabel(task.nextRunAt)}</span></> : task.enabled ? "On an event" : (task.triggers?.[0] ?? task).scheduleKind === "once" && task.lastRunAt ? "Done" : "Paused"}</span>
              <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"><HeadButton icon="more" label={`${task.name} actions`} onClick={(event) => { const at = event.currentTarget.getBoundingClientRect(); setMenu({ x: at.right - 180, y: at.bottom + 4, task }); }} /></span>
              <Switch label={`Run ${task.name}`} on={task.enabled} onChange={(on) => act(() => (machineTask(task.id) ? enableMachineTask(task.id, on) : setAutomationEnabled(on ? { ...task, nextRunAt: nextTriggersRunAt(task.triggers ?? []) } : task, on)), machineTask(task.id)?.environmentId)} />
            </li>
          )),
        ])}
      </ul>
      {tasks && !mine.length && !outdated ? <p className="py-3 text-[13px] leading-[19px] text-cs-muted">{bot ? `Nothing is scheduled. ${bot.name} does a task in its chat${machine ? `. ${machineName(machine)} starts it, also while this computer is off.` : ", while the app is open."}` : only ? `Nothing is scheduled here. A task runs as a new chat in this project${machine ? `. ${machineName(machine)} starts it, also while this computer is off.` : ", while the app is open."}` : `Nothing is scheduled. A task runs as a new chat in its project, while the app is open.${projects.some((project) => project.machine) ? " In a project on another machine, that machine starts it, also while this computer is off." : ""}`}</p> : null}
      {lastRuns.length ? (
        <section aria-label="Last runs" className="pt-8">
          <h2 className="border-b border-cs-line pb-2 text-[13px] text-cs-faint">Last runs, each one is a chat</h2>
          <ul>
            {lastRuns.map((run) => {
              const late = ranLate(run, !!machineTask(run.automationId));
              return (
              <li key={run.id} className="border-b border-cs-line last:border-0">
                <button type="button" data-scheduled-run={run.status} disabled={!run.sessionId} onClick={() => run.sessionId && onOpenChat(run.sessionId)} className="grid min-h-10 w-full cursor-default grid-cols-[14px_200px_minmax(0,1fr)_110px] items-center gap-2 text-left text-[13px] outline-none enabled:hover:bg-cs-side focus-visible:bg-cs-side">
                  <span aria-hidden className={`size-2 rounded-full ${waits(run) ? "bg-cs-wait" : run.status === "failed" ? "bg-cs-bad" : run.status === "succeeded" ? "bg-cs-ok" : run.status === "running" ? "border-2 border-cs-text" : "border-2 border-cs-faint"}`} />
                  <span className="truncate">{taskOf(run.automationId)?.name}</span>
                  <span className={`min-w-0 ${late ? "py-1.5" : ""}`}>
                    <span className={`block truncate ${waits(run) ? "text-cs-wait" : "text-cs-muted"}`}>{wordsFor(run)}</span>
                    {late ? <span className="block text-xs text-cs-faint">{late}</span> : null}
                  </span>
                  <span className="text-right text-xs text-cs-faint">{whenLabel(run.startedAt ?? run.createdAt)}</span>
                </button>
              </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {form && (path || form.task) ? (
        <TaskDialog
          key={form.task?.id ?? "new"} projects={only ? projects.filter((project) => projectKey(project.path) === key) : projects} path={path ?? ""} prompt={form.prompt} task={form.task}
          blocked={form.task && !theirs.tasks.some(({ id }) => id === form.task?.id) ? `${form.task.name} was deleted on its machine. Nothing can be saved to it any more.` : undefined}
          workedIn={(project, on) => {
            const cwd = theirs.tasks.find((task) => machineTask(task.id)?.environmentId === on && projectKey(shownIn[task.id] ?? "") === projectKey(project))?.cwd;
            return cwd && parseRemotePath(cwd)?.hostPath;
          }}
          onClose={() => setForm(null)}
          onDone={() => { setForm(null); stop(); refresh(); }}
        />
      ) : null}
      {menu ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={190} ariaLabel={`${menu.task.name} actions`} onClose={() => setMenu(null)}
          items={[{ kind: "item", id: "run", label: "Run now" }, { kind: "item", id: "edit", label: "Edit" }, ...places(menu.task), { kind: "sep" }, { kind: "item", id: "delete", label: "Delete, with its runs", danger: true }]}
          onPick={(id) => {
            const { task } = menu;
            setMenu(null);
            const far = machineTask(task.id)?.environmentId;
            if (id === "run") act(async () => (far ? void (await runMachineTask(task.id)) : onLaunch(task, await createManualAutomationRun(task.id))), far);
            else if (id === "edit") edit(task);
            else if (id.startsWith("in:")) showTaskIn(task.id, id.slice(3) || undefined);
            else act(async () => { await (far ? deleteMachineTask(task.id) : deleteAutomation(task.id)); if (far) showTaskIn(task.id); }, far);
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
