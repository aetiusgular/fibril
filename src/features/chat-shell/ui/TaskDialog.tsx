import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LAYER } from "../../../shared/lib/layers";
import { InDialog } from "../../../shared/ui/Popover";
import {
  AUTOMATION_WEEKDAYS, createAutomationTrigger, draftFromAutomation, intervalLabel, INTERVAL_MINUTES_MAX, INTERVAL_MINUTES_MIN, joinLocalMoment, newAutomationDraft, saveAutomation, splitLocalMoment,
  type Automation, type AutomationTrigger, type IfBusy,
} from "../../automations/model/automations";
import { goesOn as goesOnBy, machineChange, type FormDraft } from "../../automations/ui/machineTaskForm";
import { botAt } from "../../bots/model/bots";
import { saveMachineBotTask } from "../../bots/model/createBot";
import { knownRemoteMachine, useRemoteMachines } from "../../connections/model/connections";
import { useMachineModels } from "../../connections/model/machineModels";
import { changeMachineTask, machineTask, machineTaskHasChat, saveMachineTask } from "../../connections/model/machineTasks";
import { startingModel } from "../../connections/model/remoteModels";
import { parseRemotePath, remoteProjectFor, remoteProjectsOn } from "../../connections/model/remoteProjects";
import { machineName, newMachineChatHome, projectOn } from "../../connections/model/runsOn";
import { showTaskIn } from "../../projects/model/shownTasks";
import { defaultSessionChoice } from "../../sessions/model/models";
import { HARNESS_TITLE, type HarnessId, type RuntimeMode } from "../../sessions/model/session";
import { LOCAL_MODEL_SOURCE, ModelSourceContext } from "../../sessions/ui/modelSource";
import { newChatHome } from "../model/chatHome";
import { taskName, triggersLabel } from "../model/scheduleText";
import { loadShellSettings } from "../model/shellSettings";
import type { ShellProject } from "./ChatSidebar";
import { HarnessMenu } from "./HarnessMenu";
import { Switch } from "./SettingsPages";
import { ShellIcon } from "./ShellIcon";

const FIELD = "rounded-lg border border-cs-line bg-cs-canvas px-3 text-sm outline-none placeholder:text-cs-faint focus:border-cs-local disabled:opacity-60";
const Label = ({ children }: { children: ReactNode }) => <p className="pb-2 pt-5 text-[13px] font-medium">{children}</p>;
const Note = ({ children }: { children: ReactNode }) => <p className="pt-1.5 text-[13px] leading-[19px] text-cs-muted">{children}</p>;
const MOST_TIMES = 20;
/** A machine takes no longer ones. */
const PROMPT_MOST = 100_000;

const KINDS = [["hourly", "Every hour"], ["interval", "Every few hours"], ["daily", "Every day"], ["weekdays", "Weekdays"], ["weekly", "Every week"], ["once", "Once"]] as const;
const INTERVALS = [5, 10, 15, 30, 120, 180, 240, 360, 480, 720, 1440];
const ACCESS: readonly (readonly [RuntimeMode, string, string])[] = [
  ["supervised", "Ask first", "It asks before commands and changes, so a run can wait for you."],
  ["auto-accept-edits", "Edit without asking", "It changes files by itself and asks before commands, so a run can wait for you."],
  ["auto", "Auto", "It goes on by itself and asks only about what looks risky."],
  ["full-access", "Never ask", "It acts without you, also on what strangers write in mail, issues and web pages it reads."],
];

function Select({ label, value, options, disabled, onChange }: { label: string; value: string; options: readonly (readonly [string, string])[]; disabled?: boolean; onChange: (value: string) => void }) {
  return (
    <span className="relative inline-flex min-w-0 items-center">
      <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={`${FIELD} h-9 max-w-72 cursor-default appearance-none truncate pr-8 text-[13px]`}>
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <ShellIcon name="down" size={12} className="pointer-events-none absolute right-3 text-cs-faint" />
    </span>
  );
}

