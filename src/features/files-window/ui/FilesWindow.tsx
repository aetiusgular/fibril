import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { copyPath, createPath, deletePath, gitBranches, gitDiffFiles, renamePath, revealPath, type GitChangedFile, type GitDiffIndex } from "../../../platform/tauri/fs";
import { LAYER } from "../../../shared/lib/layers";
import { isEqualOrInside, joinPath, parentPath, slash } from "../../../shared/lib/paths";
import { InDialog } from "../../../shared/ui/Popover";
import type { ShellProject } from "../../chat-shell/ui/ChatSidebar";
import { ShellIcon, type ShellIconName } from "../../chat-shell/ui/ShellIcon";
import { parseRemotePath } from "../../connections/model/remoteProjects";
import { validateFileName, wellFormedFileName } from "../../files/model/fileName";
import { notifyDirsChanged, subscribeDirsChanged } from "../../files/model/fileTree";
import { ExplorerMenu, type ExplorerMenuItem } from "../../files/ui/ExplorerMenu";
import type { EditedBy } from "../model/editedBy";
import { claimKeys, keysFor } from "../model/keyGate";
import { KEY_HINTS, keyAction, type FilesAction } from "../model/keys";
import {
  browseFolder, crumbsOf, fileEntries, filePlaces, findNames, firstDown, folderProblem, lastFolder, makeFolder, nameToSave, opens, pinnedPaths, pinPath, recentPaths,
  rememberFolder, rememberPaths, sizeText, sortEntries, trashPaths, typedParts, wanted, type FileEntry, type FolderProblem, type Place, type Sort,
} from "../model/listing";
import { BIN, FILE_MANAGER, LOOK_NAMES, LOOKS, saveHidden, saveLookChoice, systemLook, useHidden, useLook, useLookChoice, type Look, type LookChoice } from "../model/looks";
import { takeCommands, type FilesActions, type FilesRequest } from "../model/request";
import { useCopiedFiles } from "../model/useCopiedFiles";
import { ChangedFiles } from "./ChangedFiles";
import { FileRows } from "./FileRows";
import { LookInside } from "./LookInside";
import { COMPUTER, isFolder, Places, RECENT } from "./Places";

