import { open, readFile, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import type { DiscoveredSkill } from "../src/platform/tauri/fs";

/**
 * The skills in this machine's folders, in the order and with the rules of the
 * desktop app (src-tauri/src/skills.rs): the first one with a name wins.
 */
const MAX_SKILLS = 5_000;
const MAX_HEAD = 16 * 1024;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
type Source = DiscoveredSkill["source"];
type Scope = "project" | "user";

export async function hostSkills(project: string, home = homedir()): Promise<DiscoveredSkill[]> {
  const found = new Map<string, DiscoveredSkill>();
  const seen = new Set<string>();
  const add = async (root: string, scope: Scope, source: Source, plugin?: string) => {
    if (!plugin) {
      const key = await realpath(root).catch(() => root);
      if (seen.has(key)) return;
      seen.add(key);
    }
    for (const skill of await skillsIn(root, scope, source)) {
      const name = plugin ? `${plugin}:${skill.name}` : skill.name;
      if (found.size < MAX_SKILLS && !found.has(name)) found.set(name, { ...skill, name });
    }
  };
  await add(join(project, ".agents/skills"), "project", "agents");
  await add(join(home, ".agents/skills"), "user", "agents");
  for (const source of ["claude", "cursor", "codex", "opencode", "pi", "omp", "fx", "grok", "hermes"] as const) {
    await add(join(project, `.${source}/skills`), "project", source);
    await add(join(home, `.${source}/skills`), "user", source);
  }
  await add(join(home, ".pi/agent/skills"), "user", "pi");
  await add(join(home, ".omp/agent/skills"), "user", "omp");
  await add(join(home, ".gemini/antigravity/skills"), "user", "antigravity");
  await add(join(home, ".config/devin/skills"), "user", "devin");
  if (process.platform === "win32")
    await add(join(process.env.APPDATA ?? join(home, "AppData/Roaming"), "devin/skills"), "user", "devin");
  await add(join(project, ".devin/skills"), "project", "devin");
  for (const { root, scope, plugin } of await pluginRoots(home, project)) await add(root, scope, "claude", plugin);
  return [...found.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

async function skillsIn(root: string, scope: Scope, source: Source): Promise<DiscoveredSkill[]> {
  const out: DiscoveredSkill[] = [];
  for (const folder of await readdir(root).catch(() => [])) {
    if (folder.startsWith(".") || folder === "skills-cursor") continue;
    const path = await skillFile(join(root, folder));
    const text = path && (await head(path));
    const fallback = slug(folder);
    if (!path || text == null || !fallback) continue;
    out.push({ ...frontmatter(text, fallback), path: path.replace(/\\/g, "/"), scope, source });
  }
  return out;
}

async function skillFile(folder: string): Promise<string | undefined> {
  for (const name of ["SKILL.md", "skill.md"]) {
    const path = join(folder, name);
    if (await stat(path).then((info) => info.isFile(), () => false)) return path;
  }
  return undefined;
}

/** The start of a file. A character cut in two at the end is left out. */
async function head(path: string): Promise<string | null> {
  try {
    const file = await open(path);
    try {
      const { bytesRead, buffer } = await file.read(Buffer.alloc(MAX_HEAD), 0, MAX_HEAD, 0);
      return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytesRead), { stream: true });
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

export function frontmatter(text: string, fallback: string): { name: string; description: string } {
  const start = /^\uFEFF?---\r?\n?/.exec(text);
  if (!start) return { name: fallback, description: "" };
  const rest = text.slice(start[0].length);
  const end = /\r?\n---/.exec(rest)?.index ?? rest.length;
  let name: string | undefined;
  let description = "";
  let block: "folded" | "literal" | undefined;
  for (const raw of rest.slice(0, end).split(/\r?\n/)) {
    if (block && /^[ \t]/.test(raw)) {
      const piece = raw.trim();
      if (piece) description += (description ? (block === "folded" ? " " : "\n") : "") + piece;
      continue;
    }
    block = undefined;
    const [, key, value] = /^\s*(name|description):\s*(.*?)\s*$/.exec(raw) ?? [];
    if (key === "name") name = unquoted(value);
    else if (key === "description") {
      block = value.startsWith(">") ? "folded" : value.startsWith("|") ? "literal" : undefined;
      description = block ? "" : unquoted(value);
    }
  }
  return { name: name && valid(name) ? name : fallback, description: description.trim() };
}
const unquoted = (value: string) => /^(["'])(.*)\1$/s.exec(value)?.[2] ?? value;
const valid = (name: string) => name.length <= 64 && NAME.test(name);
const slug = (raw: string) => raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 64).replace(/-+$/, "");

type PluginRoot = { root: string; scope: Scope; plugin: string };
async function json(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(path, "utf8"));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Skills that Claude Code's plugins bring along, for the plugins that are switched on. */
async function pluginRoots(home: string, project: string): Promise<PluginRoot[]> {
  const installed = (await json(join(home, ".claude/plugins/installed_plugins.json")))?.plugins;
  if (!installed || typeof installed !== "object") return [];
  const settings = await pluginSettings(home, project);
  const out: PluginRoot[] = [];
  for (const [id, value] of Object.entries(installed)) {
    const at = id.lastIndexOf("@");
    const plugin = at > 0 ? id.slice(0, at) : id;
    if (!valid(plugin) || settings(id) === false) continue;
    for (const entry of (Array.isArray(value) ? value : [value]) as Record<string, unknown>[]) {
      if (typeof entry?.installPath !== "string") continue;
      const own = entry.scope === "project" || entry.scope === "local";
      if (!own && entry.scope !== undefined && entry.scope !== "user") continue;
      if (own && !(typeof entry.projectPath === "string" && (await within(project, at_(home, entry.projectPath))))) continue;
      out.push({ root: join(at_(home, entry.installPath), "skills"), scope: own ? "project" : "user", plugin });
    }
  }
  return out.sort((a, b) => Number(b.scope === "project") - Number(a.scope === "project"));
}
const at_ = (home: string, path: string) =>
  path === "~" ? home : path.startsWith("~/") ? join(home, path.slice(2)) : isAbsolute(path) ? path : join(home, path);

async function within(path: string, root: string): Promise<boolean> {
  try {
    const rel = relative(await realpath(root), await realpath(path));
    return !rel.startsWith("..") && !isAbsolute(rel);
  } catch {
    return false;
  }
}

/** Whether a plugin is on. What an administrator set comes first, then the project, then the account. */
async function pluginSettings(home: string, project: string): Promise<(id: string) => boolean | undefined> {
  const managed = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : process.platform === "win32" ? "C:\\Program Files\\ClaudeCode" : "/etc/claude-code";
  const extra = (await readdir(join(managed, "managed-settings.d")).catch(() => []))
    .filter((name) => name.endsWith(".json") && !name.startsWith("."))
    .sort()
    .reverse();
  const files = [
    ...extra.map((name) => join(managed, "managed-settings.d", name)),
    join(managed, "managed-settings.json"),
  ];
  let root = project;
  for (let folder = project; ; folder = dirname(folder)) {
    if (await json(join(folder, ".claude/settings.local.json")) ?? (await json(join(folder, ".claude/settings.json")))) {
      root = folder;
      break;
    }
    if (dirname(folder) === folder || !basename(folder)) break;
  }
  files.push(join(root, ".claude/settings.local.json"), join(root, ".claude/settings.json"), join(home, ".claude/settings.json"));
  const read = await Promise.all(files.map(async (file) => (await json(file))?.enabledPlugins as Record<string, unknown> | undefined));
  return (id) => read.map((plugins) => plugins?.[id]).find((on): on is boolean => typeof on === "boolean");
}
