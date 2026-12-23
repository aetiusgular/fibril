/** A small disk in memory, behind the commands the files window calls. */
type Node = { kids?: Record<string, Node>; text?: string; size?: number; repo?: boolean; closed?: boolean; at: number };
const DAY = 86_400_000;
const now = Date.now();
const file = (text: string, ago = 0, size = text.length): Node => ({ text, size, at: now - ago });
const folder = (kids: Record<string, Node>, more: Partial<Node> = {}): Node => ({ kids, at: now - 2 * DAY, ...more });

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export const root: Node = folder({
  home: folder({
    ada: folder({
      Desktop: folder({}, { closed: true }),
      Documents: folder({ "letter.txt": file("Dear Ada", DAY) }, { closed: true }),
      Downloads: folder({}, { closed: true }),
      Projects: folder({
        "unit-kit": folder({
          src: folder({ "units.py": file("def feet(m):\n    return m * 3.28084\n", 3_600_000), "main.py": file("import units\n", 5 * DAY) }),
          "README.md": file("# Unit kit\n\nTurns meters into feet.\n", DAY),
          "chart.png": { ...file("", 2 * DAY, 48_213) },
          "units10.csv": file("1,2\n", 9 * DAY), "units9.csv": file("1,2\n", 400 * DAY, 2_400_000),
          ".env": file("SECRET=1\n", DAY),
        }, { repo: true }),
        notes: folder({ "plan.md": file("- one\n", DAY) }),
      }),
      "todo.txt": file("milk\n", 60_000),
    }),
  }),
  mnt: folder({ Backup: folder({}) }),
});
const listeners: { command: string; args: unknown }[] = [];
export const calls = listeners;

const parts = (path: string) => path.replace(/^~/, "/home/ada").split("/").filter(Boolean);
const real = (path: string) => `/${parts(path).join("/")}`;
function at(path: string): Node | undefined {
  let node: Node | undefined = root;
  for (const part of parts(path)) node = node?.kids?.[part];
  return node;
}
const parentOf = (path: string) => `/${parts(path).slice(0, -1).join("/")}`;
const nameOf = (path: string) => parts(path).pop() ?? "/";
const entry = (path: string, count = false) => {
  const node = at(path);
  if (!node) return null;
  const isDir = !!node.kids;
  return {
    name: nameOf(path), path: real(path), isDir, package: false, hidden: nameOf(path).startsWith("."), size: isDir ? null : (node.size ?? 0), modified: node.at,
    closed: isDir && !!node.closed, repo: !!node.repo, items: isDir && count && !node.closed ? Object.keys(node.kids!).filter((name) => !name.startsWith(".")).length : null,
  };
};
const inside = (path: string) => Object.keys(at(path)?.kids ?? {}).map((name) => `${real(path) === "/" ? "" : real(path)}/${name}`);
function walk(path: string, out: string[] = []): string[] {
  for (const kid of inside(path)) { out.push(kid); walk(kid, out); }
  return out;
}
const put = (path: string, node: Node) => { at(parentOf(path))!.kids![nameOf(path)] = node; };
const take = (path: string) => { const node = at(path); delete at(parentOf(path))!.kids![nameOf(path)]; return node!; };
export const noTrash = { on: false };

const changed = () => [
  { path: "/home/ada/Projects/unit-kit/src/units.py", relative: "src/units.py", status: "modified", additions: 2, deletions: 1, staged: false, unstaged: true },
  { path: "/home/ada/Projects/unit-kit/README.md", relative: "README.md", status: "untracked", additions: 3, deletions: 0, staged: false, unstaged: true },
];
const answers: Record<string, (args: Record<string, never>) => unknown> = {
  browse_folder: ({ path, count }) => {
    const node = at(path);
    if (!node) throw { kind: "missing", path: real(path) };
    if (!node.kids) throw { kind: "notAFolder", path: real(path) };
    return { path: real(path), parent: parentOf(path), entries: inside(path).map((one) => entry(one, count)), cut: false };
  },
  file_entries: ({ paths }) => (paths as string[]).map((path) => entry(path)).filter(Boolean),
  file_places: () => [
    ["home", "ada", "/home/ada"], ["desktop", "Desktop", "/home/ada/Desktop"], ["documents", "Documents", "/home/ada/Documents"], ["downloads", "Downloads", "/home/ada/Downloads"], ["volume", "Computer", "/"], ["volume", "Backup", "/mnt/Backup"],
  ].map(([id, name, path]) => ({ id, name, path })),
  find_names: ({ path, query, hidden }) => ({ cut: false, entries: walk(path).filter((one) => nameOf(one).toLowerCase().includes((query as string).toLowerCase()) && (hidden || !one.includes("/."))).map((one) => entry(one)) }),
  file_head: ({ path }) => (nameOf(path).endsWith(".png") ? null : (at(path)?.text ?? null)),
  read_binary_file: () => Uint8Array.from(atob(PIXEL), (letter) => letter.charCodeAt(0)).buffer,
  create_path: ({ parent, name, isDir }) => { put(`${parent}/${name}`, isDir ? folder({}, { at: Date.now() }) : file("", 0)); return `${parent}/${name}`; },
  rename_path: ({ path, name }) => { const next = `${parentOf(path)}/${name}`; put(next, take(path)); return next; },
  copy_path: ({ from, destParent }) => { put(`${destParent}/${nameOf(from)}`, file("copied", 0)); return `${destParent}/${nameOf(from)}`; },
  delete_path: ({ path }) => void take(path),
  trash_paths: ({ paths }) => { if (noTrash.on) throw "This disk has no Trash."; for (const path of paths as string[]) take(path); },
  git_diff_files: ({ cwd }) => (at(cwd)?.repo ? { branch: "main", head: "abc", files: changed(), additions: 5, deletions: 1 } : { branch: null, head: null, files: [], additions: 0, deletions: 0 }),
  git_file_diff: ({ path, relative }) => ({ path, relative, status: "modified", binary: false, tooLarge: false, ...(((relative ?? path) as string).endsWith(".md") ? { original: "", current: "# Unit kit\n\nTurns meters into feet.\n" } : { original: "def feet(m):\n    return m * 3.28\n", current: "def feet(m):\n    # meters to feet\n    return m * 3.28084\n" }) }),
  git_branches: ({ cwd }) => ({ current: at(cwd)?.repo ? "main" : null, branches: [], detached: null }),
  reveal_path: () => null, files_window_open: () => null,
};
(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
  transformCallback: () => 0,
  invoke: async (command: string, args: Record<string, never>) => {
    listeners.push({ command, args });
    if (command.startsWith("plugin:event")) return 0;
    if (command === "plugin:dialog|open") return ["/from/the/system"];
    if (command === "plugin:dialog|save") return "/from/the/system.md";
    const answer = answers[command];
    if (!answer) throw new Error(`no answer for ${command}`);
    return answer(args);
  },
};
