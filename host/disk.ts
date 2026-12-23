import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, rmdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";
import { promisify } from "node:util";
import type { FileEntry, FolderList, Place } from "../src/features/files-window/model/listing";

/**
 * What Fibril's files window asks of this machine, so that a folder here is
 * chosen in the same window as one on the computer in front. Names, sizes and
 * dates only; reading files stays with `workspace-commands.ts` and the
 * machine's projects. The answers have the shape of `src-tauri/src/files_window.rs`.
 */
const exec = promisify(execFile);
const MOST_ENTRIES = 5_000;
const MOST_FOUND = 300;
const SEARCH_MS = 1_500;
const LITTER = new Set([".DS_Store", ".localized", "desktop.ini", "Thumbs.db"]);
/** Folders that hold thousands of files nobody looks for by name. */
const HEAPS = new Set(["node_modules", ".git", "target", "__pycache__", ".venv", "DerivedData"]);

/** Thrown as is: the window has its own words for each kind. */
type Problem = { kind: "denied" | "missing" | "notAFolder" | "other"; path: string };
const problem = (path: string, reason: unknown): Problem => {
  const code = (reason as NodeJS.ErrnoException).code;
  const kind = code === "EACCES" || code === "EPERM" ? "denied" : code === "ENOENT" ? "missing" : code === "ENOTDIR" ? "notAFolder" : "other";
  return { kind, path: kind === "other" ? `${path}: ${reason instanceof Error ? reason.message : String(reason)}` : path };
};

/** `~` is the home folder, and a relative path counts from there. */
export function typedPath(input: unknown): string {
  if (typeof input !== "string" || input.length > 4096 || input.includes("\0")) throw new Error("That is not a path");
  const path = input.trim() || "~";
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  return isAbsolute(path) ? resolve(path) : resolve(homedir(), path);
}

async function entryFor(path: string, count: boolean): Promise<FileEntry | undefined> {
  const own = await lstat(path).catch(() => undefined);
  if (!own) return undefined;
  const info = own.isSymbolicLink() ? await stat(path).catch(() => own) : own;
  const name = basename(path);
  const isDir = info.isDirectory();
  return {
    name,
    path,
    isDir,
    package: false,
    hidden: name.startsWith("."),
    size: isDir ? null : info.size,
    modified: Math.floor(info.mtimeMs),
    closed: false,
    repo: isDir && (await lstat(join(path, ".git")).then(() => true, () => false)),
    items: isDir && count ? await readdir(path).then((names) => names.filter((one) => !one.startsWith(".")).length, () => null) : null,
  };
}

export async function browseFolder(input: unknown, count = false): Promise<FolderList | { problem: Problem }> {
  const path = typedPath(input);
  let names: string[];
  try {
    names = (await readdir(path)).filter((name) => !LITTER.has(name));
  } catch (reason) {
    return { problem: problem(path, reason) };
  }
  const entries = await Promise.all(names.slice(0, MOST_ENTRIES).map((name) => entryFor(join(path, name), count)));
  return {
    path,
    parent: path === parse(path).root ? null : dirname(path),
    entries: entries.filter((entry): entry is FileEntry => !!entry),
    cut: names.length > MOST_ENTRIES,
  };
}

export async function filePlaces(): Promise<Place[]> {
  const home = homedir();
  const there = (path: string) => stat(path).then((info) => info.isDirectory(), () => false);
  const usual: [Place["id"], string][] = [
    ["desktop", "Desktop"], ["documents", "Documents"], ["downloads", "Downloads"],
    ["pictures", "Pictures"], ["music", "Music"], ["videos", process.platform === "darwin" ? "Movies" : "Videos"],
  ];
  const out: Place[] = [{ id: "home", name: basename(home) || home, path: home }];
  for (const [id, name] of usual) if (await there(join(home, name))) out.push({ id, name, path: join(home, name) });
  out.push({ id: "volume", name: "Computer", path: parse(home).root });
  return out;
}

