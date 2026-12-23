import { invoke } from "@tauri-apps/api/core";
import { remoteRequest } from "../../connections/model/connections";
import { isEqualOrInside, joinPath, parentPath, slash } from "../../../shared/lib/paths";
import type { Look, SortBy } from "./looks";

export type FileEntry = {
  name: string;
  path: string;
  isDir: boolean;
  /** A folder the system shows as one file, such as an app. */
  package: boolean;
  hidden: boolean;
  size: number | null;
  modified: number | null;
  /** Its inside was left alone, because the system would ask the person first. */
  closed: boolean;
  repo: boolean;
  items: number | null;
};
export type FolderList = { path: string; parent: string | null; entries: FileEntry[]; cut: boolean };
export type FolderProblem = { kind: "denied" | "missing" | "notAFolder" | "other"; path: string };
export type Place = { id: "home" | "desktop" | "documents" | "downloads" | "pictures" | "music" | "videos" | "volume"; name: string; path: string };

/** A connected machine whose folders are shown. Without one they are this computer's. */
export type OnMachine = { id: string; environmentId: string };
const ask = <T,>(machine: OnMachine | undefined, command: string, args: Record<string, unknown> = {}): Promise<T> =>
  machine ? remoteRequest<T>(machine.id, "disk.run", { command, args }) : invoke<T>(command, args);

export async function browseFolder(path: string, count: boolean, machine?: OnMachine): Promise<FolderList> {
  const found = await ask<FolderList | { problem: FolderProblem }>(machine, "browse_folder", { path, count });
  if ("problem" in found) throw found.problem;
  return found;
}
export const fileEntries = (paths: string[]) => (paths.length ? invoke<FileEntry[]>("file_entries", { paths }) : Promise.resolve([]));
export const filePlaces = (machine?: OnMachine) => ask<Place[]>(machine, "file_places");
export const findNames = (path: string, query: string, hidden: boolean, machine?: OnMachine) => ask<{ entries: FileEntry[]; cut: boolean }>(machine, "find_names", { path, query, hidden });
export const makeFolder = (parent: string, name: string, machine?: OnMachine) => ask<string>(machine, "create_path", { parent, name, isDir: true });
export const fileHead = (path: string) => invoke<string | null>("file_head", { path });
export const trashPaths = (paths: string[]) => invoke<void>("trash_paths", { paths });

export function folderProblem(reason: unknown): FolderProblem {
  const problem = reason as Partial<FolderProblem> | null;
  if (problem && typeof problem === "object" && typeof problem.kind === "string") return { kind: problem.kind, path: String(problem.path ?? "") };
  return { kind: "other", path: reason instanceof Error ? reason.message : String(reason) };
}

/** A folder one can go into. An app or a photo library is one thing, not a folder. */
export const opens = (entry: FileEntry) => entry.isDir && !entry.package;

const extensionOf = (name: string) => /.\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? "";
const MAC_KINDS: Record<string, string> = {
  md: "Markdown", txt: "Plain Text", rtf: "RTF Document", json: "JSON", js: "JavaScript", ts: "TypeScript", tsx: "TypeScript", jsx: "JavaScript", py: "Python Script",
  rs: "Rust Source", go: "Go Source", c: "C Source", h: "C Header", cpp: "C++ Source", swift: "Swift Source", sh: "Shell Script", css: "CSS", html: "HTML Text",
  png: "PNG Image", jpg: "JPEG Image", jpeg: "JPEG Image", gif: "GIF Image", webp: "WebP Image", svg: "SVG Image", heic: "HEIF Image", pdf: "PDF Document",
  zip: "ZIP Archive", gz: "GZIP Archive", tar: "TAR Archive", dmg: "Disk Image", app: "Application", mp4: "MPEG-4 Movie", mov: "QuickTime Movie", mp3: "MP3 Audio", wav: "WAV Audio",
  csv: "CSV Document", yml: "YAML", yaml: "YAML", toml: "TOML",
};
export function kindOf(entry: FileEntry, look: Look): string {
  if (opens(entry)) return look === "windows" ? "File folder" : "Folder";
  const extension = extensionOf(entry.name);
  if (look === "windows") return extension ? `${extension.toUpperCase()} File` : "File";
  return MAC_KINDS[extension] ?? (extension ? `${extension.toUpperCase()} File` : "Document");
}

