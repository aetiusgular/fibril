import { useCallback, useEffect, useRef, useState } from "react";
import { Popover } from "../../../shared/ui/Popover";
import { isRemoteProjectPath } from "../../projects/model/recents";
import { knownRemoteMachine } from "../../connections/model/connections";
import { remoteProjectFor } from "../../connections/model/remoteProjects";
import { machineName } from "../../connections/model/runsOn";
import { askMachine } from "../../source-control/model/askMachine";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";
import { useShell } from "../../chat-shell/ui/ShellContext";
import { allowCommand, changeCommand, commandProblem, COMMANDS_FILE, isAllowed, loadCommands, type ProjectCommand, type ProjectCommands } from "../model/projectCommands";
import { answersSoon } from "../model/runCommands";

const FIELD = "h-8 w-full rounded-lg border border-cs-line bg-cs-canvas px-2.5 text-[13px] text-cs-text outline-none placeholder:text-cs-faint focus:border-cs-local";
const SMALL = "h-7 cursor-default rounded-lg px-2.5 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local disabled:opacity-50";
const NEW: ProjectCommand = { name: "", run: "" };

/** What brings a page of a machine to this computer, for the person's own terminal. */
function forwardLine(environmentId: string, url: string): string | null {
  const ssh = knownRemoteMachine(environmentId)?.ssh;
  if (!ssh) return null;
  const { protocol, hostname, port: given } = new URL(url);
  const port = given || (protocol === "https:" ? "443" : "80");
  return `ssh -N -L ${port}:${hostname}:${port}${ssh.port ? ` -p ${ssh.port}` : ""} ${ssh.target}`;
}

