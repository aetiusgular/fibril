import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LAYER } from "../../../shared/lib/layers";
import { InDialog } from "../../../shared/ui/Popover";
import { newAutomationDraft, saveAutomation } from "../../automations/model/automations";
import { readSchedule, scheduleRefusal, triggersLabel } from "../../chat-shell/model/scheduleText";
import { HarnessMenu } from "../../chat-shell/ui/HarnessMenu";
import { Choice } from "../../chat-shell/ui/SettingsPages";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";
import { defaultSessionChoice } from "../../sessions/model/models";
import { HARNESS_TITLE, type HarnessId, type RuntimeMode } from "../../sessions/model/session";
import { BOT_COLORS, changeBot, loadBots, type Bot } from "../model/bots";
import { createBot, saveMachineBotTask } from "../model/createBot";
import { useRemoteMachines } from "../../connections/model/connections";
import { useMachineModels } from "../../connections/model/machineModels";
import { startingModel } from "../../connections/model/remoteModels";
import { machineName, useRunsOn } from "../../connections/model/runsOn";
import { LOCAL_MODEL_SOURCE, ModelSourceContext } from "../../sessions/ui/modelSource";
import { BotMark } from "./BotMark";

const FIELD = "w-full rounded-lg border border-cs-line bg-cs-canvas px-3 text-sm outline-none placeholder:text-cs-faint focus:border-cs-local";
const Label = ({ children }: { children: ReactNode }) => <p className="pb-2 pt-5 text-[13px] font-medium">{children}</p>;