export async function findNames(input: unknown, query: unknown, hidden: unknown): Promise<{ entries: FileEntry[]; cut: boolean }> {
  const wanted = typeof query === "string" ? query.trim().toLowerCase() : "";
  const entries: FileEntry[] = [];
  if (!wanted) return { entries, cut: false };
  const until = Date.now() + SEARCH_MS;
  // Nearest folders first, so what is found before the time is up is near.
  const folders = [typedPath(input)];
  for (let dir = folders.shift(); dir; dir = folders.shift()) {
    for (const item of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (entries.length === MOST_FOUND || Date.now() > until) return { entries, cut: true };
      if (LITTER.has(item.name) || (!hidden && item.name.startsWith("."))) continue;
      const path = join(dir, item.name);
      if (item.name.toLowerCase().includes(wanted)) {
        const entry = await entryFor(path, false);
        if (entry) entries.push(entry);
      }
      if (item.isDirectory() && !HEAPS.has(item.name)) folders.push(path);
    }
  }
  return { entries, cut: false };
}

const plainName = (name: unknown): name is string =>
  typeof name === "string" && name.length > 0 && name.length <= 200 && !/[/\\\0]/.test(name) && name !== "." && name !== "..";

/** A new folder made in the files window. */
export async function makeFolder(parent: unknown, name: unknown): Promise<string> {
  if (!plainName(name)) throw new Error("That name cannot be a folder.");
  const path = join(typedPath(parent), name);
  try {
    await mkdir(path);
  } catch (reason) {
    if ((reason as NodeJS.ErrnoException).code === "EEXIST")
      throw new Error(`A file or folder ${name} already exists at this location. Please choose a different name.`);
    throw reason;
  }
  return path;
}

/** The folder for a project that starts from nothing. */
export async function projectFolder(parent: unknown, name: unknown): Promise<string> {
  if (!plainName(name) || name.startsWith(".") || name.includes(":")) throw new Error("That name cannot be a folder.");
  const path = join(typedPath(parent), name);
  if ((await readdir(path).catch(() => [])).length) throw new Error(`${path} already has files. Start from a folder to use it.`);
  await mkdir(path, { recursive: true });
  return path;
}

/** Clones with this machine's own git and its own sign-in. */
export async function cloneRepo(url: unknown, parent: unknown): Promise<string> {
  const address = typeof url === "string" ? url.trim() : "";
  if (!/^(https:\/\/|git@|ssh:\/\/)[^\s]+$/.test(address)) throw new Error("Enter an https or ssh address");
  const name = address.replace(/\/+$/, "").replace(/\.git$/, "").split(/[/:]/).pop();
  if (!plainName(name) || name.startsWith("-")) throw new Error("The address names no repository");
  const into = typedPath(parent);
  const path = join(into, name);
  if (await lstat(path).then(() => true, () => false)) throw new Error(`${path} already exists`);
  await mkdir(into, { recursive: true });
  try {
    await exec("git", ["clone", "--", address, path], {
      timeout: 570_000,
      maxBuffer: 4 * 1024 * 1024,
      // There is nobody at this machine to answer a question.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes" },
    });
  } catch (reason) {
    const said = String((reason as { stderr?: string }).stderr ?? "").trim().split("\n").filter(Boolean).pop();
    throw new Error(said || "git clone failed");
  }
  return path;
}

const DAY = 86_400_000;
/**
 * A folder of its own for a chat without a project, below the host's data
 * folder. Ones that stayed empty for a day are removed when a new one is made.
 */
export async function chatFolder(root: string): Promise<string> {
  for (const name of await readdir(root).catch(() => [])) {
    const old = join(root, name);
    // Only an empty folder can be removed this way.
    if (await stat(old).then((info) => Date.now() - info.mtimeMs > DAY, () => false)) await rmdir(old).catch(() => undefined);
  }
  const path = join(root, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  await mkdir(path, { recursive: true });
  return path;
}

export function runDiskCommand(command: unknown, args: Record<string, unknown>): Promise<unknown> {
  switch (command) {
    case "browse_folder":
      return browseFolder(args.path, args.count === true);
    case "file_places":
      return filePlaces();
    case "find_names":
      return findNames(args.path, args.query, args.hidden);
    case "create_path":
      if (args.isDir !== true) throw new Error("Only folders can be made here");
      return makeFolder(args.parent, args.name);
    default:
      throw new Error("Unsupported disk command");
  }
}