/** The project's commands, in the chat box's top line. They run in a terminal, in the folder this chat works in. */
export function CommandsButton({ project, workCwd, className }: { project: string; workCwd: string; className: string }) {
  const shell = useShell()!;
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<ProjectCommands | null>(null);
  /** The command being written: a new one, or what becomes of `was`. */
  const [draft, setDraft] = useState<{ was: ProjectCommand | null; command: ProjectCommand } | null>(null);
  const writing = useRef(false);
  const [asking, setAsking] = useState<ProjectCommand | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The page of a command that runs on a machine. There is no way to it from here but the person's own. */
  const [page, setPage] = useState<string | null>(null);
  const there = remoteProjectFor(project);
  const machine = there ? machineName(there.environmentId) : "";
  const read = useCallback(() => loadCommands(project).then(setFound), [project]);
  useEffect(() => { if (open) void read(); else { setDraft(null); setAsking(null); setProblem(null); setPage(null); } }, [open, read]);

  /** A yes, given here. A machine makes its worktrees itself, so it has to know of one for a setup command. */
  const allow = async (command: ProjectCommand) => {
    allowCommand(project, command);
    if (!there || !command.setup) return true;
    try {
      await askMachine(there.environmentId, "worktrees.setup", "commands.allow", { projectId: there.projectId, command });
      return true;
    } catch (error) {
      setProblem(`${command.name} does not run by itself in new worktrees yet. ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };
  const run = async (command: ProjectCommand) => {
    const { url } = command;
    shell.signInThere(workCwd || project, command.run);
    if (there) {
      setAsking(null);
      setPage(url ?? null);
      if ((await allow(command)) && !url) setOpen(false);
      return;
    }
    allowCommand(project, command);
    setOpen(false);
    if (url && !isRemoteProjectPath(project)) void answersSoon(url).then((up) => { if (up) shell.openPage(url); });
  };
  const press = (command: ProjectCommand) => { if (isAllowed(project, command)) void run(command); else setAsking(command); };
  const write = async (was: ProjectCommand | null, next: ProjectCommand | null) => {
    if (writing.current) return false;
    writing.current = true;
    try {
      await changeCommand(project, was, next);
      setDraft(null);
      setProblem(null);
      await read();
      return true;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      writing.current = false;
    }
  };
  const keep = async () => {
    if (!draft) return;
    const { command: { name, run: line, url, setup, wait }, was } = draft;
    const command: ProjectCommand = { name: name.trim(), run: line.trim(), ...(url?.trim() ? { url: url.trim() } : {}), ...(setup ? { setup, ...(wait ? { wait } : {}) } : {}) };
    const wrong = commandProblem(command);
    if (wrong) return setProblem(wrong);
    // Whoever writes it here has seen what it runs.
    if (await write(was, command)) await allow(command);
  };
  const change = (patch: Partial<ProjectCommand>) => setDraft((now) => now && { ...now, command: { ...now.command, ...patch } });

  return (
    <>
      <button ref={button} type="button" className={className} aria-haspopup="dialog" aria-expanded={open} aria-label="Commands" title="Commands of this project" data-place-commands onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(!open)}>
        <ShellIcon name="terminal" size={14} />
      </button>
      {open ? (
        <Popover anchor={button} side="bottom" align="start" gap={6} width={340} rounded="rounded-xl" role="dialog" aria-label="Commands of this project" autoFocus onDismiss={() => setOpen(false)}>
          <div className="flex max-h-[min(440px,60vh)] flex-col gap-1 overflow-y-auto bg-cs-raised p-1.5 text-[13px] text-cs-text">
            {asking ? (
              <div className="flex flex-col gap-2 p-2">
                <p className="font-medium">Run {asking.name}?</p>
                <code className="rounded-lg bg-cs-canvas px-2.5 py-2 text-xs break-all whitespace-pre-wrap">{asking.run}</code>
                {asking.url ? <p className="text-xs leading-[18px] break-all text-cs-muted">{there ? `Its page is ${asking.url} on ${machine}` : `Then it opens ${asking.url}`}</p> : null}
                <p className="text-xs leading-[18px] text-cs-muted">It stands in {found?.from}, which others and agents can change. It runs {there ? `on ${machine} ` : ""}with your rights{asking.setup ? ", and by itself in each new worktree" : ""}. Fibril asks again when it changes.</p>
                <div className="flex justify-end gap-2">
                  <button type="button" className={`${SMALL} hover:bg-cs-selected`} onClick={() => setAsking(null)}>Back</button>
                  <button type="button" autoFocus className={`${SMALL} bg-cs-text text-cs-canvas`} onClick={() => void run(asking)}>Run</button>
                </div>
              </div>
            ) : there && page ? (
              <div className="flex flex-col gap-2 p-2 text-xs leading-[18px] text-cs-muted">
                <p className="break-all">It runs in the terminal. Its page is on {machine}, and Fibril cannot open it from here yet.{forwardLine(there.environmentId, page) ? ` To see it, run this in a terminal on this computer and open ${page}` : ""}</p>
                {forwardLine(there.environmentId, page) ? <code className="rounded-lg bg-cs-canvas px-2.5 py-2 break-all select-all">{forwardLine(there.environmentId, page)}</code> : null}
                <button type="button" autoFocus className={`${SMALL} self-end hover:bg-cs-selected`} onClick={() => setPage(null)}>Back</button>
              </div>
            ) : draft ? (
              <form className="flex flex-col gap-2 p-2" onSubmit={(event) => { event.preventDefault(); void keep(); }}>
                <input autoFocus className={FIELD} aria-label="Name" placeholder="Name, such as Dev" value={draft.command.name} onChange={(event) => change({ name: event.target.value })} />
                <input className={`${FIELD} font-mono text-xs`} aria-label="What it runs" placeholder="npm run dev" value={draft.command.run} onChange={(event) => change({ run: event.target.value })} />
                <input className={FIELD} aria-label="Page to open" placeholder="Page to open, such as http://localhost:3000" value={draft.command.url ?? ""} onChange={(event) => change({ url: event.target.value })} />
                <label className="flex items-center gap-2"><input type="checkbox" checked={!!draft.command.setup} onChange={(event) => change({ setup: event.target.checked })} />Run by itself in each new worktree</label>
                {draft.command.setup ? <label className="flex items-center gap-2 pl-5"><input type="checkbox" checked={!!draft.command.wait} onChange={(event) => change({ wait: event.target.checked })} />The agent waits until it is done</label> : null}
                <div className="flex justify-end gap-2">
                  {draft.was ? <button type="button" className={`${SMALL} mr-auto text-cs-muted hover:bg-cs-selected`} onClick={() => void write(draft.was, null)}>Delete</button> : null}
                  <button type="button" className={`${SMALL} hover:bg-cs-selected`} onClick={() => { setDraft(null); setProblem(null); }}>Cancel</button>
                  <button className={`${SMALL} bg-cs-text text-cs-canvas`}>Save</button>
                </div>
              </form>
            ) : (
              <>
                {found?.commands.map((command) => (
                  <div key={command.name} className="group flex items-center rounded-lg hover:bg-cs-selected">
                    <button type="button" title={command.run} onClick={() => press(command)} className="flex h-9 min-w-0 flex-1 cursor-default items-center gap-2.5 px-2.5 text-left outline-none focus-visible:bg-cs-selected">
                      <span className="shrink-0 font-medium">{command.name}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-cs-faint">{command.run}</span>
                      {command.setup ? <span className="shrink-0 text-xs text-cs-faint">setup</span> : null}
                    </button>
                    {found.from === COMMANDS_FILE ? <button type="button" aria-label={`Change ${command.name}`} title="Change" onClick={() => setDraft({ was: command, command })} className="mr-1 grid size-7 cursor-default place-items-center rounded-md text-cs-faint outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local"><ShellIcon name="pencil" size={13} /></button> : null}
                  </div>
                ))}
                {found && !found.commands.length && !found.problems.length ? <p className="px-2.5 py-2 text-xs leading-[18px] text-cs-muted">Commands you run often, such as dev and test, one press away. They are kept in {COMMANDS_FILE}, so everyone on the project has them.</p> : null}
                {found?.problems.map((line) => <p key={line} className="px-2.5 py-1 text-xs leading-[18px] text-cs-wait">{line}</p>)}
                <button type="button" disabled={!found} onClick={() => setDraft({ was: null, command: NEW })} className="flex h-9 cursor-default items-center gap-2.5 rounded-lg px-2.5 text-left text-cs-muted outline-none hover:bg-cs-selected hover:text-cs-text focus-visible:bg-cs-selected"><ShellIcon name="plus" size={14} />Add a command</button>
                {found?.from && found.from !== COMMANDS_FILE ? <p className="px-2.5 pb-1 text-xs text-cs-faint">From {found.from}. Adding one copies them to {COMMANDS_FILE}.</p> : null}
              </>
            )}
            {problem ? <p role="alert" className="px-2.5 pb-1.5 text-xs leading-[18px] text-cs-wait">{problem}</p> : null}
          </div>
        </Popover>
      ) : null}
    </>
  );
}
