import { open } from "../../../platform/tauri/dialogs";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { readTextFile } from "../../../platform/tauri/fs";
import { agentsMdBesideClaudeMd, setAgentsMdBesideClaudeMd } from "../../project-context/model/instructions";
import { ContextFileConflict, readProjectContext, saveProjectContext } from "../../project-context/model/projectContext";
import { estimateTokens } from "../../session-preamble/model/preamble";
import { PINNED_CHANGE, pinnedFiles, savePinnedFiles, type PinnedFile } from "../model/pinnedFiles";
import { shortPath } from "../model/work";
import { remoteMachineFor } from "../../connections/model/connections";
import { parseRemotePath, remotePath } from "../../connections/model/remoteProjects";
import { Switch } from "./SettingsPages";
import { ShellIcon } from "./ShellIcon";

const size = (bytes: number) => (bytes < 1000 ? `${bytes} bytes` : bytes < 100_000 ? `${(bytes / 1000).toFixed(1).replace(/\.0$/, "")} KB` : `${Math.round(bytes / 1000)} KB`);
const bytesOf = (path: string) => readTextFile(path).then((text) => new TextEncoder().encode(text).length, () => null);

/** What every new chat in a project is told, and which files go with it. */
export function ProjectInstructions({ path, name, onOpenFile }: { path: string; name: string; onOpenFile: (path: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const saved = useRef({ text: "", hash: "" });
  const live = useRef("");
  const load = useCallback(() => {
    readProjectContext(path, "notes.md").then(
      (file) => { saved.current = { text: file.text ?? "", hash: file.hash }; live.current = file.text ?? ""; setText(file.text ?? ""); setStatus(file.text ? "Saved" : ""); },
      (error) => setStatus(`Could not be read: ${String(error)}`),
    );
  }, [path]);
  useEffect(load, [load]);
  const save = useCallback(async () => {
    const next = live.current;
    if (next === saved.current.text) return;
    setStatus("Saving…");
    try {
      const hash = await saveProjectContext(path, "notes.md", next, saved.current.hash);
      saved.current = { text: next, hash };
      setStatus(live.current === next ? "Saved" : "");
    } catch (error) {
      setStatus(error instanceof ContextFileConflict ? "Changed in another window" : `Not saved: ${String(error)}`);
    }
  }, [path]);
  useEffect(() => {
    if (text === null || text === saved.current.text) return;
    const timer = window.setTimeout(() => void save(), 700);
    return () => window.clearTimeout(timer);
  }, [text, save]);
  // Leaving the page keeps what was typed a moment ago.
  useEffect(() => () => void save(), [save]);

  const [pins, setPins] = useState<PinnedFile[]>(() => pinnedFiles(path));
  const [sizes, setSizes] = useState<Record<string, number | null>>({});
  const [both, setBoth] = useState(agentsMdBesideClaudeMd);
  const repo = [`${path}/AGENTS.md`, `${path}/CLAUDE.md`];
  const paths = [...repo, ...pins.map((pin) => pin.path)].join("\n");
  useEffect(() => {
    const read = () => setPins(pinnedFiles(path));
    window.addEventListener(PINNED_CHANGE, read);
    return () => window.removeEventListener(PINNED_CHANGE, read);
  }, [path]);
  useEffect(() => {
    let on = true;
    void Promise.all(paths.split("\n").map(async (file) => [file, await bytesOf(file)] as const)).then((all) => on && setSizes(Object.fromEntries(all)));
    return () => { on = false; };
  }, [paths]);
  const there = parseRemotePath(path);
  const [note, setNote] = useState("");
  const pin = async () => {
    setNote("");
    const machine = there && (await remoteMachineFor(there.environmentId));
    if (there && !machine) return setNote("That machine is not connected.");
    const picked = await open({ multiple: true, directory: false, defaultPath: there?.hostPath ?? path, title: "Pin a file", action: "Pin", ...(machine ? { machine } : {}) });
    const all = (Array.isArray(picked) ? picked : picked ? [picked] : []).map((file) => (there ? remotePath(there.environmentId, file) : file));
    // A machine only hands out what is in its projects.
    const files = there ? all.filter((file) => file.startsWith(`${path}/`)) : all;
    if (files.length < all.length) setNote(`Only files in ${name} can be pinned here.`);
    const next = files.filter((file) => !pins.some((entry) => entry.path === file) && !repo.includes(file));
    if (next.length) savePinnedFiles(path, [...pins, ...next.map((file) => ({ path: file, on: true }))]);
  };
  const row = (file: string, note: ReactNode, end: ReactNode) => (
    <li key={file} data-context-file={file} className="flex h-11 items-center gap-3 border-b border-cs-line">
      <ShellIcon name="file" size={14} className="text-cs-muted" />
      <button type="button" title={file} onClick={() => onOpenFile(file)} className="min-w-0 flex-1 cursor-default truncate text-left font-mono text-xs outline-none hover:underline focus-visible:underline">{file.startsWith(`${path}/`) ? file.slice(path.length + 1) : shortPath(file)}</button>
      <span className="shrink-0 text-xs text-cs-muted">{note}</span>
      {end}
    </li>
  );
  const here = repo.filter((file) => sizes[file] != null);
  const both_ = here.length === 2;
  const tokens = estimateTokens(text ?? "");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_260px] gap-12 pt-7 @max-3xl:grid-cols-1">
      <div className="min-w-0">
        <h2 className="pb-2.5 text-sm font-medium" id="project-instructions-title">Instructions for every chat in {name}</h2>
        <textarea
          aria-labelledby="project-instructions-title" value={text ?? ""} disabled={text === null} onChange={(event) => { live.current = event.target.value; setText(event.target.value); setStatus(""); }} onBlur={() => void save()}
          placeholder="Say how you want work done here. For example: run the tests before you say it is done."
          className="cs-scroll min-h-[210px] w-full resize-y rounded-[10px] border border-cs-line bg-cs-raised px-4 py-4 text-sm leading-[24px] outline-none placeholder:text-cs-faint focus:border-cs-local"
        />
        <p className="flex pt-1.5 text-xs text-cs-faint"><span className="flex-1">{tokens ? `About ${tokens < 100 ? tokens : Math.round(tokens / 10) * 10} tokens in each new chat` : there ? "Kept on this computer, and sent along with each new chat" : "Kept on this computer, not in the repo"}</span><span role="status">{status === "Changed in another window" ? <button type="button" onClick={load} className="underline">Changed in another window. Load that one</button> : status}</span></p>
        <h2 className="pb-2 pt-7 text-sm font-medium">Files read with them</h2>
        <ul className="border-t border-cs-line">
          {here.map((file) => row(file, `in the ${file.endsWith("AGENTS.md") && both_ ? "repo, for Claude Code too" : "repo"}, ${size(sizes[file]!)}`, file.endsWith("AGENTS.md") && both_
            ? <Switch label="Claude Code reads AGENTS.md beside CLAUDE.md" on={both} onChange={(on) => { setAgentsMdBesideClaudeMd(on); setBoth(on); }} />
            : <span className="w-8 text-right text-xs text-cs-faint" title="The harness reads this file by itself.">always</span>))}
          {pins.map((file) => row(file.path, sizes[file.path] === null ? <span className="text-cs-wait">not found</span> : `pinned by you${sizes[file.path] ? `, ${size(sizes[file.path]!)}` : ""}`, (
            <>
              <Switch label={`Give new chats ${shortPath(file.path)}`} on={file.on} onChange={(on) => savePinnedFiles(path, pins.map((entry) => (entry.path === file.path ? { ...entry, on } : entry)))} />
              <button type="button" aria-label={`Unpin ${shortPath(file.path)}`} onClick={() => savePinnedFiles(path, pins.filter((entry) => entry.path !== file.path))} className="-mr-1 grid size-6 cursor-default place-items-center rounded text-cs-faint outline-none hover:text-cs-text focus-visible:text-cs-text"><ShellIcon name="x" size={12} /></button>
            </>
          )))}
        </ul>
        <button type="button" onClick={() => void pin()} className="flex h-11 cursor-default items-center gap-3 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:text-cs-local"><ShellIcon name="plus" size={14} />Pin a file</button>
        {note ? <p role="status" className="text-xs text-cs-wait">{note}</p> : null}
      </div>
      <aside className="text-[13px] leading-[18px]">
        <h2 className="pb-3.5 text-sm font-medium">How each harness gets them</h2>
        {[["Pi", "Added to its system prompt"], ["Claude Code", "Added to its system prompt"], ["Codex", "Sent as developer instructions"], ["Other harnesses", "Sent with the first message. ACP has no standard for this yet."]].map(([who, how]) => (
          <div key={who} className="pb-3.5"><p>{who}</p><p className="text-cs-muted">{how}</p></div>
        ))}
        <p className="text-cs-muted">If a model's context is too small, pinned files are skipped and the chat says what was left out. A change reaches new chats only.</p>
      </aside>
    </div>
  );
}