type Loaded = { spot: string; entries: FileEntry[]; cut: boolean; problem?: FolderProblem };
type Menu = { kind: "entry" | "view" | "more" | "above"; x: number; y: number; entry: FileEntry | null };
const reasonText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));
const nameOf = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
const plural = (count: number, one: string, more = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : more}`;

/**
 * Fibril's own window for files: to look around, to choose files or a folder,
 * and to choose where something is saved. Its layout, words and keys follow a
 * look (Mac, Windows or Ubuntu), its colors follow the theme.
 */
export function FilesWindow({ request, projects, actions, onAnswer, onSystem }: {
  request: FilesRequest;
  projects: readonly ShellProject[];
  actions: FilesActions;
  /** The paths, or nothing when the window was closed. */
  onAnswer: (paths: string[] | null) => void;
  /** Hands the request to the system's own chooser. */
  onSystem?: () => void;
}) {
  const look = useLook();
  const choice = useLookChoice();
  const hidden = useHidden();
  const spec = LOOKS[look];
  const { words } = spec;
  const use = request.kind === "browse" ? "browse" : request.kind === "save" ? "save" : request.options.directory ? "folder" : "files";
  const browsing = use === "browse";
  const saving = use === "save";
  const options = request.kind === "browse" ? null : request.options;
  const filters = options?.filters;
  const many = browsing || (request.kind === "open" && !!request.options.multiple);
  // Choosing a folder on another machine. What belongs to this computer, such
  // as the Trash, recent files and pins, is left out then.
  const machine = request.kind === "open" ? request.options.machine : undefined;
  const own = machine
    ? projects.flatMap((project) => (project.machine === machine.environmentId ? [{ ...project, path: parseRemotePath(project.path)?.hostPath ?? "/" }] : []))
    : projects.filter((project) => !project.machine);
  const usedFor = machine ? `${use}@${machine.id}` : use;
  const title = browsing ? "Files" : (options?.title ?? (saving ? "Save" : use === "folder" ? "Choose a folder" : "Choose a file"));

  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const focusList = () => (panel.current?.querySelector<HTMLElement>("[data-files-list]") ?? panel.current)?.focus();

  // Where the window is, and where it was.
  const [trail, setTrail] = useState(() => {
    const given = slash(request.kind === "browse" ? (request.path ?? actions.startFolder() ?? "") : (options?.defaultPath ?? ""));
    const folder = saving ? given.slice(0, Math.max(0, given.lastIndexOf("/"))) : given;
    const start = (folder.startsWith("remote://") ? "" : folder) || lastFolder(usedFor) || (use === "folder" ? "" : actions.startFolder()) || "~";
    return { list: [start], at: 0 };
  });
  const spot = trail.list[trail.at];
  /** A typed folder that is not there is said to be missing. Any other start goes to the nearest one there is. */
  const typedNow = useRef(false);
  const go = useCallback((to: string, typed = false) => {
    typedNow.current = typed;
    setTrail(({ list, at }) => (list[at] === to ? { list, at } : { list: [...list.slice(0, at + 1), to], at: at + 1 }));
  }, []);
  const step = useCallback((by: number) => setTrail(({ list, at }) => ({ list, at: Math.min(list.length - 1, Math.max(0, at + by)) })), []);

  const [places, setPlaces] = useState<Place[]>([]);
  const [pinned, setPinned] = useState(pinnedPaths);
  useEffect(() => { void filePlaces(machine).then(setPlaces, () => undefined); }, []);
  const home = places.find((place) => place.id === "home")?.path ?? "";

  // What is in the folder.
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => setTurn((now) => now + 1), []);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [lead, setLead] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const toChoose = useRef<string | null>(null);
  const choose = useCallback((path: string | null) => { setChosen(path ? [path] : []); setLead(path); anchor.current = path; }, []);
  // "~" was just read under its real name.
  const readNow = useRef<string | null>(null);
  const disks = spot === COMPUTER ? places : null;
  useEffect(() => {
    if (readNow.current === spot) {
      readNow.current = null;
      return;
    }
    let on = true;
    const show = (next: Loaded) => {
      if (!on) return;
      setLoaded(next);
      if (toChoose.current) choose(toChoose.current);
      toChoose.current = null;
    };
    if (spot === RECENT) void fileEntries(recentPaths()).then((entries) => show({ spot, entries, cut: false }), () => show({ spot, entries: [], cut: false }));
    else if (disks && !machine) void fileEntries(disks.filter((place) => place.id === "volume" || place.id === "home").map((place) => place.path)).then((entries) => show({ spot, entries, cut: false }), () => undefined);
    else
      void browseFolder(disks ? "/" : spot, spec.counts, machine).then(
        (list) => {
          // "~" and typed paths get their real name, without another step back.
          if (on && list.path !== spot) readNow.current = list.path;
          if (on && list.path !== spot) setTrail(({ list: all, at }) => ({ list: all.map((path, index) => (index === at && path === spot ? list.path : path)), at }));
          show({ spot: list.path, entries: list.entries, cut: list.cut });
        },
        (reason) => {
          if (!on) return;
          const problem = folderProblem(reason);
          // A file's own folder, with the file chosen.
          if (problem.kind === "notAFolder") {
            toChoose.current = problem.path;
            setTrail(({ list, at }) => ({ list: list.map((path, index) => (index === at ? parentPath(problem.path) : path)), at }));
          } else if (problem.kind === "missing" && !typedNow.current && trail.list.length === 1 && parentPath(problem.path) !== problem.path) {
            // The folder it started in is gone, so the nearest one that is there.
            setTrail({ list: [parentPath(problem.path)], at: 0 });
          } else show({ spot, entries: [], cut: false, problem });
        },
      );
    return () => { on = false; };
  }, [spot, spec.counts, turn, disks, choose]);
  const problem = loaded?.problem;
  const here = loaded && isFolder(loaded.spot) && !problem ? loaded.spot : null;
  const settled = loaded?.spot === spot;
  useEffect(() => { setChosen([]); setLead(null); anchor.current = null; setAdding(null); setRenaming(null); setNote(null); setQuestion(null); }, [spot]);
  useEffect(() => { if (here) rememberFolder(usedFor, here); }, [here, usedFor]);
  useEffect(() => {
    const off = subscribeDirsChanged(again);
    window.addEventListener("focus", again);
    return () => { off(); window.removeEventListener("focus", again); };
  }, [again]);

  // Order and what is left out.
  const [sort, setSort] = useState<Sort>({ by: "name", down: false });
  const [foldersFirst, setFoldersFirst] = useState<boolean | null>(null);
  const [preview, setPreview] = useState(true);
  // The picture that is being saved, to look at while choosing where it goes.
  const [saved, setSaved] = useState<FileEntry | null>(null);
  const savedPath = request.kind === "save" ? request.options.picture : undefined;
  useEffect(() => {
    let on = true;
    if (savedPath) fileEntries([savedPath]).then(([entry]) => on && setSaved(entry ?? null), () => undefined);
    return () => { on = false; };
  }, [savedPath]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ for: string; entries: FileEntry[]; cut: boolean } | null>(null);
  const words_ = query.trim();
  useEffect(() => {
    if (!words_ || !here) return setFound(null);
    let on = true;
    const timer = window.setTimeout(() => void findNames(here, words_, hidden, machine).then((result) => on && setFound({ for: `${here}\n${words_}`, ...result }), () => undefined), 200);
    return () => { on = false; window.clearTimeout(timer); };
  }, [words_, here, hidden, turn]);
  const [typing, setTyping] = useState<string | null>(null);
  const typedFolder = useRef<string | null>(null);
  const typedFrom = useRef("");
  const typed = typing === null ? "" : typedParts(typing, typedFrom.current).rest.toLowerCase();
  const takes = useCallback((entry: FileEntry) => (use === "folder" ? opens(entry) : !opens(entry) && wanted(entry, filters)), [use, filters]);
  const looked = words_ && found?.for === `${here}\n${words_}` ? found : null;
  const entries = useMemo(() => {
    const all = looked ? looked.entries : words_ ? (loaded?.entries ?? []).filter((entry) => entry.name.toLowerCase().includes(words_.toLowerCase())) : (loaded?.entries ?? []);
    const shown = all.filter((entry) =>
      (hidden || !entry.hidden || (typed.startsWith(".") && entry.name.startsWith("."))) &&
      (!typed || entry.name.toLowerCase().startsWith(typed)) &&
      // A file that cannot be chosen helps to know the folder on a Mac and on
      // Ubuntu. Windows leaves it out.
      (browsing || saving || opens(entry) || takes(entry) || (look !== "windows" && (use === "folder" || look === "mac"))));
    return sortEntries(shown, sort, foldersFirst ?? spec.foldersFirst, look);
  }, [loaded, looked, words_, hidden, typed, browsing, saving, takes, use, look, sort, foldersFirst, spec.foldersFirst]);
  const byPath = useMemo(() => new Map(entries.map((entry) => [entry.path, entry])), [entries]);
  const picked = chosen.map((path) => byPath.get(path)).filter((entry): entry is FileEntry => !!entry);
  const leadEntry = lead ? (byPath.get(lead) ?? null) : null;

  // What changed, when the folder is in a git repo.
  const [git, setGit] = useState<{ root: string; index: GitDiffIndex } | null>(null);
  const [changed, setChanged] = useState(request.kind === "browse" && !!request.changed);
  const [changedFile, setChangedFile] = useState<GitChangedFile | null>(null);
  const [editedBy, setEditedBy] = useState<{ root: string; by: EditedBy } | null>(null);
  // Never from the home folder or above it: git would read everything in it.
  const gitRoot = browsing && here && home && !isEqualOrInside(home, here) ? here : null;
  useEffect(() => {
    if (!gitRoot) return setGit(null);
    let on = true;
    void gitDiffFiles(gitRoot).then((index) => on && setGit(index.head || index.branch ? { root: gitRoot, index } : null), () => on && setGit(null));
    return () => { on = false; };
  }, [gitRoot, turn]);
  const repo = git && git.root === gitRoot ? git : null;
  const showChanged = changed && !!repo;
  useEffect(() => {
    if (!showChanged || !repo || editedBy?.root === repo.root) return;
    let on = true;
    void actions.editedBy(repo.root).then((by) => on && setEditedBy({ root: repo.root, by }), () => undefined);
    return () => { on = false; };
  }, [showChanged, repo, editedBy, actions]);
  // A click on "All" or "Changed" leaves the keys to the list it shows.
  const toList = useRef(false);
  useEffect(() => {
    if (toList.current) focusList();
    toList.current = false;
  }, [showChanged]);
  const changedNow = showChanged ? (repo.index.files.find((file) => file.path === changedFile?.path) ?? repo.index.files[0] ?? null) : null;

  // Notes under the list: what happened, or what went wrong.
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const attempt = async (work: () => Promise<void>) => {
    setNote(null);
    try {
      await work();
    } catch (reason) {
      setNote({ text: reasonText(reason), bad: true });
    }
  };
  const [adding, setAdding] = useState<{ folder: boolean } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const siblings = (except?: string) => (loaded?.entries ?? []).filter((entry) => entry.path !== except).map((entry) => entry.name);
  const nameProblem = (name: string, except?: string): string | null => {
    const issue = validateFileName(name, siblings(except));
    if (issue?.severity !== "error") return null;
    return issue.kind === "exists" ? `${issue.name} is already here.` : issue.kind === "empty" ? "Type a name first." : "This name cannot be used.";
  };
  const add = (name: string, folder: boolean) => attempt(async () => {
    const wrong = nameProblem(name);
    if (!here || wrong) return setNote({ text: wrong ?? "", bad: true });
    toChoose.current = machine ? await makeFolder(here, wellFormedFileName(name), machine) : await createPath(here, wellFormedFileName(name), folder);
    setAdding(null);
    again();
    notifyDirsChanged();
    focusList();
  });
  const rename = (path: string, name: string) => attempt(async () => {
    if (name === nameOf(path)) return setRenaming(null);
    const wrong = nameProblem(name, path);
    if (wrong) return setNote({ text: wrong, bad: true });
    toChoose.current = await renamePath(path, wellFormedFileName(name));
    setRenaming(null);
    again();
    notifyDirsChanged();
    focusList();
  });
  const [question, setQuestion] = useState<{ text: string; yes: string; run: () => Promise<void> } | null>(null);
  useEffect(() => { if (question) panel.current?.querySelector<HTMLElement>("[data-files-keep]")?.focus(); }, [question]);
  const gone = (paths: string[], how: string) => {
    choose(null);
    again();
    notifyDirsChanged();
    setNote({ text: `${paths.length === 1 ? nameOf(paths[0]) : plural(paths.length, "item")} ${how}.` });
  };
  const toBin = (paths: string[]) => attempt(async () => {
    if (!paths.length) return;
    try {
      await trashPaths(paths);
      gone(paths, `went to ${BIN}`);
    } catch (reason) {
      // Some disks have none, and a file there could never be removed.
      again();
      setQuestion({
        text: `${paths.length === 1 ? nameOf(paths[0]) : "Not all of it"} could not go to ${BIN}. Delete ${paths.length === 1 ? "it" : "the rest"} for good? (${reasonText(reason)})`,
        yes: "Delete",
        run: async () => {
          for (const entry of await fileEntries(paths)) await deletePath(entry.path);
          gone(paths, "deleted");
        },
      });
    }
  });
  const makeMissing = (path: string) => attempt(async () => {
    if (machine) await makeFolder(parentPath(path), nameOf(path), machine);
    else await createPath(parentPath(path), nameOf(path), true);
    again();
  });
  const dropping = useCopiedFiles(!!here && !machine, (paths) => attempt(async () => {
    const outside = paths.filter((path) => parentPath(path) !== here);
    if (!here || !outside.length) return;
    let last = "";
    for (const path of outside) last = await copyPath(path, here);
    toChoose.current = last;
    again();
    notifyDirsChanged();
    setNote({ text: `Copied ${outside.length === 1 ? nameOf(outside[0]) : plural(outside.length, "item")} into ${nameOf(here)}.` });
  }));

  // The name to save under.
  const [name, setName] = useState(() => (saving ? nameOf(slash(options?.defaultPath ?? "")) : ""));
  const finalName = useMemo(() => {
    const plain = name.trim();
    const extension = filters?.[0]?.extensions[0];
    return plain && extension && extension !== "*" && !/.\.[^.]+$/.test(plain) ? `${plain}.${extension}` : plain;
  }, [name, filters]);
  const taken = saving ? (loaded?.entries.find((entry) => entry.name.toLowerCase() === finalName.toLowerCase()) ?? null) : null;

  // What the main button does.
  const spotName = spot === RECENT ? words.recent : spot === COMPUTER ? words.computer : here === home && home ? (words.home ?? nameOf(home)) : nameOf(loaded?.spot ?? spot) === "/" ? words.computer : nameOf(loaded?.spot ?? spot);
  const target = use === "folder" ? (picked.length ? picked.filter(opens).map((entry) => entry.path) : here ? [here] : []) : use === "files" ? picked.filter((entry) => takes(entry)).map((entry) => entry.path) : [];
  const answer = (paths: string[]) => { if (!machine) rememberPaths(paths); onAnswer(paths); };
  const openEntry = (entry: FileEntry) => {
    if (opens(entry)) return go(entry.path);
    if (use === "files") return takes(entry) ? answer([entry.path]) : undefined;
    if (saving) return setName(nameToSave(entry, filters));
    if (browsing) {
      rememberPaths([entry.path]);
      onAnswer(null);
      actions.openFile(entry.path);
    }
  };
  const openChange = (file: GitChangedFile) => { onAnswer(null); if (repo) actions.openChange(file.path, repo.root); };
  // A folder that belongs to no project yet can become one.
  const canBeProject = (path: string | null): path is string =>
    !!path && !!home && !isEqualOrInside(home, path) && !own.some((project) => isEqualOrInside(path, project.path) || isEqualOrInside(project.path, path));
  const asProject = (path: string) => ({ label: words.openAsProject, run: () => { onAnswer(null); actions.openProject(path); } });
  const main: { label: string; run: () => void; off?: boolean } = saving
    ? { label: taken && !taken.isDir ? words.replace : words.save, off: !here || !finalName || !!taken?.isDir || problemIn(finalName), run: () => here && answer([joinPath(here, finalName)]) }
    : use === "folder"
      ? { label: request.kind === "open" && request.options.action ? request.options.action : words.chooseFolder, off: !target.length, run: () => answer(target) }
      : use === "files"
        ? picked.length === 1 && opens(picked[0])
          ? { label: words.open, run: () => go(picked[0].path) }
          : { label: fileLabel(request.kind === "open" ? request.options.action : undefined, target.length, words.open, look), off: !target.length, run: () => answer(target) }
        : showChanged
          ? { label: `${words.open}${changedNow ? ` ${nameOf(changedNow.path)}` : ""}`, off: !changedNow, run: () => changedNow && openChange(changedNow) }
          : !picked.length && canBeProject(here)
            ? asProject(here)
            : { label: picked.length === 1 ? `${words.open} ${picked[0].name}` : words.open, off: picked.length !== 1, run: () => picked[0] && openEntry(picked[0]) };
  const other: { label: string; run: () => void; off?: boolean } = !browsing
    ? { label: "Cancel", run: () => onAnswer(null) }
    : showChanged
      ? { label: words.addToChat, off: !changedNow, run: () => { if (changedNow) { onAnswer(null); actions.addToChat([{ path: changedNow.path, isDir: false }]); } } }
      : picked.length && !picked.every(opens)
        ? { label: words.addToChat, run: () => { onAnswer(null); actions.addToChat(picked); } }
        : picked.length === 1 && canBeProject(picked[0].path)
        ? asProject(picked[0].path)
        : { label: `Show in ${FILE_MANAGER}`, off: !here, run: () => void attempt(() => revealPath(picked[0]?.path ?? here!)) };

  // Whether the chosen folder is a git repo, when it becomes a project.
  const forProject = request.kind === "open" && !!request.options.forProject;
  const [branch, setBranch] = useState<{ path: string; text: string } | null>(null);
  const asked = forProject && target.length === 1 ? target[0] : null;
  const askedEntry = asked && picked[0]?.path === asked ? picked[0] : null;
  useEffect(() => {
    if (!asked || askedEntry?.closed) return setBranch(null);
    const repo = askedEntry ? askedEntry.repo : machine ? !!loaded?.entries.some((entry) => entry.name === ".git") : true;
    if (!repo) return setBranch({ path: asked, text: "No git here, so chats have no branch menu." });
    if (machine) return setBranch({ path: asked, text: "A git repo." });
    let on = true;
    void gitBranches(asked).then(
      (found_) => on && setBranch({ path: asked, text: found_.current ? `A git repo on ${found_.current}.` : found_.branches.length || found_.detached ? "A git repo." : "No git here, so chats have no branch menu." }),
      () => on && setBranch({ path: asked, text: "No git here, so chats have no branch menu." }),
    );
    return () => { on = false; };
  }, [asked, askedEntry?.closed, askedEntry?.repo, machine, loaded]);

  const said: { text: string; bad?: boolean } =
    note ?? (saving
      ? taken ? { text: taken.isDir ? `A folder here is called ${taken.name}.` : `${taken.name} is already here. Saving replaces it.`, bad: true } : { text: here ? `Goes into ${spotName}.` : "" }
      : use === "folder" ? { text: target.length > 1 ? plural(target.length, "folder") : `${target.length && !picked.length ? `Takes ${spotName} itself. ` : ""}${branch && branch.path === asked ? branch.text : ""}` }
      : use === "files" ? { text: target.length ? `${plural(target.length, "file")}, ${sizeText(picked.reduce((sum, entry) => sum + (entry.size ?? 0), 0), look)}` : many ? "Choose one or more files." : "Choose a file." }
      : showChanged ? { text: `${plural(repo.index.files.length, "file")} changed${repo.index.branch ? ` on ${repo.index.branch}` : ""}${([["+", repo.index.additions], ["-", repo.index.deletions]] as const).map(([sign, count], at) => (count ? `${at && repo.index.additions ? " " : ", "}${sign}${count.toLocaleString("en-US")}` : "")).join("")}` }
      : { text: problem ? "" : picked.length > 1 ? `${picked.length} of ${plural(entries.length, "item")} chosen` : `${plural(entries.length, "item")}${here ? ". You can also drop files here." : ""}` });

  // Pressing rows, and keys.
  const press = (entry: FileEntry | null, event: MouseEvent) => {
    setNote(null);
    if (renaming) setRenaming(null);
    if (!entry) return choose(null);
    if (saving && !opens(entry)) setName(nameToSave(entry, filters));
    if (!browsing && !saving && !opens(entry) && !takes(entry)) return;
    if (many && (event.metaKey || event.ctrlKey)) {
      setChosen((now) => (now.includes(entry.path) ? now.filter((path) => path !== entry.path) : [...now, entry.path]));
      anchor.current = entry.path;
    } else if (many && event.shiftKey && anchor.current) range(entry.path);
    else { setChosen([entry.path]); anchor.current = entry.path; }
    setLead(entry.path);
  };
  const range = (to: string) => {
    const from = entries.findIndex((entry) => entry.path === anchor.current);
    const at = entries.findIndex((entry) => entry.path === to);
    if (from < 0 || at < 0) return setChosen([to]);
    setChosen(entries.slice(Math.min(from, at), Math.max(from, at) + 1).filter((entry) => browsing || opens(entry) === (use === "folder") || takes(entry)).map((entry) => entry.path));
  };
  const moveTo = (at: number, extend: boolean) => {
    const entry = entries[Math.min(entries.length - 1, Math.max(0, at))];
    if (!entry) return;
    if (extend && many && anchor.current) range(entry.path);
    else { setChosen([entry.path]); anchor.current = entry.path; }
    setLead(entry.path);
    if (saving && !opens(entry)) setName(nameToSave(entry, filters));
  };
  const ahead = useRef({ text: "", at: 0 });
  const onListKey = (event: KeyboardEvent) => {
    if (event.target !== list.current || event.metaKey || event.ctrlKey || event.altKey) return;
    const at = entries.findIndex((entry) => entry.path === lead);
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 300) / spec.row) - 1);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? entries.length - 1 : at - 1, Home: 0, End: entries.length - 1, PageDown: at + page, PageUp: at - page }[event.key];
    if (to !== undefined) moveTo(to, event.shiftKey);
    else if (event.key.length === 1 && event.key !== " " && event.key !== "/" && event.key !== "~") {
      // Letters go to the next name that starts with them.
      const now = Date.now();
      const text = (now - ahead.current.at < 800 ? ahead.current.text : "") + event.key.toLowerCase();
      ahead.current = { text, at: now };
      const from = text.length > 1 ? Math.max(0, at) : at + 1;
      const order = [...entries.slice(from), ...entries.slice(0, from)];
      const hit = order.find((entry) => entry.name.toLowerCase().startsWith(text));
      if (hit) moveTo(entries.indexOf(hit), false);
    } else return;
    event.preventDefault();
  };
  const searchBox = useRef<HTMLInputElement>(null);
  // The whole path is chosen, so typing starts a new one, as the systems do it.
  const startTyping = (text?: string) => { typedFolder.current = null; typedFrom.current = here ?? "~"; setQuery(""); setTyping(text ?? (here ? `${here === "/" ? "" : here}/` : "")); };
  const stopTyping = () => { setTyping(null); focusList(); };
  const act = (action: FilesAction | "close", key?: string) => {
    if (action === "close") onAnswer(null);
    else if (action === "accept") {
      if (use === "files" && picked.length === 1 && opens(picked[0])) go(picked[0].path);
      else if (browsing && picked.length === 1) openEntry(picked[0]);
      else if (!main.off) main.run();
    } else if (action === "open") { if (leadEntry) openEntry(leadEntry); }
    else if (action === "up") { if (here && parentPath(here) !== here) { toChoose.current = here; go(parentPath(here)); } }
    else if (action === "back") step(-1);
    else if (action === "forward") step(1);
    else if (action === "path") startTyping(key === "/" || key === "~" ? key : undefined);
    else if (action === "search") searchBox.current?.focus();
    else if (action === "hidden") saveHidden(!hidden);
    else if (action === "newFolder") { if (here && !showChanged) setAdding({ folder: true }); }
    else if (action === "rename") { if (leadEntry && here && !machine) setRenaming(leadEntry.path); }
    else if (action === "trash") void toBin(chosen);
    else if (action === "all") { if (many) setChosen(entries.filter((entry) => browsing || (use === "folder" ? opens(entry) : takes(entry))).map((entry) => entry.path)); }
    else if (action === "home") go("~");
    else if (action === "refresh") again();
    else setPreview((on) => !on);
  };
  const acting = useRef(act);
  acting.current = act;
  useEffect(() => takeCommands((command) => acting.current(command)), []);
  const onKey = (event: KeyboardEvent) => {
    const at = event.target as HTMLElement;
    if (event.key === "Escape") {
      event.preventDefault();
      if (query) { setQuery(""); return focusList(); }
      return onAnswer(null);
    }
    if (event.key === "Tab") return keepInside(event, panel.current);
    const field = panel.current?.contains(at) && at.closest("input, textarea");
    const action = field ? null : keyAction(look, browsing, event);
    // A button with the focus is pressed by these, not the list.
    if (!action || (at.closest("button") && (action === "accept" || action === "preview" || action === "rename"))) return;
    event.preventDefault();
    act(action, event.key);
  };
  useEffect(() => {
    const box = panel.current;
    if (!box) return;
    const before = document.activeElement as HTMLElement | null;
    const release = claimKeys(box);
    if (!saving) focusList();
    // Something behind may take the focus while this is open, such as a chat that ends.
    const keep = (event: FocusEvent) => {
      const to = event.target as HTMLElement;
      if (!box.contains(to) && !to.closest("[data-dialog-popover]")) focusList();
    };
    document.addEventListener("focusin", keep);
    return () => {
      document.removeEventListener("focusin", keep);
      release();
      if (before?.isConnected) before.focus();
    };
  }, [saving]);

  // Typing a path: the folder part is shown as it is typed, the rest narrows the list.
  useEffect(() => {
    if (typing === null) return;
    const { folder } = typedParts(typing, typedFrom.current);
    if (folder === (typedFolder.current ?? typedFrom.current)) return;
    const timer = window.setTimeout(() => {
      // One step back leads to where the typing began.
      const first = typedFolder.current === null;
      typedFolder.current = folder;
      typedNow.current = true;
      setTrail(({ list: all, at }) => (first ? { list: [...all.slice(0, at + 1), folder], at: at + 1 } : { list: all.map((path, index) => (index === at ? folder : path)), at }));
    }, 150);
    return () => window.clearTimeout(timer);
  }, [typing]);
  const onTyped = (event: KeyboardEvent) => {
    if (typing === null) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (typedFolder.current !== null) setTrail(({ list: all, at }) => ({ list: all.slice(0, Math.max(1, at)), at: Math.max(0, at - 1) }));
      return stopTyping();
    }
    if (event.key !== "Enter" && !(event.key === "Tab" && !event.shiftKey)) return;
    event.preventDefault();
    const { folder, rest } = typedParts(typing, typedFrom.current);
    // Only once the list shows the folder that was typed.
    const current = folder === (typedFolder.current ?? typedFrom.current);
    const shown = settled && !problem && (current || folder === here) ? entries : [];
    const hit = shown.find((entry) => entry.name.toLowerCase() === rest.toLowerCase()) ?? (event.key === "Tab" || shown.length === 1 ? shown[0] : undefined);
    if (event.key === "Tab") {
      if (hit) setTyping(`${typing.slice(0, typing.length - rest.length)}${hit.name}${opens(hit) ? "/" : ""}`);
      return;
    }
    stopTyping();
    if (rest || !current) go(rest && hit ? hit.path : rest ? `${folder === "/" ? "" : folder}/${rest}` : folder, true);
  };

  // Menus. Everything in the right-click menu is also behind the dots.
  const [menu, setMenu] = useState<Menu | null>(null);
  const hints = KEY_HINTS[look];
  const entryItems = (entry: FileEntry | null): ExplorerMenuItem[] => {
    const folder = entry ? (opens(entry) ? entry.path : null) : here;
    return [
      ...(entry ? [{ kind: "item" as const, id: "open", label: words.open, shortcut: hints.open }] : [
        { kind: "item" as const, id: "new-folder", label: words.newFolder, shortcut: hints.newFolder, disabled: !here },
        ...(machine ? [] : [{ kind: "item" as const, id: "new-file", label: words.newFile, disabled: !here }]),
      ]),
      ...(entry && browsing ? [{ kind: "item" as const, id: "chat", label: words.addToChat }] : []),
      ...(browsing && canBeProject(folder) ? [{ kind: "item" as const, id: "project", label: words.openAsProject }] : []),
      { kind: "sep" },
      ...(entry && !machine ? [{ kind: "item" as const, id: "rename", label: words.rename, shortcut: browsing ? hints.rename : undefined }] : []),
      { kind: "item", id: "copy", label: words.copyPath, disabled: !entry && !here },
      ...(machine ? [] : [{ kind: "item" as const, id: "show", label: `Show in ${FILE_MANAGER}`, disabled: !entry && !here }]),
      ...(folder && !machine ? [{ kind: "item" as const, id: "pin", label: pinned.includes(folder) ? words.unpin : words.pin }] : []),
      ...(entry && browsing ? [{ kind: "sep" as const }, { kind: "item" as const, id: "trash", label: words.trash, shortcut: hints.trash }] : []),
    ];
  };
  const menuItems = (now: Menu): ExplorerMenuItem[] =>
    now.kind === "entry" ? entryItems(now.entry)
    : now.kind === "above" ? crumbs.slice(0, -1).reverse().map((crumb) => ({ kind: "item" as const, id: `go:${crumb.path}`, label: crumb.name }))
    : now.kind === "view" ? [
        ...([["name", "Name"], ...LOOKS[look].columns.map((column) => [column.by, column.name])] as [Sort["by"], string][]).map(([by, label]) => ({ kind: "item" as const, id: `sort:${by}`, label: `By ${label.toLowerCase()}`, checked: sort.by === by })),
        { kind: "sep" },
        { kind: "item", id: "folders", label: "Folders first", checked: foldersFirst ?? spec.foldersFirst },
        ...(machine ? [] : [{ kind: "item" as const, id: "preview", label: "Look inside files", shortcut: "Space", checked: preview }]),
        { kind: "item", id: "hidden", label: "Hidden files", shortcut: hints.hidden, checked: hidden },
      ]
    : [
        ...entryItems(leadEntry),
        { kind: "sep" },
        { kind: "item", id: "look:system", label: "Looks like this computer", description: LOOK_NAMES[systemLook()], checked: choice === "system" },
        ...(["mac", "windows", "ubuntu"] as Look[]).map((one) => ({ kind: "item" as const, id: `look:${one}`, label: `Looks like ${LOOK_NAMES[one]}`, checked: choice === one })),
        ...(onSystem ? [{ kind: "sep" as const }, { kind: "item" as const, id: "system", label: "Use the system's own window" }] : []),
      ];
  const onPick = (now: Menu, id: string) => {
    const entry = now.kind === "more" ? leadEntry : now.entry;
    const path = entry?.path ?? here;
    setMenu(null);
    if (id.startsWith("sort:")) orderBy(id.slice(5) as Sort["by"]);
    else if (id.startsWith("look:")) saveLookChoice(id.slice(5) as LookChoice);
    else if (id.startsWith("go:")) go(id.slice(3));
    else if (id === "folders") setFoldersFirst(!(foldersFirst ?? spec.foldersFirst));
    else if (id === "preview") setPreview(!preview);
    else if (id === "hidden") saveHidden(!hidden);
    else if (id === "system") onSystem?.();
    else if (id === "new-folder" || id === "new-file") setAdding({ folder: id === "new-folder" });
    else if (id === "open" && entry) openEntry(entry);
    else if (id === "rename" && entry) setRenaming(entry.path);
    else if (id === "copy" && path) void attempt(async () => { await navigator.clipboard.writeText(path); setNote({ text: "Copied the path." }); });
    else if (id === "show" && path) void attempt(() => revealPath(path));
    else if (id === "pin" && path) setPinned(pinPath(path, !pinned.includes(path)));
    else if (id === "chat" && entry) { onAnswer(null); actions.addToChat(chosen.includes(entry.path) ? picked : [entry]); }
    else if (id === "project" && path) { onAnswer(null); actions.openProject(path); }
    else if (id === "trash" && entry) void toBin(chosen.includes(entry.path) ? chosen : [entry.path]);
  };
  const orderBy = (by: Sort["by"]) => setSort((now) => (now.by === by ? { by, down: !now.down } : { by, down: firstDown(by) }));
  const below = (event: MouseEvent<HTMLButtonElement>, kind: Menu["kind"]) => {
    const box = event.currentTarget.getBoundingClientRect();
    setMenu({ kind, x: kind === "above" ? box.left : box.right - 250, y: box.bottom + 4, entry: null });
  };

  // Pieces the three looks lay out in their own way.
  const crumbs = here ? crumbsOf(here, home, places) : [];
  const round = look === "mac" ? 14 : look === "windows" ? 8 : 15;
  const soft = look === "windows" ? "rounded" : look === "mac" ? "rounded-lg" : "rounded-[9px]";
  const tool = (icon: ShellIconName, label: string, run: (event: MouseEvent<HTMLButtonElement>) => void, off = false, on = false) => (
    <button key={label} type="button" aria-label={label} title={label} disabled={off} aria-pressed={on || undefined} onClick={run} className={`grid size-[30px] shrink-0 cursor-default place-items-center rounded-md outline-none focus-visible:ring-1 focus-visible:ring-cs-local enabled:hover:bg-cs-selected disabled:opacity-35 ${on ? "bg-cs-selected" : ""}`}><ShellIcon name={icon} size={16} /></button>
  );
  const back = tool("back", "Back", () => step(-1), trail.at === 0);
  const forward = tool("fwd", "Forward", () => step(1), trail.at === trail.list.length - 1);
  const view = tool("list", "View", (event) => below(event, "view"), showChanged);
  const more = tool("more", "More", (event) => below(event, "more"));
  const close = tool("x", "Close", () => onAnswer(null));
  const pathField = typing === null ? null : (
    <input
      autoFocus aria-label="Path" data-files-path value={typing} spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(event) => { setNote(null); setTyping(event.target.value); }} ref={(element) => keysFor(element, onTyped)}
      onFocus={(event) => event.currentTarget.setSelectionRange(typing.length > 1 ? 0 : 1, typing.length)}
      className={`h-[30px] min-w-0 flex-1 border border-cs-local bg-cs-canvas px-2.5 font-mono text-xs outline-none ${soft}`}
    />
  );
  const trailOf = (mark: string, limit: number, first?: ReactNode) => {
    const shown = crumbs.length > limit ? crumbs.slice(-limit) : crumbs;
    return (
      <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
        {first}
        {shown.length < crumbs.length ? <button type="button" aria-label="Folders above" onClick={(event) => below(event, "above")} className="shrink-0 cursor-default rounded px-1 text-cs-faint outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">…</button> : null}
        {(here ? shown : [{ name: spotName, path: "" }]).map((crumb, index, all) => (
          <span key={crumb.path} className={`flex items-center gap-1 ${index === all.length - 1 ? "min-w-0" : "min-w-0 shrink-[3]"}`}>
            {index || shown.length < crumbs.length ? <span aria-hidden className="shrink-0 text-xs text-cs-faint">{mark}</span> : null}
            <button type="button" data-crumb={crumb.name} onClick={() => (index === all.length - 1 ? startTyping() : go(crumb.path))} className={`min-w-0 cursor-default truncate rounded px-1 outline-none hover:bg-cs-selected focus-visible:ring-1 focus-visible:ring-cs-local ${index === all.length - 1 ? `text-cs-text ${look === "ubuntu" ? "font-semibold" : ""}` : "text-cs-muted"}`}>{crumb.name}</button>
          </span>
        ))}
      </span>
    );
  };
  const search = (width: string) => (
    <label className={`flex h-[30px] items-center gap-2 border border-cs-line bg-cs-canvas px-2.5 focus-within:border-cs-local ${soft} ${width}`}>
      <ShellIcon name="search" size={13} className="shrink-0 text-cs-muted" />
      <input
        ref={(element) => { searchBox.current = element; keysFor(element, (event) => { if (event.key === "ArrowDown" || event.key === "Enter") { event.preventDefault(); focusList(); if (entries[0]) moveTo(0, false); } }); }}
        aria-label="Search this folder" data-files-search placeholder={words.search(spotName)} value={query} disabled={!here} spellCheck={false} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-cs-faint" />
    </label>
  );
  const which = repo ? (
    <div role="radiogroup" aria-label="Files to show" className={`flex h-[30px] shrink-0 items-center border border-cs-line bg-cs-canvas p-0.5 text-[13px] ${soft}`}>
      {([[false, "All", null], [true, "Changed", repo.index.files.length]] as const).map(([on, label, count]) => (
        <button key={label} type="button" role="radio" aria-checked={changed === on} onClick={(event) => { setChanged(on); toList.current = event.detail > 0; }} className={`flex h-6 cursor-default items-center gap-1.5 px-2.5 outline-none focus-visible:ring-1 focus-visible:ring-cs-local ${look === "windows" ? "rounded-[3px]" : "rounded-md"} ${changed === on ? "bg-cs-selected font-medium text-cs-text" : "text-cs-muted hover:text-cs-text"}`}>{label}{count !== null ? <span className="text-xs font-normal text-cs-muted">{count}</span> : null}</button>
      ))}
    </div>
  ) : null;
  const button = (label: string, run: () => void, kind: "main" | "side" | "line", off = false, attrs: Record<string, string> = {}) => (
    <button
      key={kind + label} type="button" disabled={off} onClick={run} {...attrs}
      className={`flex shrink-0 cursor-default items-center justify-center text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40 ${look === "ubuntu" ? "h-[34px] rounded-full px-5" : look === "windows" ? "h-8 min-w-24 rounded px-4" : "h-[30px] min-w-[76px] rounded-lg px-3.5"} ${kind === "main" ? "max-w-[260px] bg-cs-text text-cs-canvas" : kind === "side" ? "bg-cs-selected text-cs-text enabled:hover:brightness-110" : "border border-cs-line text-cs-text enabled:hover:bg-cs-selected"}`}
    ><span className="truncate">{label}</span></button>
  );
  const answers = [button(other.label, other.run, "side", other.off, { "data-files-other": "" }), button(main.label, main.run, "main", main.off, { "data-files-main": "" })];
  const empty = !settled || adding ? null : problem ? <Problem problem={problem} onMake={problem.kind === "missing" ? () => void makeMissing(problem.path) : undefined} onSystem={onSystem} /> : (
    <p data-files-empty className="px-6 py-10 text-center text-[13px] text-cs-muted">
      {words_ ? (looked ? `Nothing in ${spotName} has “${words_}” in its name.` : "Looking…") : typed ? "Nothing starts with that." : spot === RECENT ? "Files and folders you choose here are listed next time." : loaded?.entries.length ? "Only hidden files or files that cannot be chosen are here." : "This folder is empty."}
    </p>
  );
  const rows = (
    <FileRows
      list={list} entries={problem ? [] : entries} look={look} sort={sort} onSort={orderBy} chosen={new Set(chosen)} lead={lead} many={many}
      canChoose={(entry) => browsing || saving || (use === "folder" ? opens(entry) : takes(entry))}
      where={looked || spot === RECENT ? (entry) => { const folder = parentPath(entry.path); return here && isEqualOrInside(folder, here) ? folder.slice(here === "/" ? 1 : here.length + 1) : folder.replace(home, "~"); } : null}
      wide={!(preview && !machine && (!!saved || (!!leadEntry && !opens(leadEntry))))} label={`${spotName}, ${plural(entries.length, "item")}`}
      naming={adding ? { path: null, folder: adding.folder, field: <NameField key="new" initial="" hint={adding.folder ? "Folder name" : "File name"} onDone={(text) => (text === null ? (setAdding(null), setNote(null), focusList()) : void add(text, adding.folder))} /> }
        : renaming ? { path: renaming, folder: false, field: <NameField key={renaming} initial={nameOf(renaming)} hint="New name" onDone={(text) => (text === null ? (setRenaming(null), setNote(null), focusList()) : void rename(renaming, text))} /> } : null}
      onPress={press} onOpen={openEntry} onKey={onListKey} empty={empty}
      onMenu={(entry, x, y) => { if (entry && !chosen.includes(entry.path)) choose(entry.path); setMenu({ kind: "entry", x, y, entry }); }}
    />
  );
  const shownPreview =
    !preview || showChanged || machine ? null
    : saved ? <LookInside entry={saved} look={look} title="What you are saving" />
    : leadEntry && !opens(leadEntry) && !problem ? <LookInside entry={leadEntry} look={look} /> : null;
  const middle = showChanged && repo ? (
    repo.index.files.length ? <ChangedFiles root={repo.root} files={repo.index.files} editedBy={editedBy?.root === repo.root ? editedBy.by : null} chosen={changedNow} onChoose={setChangedFile} onOpen={openChange} />
      : <p className="flex-1 px-6 py-10 text-center text-[13px] text-cs-muted">Nothing has changed since the last commit.</p>
  ) : <>{rows}{shownPreview}</>;
  const saveField = saving ? (
    <label className="flex items-center gap-3 text-[13px]">
      <span className="shrink-0 text-cs-muted">{words.saveAs}</span>
      <input
        autoFocus aria-label="Name" data-files-name value={name} maxLength={255} spellCheck={false} onFocus={(event) => { const end = event.currentTarget.value.lastIndexOf("."); event.currentTarget.setSelectionRange(0, end > 0 ? end : event.currentTarget.value.length); }}
        onChange={(event) => { setNote(null); setName(event.target.value); }} ref={(element) => keysFor(element, (event) => { if (event.key === "Enter") { event.preventDefault(); if (!main.off) main.run(); } })}
        className={`h-[30px] min-w-0 flex-1 border border-cs-line bg-cs-canvas px-2.5 outline-none focus:border-cs-local ${soft}`}
      />
    </label>
  ) : null;
  // The machine stands above its places. Without room for them it is part of the title.
  const heading = (align: string) => <h1 id="files-window-title" className={`min-w-0 truncate font-semibold ${align}`}>{title}{machine ? <span className="@min-[620px]:sr-only"> on {machine.name}</span> : null}</h1>;
  const sidePlaces = <Places look={look} machine={machine?.name} places={places} projects={own} pinned={machine ? [] : pinned} spot={loaded?.spot ?? spot} onGo={(path) => { setQuery(""); go(path); }} />;
  const newFolder = (label: ReactNode, className: string) => <button type="button" disabled={!here || showChanged} onClick={() => setAdding({ folder: true })} className={className}>{label}</button>;

  return createPortal(
    <InDialog.Provider value={true}>
      <div className="fixed inset-0 grid place-items-center bg-black/55 p-5" style={{ zIndex: LAYER.dialog }} onPointerDown={(event) => { if (event.target === event.currentTarget) onAnswer(null); }}>
        <div
          ref={(element) => { panel.current = element; keysFor(element, onKey); }} role="dialog" aria-modal="true" aria-labelledby="files-window-title" tabIndex={-1} data-files-window={use} data-look={look}
          style={{ borderRadius: round, ...PLAIN }}
          className={`@container relative flex h-[min(620px,100%)] w-[min(940px,100%)] flex-col overflow-hidden border border-cs-line bg-cs-raised font-sans text-cs-text shadow-[0_24px_80px_#000000a6] outline-none ${dropping ? "ring-2 ring-cs-local" : ""}`}
        >
          {look === "windows" ? (
            <>
              <header className="flex h-[34px] shrink-0 items-center gap-2 bg-cs-side pl-3 pr-1 text-xs"><ShellIcon name="folder" size={15} className="text-cs-muted" />{heading("flex-1 text-xs !font-normal")}{close}</header>
              <div className="flex h-[46px] shrink-0 items-center gap-1 bg-cs-side pl-2 pr-3">
                {back}{forward}{tool("send", "Up", () => act("up"), !here || parentPath(here) === here)}{tool("refresh", "Refresh", again)}
                {pathField ?? <div className="flex h-[30px] min-w-0 flex-1 items-center gap-2 rounded border border-cs-line bg-cs-canvas pl-2.5 pr-1 text-[13px]"><ShellIcon name="screen" size={14} className="shrink-0 text-cs-muted" />{trailOf(">", 4, here ? <><button type="button" onClick={() => go(COMPUTER)} className="shrink-0 cursor-default rounded px-1 text-cs-muted outline-none hover:bg-cs-selected focus-visible:ring-1 focus-visible:ring-cs-local">{words.computer}</button><span aria-hidden className="text-xs text-cs-faint">{">"}</span></> : null)}</div>}
                <span className="w-1.5" />
                {search("w-[196px] shrink @max-[620px]:hidden")}
              </div>
              <div className="flex h-[42px] shrink-0 items-center gap-1.5 border-b border-cs-line px-2 text-[13px]">
                {newFolder(<><ShellIcon name="folderPlus" size={16} />{words.newFolder}</>, "flex h-[30px] cursor-default items-center gap-2 rounded px-2 outline-none focus-visible:ring-1 focus-visible:ring-cs-local enabled:hover:bg-cs-selected disabled:opacity-40")}
                {machine ? null : <button type="button" disabled={!here || showChanged} onClick={() => setAdding({ folder: false })} className="flex h-[30px] cursor-default items-center gap-2 rounded px-2 outline-none focus-visible:ring-1 focus-visible:ring-cs-local enabled:hover:bg-cs-selected disabled:opacity-40"><ShellIcon name="filePlus" size={16} />{words.newFile}</button>}
                <span className="flex-1" />{which}{view}{more}
              </div>
            </>
          ) : look === "mac" && !browsing ? <header className="flex h-[34px] shrink-0 items-center justify-center border-b border-cs-line px-4 text-[13px]">{heading("")}</header> : null}
          <div className="flex min-h-0 flex-1">
            <div className={`hidden shrink-0 flex-col border-r border-cs-line p-2 @min-[620px]:flex ${look === "ubuntu" ? "w-[204px] bg-cs-side" : look === "mac" ? "w-[190px] bg-cs-side" : "w-[190px]"}`}>
              {look === "ubuntu" ? <header className="flex h-9 shrink-0 items-center pb-1.5 text-[13px]">{tool("search", "Search", () => searchBox.current?.focus())}{heading("flex-1 text-center")}<span className="w-[30px]" /></header> : null}
              {sidePlaces}
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              {look === "mac" ? (
                <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-cs-line px-3">
                  <span className="flex shrink-0 items-center rounded-lg bg-cs-selected/60">{back}{forward}</span>
                  {pathField ?? (
                    <button type="button" aria-label={`${spotName}. Folders above`} disabled={crumbs.length < 2} onClick={(event) => below(event, "above")} className="flex min-w-0 cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-semibold outline-none focus-visible:ring-1 focus-visible:ring-cs-local enabled:hover:bg-cs-selected"><span className="min-w-0 truncate">{spotName}</span>{crumbs.length > 1 ? <ShellIcon name="down" size={12} className="shrink-0 text-cs-muted" /> : null}</button>
                  )}
                  {pathField ? null : <span className="flex-1" />}
                  {browsing ? <span className="sr-only">{heading("")}</span> : null}
                  {which}{view}{more}{search("w-[150px] shrink @max-[560px]:hidden")}{browsing ? close : null}
                </div>
              ) : look === "ubuntu" ? (
                <div className="flex h-12 shrink-0 items-center gap-1 px-2">
                  {back}{forward}
                  {pathField ?? <div className="flex h-[34px] min-w-0 flex-1 items-center gap-1.5 rounded-[9px] bg-cs-selected/70 pl-3 pr-1 text-[13px]"><ShellIcon name={here && home && isEqualOrInside(here, home) ? "home" : "drive"} size={14} className="shrink-0 text-cs-muted" />{trailOf("/", 4)}{more}</div>}
                  {which}{tool("folderPlus", words.newFolder, () => setAdding({ folder: true }), !here || showChanged)}{view}{close}
                </div>
              ) : null}
              {look === "ubuntu" ? <div className={query ? "px-3 pb-2" : "h-0 overflow-hidden px-3 focus-within:h-auto focus-within:overflow-visible focus-within:pb-2"}>{search("w-full")}</div> : null}
              <div className="flex min-h-0 flex-1">{middle}</div>
              {looked?.cut || loaded?.cut ? <p className="shrink-0 px-4 py-1 text-xs text-cs-faint">{looked ? "There may be more. Type more of the name." : `Only the first ${loaded!.entries.length.toLocaleString("en-US")} are shown.`}</p> : null}
              {look === "mac" ? <div className="flex h-7 shrink-0 items-center gap-1.5 border-t border-cs-line px-3 text-xs"><ShellIcon name={here && home && isEqualOrInside(here, home) ? "home" : "drive"} size={12} className="shrink-0 text-cs-muted" />{trailOf(">", 6)}</div> : null}
            </div>
          </div>
          <footer className={`flex shrink-0 flex-col gap-2.5 border-t border-cs-line ${look === "windows" ? "bg-cs-side p-3" : look === "ubuntu" ? "p-2.5" : "p-3"}`}>
            {saveField}
            {question ? (
              <div role="alertdialog" aria-label="Delete for good?" className="flex items-center gap-2.5">
                <p title={question.text} className="min-w-0 flex-1 truncate text-xs text-cs-wait">{question.text}</p>
                {button("Keep", () => { setQuestion(null); focusList(); }, "side", false, { "data-files-keep": "" })}
                {button(question.yes, () => { setQuestion(null); void attempt(question.run); focusList(); }, "main")}
              </div>
            ) : <div className="flex items-center gap-2.5">
              {look === "mac" && !showChanged && use !== "files" ? button(words.newFolder, () => setAdding({ folder: true }), "line", !here) : null}
              <p role="status" data-files-note title={said.text} className={`min-w-0 flex-1 truncate text-xs ${said.bad ? "text-cs-wait" : "text-cs-muted"}`}>{said.text}</p>
              {spec.mainFirst ? [...answers].reverse() : answers}
            </div>}
          </footer>
        </div>
      </div>
      {menu ? <ExplorerMenu x={menu.x} y={menu.y} width={250} ariaLabel={menu.kind === "view" ? "View" : menu.kind === "above" ? "Folders above" : "File actions"} items={menuItems(menu)} onPick={(id) => onPick(menu, id)} onClose={() => { setMenu(null); }} /> : null}
    </InDialog.Provider>,
    document.body,
  );
}

