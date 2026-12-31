import { stripAnsi } from "../../app-preview/model/previewUrl";
import type { ProjectCommand } from "./projectCommands";

/** A setup that takes longer than this is stopped. */
export const SETUP_MS = 10 * 60_000;
export const KEPT_OUTPUT = 4_000;

export const tookTooLong = (limit: number) => `took longer than ${Math.round(limit / 60_000)} minutes and was stopped.`;

/** What to tell the person of a command that did not go well, with the last it said. */
export function problemOf({ name }: ProjectCommand, problem: string, output: string): string {
  const last = stripAnsi(output).trim().split(/\r?\n/).slice(-8).join("\n");
  return `${name} ${problem}${last ? `\n\n${last}` : ""}`;
}

type Runs = {
  allowed: (command: ProjectCommand) => boolean;
  /** Starts one the agent need not wait for. False when it could not. */
  open: (command: ProjectCommand) => unknown;
  /** Runs one to its end. Gives null when it went well, else what to tell the person. */
  toEnd: (command: ProjectCommand) => Promise<string | null>;
};
/** The setup commands of a project in a new worktree, in their order, here and on a machine. Gives back what the person should know. */
export async function runSetup(commands: readonly ProjectCommand[], { allowed, open, toEnd }: Runs): Promise<string[]> {
  const notes: string[] = [];
  for (const command of commands.filter((one) => one.setup)) {
    if (!allowed(command)) notes.push(`${command.name} was not run in the new worktree. Run it once from the chat box to allow it.`);
    else if (!command.wait) {
      if (open(command) === false) notes.push(`${command.name} was not run in the new worktree: no terminal could be opened for it.`);
    } else {
      const problem = await toEnd(command);
      // What comes next builds on it.
      if (problem) { notes.push(problem); break; }
    }
  }
  return notes;
}
