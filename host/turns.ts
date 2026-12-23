import { execFile } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readlink,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type {
  CheckpointFile,
  CheckpointFileDiff,
  CheckpointStatus,
} from "../src/features/sessions/model/checkpoint";

const exec = promisify(execFile);
const MAX_FILES = 500;
const MAX_FILE = 1024 * 1024;
/** Git's name for a repository without a commit. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** A file at one moment. Large files and links are only compared, never put back. */
type State =
  | { kind: "missing" }
  | { kind: "kept"; data: Buffer; mode: number }
  | { kind: "other"; mark: string };
/** How a state is written down. The contents of a kept one are in a file of their own. */
type Noted = { kind: "missing" } | { kind: "kept"; mode: number } | { kind: "other"; mark: string };
type Changed = {
  path: string;
  before: Noted;
  after: Noted;
  binary: boolean;
  additions: number;
  deletions: number;
};
type Turn = { cwd: string; top: string; files: Changed[] };
type Started = { cwd: string; top: string; head: string; before: Map<string, State> };

/**
 * What the latest turn of each chat changed in a git project: the files as
 * they were before it and right after it. The card under a reply lists them,
 * and Undo and Keep act on this record. The app has the same for chats of its
 * own (src-tauri/src/checkpoint.rs).
 */
export class Turns {
  private started = new Map<string, Started>();

  constructor(private readonly directory: string) {}

  private folder(id: string): string {
    return join(this.directory, "turns", id);
  }

  /** Looks at the project before the agent starts. Without git nothing is recorded. */
  async begin(id: string, cwd: string): Promise<void> {
    this.started.delete(id);
    await this.forget(id);
    const top = await topOf(cwd);
    if (!top || coversHome(top)) return;
    const changed = await uncommitted(cwd);
    if (changed.length > MAX_FILES) return;
    const head = await headOf(cwd);
    const before = new Map<string, State>();
    for (const path of changed) before.set(path, await stateOf(join(top, path)));
    this.started.set(id, { cwd, top, head, before });
  }

