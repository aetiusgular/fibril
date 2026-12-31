import { joinPath, pathKey } from "../../../shared/lib/paths";
import { readTextFile, writeTextFile } from "../../../platform/tauri/fs";
import { sha256Hex } from "../../app-preview/model/sha256";

/**
 * A project's own commands, such as dev and test, one press away. They stand
 * in `fibril.json` at its top, so whoever works on the project has them. Any
 * agent and any stranger can write that file, so each command is shown and
 * asked about before its first run here, and again once it changed.
 */
export type ProjectCommand = {
  name: string;
  run: string;
  /** A page on this computer that opens once it answers. */
  url?: string;
  /** Runs by itself in every new worktree. */
  setup?: boolean;
  /** With `setup`: the agent starts when it is done. */
  wait?: boolean;
};
export type ProjectCommands = { commands: ProjectCommand[]; problems: string[]; from: string | null };

export const COMMANDS_FILE = "fibril.json";
/** T3 Code's file. It is read when the project has none of ours, and never written. */
const THEIRS = "t3.json";
const MOST = 50;

/** It is typed into a terminal as one line, so it has to be one, with nothing unseen in it. */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

export function commandProblem({ name, run, url }: ProjectCommand): string | null {
  if (!name.trim() || name.length > 40 || HIDDEN.test(name)) return "A command needs a name of up to 40 characters.";
  if (!run.trim() || run.length > 1_000) return "Write what it runs, in up to 1,000 characters.";
  if (HIDDEN.test(run)) return "What it runs has to be one line, without hidden characters.";
  if (url !== undefined && !isHere(url)) return "The page has to be on this computer, such as http://localhost:3000.";
  return null;
}
function isHere(url: string): boolean {
  try {
    const { protocol, hostname, username, password } = new URL(url);
    return /^https?:$/.test(protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(hostname) && !username && !password;
  } catch {
    return false;
  }
}

export function parseCommands(text: string, theirs = false): Omit<ProjectCommands, "from"> {
  let file: Record<string, unknown>;
  try {
    file = JSON.parse(text);
    if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error();
  } catch {
    return { commands: [], problems: ["The file is not valid JSON."] };
  }
  const list = file[theirs ? "scripts" : "commands"];
  if (list === undefined) return { commands: [], problems: [] };
  if (!Array.isArray(list)) return { commands: [], problems: [`"${theirs ? "scripts" : "commands"}" has to be a list.`] };
  const commands: ProjectCommand[] = [];
  const problems: string[] = [];
  for (const [at, one] of list.slice(0, MOST).entries()) {
    const { name, url, setup, wait, ...rest } = (one ?? {}) as Record<string, unknown>;
    const run = theirs ? rest.command : rest.run;
    const page = theirs ? rest.previewUrl : url;
    const command: ProjectCommand = {
      name: typeof name === "string" ? name.trim() : "",
      run: typeof run === "string" ? run.trim() : "",
      ...(typeof page === "string" ? { url: page } : {}),
      ...((theirs ? rest.runOnWorktreeCreate : setup) === true ? { setup: true, ...((theirs ? rest.async === false : wait === true) ? { wait: true } : {}) } : {}),
    };
    const problem = commandProblem(command) ?? (commands.some((other) => other.name === command.name) ? "Its name is taken." : null);
    if (problem) problems.push(`${command.name || `Command ${at + 1}`}: ${problem}`);
    else commands.push(command);
  }
  if (list.length > MOST) problems.push(`Only the first ${MOST} commands are read.`);
  return { commands, problems };
}

export async function loadCommands(project: string): Promise<ProjectCommands> {
  for (const from of [COMMANDS_FILE, THEIRS]) {
    const text = await readTextFile(joinPath(project, from)).catch(() => null);
    if (text !== null) return { ...parseCommands(text, from === THEIRS), from };
  }
  return { commands: [], problems: [], from: null };
}

/** Writes the list, and leaves everything else in the file as it is. */
export async function saveCommands(project: string, commands: readonly ProjectCommand[]): Promise<void> {
  const path = joinPath(project, COMMANDS_FILE);
  const text = await readTextFile(path).catch(() => null);
  let file: Record<string, unknown> = {};
  if (text?.trim()) {
    try { file = JSON.parse(text); } catch { throw new Error(`${COMMANDS_FILE} is not valid JSON. Repair it first, so that nothing in it is lost.`); }
    if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error(`${COMMANDS_FILE} holds something else. It was left as it is.`);
  }
  await writeTextFile(path, `${JSON.stringify({ ...file, commands }, null, 2)}\n`);
}

const KEY = "fibril.commands.allowed";
/** What a yes was given to: any change to what runs, or when, asks again. */
const printOf = ({ run, setup }: ProjectCommand) => sha256Hex(JSON.stringify([run, !!setup]));
function allowed(): Record<string, string[]> {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return all && typeof all === "object" && !Array.isArray(all) ? (all as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}
export function isAllowed(project: string, command: ProjectCommand): boolean {
  const list = allowed()[pathKey(project)];
  return Array.isArray(list) && list.includes(printOf(command));
}
export function allowCommand(project: string, command: ProjectCommand) {
  const all = allowed();
  const key = pathKey(project);
  const list = Array.isArray(all[key]) ? all[key] : [];
  try { localStorage.setItem(KEY, JSON.stringify({ ...all, [key]: [printOf(command), ...list.filter((one) => one !== printOf(command))].slice(0, MOST) })); } catch { /* it asks again */ }
}
