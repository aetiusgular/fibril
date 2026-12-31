import { invoke } from "@tauri-apps/api/core";
import { IS_WIN } from "../../../platform/tauri/platform";
import { killPty, spawnPty, subscribePty } from "../../../platform/tauri/pty";
import { isRemoteProjectPath } from "../../projects/model/recents";
import { isAllowed, loadCommands, type ProjectCommand } from "./projectCommands";
import { KEPT_OUTPUT, problemOf, runSetup, SETUP_MS, tookTooLong } from "./setup";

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
      done(problem === null ? null : problemOf(command, problem, output));
    };
    const timer = window.setTimeout(() => finish(tookTooLong(limit)), limit);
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
  // A machine makes its worktrees itself and gets them ready itself, see `host/project-setup.ts`.
  if (isRemoteProjectPath(project)) return [];
  const { commands } = await loadCommands(project);
  return runSetup(commands, { allowed: (command) => isAllowed(project, command), open: (command) => open(cwd, command.run), toEnd: (command) => runToEnd(command, cwd, limit) });
}
