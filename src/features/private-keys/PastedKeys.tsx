import { useState } from "react";
import { parseRemotePath } from "../connections/model/remoteProjects";
import { machineName } from "../connections/model/runsOn";
import { saveKey } from "./KeyCards";
import { type PastedSecret, pastedSecretReference, uniquePastedSecretName } from "./pastedSecret";

const BUTTON = "h-6 rounded-md px-2 text-[11px] outline-none hover:bg-content/8 focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-40";
export type HeldKeys = readonly (PastedSecret & { text: string })[];

/** Keys that were pasted and are held back from the message until the person says how they go in. */
export function PastedKeys({ keys, cwd = "", canSave = true, onInsert, onDrop }: { keys: HeldKeys; /** Where the agent works. For one on a machine the file is written there. */ cwd?: string; /** False where the agent could not read the file. */ canSave?: boolean; onInsert: (text: string, used: HeldKeys) => void; onDrop: () => void }) {
  const environmentId = parseRemotePath(cwd)?.environmentId;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const taken = new Set<string>();
      const lines: string[] = [];
      for (const { name, value } of keys) {
        const own = uniquePastedSecretName(name, taken);
        taken.add(own);
        lines.push(pastedSecretReference(own, await saveKey(value, cwd)));
      }
      onInsert(lines.join("\n"), keys);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };
  return (
    <div data-pasted-keys role="group" aria-label="Pasted keys" className="mx-3 mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-400/30 px-2 py-1.5 text-[12px]">
      <span className="min-w-0 flex-1">{keys.length === 1 ? "A key was" : `${keys.length} keys were`} kept out of the message: <code>{keys.map((key) => key.name).join(", ")}</code></span>
      {canSave ? <button type="button" disabled={busy} onClick={() => void save()} title={`In a file ${environmentId ? `on ${machineName(environmentId)} that ` : ""}only your user can read, for a day. The message gets its path.`} className={`${BUTTON} bg-content/10`}>Save privately</button> : null}
      <button type="button" disabled={busy} onClick={() => onInsert(keys.map((key) => key.text).join("\n"), keys)} className={BUTTON}>Paste as is</button>
      <button type="button" disabled={busy} onClick={onDrop} className={BUTTON}>Drop</button>
      {problem ? <span role="alert" className="w-full text-red-400">{problem}</span> : null}
    </div>
  );
}
