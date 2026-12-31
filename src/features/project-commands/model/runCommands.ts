import { invoke } from "@tauri-apps/api/core";
import { IS_WIN } from "../../../platform/tauri/platform";
import { killPty, spawnPty, subscribePty } from "../../../platform/tauri/pty";
import { stripAnsi } from "../../app-preview/model/previewUrl";
import { isRemoteProjectPath } from "../../projects/model/recents";
import { isAllowed, loadCommands, type ProjectCommand } from "./projectCommands";

/** A setup that takes longer than this is stopped. */
const SETUP_MS = 10 * 60_000;
const KEPT_OUTPUT = 4_000;

/** Resolves once a page on this computer answers, or false after `wait`. */
export async function answersSoon(url: string, wait = 90_000, pause = 700): Promise<boolean> {
  const until = Date.now() + wait;
  while (Date.now() < until) {
    const { status } = await invoke<{ status?: number | null }>("preview_probe", { url }).catch(() => ({ status: null }));
    if (status) return true;
    await new Promise((done) => setTimeout(done, pause));
  }
  return false;
}

/** Runs a command to its end, unseen. Gives null when it went well, else what to tell the person. */
function runToEnd(command: ProjectCommand, cwd: string, limit: number): Promise<string | null> {
  const id = `setup-${crypto.randomUUID()}`;
  const decoder = new TextDecoder();
  let output = "";
  return new Promise((done) => {
    const finish = (problem: string | null) => {
      window.clearTimeout(timer);
      off();
      if (problem !== null) void killPty(id);
      const last = stripAnsi(output).trim().split(/\r?\n/).slice(-8).join("\n");
      done(problem === null ? null : `${command.name} ${problem}${last ? `\n\n${last}` : ""}`);
    };
    const timer = window.setTimeout(() => finish(`took longer than ${Math.round(limit / 60_000)} minutes and was stopped.`), limit);
    const off = subscribePty(id, (data: Uint8Array | string) => { output = (output + (typeof data === "string" ? data : decoder.decode(data, { stream: true }))).slice(-KEPT_OUTPUT); }, (code) => finish(code === 0 ? null : `ended with ${code ?? "no result"}.`));
    // The login shell's profile puts tools such as npm on the path.
    spawnPty(id, cwd, 100, 30, IS_WIN ? { program: "cmd.exe", args: ["/D", "/S", "/C", command.run] } : { program: "/bin/sh", args: ["-lc", command.run] }).catch((error) => finish(`could not start: ${error instanceof Error ? error.message : String(error)}`));
  });
}

/**
 * Gets a new worktree ready with the project's setup commands, in their
 * order. Only what the person has allowed runs. Those the agent waits for run
 * to their end; `open` starts the others in a terminal. Gives back what the
 * person should know, one line for each.
 */
export async function setUpWorktree(project: string, cwd: string, open: (cwd: string, run: string) => unknown, limit = SETUP_MS): Promise<string[]> {
  // A machine makes its worktrees itself, and there is no terminal of this app in them.
  if (isRemoteProjectPath(project)) return [];
  const notes: string[] = [];
  const { commands } = await loadCommands(project);
  for (const command of commands.filter((one) => one.setup)) {
    if (!isAllowed(project, command)) notes.push(`${command.name} was not run in the new worktree. Run it once from the chat box to allow it.`);
    else if (!command.wait) {
      if (open(cwd, command.run) === false) notes.push(`${command.name} was not run in the new worktree: no terminal could be opened for it.`);
    } else {
      const problem = await runToEnd(command, cwd, limit);
      // What comes next builds on it.
      if (problem) { notes.push(problem); break; }
    }
  }
  return notes;
}