/** Makes a bot, or changes how one is called and looks. */
export function BotDialog({ bot, onDone, onClose, onAddMachine }: { bot?: Bot; onDone: (bot: Bot) => void; onClose: () => void; onAddMachine: () => void }) {
  const { machines, loaded } = useRemoteMachines();
  const standard = useRunsOn();
  const [wanted, setOn] = useState(standard);
  const machine = machines.find((entry) => entry.environmentId === wanted);
  // One that was removed meanwhile leaves this computer.
  const on = loaded && !machine ? "" : wanted;
  const [name, setName] = useState(bot?.name ?? "");
  const [color, setColor] = useState(() => bot?.color ?? BOT_COLORS[loadBots().length % BOT_COLORS.length]);
  const [job, setJob] = useState("");
  const [line, setLine] = useState("");
  type Agent = { on: string; harness: HarnessId; model: string; settings?: Record<string, string> };
  const [chosen, setChosen] = useState<Agent>();
  const there = useMachineModels(machine);
  const source = there.source ?? LOCAL_MODEL_SOURCE;
  const choice: Agent = (() => {
    if (chosen?.on === on) return chosen;
    const usual = defaultSessionChoice("");
    if (!on) return { on, harness: usual.harness, model: usual.model };
    const has = (id: HarnessId) => (there.harnesses as readonly HarnessId[]).includes(id);
    const harness = has(usual.harness) ? usual.harness : (there.harnesses[0] ?? usual.harness);
    return { on, harness, model: startingModel(on, harness, source.modelsFor(harness), usual.model)?.id ?? "" };
  })();
  const [access, setAccess] = useState<RuntimeMode>("supervised");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Made already, when only its task could not be saved. */
  const made = useRef<Bot | undefined>(undefined);
  const read = line.trim() ? readSchedule(line) : null;
  const ready = !busy && !!name.trim() && (!!bot || (!!choice.model && (!line.trim() || !!read)));
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => before?.focus?.();
  }, []);
  // The fields were off meanwhile, so none has the focus, and Escape would go nowhere.
  useEffect(() => { if (error) panel.current?.focus(); }, [error]);
  const go = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      if (bot) {
        changeBot(bot.id, { name: name.trim(), color });
        return onDone({ ...bot, name: name.trim(), color });
      }
      const { on: _on, ...agent } = choice;
      made.current ??= await createBot({ name, color, job, access, ...agent }, on);
      if (read && on) await saveMachineBotTask(made.current, line, read);
      else if (read)
        await saveAutomation({
          ...newAutomationDraft(made.current.home, choice.harness, choice.model),
          ...(choice.settings ? { modelSettings: choice.settings } : {}),
          name: read.name, prompt: read.prompt, triggers: read.triggers, runtimeMode: access, workspaceMode: "current",
        });
      onDone(made.current);
    } catch (reason) {
      const why = reason instanceof Error ? reason.message : String(reason);
      setError(made.current ? `${made.current.name} is there, but its task was not saved: ${why}` : why);
      setBusy(false);
    }
  };
  return createPortal(
    <InDialog.Provider value={true}>
      <div className="cs-scroll fixed inset-0 grid place-items-center overflow-y-auto bg-black/55 p-6" style={{ zIndex: LAYER.dialog }} onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
        <div
          ref={panel} role="dialog" aria-modal="true" aria-label={bot ? "Name and color" : "New bot"} tabIndex={-1}
          onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented && !busy) { event.stopPropagation(); onClose(); } }}
          className="w-[min(560px,100%)] rounded-2xl border border-cs-line bg-cs-raised text-cs-text shadow-[0_24px_80px_#000000a6] outline-none"
        >
          <form onSubmit={(event) => { event.preventDefault(); void go(); }} className="px-7 pb-7 pt-6">
            <header className="flex items-center gap-3 pb-1">
              <BotMark name={name} color={color} size={26} />
              <h1 className="flex-1 text-xl font-semibold tracking-[-0.01em]">{bot ? "Name and color" : "New bot"}</h1>
              <button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="-mr-1.5 grid size-8 cursor-default place-items-center rounded-md text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name="x" size={16} /></button>
            </header>
            <Label>Name</Label>
            <input value={name} disabled={busy} maxLength={40} aria-label="Name" placeholder="Scout" onChange={(event) => setName(event.target.value)} className={`${FIELD} h-10`} />
            <div role="radiogroup" aria-label="Color" className="flex gap-2 pt-3">
              {BOT_COLORS.map((one) => (
                <button key={one} type="button" role="radio" aria-checked={one === color} aria-label={`Color ${BOT_COLORS.indexOf(one) + 1}`} onClick={() => setColor(one)} className={`size-6 cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${one === color ? "ring-2 ring-cs-text ring-offset-2 ring-offset-cs-raised" : ""}`} style={{ background: one }} />
              ))}
            </div>
            {bot ? null : (
              <>
                <Label>What it is for</Label>
                <textarea value={job} disabled={busy} rows={3} aria-label="What it is for" placeholder="Keep an eye on ~/work/shop. Tell me what changed, what broke and what needs a decision." onChange={(event) => setJob(event.target.value)} className={`${FIELD} resize-none py-2.5 leading-5`} />
                <Label>On a schedule, if you like</Label>
                <input value={line} disabled={busy} aria-label="On a schedule" placeholder="Every weekday at 8:40, tell me what changed since yesterday" onChange={(event) => setLine(event.target.value)} className={`${FIELD} h-10`} />
                {line.trim() ? <p className={`pt-1.5 text-[13px] leading-[19px] ${read ? "text-cs-muted" : "text-cs-wait"}`}>{read ? `${triggersLabel(read.triggers)}, in its chat. It stays quiet when there is nothing to tell.` : scheduleRefusal(line)}</p> : null}
                {/* One computer: nothing to choose. Another is added under Settings, Machines. */}
                {machines.length ? <><Label>Runs on</Label>
                <div role="radiogroup" aria-label="Runs on" className="flex flex-wrap items-center gap-1.5">
                  {[{ environmentId: "", name: "This computer" }, ...machines].map(({ environmentId, name: label }) => (
                    <button key={environmentId} type="button" role="radio" aria-checked={on === environmentId} disabled={busy || !!made.current} onClick={() => { setOn(environmentId); setError(""); }} className={`flex h-9 max-w-60 cursor-default items-center gap-2 rounded-lg border px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${on === environmentId ? "border-cs-muted bg-cs-selected font-medium" : "border-cs-line text-cs-muted hover:text-cs-text"}`}>
                      <ShellIcon name={environmentId ? "machine" : "screen"} size={15} />
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                  <button type="button" disabled={busy} onClick={onAddMachine} className="flex h-9 cursor-default items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name="plus" size={14} />Add a machine</button>
                </div></> : null}
                <p className="pt-1.5 text-[13px] leading-[19px] text-cs-muted">{on ? `It goes on when Fibril is closed and this computer is off, as long as ${machineName(on)} is on.` : "It works while Fibril is open."}</p>
                <Label>Agent</Label>
                <ModelSourceContext.Provider value={source}>
                  <HarnessMenu
                    harness={choice.harness} model={choice.model} values={choice.settings} allowed={on ? there.harnesses : undefined}
                    onChange={(harness, model) => setChosen({ on, harness, model })} onSettings={(settings) => setChosen({ ...choice, settings })} onClose={() => undefined}
                  />
                </ModelSourceContext.Provider>
                <p className="pt-1.5 text-[13px] leading-[19px] text-cs-muted">
                  {on
                    ? `Uses the ${HARNESS_TITLE[choice.harness]} on ${machineName(on)}, as it is signed in there: a subscription, your company’s key or a local model.`
                    : `Uses your own ${HARNESS_TITLE[choice.harness]}: its subscription, your company’s key or a local model.`}
                </p>
                <div className="flex items-center gap-4 pt-5">
                  <p className="flex-1 text-[13px] font-medium">Commands and changes</p>
                  <Choice label="Commands and changes" value={access} options={[["supervised", "Ask first"], ["auto-accept-edits", "Edit without asking"], ["full-access", "Never ask"]]} onChange={setAccess} />
                </div>
                {access === "full-access" ? <p className="pt-1.5 text-[13px] leading-[19px] text-cs-wait">It acts without you, also on what strangers write in mail, issues and web pages it reads.</p> : null}
              </>
            )}
            <div className="min-h-[34px] pt-3 text-[13px] leading-[19px]">{error ? <p role="alert" className="cs-selectable break-words text-cs-wait">{error}</p> : null}</div>
            <footer className="flex justify-end gap-2">
              <button type="button" disabled={busy} onClick={onClose} className="h-[34px] cursor-default rounded-lg px-4 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local">Cancel</button>
              <button type="submit" disabled={!ready} className="h-[34px] cursor-default rounded-lg bg-cs-text px-3.5 text-[13px] font-medium text-cs-canvas outline-none focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40">{bot ? "Save" : busy ? "Creating…" : "Create bot"}</button>
            </footer>
          </form>
        </div>
      </div>
    </InDialog.Provider>,
    document.body,
  );
}