  /** Writes down what is different now that the agent has stopped. */
  async finish(id: string): Promise<void> {
    const turn = this.started.get(id);
    this.started.delete(id);
    if (!turn) return;
    const { cwd, top, head, before } = turn;
    const now = await headOf(cwd);
    const paths = new Set([
      ...before.keys(),
      ...(await uncommitted(cwd)),
      ...(now === head
        ? []
        : names(await git(cwd, ["diff", "--name-only", "--no-renames", "-z", head, now, "--", "."]))),
    ]);
    if (paths.size > MAX_FILES * 2) return;
    const folder = this.folder(id);
    const files: Changed[] = [];
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const path of [...paths].sort()) {
      const old = before.get(path) ?? (await committed(cwd, head, path));
      const next = await stateOf(join(top, path));
      if (same(old, next)) continue;
      const number = files.length;
      await writeFile(join(folder, `${number}.before`), old.kind === "kept" ? old.data : "", { mode: 0o600 });
      await writeFile(join(folder, `${number}.after`), next.kind === "kept" ? next.data : "", { mode: 0o600 });
      const binary = [old, next].some((state) => state.kind === "kept" && state.data.includes(0));
      const count = await lines(folder, number);
      files.push({ path, before: noted(old), after: noted(next), binary, ...count });
    }
    await this.write(id, { cwd, top, files });
  }

  async forget(id: string): Promise<void> {
    await rm(this.folder(id), { recursive: true, force: true });
  }

  private async read(id: string, cwd: string): Promise<Turn | undefined> {
    try {
      const turn = JSON.parse(await readFile(join(this.folder(id), "turn.json"), "utf8")) as Turn;
      return turn.cwd === cwd ? turn : undefined;
    } catch {
      return undefined;
    }
  }

  private async write(id: string, turn: Turn): Promise<void> {
    if (!turn.files.some(Boolean)) return this.forget(id);
    await writeFile(join(this.folder(id), "turn.json"), JSON.stringify(turn), { mode: 0o600 });
  }

  private async state(id: string, number: number, side: "before" | "after", note: Noted): Promise<State> {
    return note.kind === "kept"
      ? { ...note, data: await readFile(join(this.folder(id), `${number}.${side}`)) }
      : note;
  }

  private async list(id: string, turn: Turn): Promise<CheckpointFile[]> {
    const out: CheckpointFile[] = [];
    for (const [number, file] of turn.files.entries()) {
      if (!file) continue;
      const path = join(turn.top, file.path);
      const kept = file.before.kind !== "other" && file.after.kind !== "other";
      out.push({
        path: slashed(path),
        relative: inside(turn, file),
        status: statusOf(file),
        additions: file.additions,
        deletions: file.deletions,
        exact: kept,
        // Only while the file is still as the turn left it.
        undoable: kept && same(await stateOf(path), await this.state(id, number, "after", file.after)),
      });
    }
    return out;
  }

  async status(id: string, cwd: string): Promise<CheckpointStatus> {
    const turn = await this.read(id, cwd);
    return { files: turn ? await this.list(id, turn) : [] };
  }

  async diff(id: string, cwd: string, name: string): Promise<CheckpointFileDiff> {
    const turn = await this.read(id, cwd);
    const number = turn?.files.findIndex((file) => file && inside(turn, file) === name) ?? -1;
    if (!turn || number < 0) throw new Error("Session changes are no longer available");
    const file = turn.files[number];
    const tooLarge = file.before.kind === "other" || file.after.kind === "other";
    const text = async (side: "before" | "after") => {
      const state = await this.state(id, number, side, file[side]);
      return tooLarge || file.binary || state.kind !== "kept" ? "" : state.data.toString("utf8");
    };
    return {
      path: slashed(join(turn.top, file.path)),
      relative: name,
      status: statusOf(file),
      original: await text("before"),
      current: await text("after"),
      binary: file.binary,
      tooLarge,
    };
  }

  /** Puts back one file, or all of them. A file that was changed since is never overwritten. */
  async undo(id: string, cwd: string, name?: string): Promise<CheckpointStatus> {
    const turn = await this.read(id, cwd);
    if (!turn) return { files: [] };
    const listed = (await this.list(id, turn)).filter((file) => name === undefined || file.relative === name);
    const moved = listed.find((file) => !file.undoable);
    if (moved)
      throw new Error(
        name === undefined
          ? "Cannot safely undo all: one or more files changed outside this session"
          : `Cannot safely undo ${name}: it changed outside this session`,
      );
    for (const { relative: one } of listed) {
      const number = turn.files.findIndex((file) => file && inside(turn, file) === one);
      const state = await this.state(id, number, "before", turn.files[number].before);
      const path = join(turn.top, turn.files[number].path);
      if (state.kind === "missing") await rm(path, { force: true });
      else if (state.kind === "kept") {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, state.data);
        const { mode } = await lstat(path);
        const wanted = (mode & 0o666) | (state.mode & 0o111);
        if ((mode & 0o777) !== wanted) await chmod(path, wanted);
      }
    }
    return this.release(id, turn, name);
  }

  /** Leaves the files as they are and takes them off the list. */
  async keep(id: string, cwd: string, name?: string): Promise<CheckpointStatus> {
    const turn = await this.read(id, cwd);
    return turn ? this.release(id, turn, name) : { files: [] };
  }

  /** A released file leaves an empty place, so that the others keep their numbers. */
  private async release(id: string, turn: Turn, name?: string): Promise<CheckpointStatus> {
    const files = turn.files.map((file) => (file && name !== undefined && inside(turn, file) !== name ? file : null));
    const next = { ...turn, files: files as Changed[] };
    await this.write(id, next);
    return { files: await this.list(id, next) };
  }
}

