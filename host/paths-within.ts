import { lstat, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, parse, sep } from "node:path";

const MAX_PATHS = 256;

/**
 * The real path, with every link followed. One that does not exist yet is the
 * real path of its nearest existing folder plus the missing names. Nothing for
 * a link to nowhere, a relative path, or one with `.` or `..` in it.
 */
async function resolved(path: string): Promise<string | undefined> {
  if (!isAbsolute(path) || path.includes("\0")) return undefined;
  if (path.split(/[\\/]/).some((part) => part === "." || part === "..")) return undefined;
  const missing: string[] = [];
  let current = path;
  for (;;) {
    try {
      await lstat(current);
    } catch {
      const parent = dirname(current);
      if (parent === current) return undefined;
      missing.unshift(basename(current));
      current = parent;
      continue;
    }
    try {
      return join(await realpath(current), ...missing);
    } catch {
      return undefined;
    }
  }
}

/**
 * Whether every path lies in one of the folders. Decides if a change may go
 * ahead without asking, so anything unclear is a no. The same rules as the
 * app's own `paths_within` (`src-tauri/src/model_setup.rs`).
 */
export async function pathsWithin(roots: unknown, paths: unknown): Promise<boolean> {
  const names = (value: unknown): value is string[] =>
    Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === "string");
  if (!names(roots) || !names(paths) || paths.length > MAX_PATHS) return false;
  const folders: string[] = [];
  for (const root of roots) {
    const real = await resolved(root);
    if (!real || real === parse(real).root) return false;
    if (!(await stat(real).then((info) => info.isDirectory(), () => false))) return false;
    folders.push(real);
  }
  for (const path of paths) {
    const real = await resolved(path);
    if (!real || !folders.some((folder) => real === folder || real.startsWith(folder + sep))) return false;
  }
  return true;
}