export function sizeText(bytes: number, look: Look): string {
  if (look === "windows") return `${Math.ceil(bytes / 1024).toLocaleString("en-US")} KB`;
  if (bytes < 1000) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  const units = look === "mac" ? ["KB", "MB", "GB", "TB"] : ["kB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = look === "ubuntu" ? 1 : unit === 0 ? 0 : unit === 1 ? 1 : 2;
  return `${value.toFixed(digits).replace(/\.0+$/, look === "ubuntu" ? ".0" : "")} ${units[unit]}`;
}
export function sizeOf(entry: FileEntry, look: Look): string {
  if (!opens(entry)) return entry.size === null ? "--" : sizeText(entry.size, look);
  if (look === "mac") return "--";
  if (look === "windows" || entry.items === null) return "";
  return entry.items === 1 ? "1 item" : `${entry.items.toLocaleString("en-US")} items`;
}

const dayOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
export function dateOf(entry: Pick<FileEntry, "modified">, look: Look, now = new Date()): string {
  if (entry.modified === null) return look === "mac" ? "--" : "";
  const date = new Date(entry.modified);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(date).replace(/\u202f/g, " ");
  if (look === "windows") return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()} ${time}`;
  const days = Math.round((dayOf(now) - dayOf(date)) / 86_400_000);
  if (look === "mac") {
    const day = days === 0 ? "Today" : days === 1 ? "Yesterday" : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
    return `${day} at ${time}`;
  }
  if (days === 0) return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(date);
  if (days === 1) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }).format(date);
}

const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export type Sort = { by: SortBy; down: boolean };
/** Dates and sizes start with the largest, names and kinds with A. */
export const firstDown = (by: SortBy) => by === "date" || by === "size";
export function sortEntries(entries: readonly FileEntry[], sort: Sort, foldersFirst: boolean, look: Look): FileEntry[] {
  const turn = sort.down ? -1 : 1;
  const compare = (a: FileEntry, b: FileEntry) => {
    if (foldersFirst && opens(a) !== opens(b)) return opens(a) ? -1 : 1;
    const by =
      sort.by === "date" ? (a.modified ?? 0) - (b.modified ?? 0)
      : sort.by === "size" ? (opens(a) ? (a.items ?? -1) - 1e15 : (a.size ?? 0)) - (opens(b) ? (b.items ?? -1) - 1e15 : (b.size ?? 0))
      : sort.by === "kind" ? names.compare(kindOf(a, look), kindOf(b, look))
      : 0;
    return by ? by * turn : names.compare(a.name, b.name) * (sort.by === "name" ? turn : 1);
  };
  return [...entries].sort(compare);
}

export type NameFilter = { name: string; extensions: string[] };
/** Whether a chooser that wants certain kinds of files takes this one. */
export function wanted(entry: FileEntry, filters: readonly NameFilter[] | undefined): boolean {
  if (!filters?.length) return true;
  const extension = extensionOf(entry.name);
  return filters.some((filter) => filter.extensions.some((one) => one === "*" || one.toLowerCase() === extension));
}

/** A name taken from the list to save under. Another kind of file lends its name, not its ending. */
export function nameToSave(entry: FileEntry, filters: readonly NameFilter[] | undefined): string {
  if (wanted(entry, filters)) return entry.name;
  return `${entry.name.replace(/(.)\.[^.]*$/, "$1")}.${filters![0].extensions[0]}`;
}

export type Crumb = { name: string; path: string };
/** The folders from the home folder or the disk down to `path`. */
export function crumbsOf(path: string, home: string, places: readonly Place[]): Crumb[] {
  const full = slash(path);
  const inHome = !!home && isEqualOrInside(full, home);
  const disks = places.filter((place) => place.id === "volume").sort((a, b) => b.path.length - a.path.length);
  const disk = disks.find((place) => isEqualOrInside(full, place.path));
  const root: Crumb = inHome
    ? { name: home.split("/").filter(Boolean).pop() ?? home, path: home }
    : disk ? { name: disk.name, path: disk.path } : { name: "/", path: "/" };
  const out: Crumb[] = [];
  for (let at = full; at && at !== root.path && isEqualOrInside(at, root.path); at = parentPath(at)) {
    out.unshift({ name: at.split("/").filter(Boolean).pop() ?? at, path: at });
    if (parentPath(at) === at) break;
  }
  return [root, ...out];
}

/**
 * What was typed, split into the folder to show and the start of a name in it.
 * A path that does not begin at the disk or at home counts from `from`.
 */
export function typedParts(text: string, from = ""): { folder: string; rest: string } {
  const value = slash(text.trim());
  if (value === "~") return { folder: "~", rest: "" };
  const cut = value.lastIndexOf("/");
  const typed = cut < 0 ? "" : value.slice(0, cut) || "/";
  const whole = /^([~/]|[A-Za-z]:)/.test(value);
  return { folder: whole ? typed : typed ? joinPath(from, typed) : from, rest: value.slice(cut + 1) };
}

const RECENT_KEY = "fibril.filesRecent";
const PINNED_KEY = "fibril.filesPinned";
const LAST_KEY = "fibril.filesLast";
const MOST_RECENT = 20;
function readJson<T>(key: string, empty: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? empty;
  } catch {
    return empty;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* only a convenience */
  }
}
export const recentPaths = () => readJson<string[]>(RECENT_KEY, []).filter((path) => typeof path === "string");
export function rememberPaths(paths: readonly string[]) {
  writeJson(RECENT_KEY, [...new Set([...paths, ...recentPaths()])].slice(0, MOST_RECENT));
}
export const pinnedPaths = () => readJson<string[]>(PINNED_KEY, []).filter((path) => typeof path === "string");
export function pinPath(path: string, on: boolean): string[] {
  const next = pinnedPaths().filter((one) => one !== path);
  if (on) next.push(path);
  writeJson(PINNED_KEY, next);
  return next;
}
/** Where the window was last used for the same thing, as the system's own does. */
export const lastFolder = (use: string): string | null => readJson<Record<string, string>>(LAST_KEY, {})[use] ?? null;
export const rememberFolder = (use: string, path: string) => writeJson(LAST_KEY, { ...readJson<Record<string, string>>(LAST_KEY, {}), [use]: path });