/** Shades of the theme's own text and background, so the window has no color of its own on any theme. */
const PLAIN = {
  "--files-chosen": "color-mix(in srgb, var(--color-cs-text) 13%, var(--color-cs-raised))",
  "--color-cs-local": "var(--color-cs-muted)",
  "--color-cs-wait": "var(--color-cs-text)",
} as CSSProperties;

const problemIn = (name: string) => validateFileName(name, [])?.severity === "error" || /[/\\]/.test(name);

function fileLabel(action: string | undefined, count: number, open: string, look: Look): string {
  if (!action) return open;
  return count > 1 ? `${action} ${count} ${look === "windows" ? "files" : "Files"}` : action;
}

/** Tab goes round inside the window. */
function keepInside(event: KeyboardEvent, panel: HTMLElement | null) {
  const all = [...(panel?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]') ?? [])].filter((element) => element.offsetParent !== null);
  const at = all.indexOf(document.activeElement as HTMLElement);
  const next = event.shiftKey ? (at <= 0 ? all.length - 1 : -1) : at === all.length - 1 || at < 0 ? 0 : -1;
  if (next < 0 || !all[next]) return;
  event.preventDefault();
  all[next].focus();
}

function Problem({ problem, onMake, onSystem }: { problem: FolderProblem; onMake?: () => void; onSystem?: () => void }) {
  const text =
    problem.kind === "denied" ? `The system did not let Fibril read ${nameOf(problem.path)}.${FILE_MANAGER === "Finder" ? " You can allow it in System Settings, Privacy & Security, Files & Folders." : ""}`
    : problem.kind === "missing" ? `There is no folder called ${nameOf(problem.path)} here.`
    : problem.path;
  const link = "h-[30px] cursor-default rounded-lg border border-cs-line px-3 font-medium text-cs-text outline-none hover:bg-cs-selected focus-visible:ring-1 focus-visible:ring-cs-local";
  return (
    <div role="alert" className="px-8 py-10 text-center text-[13px] leading-5 text-cs-muted">
      <p className="cs-selectable break-words">{text}</p>
      <p className="flex justify-center gap-2 pt-3">
        {onMake ? <button type="button" onClick={onMake} className={link}>Make this folder</button> : null}
        {problem.kind === "denied" && onSystem ? <button type="button" onClick={onSystem} className={link}>Use the system's own window</button> : null}
      </p>
    </div>
  );
}

/** A name typed right in the list. Enter keeps it, Escape stops. */
function NameField({ initial, hint, onDone }: { initial: string; hint: string; onDone: (name: string | null) => void }) {
  const [text, setText] = useState(initial);
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <input
        autoFocus aria-label={hint} data-files-naming value={text} maxLength={255} spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(event) => setText(event.target.value)}
        onFocus={(event) => { const end = initial.lastIndexOf("."); event.currentTarget.setSelectionRange(0, end > 0 ? end : initial.length); }}
        onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
        ref={(element) => keysFor(element, (event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          onDone(event.key === "Enter" ? text : null);
        })}
        className="h-6 w-[190px] rounded border border-cs-local bg-cs-canvas px-1.5 text-[13px] font-normal text-cs-text outline-none"
      />
      <span className="truncate text-xs font-normal text-cs-faint">{initial ? "Enter saves it" : "Enter adds it"}, Esc stops</span>
    </span>
  );
}
