import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { open } from "../../../platform/tauri/dialogs";
import { cloneRepo, gitBranches, gitOrigin, homeDir } from "../../../platform/tauri/fs";
import { useRemoteMachines } from "../../connections/model/connections";
import { machineName, projectOn, saveRunsOn, useRunsOn } from "../../connections/model/runsOn";
import { prettyCwd, projectKey, projectName } from "../../../shared/lib/paths";
import { LAYER } from "../../../shared/lib/layers";
import { InDialog } from "../../../shared/ui/Popover";
import { saveTabGroupLabel } from "../../workspace/model/tabGroups";
import { ShellIcon, type ShellIconName } from "./ShellIcon";

/** What the window is filled in with when something else opens it. */
export type NewProjectStart = {
  /** A machine's environment, or "" for this computer. */
  on?: string;
  /** A project that is somewhere else, to bring there. */
  from?: { path: string; name: string };
};
type Start = "folder" | "github" | "empty";
const STARTS: [Start, ShellIconName, string, string][] = [
  ["folder", "folder", "A folder", "Any folder. Git is optional."],
  ["github", "repo", "A repo from GitHub", "Cloned to a folder you choose."],
  ["empty", "chat", "Nothing yet", "Only chats, instructions and files."],
];
const PLACE_KEY = "fibril.projectsFolder";
const placeKey = (on: string) => (on ? `${PLACE_KEY}:${on}` : PLACE_KEY);

/** `owner/name` or a full address, as something git can clone. */
export function repoUrl(text: string): string | null {
  const value = text.trim().replace(/\/+$/, "");
  if (/^[\w.-]+\/[\w.-]+$/.test(value) && !/^\.+\//.test(value)) return `https://github.com/${value}`;
  return /^(https:\/\/|git@|ssh:\/\/)\S+$/.test(value) ? value : null;
}
export const folderName = (name: string) => name.trim().toLowerCase().replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60);