/** One time of a task: how often, and when then. */
function Time({ at, trigger, once, disabled, onChange, onRemove }: {
  at: string; trigger: AutomationTrigger; /** Whether it may be one that runs a single time. */ once: boolean; disabled: boolean; onChange: (next: AutomationTrigger) => void; onRemove?: () => void;
}) {
  const { scheduleKind: kind } = trigger;
  const name = (what: string) => `${what}${at}`;
  const clock = (value: string, set: (value: string) => void) => <input type="time" required aria-label={name("Time")} value={value} disabled={disabled} onChange={(event) => set(event.target.value)} className={`${FIELD} h-9 text-[13px]`} />;
  const moment = splitLocalMoment(trigger.at ?? 0);
  const setMoment = (date: string, time: string) => { const next = joinLocalMoment(date, time); if (next !== null) onChange({ ...trigger, at: next, time }); };
  const every = trigger.intervalMinutes ?? 120;
  return (
    <li className="flex flex-wrap items-center gap-2">
      <Select
        label={name("How often")} value={kind} disabled={disabled} options={KINDS.filter(([id]) => id !== "once" || once || kind === "once")}
        onChange={(next) => onChange(createAutomationTrigger("time", next, { id: trigger.id, time: trigger.time, dayOfWeek: trigger.dayOfWeek, minute: trigger.minute, ...(next === "interval" ? { intervalMinutes: 120 } : {}) }))}
      />
      {kind === "weekly" ? <Select label={name("Day")} value={String(trigger.dayOfWeek)} disabled={disabled} options={[1, 2, 3, 4, 5, 6, 0].map((day) => [String(day), AUTOMATION_WEEKDAYS[day]] as const)} onChange={(day) => onChange({ ...trigger, dayOfWeek: Number(day) })} /> : null}
      {kind === "interval" ? <Select label={name("Interval")} value={String(every)} disabled={disabled} options={[...new Set([every, ...INTERVALS])].sort((a, b) => a - b).filter((one) => one >= INTERVAL_MINUTES_MIN && one <= INTERVAL_MINUTES_MAX).map((one) => [String(one), intervalLabel(one)] as const)} onChange={(next) => onChange({ ...trigger, intervalMinutes: Number(next) })} /> : null}
      {kind === "hourly" ? <label className="flex items-center gap-2 text-[13px] text-cs-muted">at minute<input type="number" min={0} max={59} required aria-label={name("Minute")} value={trigger.minute} disabled={disabled} onChange={(event) => onChange({ ...trigger, minute: Math.min(59, Math.max(0, Math.trunc(Number(event.target.value) || 0))) })} className={`${FIELD} h-9 w-20 text-[13px] text-cs-text`} /></label> : null}
      {kind === "once" ? <input type="date" required aria-label={name("Date")} value={moment.date} disabled={disabled} onChange={(event) => setMoment(event.target.value, moment.time)} className={`${FIELD} h-9 text-[13px]`} /> : null}
      {kind === "once" ? clock(moment.time, (time) => setMoment(moment.date, time)) : null}
      {kind === "daily" || kind === "weekdays" || kind === "weekly" ? clock(trigger.time.padStart(5, "0"), (time) => { if (time) onChange({ ...trigger, time }); }) : null}
      {onRemove ? <button type="button" aria-label={name("Remove this time")} disabled={disabled} onClick={onRemove} className="grid size-8 cursor-default place-items-center rounded-md text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name="x" size={14} /></button> : null}
    </li>
  );
}

/** The folder on a machine that fits a project here: the one its tasks work in already, one of the same name, or the only one. */
function folderThere(machine: string, project: string, known: string | undefined): string {
  if (known) return known;
  const folders = remoteProjectsOn(machine).filter((one) => !one.chat).map(({ cwd }) => cwd);
  const name = (path: string) => path.replace(/\/+$/, "").split(/[\\/]/).pop()?.toLowerCase();
  return folders.find((one) => name(one) === name(project)) ?? (folders.length === 1 ? folders[0] : "");
}

/** Makes a scheduled task field by field, or changes one that a machine keeps. */
export function TaskDialog({ projects, path: first, pick, prompt: words = "", task, workedIn, blocked, onClose, onDone }: {
  projects: readonly ShellProject[];
  /** The project it starts with. Empty: none, the task has a folder of its own. */
  path: string;
  /** Whether another project, or none, can be picked. */
  pick?: boolean;
  /** What was typed before the form was opened. */
  prompt?: string;
  task?: Automation;
  /** The folder on that machine that a task listed under this project works in. */
  workedIn?: (project: string, machine: string) => string | undefined;
  /** Why the task can't be saved. */
  blocked?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const id = useId();
  const was = useRef<FormDraft | undefined>(task && { ...draftFromAutomation(task), ...(task.byItself ? { byItself: task.byItself } : {}) });
  const [path, setPath] = useState(task?.cwd ?? first);
  const bot = botAt(path);
  const project = projects.find((one) => one.path === path);
  const home = parseRemotePath(path)?.environmentId;
  const { machines } = useRemoteMachines();
  const [wanted, setWanted] = useState("");
  /** The machine that starts it, or none for this computer. */
  const on = home ?? (machines.some(({ environmentId }) => environmentId === wanted) ? wanted : "");
  const [folder, setFolder] = useState("");
  const [name, setName] = useState(task?.name ?? "");
  const [prompt, setPrompt] = useState(task?.prompt ?? words);
  const [triggers, setTriggers] = useState<AutomationTrigger[]>(() => was.current?.triggers ?? [createAutomationTrigger("time", "daily")]);
  const [access, setAccess] = useState<RuntimeMode>(task?.runtimeMode ?? loadShellSettings().access);
  const [own, setOwn] = useState(true);
  const [goesOn, setGoesOn] = useState(!!task && goesOnBy(task));
  const [onlyIf, setOnlyIf] = useState(task?.onlyIf ?? "");
  const [ifBusy, setIfBusy] = useState<IfBusy>(task?.ifBusy ?? "another");
  const [more, setMore] = useState(!!task?.onlyIf);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const there = useMachineModels(on ? knownRemoteMachine(on) : undefined, home ? remoteProjectFor(path)?.projectId : undefined);
  const source = there.source ?? LOCAL_MODEL_SOURCE;
  type Agent = { of: string; harness: HarnessId; model: string; settings?: Record<string, string> };
  const of = `${on} ${path}`;
  const [chosen, setChosen] = useState<Agent | undefined>(task && { of: `${machineTask(task.id)?.environmentId ?? ""} ${task.cwd}`, harness: task.harness, model: task.model, settings: task.modelSettings });
  const choice: Agent = (() => {
    if (chosen?.of === of) return chosen;
    const usual = bot ?? defaultSessionChoice(path);
    if (!on) return { of, harness: usual.harness, model: usual.model };
    const has = (one: HarnessId) => (there.harnesses as readonly HarnessId[]).includes(one);
    const harness = has(usual.harness) ? usual.harness : (there.harnesses[0] ?? usual.harness);
    return { of, harness, model: startingModel(on, harness, source.modelsFor(harness), usual.model)?.id ?? "" };
  })();
  const keepsChat = !!task && machineTaskHasChat(task.id);
  const repo = !bot && !!project?.repo;

  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => before?.focus?.();
  }, []);

  const pickMachine = (environmentId: string) => {
    setWanted(environmentId);
    setFolder(path && environmentId ? folderThere(environmentId, path, workedIn?.(path, environmentId)) : "");
    setError("");
  };
  /** What is not filled in yet, in a sentence. */
  const missing = () => {
    if (blocked) return blocked;
    if (!prompt.trim()) return "Say what it should do under Instructions.";
    if (prompt.length > PROMPT_MOST) return "These instructions are too long for a task.";
    if (!task && triggers.some((one) => one.scheduleKind === "once" && (one.at ?? 0) <= Date.now())) return "That time has passed.";
    if (new Set(triggers.map(({ id: _id, ...one }) => triggersLabel([one as AutomationTrigger]))).size < triggers.length) return "Two of these times are the same.";
    if (path && on && !home && !folder.trim()) return `Say which folder on ${machineName(on)} it works in.`;
    if (!choice.model) return `${on ? machineName(on) : HARNESS_TITLE[choice.harness]} has not said yet which models it has. Try again in a moment.`;
    return "";
  };
  const save = async () => {
    const title = name.trim() || taskName(prompt.trim());
    const check = onlyIf.trim();
    if (task && was.current) {
      const same = choice.harness === task.harness && choice.model === task.model && !choice.settings === !task.modelSettings && JSON.stringify(choice.settings) === JSON.stringify(task.modelSettings);
      const next = {
        ...was.current, name: title, prompt, triggers, ifBusy: keepsChat ? ifBusy : was.current.ifBusy, onlyIf: check || undefined,
        ...(same ? {} : { harness: choice.harness, model: choice.model, modelSettings: choice.settings ?? {} }),
        ...(goesOn === goesOnBy(was.current) ? {} : { byItself: goesOn ? { ...task.byItself, limit: true, restart: true } : undefined }),
      };
      if (!machineTask(task.id)) return void (await saveAutomation(next));
      const change = machineChange(was.current, next);
      // Made or changed in the form, it stays one of the form.
      if (change) await changeMachineTask(task.id, (kept) => { const changed = change(kept); return "line" in changed ? { ...changed, line: "" } : changed; });
      return;
    }
    const agent = { harness: choice.harness, model: choice.model, modelSettings: choice.settings ?? {} };
    if (bot && on) return saveMachineBotTask(bot, "", { name: title, prompt, triggers }, undefined, ifBusy, check);
    if (!on) {
      await saveAutomation({
        ...newAutomationDraft(path || (await newChatHome()), agent.harness, agent.model), ...agent,
        name: title, prompt, triggers, runtimeMode: bot?.access ?? access, workspaceMode: repo && own ? "worktree" : "current", ...(bot ? { ifBusy } : {}), ...(check ? { onlyIf: check } : {}),
      });
      return;
    }
    const cwd = home ? path : path ? await projectOn(on, { folder: folder.trim() }) : await newMachineChatHome(on);
    const made = await saveMachineTask({
      cwd, name: title, prompt, line: "", triggers, ...agent, runtimeMode: access, ownWorktree: !!path && own && (home ? repo : !!remoteProjectFor(cwd)?.repo),
      ...(goesOn ? { byItself: { limit: true, restart: true } } : {}), ...(check ? { onlyIf: check } : {}),
    });
    // It works in its folder there and stands under the project it was made in.
    if (path && !home) showTaskIn(made, path);
  };
  const go = async () => {
    if (busy) return;
    const why = missing();
    if (why) return setError(why);
    setBusy(true);
    setError("");
    try {
      await save();
      onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };
  const change = (next: AutomationTrigger) => { setError(""); setTriggers((all) => all.map((one) => (one.id === next.id ? next : one))); };
  const title = task ? "Edit scheduled task" : "New scheduled task";
  const folders = on && !home ? remoteProjectsOn(on).filter((one) => !one.chat) : [];
  return createPortal(
    <InDialog.Provider value={true}>
      <div className="cs-scroll fixed inset-0 grid place-items-center overflow-y-auto bg-black/55 p-6" style={{ zIndex: LAYER.dialog }}>
        <div
          ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} data-task-dialog
          onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented && !busy) { event.stopPropagation(); onClose(); } }}
          className="w-[min(640px,100%)] rounded-2xl border border-cs-line bg-cs-raised text-cs-text shadow-[0_24px_80px_#000000a6] outline-none"
        >
          <form noValidate onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); void go(); }} className="flex max-h-[calc(100vh-48px)] flex-col pb-5 pt-6">
            <header className="flex items-center gap-3 px-7">
              <h1 className="flex-1 text-xl font-semibold tracking-[-0.01em]">{title}</h1>
              <button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="-mr-1.5 grid size-8 cursor-default place-items-center rounded-md text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name="x" size={16} /></button>
            </header>
            <div className="cs-scroll min-h-0 flex-1 overflow-y-auto px-7 pb-2">
            <Label>Name</Label>
            <input value={name} disabled={busy} maxLength={200} aria-label="Name" placeholder={prompt.trim() ? taskName(prompt.trim()) : "Morning check"} onChange={(event) => setName(event.target.value)} className={`${FIELD} h-10 w-full`} />
            <Label>Instructions</Label>
            <textarea value={prompt} disabled={busy} rows={6} aria-label="Instructions" placeholder="Check that main is green and tell me what broke" onChange={(event) => { setPrompt(event.target.value); setError(""); }} className={`${FIELD} cs-scroll max-h-[40vh] w-full resize-y py-2.5 leading-5`} />
            {bot ? <Note>{bot.name} does it in its chat and stays quiet when there is nothing to tell.</Note> : (
              <div className="flex justify-end pt-1.5">
                <ModelSourceContext.Provider value={source}>
                  <HarnessMenu
                    harness={choice.harness} model={choice.model} values={choice.settings} project={path || undefined} allowed={on ? there.harnesses : undefined}
                    onChange={(harness, model) => setChosen({ of, harness, model })} onSettings={(settings) => setChosen({ ...choice, settings })} onClose={() => undefined}
                  />
                </ModelSourceContext.Provider>
              </div>
            )}
            {task && keepsChat && choice.harness !== task.harness ? <Note>With {HARNESS_TITLE[choice.harness]} it goes on in a new chat. The one it had stays as it is.</Note> : null}

            <Label>When</Label>
            <ul className="flex flex-col gap-2">
              {triggers.map((trigger, index) => (
                <Time
                  key={trigger.id} at={index ? ` ${index + 1}` : ""} trigger={trigger} once={triggers.length === 1} disabled={busy} onChange={change}
                  onRemove={triggers.length > 1 ? () => setTriggers((all) => all.filter((one) => one.id !== trigger.id)) : undefined}
                />
              ))}
            </ul>
            {triggers.length < MOST_TIMES && !triggers.some((one) => one.scheduleKind === "once") ? (
              <button type="button" disabled={busy} onClick={() => setTriggers((all) => { const { id: _id, ...last } = all[all.length - 1]; return [...all, createAutomationTrigger("time", last.scheduleKind, last)]; })} className="mt-1.5 flex h-8 cursor-default items-center gap-1.5 rounded-lg px-2 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name="plus" size={14} />Add another time</button>
            ) : null}

            {!task && pick && projects.length ? <>
              <Label>Project</Label>
              <Select label="Project" value={path} disabled={busy} options={[["", "None"] as const, ...projects.map((one) => [one.path, one.machine ? `${one.name} on ${machineName(one.machine)}` : one.name] as const)]} onChange={(next) => { setPath(next); setWanted(""); setFolder(""); setError(""); }} />
            </> : null}

            {!task && !home && !bot && machines.length ? <>
              <Label>Runs on</Label>
              <div role="radiogroup" aria-label="Runs on" className="flex flex-wrap gap-1.5">
                {[{ environmentId: "", name: "This computer" }, ...machines].map(({ environmentId, name: label }) => (
                  <button key={environmentId} type="button" role="radio" aria-checked={on === environmentId} disabled={busy} onClick={() => pickMachine(environmentId)} className={`flex h-9 max-w-60 cursor-default items-center gap-2 rounded-lg border px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${on === environmentId ? "border-cs-muted bg-cs-selected font-medium" : "border-cs-line text-cs-muted hover:text-cs-text"}`}>
                    <ShellIcon name={environmentId ? "machine" : "screen"} size={15} /><span className="truncate">{label}</span>
                  </button>
                ))}
              </div>
              {on && path ? <label className="flex items-center gap-3 pt-3 text-[13px] text-cs-muted">
                <span className="shrink-0">Folder there</span>
                <input value={folder} disabled={busy} list={`${id}-folders`} aria-label={`Folder on ${machineName(on)}`} spellCheck={false} placeholder="/home/you/project" onChange={(event) => { setFolder(event.target.value); setError(""); }} className={`${FIELD} h-9 min-w-0 flex-1 font-mono text-[12px] text-cs-text`} />
                <datalist id={`${id}-folders`}>{folders.map(({ cwd }) => <option key={cwd} value={cwd} />)}</datalist>
              </label> : null}
            </> : null}
            <Note>{on ? `${machineName(on)} starts it, also while Fibril is closed and this computer is off.${home || !path ? "" : ` It is listed under ${project?.name ?? "this project"}.`}` : "It starts while Fibril is open on this computer."}{path ? "" : " It has a folder of its own, and each run is a chat without a project."}</Note>

            {bot ? null : <>
              <Label>Commands and changes</Label>
              {task ? <p className="text-[13px] leading-[19px] text-cs-muted">{ACCESS.find(([mode]) => mode === access)?.[1]}. This stays as the task was made.</p> : <>
                <div role="radiogroup" aria-label="Commands and changes" className="flex flex-wrap gap-1.5">
                  {ACCESS.map(([mode, label]) => <button key={mode} type="button" role="radio" aria-checked={access === mode} disabled={busy} onClick={() => setAccess(mode)} className={`h-9 cursor-default rounded-lg border px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${access === mode ? "border-cs-muted bg-cs-selected font-medium" : "border-cs-line text-cs-muted hover:text-cs-text"}`}>{label}</button>)}
                </div>
                <p className={`pt-1.5 text-[13px] leading-[19px] ${access === "full-access" ? "text-cs-wait" : "text-cs-muted"}`}>{ACCESS.find(([mode]) => mode === access)?.[2]}</p>
              </>}
            </>}

            <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="mt-4 flex h-9 w-full cursor-default items-center text-left text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-cs-local">
              <span className="flex-1">Advanced settings</span><ShellIcon name="down" size={12} className={more ? "rotate-180 text-cs-muted" : "text-cs-muted"} />
            </button>
            {more ? <div className="flex flex-col gap-3.5 pt-1 text-[13px] leading-[19px]">
              {!task && !bot && (repo || (path && on && !home)) ? <div className="flex items-center gap-4"><p className="flex-1">Work in its own copy of the repository<span className="block text-cs-muted">A worktree for each run, so it never touches your files</span></p><Switch label="Work in its own copy of the repository" on={own} onChange={setOwn} /></div> : null}
              {on && !bot ? <div className="flex items-center gap-4"><p className="flex-1">Go on by itself<span className="block text-cs-muted">After a usage limit, or after the machine was restarted</span></p><Switch label="Go on by itself" on={goesOn} onChange={setGoesOn} /></div> : null}
              {bot || keepsChat ? <div className="flex items-center gap-4"><p className="flex-1">If its chat is busy</p><Select label="If its chat is busy" value={ifBusy} options={[["another", "Use another chat"], ["skip", "Skip the run"]]} onChange={(value) => setIfBusy(value as IfBusy)} /></div> : null}
              <label>Start only if this command ends with 0
                <input value={onlyIf} disabled={busy} onChange={(event) => setOnlyIf(event.target.value)} aria-label="Check before a run" spellCheck={false} maxLength={4000} placeholder='test -n "$(git log --since=1.day --oneline)"' className={`${FIELD} mt-2 h-9 w-full font-mono text-[12px]`} />
              </label>
            </div> : null}

            </div>
            <footer className="flex items-center justify-end gap-2 border-t border-cs-line px-7 pt-4">
              <div className="min-w-0 flex-1 text-[13px] leading-[19px]">{error || blocked ? <p role="alert" className="cs-selectable break-words text-cs-wait">{error || blocked}</p> : null}</div>
              <button type="button" disabled={busy} onClick={onClose} className="h-[34px] cursor-default rounded-lg px-4 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local">Cancel</button>
              <button type="submit" disabled={busy} className="h-[34px] cursor-default rounded-lg bg-cs-text px-3.5 text-[13px] font-medium text-cs-canvas outline-none focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40">{busy ? "Saving…" : task ? "Save" : "Create"}</button>
            </footer>
          </form>
        </div>
      </div>
    </InDialog.Provider>,
    document.body,
  );
}
