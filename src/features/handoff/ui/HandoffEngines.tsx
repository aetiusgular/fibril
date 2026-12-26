import { useState, useSyncExternalStore } from "react";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";
import { addEngine, chooseEngine, describeEngine, handoffEngines, removeEngine, subscribeHandoffEngines, type HandoffEngine } from "../model/engines";

const LINK = "cursor-default text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:text-cs-local";
const BUTTON = "h-7 shrink-0 cursor-default rounded-[7px] bg-cs-selected px-3 text-[13px] font-medium outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-50";

/** Settings, Harnesses: who tells the next agent about a chat. */
export function HandoffEngines() {
  const { engines, chosen } = useSyncExternalStore(subscribeHandoffEngines, handoffEngines);
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState("");
  const [asked, setAsked] = useState<HandoffEngine | null>(null);
  const look = async () => {
    setBusy(true);
    setTrouble("");
    setAsked(null);
    const answer = await describeEngine(line);
    setBusy(false);
    if (answer.ok) setAsked(answer.engine);
    else setTrouble(answer.message);
  };
  const row = (engine: HandoffEngine | null) => {
    const on = (chosen?.id ?? null) === (engine?.id ?? null);
    return (
      <li key={engine?.id ?? "own"} data-handoff-engine={engine?.name ?? "Fibril"} className="flex min-h-[54px] items-center gap-3 border-b border-cs-line py-2 text-[13px]">
        <label className="flex min-w-0 flex-1 items-center gap-3">
          <input type="radio" name="handoff-engine" checked={on} onChange={() => chooseEngine(engine?.id ?? null)} className="size-4 shrink-0 accent-[var(--color-cs-local)]" />
          <span className="min-w-0">
            <span className="block text-sm font-medium">{engine?.name ?? "Fibril"}</span>
            <span className={`block truncate text-cs-muted ${engine ? "font-mono text-xs" : ""}`} title={engine?.command.join(" ")}>{engine ? engine.command.join(" ") : "The chat itself, sized to the new model, and a way to look up the rest."}</span>
            {engine?.tools.length ? <span className="block text-cs-muted">Brings {engine.tools.map((tool) => tool.name).join(", ")} to every chat while it is chosen.</span> : null}
          </span>
        </label>
        {engine ? <button type="button" aria-label={`Remove ${engine.name}`} onClick={() => removeEngine(engine.id)} className={LINK}>Remove</button> : null}
      </li>
    );
  };
  return (
    <section aria-label="Handoff" className="pt-6">
      <h2 className="text-sm font-semibold">When a chat goes on with another agent</h2>
      <p className="pb-1 pt-0.5 text-[13px] text-cs-muted">Who tells the new agent what happened so far.</p>
      <ul aria-label="Handoff engines">{row(null)}{engines.map(row)}</ul>
      <form onSubmit={(event) => { event.preventDefault(); if (line.trim() && !busy) void look(); }} className="mt-3.5 flex h-[42px] items-center gap-2.5 rounded-[10px] border border-cs-line pl-3.5 pr-2 focus-within:border-cs-local">
        <ShellIcon name="terminal" size={14} className="text-cs-faint" />
        <input value={line} onChange={(event) => setLine(event.target.value)} placeholder="Command of a handoff engine" aria-label="Command of a handoff engine" spellCheck={false} className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:font-sans placeholder:text-cs-faint" />
        <button type="submit" disabled={!line.trim() || busy} className={BUTTON}>{busy ? "Asking it…" : "Look at it"}</button>
      </form>
      {trouble ? <p role="alert" className="cs-selectable whitespace-pre-wrap break-words py-2 text-[13px] text-cs-wait">{trouble}</p> : null}
      {asked ? (
        <div role="group" aria-label={`Add ${asked.name}`} className="mt-3 rounded-[10px] border border-cs-line px-4 py-3 text-[13px]">
          <p className="text-sm font-medium">Add {asked.name}?</p>
          <p className="text-cs-muted">It runs with your rights and reads every chat that goes on with another agent, without keys that Fibril recognizes.</p>
          {asked.tools.length ? (
            <>
              <p className="pt-2 text-cs-muted">It also starts these tool servers in every chat:</p>
              <ul className="cs-selectable">{asked.tools.map((tool) => <li key={tool.name} className="break-all font-mono text-xs leading-5">{tool.name}: {[tool.command, ...tool.args].join(" ")}</li>)}</ul>
            </>
          ) : null}
          <div className="flex items-center gap-4 pt-3">
            <button type="button" onClick={() => { addEngine(asked); setAsked(null); setLine(""); }} className={BUTTON}>Add and use it</button>
            <button type="button" onClick={() => setAsked(null)} className={LINK}>Cancel</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