const slashed = (path: string) => path.split(sep).join("/");
/** A file's place in the project the chat works in. */
const inside = (turn: Turn, file: Changed) => slashed(relative(turn.cwd, join(turn.top, file.path)));
const statusOf = ({ before, after }: Changed) =>
  before.kind === "missing" ? "added" : after.kind === "missing" ? "deleted" : "modified";
const noted = (state: State): Noted => (state.kind === "kept" ? { kind: "kept", mode: state.mode } : state);

function same(a: State, b: State): boolean {
  if (a.kind === "kept" && b.kind === "kept") return a.data.equals(b.data) && (a.mode & 0o111) === (b.mode & 0o111);
  if (a.kind === "other" && b.kind === "other") return a.mark === b.mark;
  return a.kind === b.kind;
}

async function stateOf(path: string): Promise<State> {
  const info = await lstat(path).catch(() => undefined);
  if (!info) return { kind: "missing" };
  if (info.isSymbolicLink()) return { kind: "other", mark: `link ${await readlink(path).catch(() => "")}` };
  if (!info.isFile()) return { kind: "other", mark: "folder" };
  if (info.size > MAX_FILE) return { kind: "other", mark: `${info.size} ${info.mtimeMs}` };
  return { kind: "kept", data: await readFile(path), mode: info.mode & 0o777 };
}

async function git(cwd: string, args: string[]): Promise<Buffer> {
  const { stdout } = await exec("git", ["-c", "core.fsmonitor=false", ...args], {
    cwd,
    timeout: 20_000,
    maxBuffer: 32 * 1024 * 1024,
    encoding: "buffer",
    env: { ...process.env, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" },
  });
  return stdout;
}
const names = (output: Buffer) => output.toString("utf8").split("\0").filter(Boolean);

async function topOf(cwd: string): Promise<string | undefined> {
  try {
    const found = (await git(cwd, ["rev-parse", "--show-toplevel"])).toString("utf8").trim();
    return found ? await realpath(resolve(found)) : undefined;
  } catch {
    return undefined;
  }
}
/** A repository around the home folder holds far more than a project. */
function coversHome(top: string): boolean {
  const rel = relative(top, homedir());
  return !rel.startsWith("..") && !isAbsolute(rel);
}
const headOf = (cwd: string) =>
  git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"]).then(
    (found) => found.toString("utf8").trim() || EMPTY_TREE,
    () => EMPTY_TREE,
  );

/** Files with changes that no commit has, new ones included. */
async function uncommitted(cwd: string): Promise<string[]> {
  const output = await git(cwd, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", "."]);
  return names(output).map((entry) => entry.slice(3)).filter((path) => !path.endsWith("/"));
}

async function committed(cwd: string, head: string, path: string): Promise<State> {
  const [entry] = names(await git(cwd, ["ls-tree", "--full-tree", "-l", "-z", head, "--", path]).catch(() => Buffer.alloc(0)));
  const found = entry && /^(\d+) (\w+) \w+ +(\d+|-)\t/.exec(entry);
  if (!found) return { kind: "missing" };
  if (found[2] !== "blob" || found[1] === "120000" || Number(found[3]) > MAX_FILE) return { kind: "other", mark: "commit" };
  // As it stood in the folder, with the line ends that git gives files there.
  const data = await git(cwd, ["cat-file", "--filters", `${head}:${path}`]);
  return { kind: "kept", data, mode: found[1] === "100755" ? 0o755 : 0o644 };
}

async function lines(folder: string, number: number): Promise<{ additions: number; deletions: number }> {
  // Git answers with 1 when the files differ, so the numbers come with the error.
  const output = await exec("git", ["diff", "--no-index", "--no-ext-diff", "--numstat", "--", `${number}.before`, `${number}.after`], { cwd: folder, timeout: 10_000 }).then(
    ({ stdout }) => stdout,
    (error: { stdout?: string }) => error.stdout ?? "",
  );
  const [additions, deletions] = output.split("\t").map(Number);
  return { additions: additions || 0, deletions: deletions || 0 };
}
