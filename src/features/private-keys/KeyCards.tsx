import { invoke } from "@tauri-apps/api/core";
import { useState, type FormEvent } from "react";
import { parseRemotePath } from "../connections/model/remoteProjects";
import { machineName } from "../connections/model/runsOn";
import { askMachine } from "../source-control/model/askMachine";
import { answered, type KeyRequest, useKeyRequests } from "./keyRequests";
import { useKeyRequestsThere } from "./keysThere";
import { pastedSecretReference } from "./pastedSecret";

/** Writes the key where the agent of the chat in `cwd` can read it: here, or on its machine. */
export function saveKey(value: string, cwd = ""): Promise<string> {
  const there = parseRemotePath(cwd);
  return there ? askMachine<string>(there.environmentId, "keys", "keys.save", { value }) : invoke<string>("private_key_save", { value });
}
const BUTTON = "h-7 rounded-md px-2.5 text-[12px] outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-40";

/** The keys this chat's agent asks for, over the message box. */
export function KeyCards({ chat, cwd, onAnswer }: { chat: string; /** The chat's folder: its agent can run on a machine. */ cwd?: string; onAnswer: (text: string) => unknown }) {
  const [there, drop] = useKeyRequestsThere(chat, cwd);
  return [
    ...useKeyRequests(chat).map((request) => <KeyCard key={request.id} request={request} onAnswer={onAnswer} onDone={answered} />),
    ...there.map((request) => <KeyCard key={request.id} request={request} cwd={cwd} onAnswer={onAnswer} onDone={drop} />),
  ];
}

function KeyCard({ request: { id, name, reason }, cwd = "", onAnswer, onDone }: { request: KeyRequest; cwd?: string; onAnswer: (text: string) => unknown; onDone: (id: string) => void }) {
  const environmentId = parseRemotePath(cwd)?.environmentId;
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The file a message could not take. It is not written a second time. */
  const [file, setFile] = useState<string | null>(null);
  const tell = async (text: string) => {
    if ((await onAnswer(text)) === false) return setProblem("The chat could not take it just now. Try again in a moment.");
    onDone(id);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || (!value.trim() && !file)) return;
    setBusy(true);
    setProblem(null);
    try {
      const path = file ?? (await saveKey(value, cwd));
      setFile(path);
      setValue("");
      await tell(pastedSecretReference(name, path));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };
  return (
    <form data-key-card onSubmit={save} className="mb-2 flex flex-col gap-2 rounded-xl border border-content/12 bg-content/3 p-3 text-[13px]" autoComplete="off">
      <p><span className="font-medium">The agent asks for a key: </span><code>{name}</code></p>
      <p className="text-content/60">{reason}</p>
      <div className="flex items-center gap-2">
        <input type="password" autoComplete="off" spellCheck={false} aria-label={name} placeholder={file ? "Saved" : "Paste the key"} disabled={busy || !!file} value={value} onChange={(event) => setValue(event.target.value)} className="h-7 min-w-0 flex-1 rounded-md border border-content/12 bg-transparent px-2 outline-none focus:border-accent" />
        <button type="button" disabled={busy} onClick={() => void tell(`I am not giving you ${name}. Go on without it, or say what cannot be done.`)} className={`${BUTTON} hover:bg-content/8`}>Not now</button>
        <button disabled={busy || (!value.trim() && !file)} className={`${BUTTON} bg-content text-background-base`}>Save</button>
      </div>
      <p className="text-[11px] text-content/45">It stays out of the chat. For a day it lies in a file {environmentId ? `on ${machineName(environmentId)} ` : ""}that only your user can read, and the agent&apos;s commands can read it too.</p>
      {problem ? <p role="alert" className="text-[12px] text-red-400">{problem}</p> : null}
    </form>
  );
}
