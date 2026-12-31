import { type ChildProcess, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { commandOf, commandProblem, loadCommands, printOf, type ProjectCommand } from "../src/features/project-commands/model/projectCommands";
import { KEPT_OUTPUT, problemOf, runSetup, SETUP_MS, tookTooLong } from "../src/features/project-commands/model/setup";
import type { HostStore } from "./store";

const ALLOWED = "commandsAllowed";
const GOING = "setupGoing";
const MOST = 50;
const readText = (path: string) => readFile(path, "utf8");

type Going = {
  /** Whether the agent has to wait for something, once that is known. */
  waits: Promise<boolean>;
  done: Promise<void>;
};

/**
 * Gets new worktrees on this machine ready with the setup commands of their
 * project, whether or not an app is connected. Only what the person allowed
 * runs: the app sends their yes here.
 */
export class HostSetup {
  private readonly going = new Map<string, Going>();
  private readonly notes = new Map<string, string[]>();
  private readonly children = new Map<ChildProcess, string>();
  /** Worktrees that go away: nothing more is started in them. */
  private readonly over = new Set<string>();
  private closed = false;

  constructor(private readonly store: HostStore, private readonly limit = SETUP_MS) {
    for (const cwd of this.unfinished()) this.note(cwd, "The setup of this worktree was cut off when the machine or its host program ended. See that it is complete.");
    store.setSetting(GOING, "[]");
  }

  private unfinished(): string[] {
    return JSON.parse(this.store.setting(GOING) ?? "[]") as string[];
  }

  private allowed(): Record<string, string[]> {
    return JSON.parse(this.store.setting(ALLOWED) ?? "{}") as Record<string, string[]>;
  }

  /** The person's yes to exactly this command, in new worktrees of this project. */
  allow({ projectId, command }: Record<string, unknown>): void {
    const { id } = this.store.project(String(projectId));
    const one = commandOf(command);
    const problem = commandProblem(one);
    if (problem) throw new Error(problem);
    const all = this.allowed();
    const print = printOf(one);
    this.store.setSetting(ALLOWED, JSON.stringify({ ...all, [id]: [print, ...(all[id] ?? []).filter((other) => other !== print)].slice(0, MOST) }));
  }

  private note(cwd: string, ...notes: string[]): void {
    this.notes.set(cwd, [...(this.notes.get(cwd) ?? []), ...notes]);
  }

  /** Begins as soon as the worktree is there. The first turn in it waits, see `ready`. */
  start(project: { id: string; cwd: string }, cwd: string): void {
    this.over.delete(cwd);
    const prints = this.allowed()[project.id] ?? [];
    const allowed = (command: ProjectCommand) => prints.includes(printOf(command));
    const found = loadCommands(project.cwd, readText);
    const work = async () => {
      const { commands } = await found;
      if (!commands.some((command) => command.setup)) return;
      this.store.setSetting(GOING, JSON.stringify([...this.unfinished(), cwd]));
      const notes = await runSetup(commands, {
        allowed,
        open: (command) => {
          // There is no terminal on a machine without somebody at it, so it runs beside the agent.
          void this.runToEnd(command, cwd).then((problem) => { if (problem) this.note(cwd, problem); });
        },
        toEnd: (command) => this.runToEnd(command, cwd, this.limit),
      });
      if (this.closed) return;
      this.note(cwd, ...notes);
      this.store.setSetting(GOING, JSON.stringify(this.unfinished().filter((one) => one !== cwd)));
    };
    const going: Going = {
      waits: found.then(({ commands }) => commands.some((command) => command.setup && command.wait && allowed(command))),
      done: work()
        .catch((reason) => console.error("Setting up a worktree failed:", reason instanceof Error ? reason.message : "unknown error"))
        .finally(() => { if (this.going.get(cwd) === going) this.going.delete(cwd); }),
    };
    this.going.set(cwd, going);
  }

  /** Runs a command. Gives null when it went well or was stopped, else what to tell the person. */
  private runToEnd(command: ProjectCommand, cwd: string, limit?: number): Promise<string | null> {
    return new Promise((resolve) => {
      if (this.closed || this.over.has(cwd)) return resolve(null);
      const windows = process.platform === "win32";
      let output = "";
      // Its own group, so that what it started ends with it. The login shell's profile puts tools such as npm on the path.
      const child = spawn(windows ? command.run : "/bin/sh", windows ? [] : ["-lc", command.run], { cwd, shell: windows, detached: !windows, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      this.children.set(child, cwd);
      const heard = (data: Buffer) => { output = (output + data.toString()).slice(-KEPT_OUTPUT); };
      child.stdout?.on("data", heard);
      child.stderr?.on("data", heard);
      const finish = (problem: string | null) => {
        clearTimeout(timer);
        const stopped = !this.children.delete(child);
        resolve(problem === null || stopped ? null : problemOf(command, problem, output));
      };
      const timer = limit === undefined ? undefined : setTimeout(() => { finish(tookTooLong(limit)); this.kill(child); }, limit);
      child.once("error", (reason) => finish(`could not start: ${reason.message}`));
      child.once("exit", (code) => {
        const end = () => finish(code === 0 ? null : `ended with ${code ?? "no result"}.`);
        // Its last words may still be on their way. What it left running keeps the pipe open.
        child.once("close", end);
        setTimeout(end, 200);
      });
    });
  }

  private kill(child: ChildProcess): void {
    try {
      if (process.platform === "win32" || !child.pid) child.kill("SIGKILL");
      else process.kill(-child.pid, "SIGKILL");
    } catch {
      /* It ended just now. */
    }
  }

  /**
   * Before a turn in `cwd`: waits for what the agent needs, and says what the
   * person should know. A turn that is stopped meanwhile leaves the setup going.
   */
  async ready(cwd: string, say: (text: string) => void, stopped: AbortSignal): Promise<void> {
    const going = this.going.get(cwd);
    if (going) {
      const until = new Promise<void>((done) => { if (stopped.aborted) done(); else stopped.addEventListener("abort", () => done(), { once: true }); });
      if ((await Promise.race([going.waits, until])) && !stopped.aborted) say("Getting this worktree ready first.");
      await Promise.race([going.done, until]);
      if (stopped.aborted) return;
    }
    const notes = this.notes.get(cwd) ?? [];
    this.notes.delete(cwd);
    notes.forEach(say);
  }

  /** How many commands run in a worktree. */
  running(cwd: string): number {
    return [...this.children.values()].filter((one) => one === cwd).length;
  }

  /** Ends what runs in a worktree that goes away. */
  stop(cwd: string): void {
    this.over.add(cwd);
    for (const [child, where] of this.children)
      if (where === cwd) {
        this.children.delete(child);
        this.kill(child);
      }
    this.notes.delete(cwd);
  }

  close(): void {
    this.closed = true;
    for (const child of this.children.keys()) {
      this.children.delete(child);
      this.kill(child);
    }
  }
}