export function NewProjectDialog({ given, onCreate, onClose, onAddMachine }: {
  given?: NewProjectStart; onCreate: (path: string) => void; onClose: () => void;
  /** Opens the settings where machines are added. */
  onAddMachine: () => void;
}) {
  const { machines, loaded } = useRemoteMachines();
  const standard = useRunsOn();
  const [wanted, setOn] = useState(given?.on ?? standard);
  const machine = machines.find((entry) => entry.environmentId === wanted);
  // One that was removed meanwhile leaves this computer.
  const on = loaded && !machine ? "" : wanted;
  const [keep, setKeep] = useState(false);
  const [start, setStart] = useState<Start>("folder");
  const [folder, setFolder] = useState("");
  const [parent, setParent] = useState("");
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [git, setGit] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const named = useRef(false);
  useEffect(() => {
    setFolder("");
    setError("");
    let kept: string | null = null;
    try {
      kept = localStorage.getItem(placeKey(on));
    } catch {
      /* the default */
    }
    if (kept) setParent(kept);
    else if (on) setParent("~/Projects");
    else void homeDir().then((home) => setParent(`${home}/Projects`));
  }, [on]);
  const from = given?.from;
  useEffect(() => {
    if (!from) return;
    let live = true;
    // The machine clones it with its own sign-in.
    void gitOrigin(from.path).catch(() => null).then((origin) => {
      if (!live || !origin) return;
      setStart("github");
      setUrl(origin);
    });
    return () => { live = false; };
  }, [from]);
  const suggestion = start === "folder" ? (folder ? projectName(folder) : "") : start === "github" ? (repoUrl(url)?.replace(/\.git$/, "").split(/[/:]/).pop() ?? "") : "";
  useEffect(() => {
    if (!named.current) setName(suggestion);
  }, [suggestion]);
  useEffect(() => {
    setGit(null);
    if (start !== "folder" || !folder || on) return;
    let live = true;
    gitBranches(folder).then((found) => live && setGit(!!found.current || found.branches.length > 0 || !!found.detached), () => live && setGit(false));
    return () => { live = false; };
  }, [folder, start, on]);
  const choose = async () => {
    const picked = await open({
      directory: true, multiple: false, title: start === "folder" ? "Choose a folder" : "Where it goes", forProject: start === "folder", defaultPath: folder || (start === "folder" && machine ? "" : parent) || undefined,
      ...(machine ? { machine } : {}),
    });
    if (typeof picked !== "string") return;
    setError("");
    if (start === "folder") return setFolder(picked);
    setParent(picked);
    try {
      localStorage.setItem(placeKey(on), picked);
    } catch {
      /* asked again next time */
    }
  };
  const target = start === "folder" ? folder : start === "github" ? `${parent}/${suggestion || "repo"}` : `${parent}/${folderName(name) || "new-project"}`;
  const ready = !busy && !!name.trim() && (start === "folder" ? !!folder : start === "github" ? !!repoUrl(url) && !!parent : !!parent && !!folderName(name));
  const create = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const path = on
        ? await projectOn(on, start === "folder" ? { folder } : start === "github" ? { url: repoUrl(url)!, parent } : { name: folderName(name), parent })
        : start === "folder" ? folder : start === "github" ? await cloneRepo(repoUrl(url)!, parent) : await invoke<string>("project_folder_create", { parent, name: folderName(name) });
      if (name.trim() !== projectName(path)) saveTabGroupLabel(projectKey(path), name.trim());
      if (keep) saveRunsOn(on);
      onCreate(path);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };
  const nameField = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => before?.focus?.();
  }, []);
  return createPortal(
    <InDialog.Provider value={true}>
      <div className="cs-scroll fixed inset-0 grid place-items-center overflow-y-auto bg-black/55 p-6" style={{ zIndex: LAYER.dialog }} onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div
        ref={panel} role="dialog" aria-modal="true" aria-label="New project" tabIndex={-1}
        onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented && !busy) { event.stopPropagation(); onClose(); } }}
        className="w-[min(600px,100%)] rounded-2xl border border-cs-line bg-cs-raised text-cs-text shadow-[0_24px_80px_#000000a6] outline-none"
      >
      <form data-new-project onSubmit={(event) => { event.preventDefault(); void create(); }} className="px-7 pb-7 pt-6">
        <header className="flex items-center pb-5">
          <h1 className="flex-1 text-xl font-semibold tracking-[-0.01em]">New project</h1>
          <button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="-mr-1.5 grid size-8 cursor-default place-items-center rounded-md text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name="x" size={16} /></button>
        </header>
        {/* One computer: nothing to choose. Another is added under Settings, Machines. */}
        {machines.length ? <><Label>Runs on</Label>
        <div role="radiogroup" aria-label="Runs on" className="flex flex-wrap items-center gap-1.5">
          {[{ environmentId: "", name: "This computer" }, ...machines].map(({ environmentId, name: label }) => (
            <button key={environmentId} type="button" role="radio" aria-checked={on === environmentId} disabled={busy} onClick={() => { setOn(environmentId); setKeep(false); }} className={`flex h-9 max-w-60 cursor-default items-center gap-2 rounded-lg border px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${on === environmentId ? "border-cs-muted bg-cs-selected font-medium" : "border-cs-line text-cs-muted hover:text-cs-text"}`}>
              <ShellIcon name={environmentId ? "machine" : "screen"} size={15} />
              <span className="truncate">{label}</span>
            </button>
          ))}
          <button type="button" disabled={busy} onClick={onAddMachine} className="flex h-9 cursor-default items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name="plus" size={14} />Add a machine</button>
        </div></> : null}
        {machines.length && (on !== standard || on) ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-[13px] leading-[19px] text-cs-muted">
            {on ? <span>Its chats go on when this computer is off, with the models of {machineName(on)}.</span> : null}
            {on !== standard ? (
              <label className="flex cursor-default items-center gap-2 text-cs-text">
                <input type="checkbox" checked={keep} disabled={busy} onChange={(event) => setKeep(event.target.checked)} className="accent-[var(--color-cs-text)]" />
                Use {on ? machineName(on) : "this computer"} for everything new
              </label>
            ) : null}
          </div>
        ) : null}
        <Label>Start from</Label>
        <div role="radiogroup" aria-label="Start from" className="overflow-hidden rounded-[10px] border border-cs-line">
          {STARTS.map(([id, icon, title, text]) => (
            <button key={id} type="button" role="radio" aria-checked={start === id} disabled={busy} onClick={() => { setStart(id); setError(""); if (id === "empty") nameField.current?.focus(); }} className={`flex h-[58px] w-full cursor-default items-center gap-3.5 border-b border-cs-line px-4 text-left outline-none last:border-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cs-local ${start === id ? "bg-cs-selected" : "hover:bg-cs-selected/40"}`}>
              <ShellIcon name={icon} size={17} className={start === id ? "" : "text-cs-muted"} />
              <span className="flex-1"><span className="block text-sm font-medium leading-5">{title}</span><span className="block text-[13px] leading-[19px] text-cs-muted">{text}</span></span>
              {start === id ? <ShellIcon name="check" size={15} /> : null}
            </button>
          ))}
        </div>
        {start === "github" ? (
          <>
            <Label>Repo</Label>
            <input autoFocus value={url} disabled={busy} onChange={(event) => { setUrl(event.target.value); setError(""); }} placeholder="owner/name or its address" aria-label="Repo" spellCheck={false} className="h-10 w-full rounded-lg border border-cs-line bg-cs-canvas px-3 font-mono text-xs outline-none placeholder:text-cs-faint focus:border-cs-local" />
          </>
        ) : null}
        <Label>Folder</Label>
        <div className="flex h-10 items-center gap-2.5 rounded-lg border border-cs-line bg-cs-canvas pl-3 pr-1.5">
          <ShellIcon name="folder" size={15} className="text-cs-muted" />
          <span className={`min-w-0 flex-1 truncate font-mono text-xs ${start === "folder" && !folder ? "text-cs-faint" : ""}`} title={target}>{start === "folder" && !folder ? "No folder chosen" : `${on ? `${machineName(on)}:` : ""}${prettyCwd(target)}`}</span>
          <button type="button" disabled={busy} onClick={() => void choose()} className="h-7 cursor-default rounded-md px-2 text-[13px] font-medium outline-none hover:bg-cs-selected focus-visible:ring-2 focus-visible:ring-cs-local">Choose</button>
        </div>
        <Label>Name</Label>
        <input ref={nameField} value={name} disabled={busy} onChange={(event) => { named.current = !!event.target.value; setName(event.target.value); }} aria-label="Name" autoCapitalize="off" maxLength={60} className="h-10 w-full rounded-lg border border-cs-line bg-cs-canvas px-3 text-sm outline-none focus:border-cs-local" />
        <div className="min-h-[52px] pt-4 text-[13px] leading-[19px] text-cs-muted">
          {error ? <p role="alert" className="cs-selectable break-words text-cs-wait">{error}</p>
            : busy && start === "github" ? <p role="status">Cloning{on ? ` on ${machineName(on)}` : ""}. A large repo takes a while.</p>
            : on && start === "github" ? <p>{machineName(on)} clones it with its own git sign-in.</p>
            : (start === "folder" && git === false) || start === "empty" ? <p className="flex gap-2.5"><ShellIcon name="branch" size={13} className="mt-0.5" />No git here, so chats have no branch menu. It appears if you run git init later.</p> : null}
        </div>
        <footer className="flex justify-end gap-2 pt-1">
          <button type="button" disabled={busy} onClick={onClose} className="h-[34px] cursor-default rounded-lg px-4 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local">Cancel</button>
          <button type="submit" disabled={!ready} className="h-[34px] cursor-default rounded-lg bg-cs-text px-3.5 text-[13px] font-medium text-cs-canvas outline-none focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40">{busy ? "Creating…" : "Create project"}</button>
        </footer>
      </form>
      </div>
      </div>
    </InDialog.Provider>,
    document.body,
  );
}
const Label = ({ children }: { children: ReactNode }) => <p className="pb-2 pt-5 text-[13px] font-medium first-of-type:pt-0">{children}</p>;
