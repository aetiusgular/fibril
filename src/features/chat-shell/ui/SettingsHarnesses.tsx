import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { supportsHarnessLogin } from "../../../integrations/harness/core/auth";
import { probeHarnessAvailability } from "../../../integrations/harness/core/availability";
import { getHarnessAvailabilitySnapshot, hasProbedHarnessAvailability, isHarnessAvailable, subscribeHarnessAvailability } from "../../../integrations/harness/core/availabilityState";
import { inspectHarnessBinary } from "../../../integrations/harness/core/child";
import {
  ACP_AGENTS_CHANGE, addAgent, loadAgents, loadRegistry, removeAgent, splitCommand, testAgent, type RegistryAgent,
} from "../../../integrations/harness/providers/acp/acpAgents";
import { getAllRateLimits, getCachedRateLimits, subscribeRateLimits } from "../../providers/model/rateLimitsCache";
import { HandoffEngines } from "../../handoff/ui/HandoffEngines";
import { defaultSessionChoice, getModelSnapshot, modelsFor, preferredModelId, saveDefaultHarness, saveLastModelChoice, subscribeModels } from "../../sessions/model/models";
import { HARNESSES, HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { isYours, modelPlace } from "../model/modelPlace";
import { ShellIcon } from "./ShellIcon";
import { useOpenFullSettings } from "./SettingsWindow";
import { checkSignedIn, harnessInstallCommand } from "../../../integrations/harness/core/install";
import { getSignedIn, subscribeSignedIn } from "../../../integrations/harness/core/signInState";
import { ConnectProvider, hasProviderSignIn } from "./ConnectProvider";
import { HarnessSetup, SignInHelp } from "./HarnessSetup";
import { useSignIn } from "./useSignIn";

const BUTTON = "h-7 shrink-0 cursor-default rounded-[7px] bg-cs-selected px-3 text-[13px] font-medium outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-50";
const LINK = "cursor-default text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:text-cs-local";
const COLUMNS = "grid grid-cols-[minmax(0,1.9fr)_minmax(0,1.05fr)_minmax(0,1.25fr)_104px] items-center";
/** These take an agent through ACP; the others have a connection of their own. */
const THROUGH_ACP: HarnessId[] = ["cursor", "grok", "fx", "hermes", "antigravity", "devin"];

/** What a harness can run: your own models counted, or whose plan it uses. */
export function modelsLine(id: HarnessId, signedIn?: boolean): { text: string; warn?: boolean } {
  const models = modelsFor(id);
  const places = models.map(modelPlace);
  const yours = places.filter(isYours).length;
  const other = models.length - yours;
  const count = (n: number, kind: string) => `${n} ${kind}model${n === 1 ? "" : "s"}`;
  // Codex needs no account for models of your own.
  if (!(id === "codex" && yours) && (signedIn === false || (signedIn === undefined && planSignedOut(id)))) return { text: "Not signed in", warn: true };
  if (id === "claude") return { text: "Your Claude account" };
  if (id === "codex" && !yours) return { text: "Your ChatGPT account" };
  if (!models.length) return { text: "No models yet" };
  if (yours && other) return { text: `${yours} of your own, ${other} hosted` };
  return { text: yours ? count(yours, places.includes("local") ? "local " : "network ") : count(other, "") };
}

/** Whether the last look at a plan's use failed for want of a sign-in. */
function planSignedOut(id: HarnessId): boolean {
  if (id !== "claude" && id !== "codex" && id !== "devin") return false;
  return /not signed in|not authenticated|authentication required/i.test(getCachedRateLimits(id).error ?? "");
}

const versions = new Map<HarnessId, string>();
function useVersions(ids: HarnessId[]) {
  const [, setTick] = useState(0);
  const key = ids.join();
  useEffect(() => {
    let on = true;
    for (const id of ids) {
      if (versions.has(id)) continue;
      void inspectHarnessBinary(id).then(
        (found) => { versions.set(id, /\d+\.\d+\.\d+[\w.-]*/.exec(found.version ?? "")?.[0] ?? "installed"); if (on) setTick((n) => n + 1); },
        () => undefined,
      );
    }
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return versions;
}
/** Who is signed in, as the programs say themselves; asked again after a sign-in. */
function useSignedIn(ids: HarnessId[]) {
  const known = useSyncExternalStore(subscribeSignedIn, getSignedIn, getSignedIn);
  const ask = useCallback((id: HarnessId) => void checkSignedIn(id), []);
  const key = ids.join();
  useEffect(() => {
    ids.forEach(ask);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, key]);
  return { known, ask };
}
function useAgents() {
  const [agents, setAgents] = useState(loadAgents);
  useEffect(() => {
    const read = () => setAgents(loadAgents());
    window.addEventListener(ACP_AGENTS_CHANGE, read);
    return () => window.removeEventListener(ACP_AGENTS_CHANGE, read);
  }, []);
  return agents;
}

export function HarnessSettings() {
  const openFull = useOpenFullSettings();
  const agents = useAgents();
  const available = useSyncExternalStore(subscribeHarnessAvailability, getHarnessAvailabilitySnapshot);
  useSyncExternalStore(subscribeModels, getModelSnapshot);
  useSyncExternalStore(subscribeRateLimits, getAllRateLimits);
  const [chosen, setChosen] = useState(() => defaultSessionChoice());
  useEffect(() => { void probeHarnessAvailability(); }, []);
  const installed = useMemo(
    () => HARNESSES.filter((id) => id !== "acp" && isHarnessAvailable(id)).sort((a, b) => Number(b === chosen.harness) - Number(a === chosen.harness)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [available, chosen.harness],
  );
  const found = useVersions(installed);
  const { known, ask } = useSignedIn(installed);
  const defaultName = chosen.harness === "acp" ? agents.find((agent) => `acp:${agent.id}` === chosen.model)?.name : HARNESS_TITLE[chosen.harness];
  // An added agent is known by its model id. For the others only the harness is
  // chosen here, and new chats go on with the model picked last.
  const makeDefault = (harness: HarnessId, model: string) => { (harness === "acp" ? saveLastModelChoice : saveDefaultHarness)(harness, model); setChosen({ harness, model }); };
  const end = (on: boolean, name: string, pick: () => void, other: { label: string; run: () => void }) => (
    <span className="flex items-center justify-end gap-3">
      {on ? <span className="text-[13px] font-medium">Default</span> : (
        <>
          <button type="button" aria-label={`Make ${name} the default`} title="Use it for new chats" onClick={pick} className={`${LINK} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}><ShellIcon name="check" size={14} /></button>
          <button type="button" aria-label={`${other.label} ${name}`} onClick={other.run} className={LINK}>{other.label}</button>
        </>
      )}
    </span>
  );
  return (
    <>
      <p className="-mt-1 pb-4 text-sm text-cs-muted">The programs that run your chats.{defaultName ? ` ${defaultName} is the default for new ones.` : ""}</p>
      <div className={`${COLUMNS} h-9 border-b border-cs-line text-[13px] text-cs-muted`}><span>Installed</span><span>Connects through</span><span>Models</span></div>
      <ul aria-label="Installed harnesses">
        {installed.map((id) => (
          <InstalledRow key={id} id={id} version={found.get(id) ?? ""} signedIn={known[id]} onSignedIn={() => ask(id)}>
            {end(id === chosen.harness, HARNESS_TITLE[id], () => makeDefault(id, preferredModelId(id)), { label: "Set up", run: () => openFull("providers") })}
          </InstalledRow>
        ))}
        {agents.map((agent) => (
          <li key={agent.id} data-harness-row={agent.id} className={`${COLUMNS} group h-[54px] border-b border-cs-line text-[13px]`}>
            <span className="flex min-w-0 items-baseline gap-2.5"><span className="truncate text-sm font-medium">{agent.name}</span><span className="shrink-0 font-mono text-xs text-cs-faint">added</span></span>
            <span className="truncate text-cs-muted">ACP</span>
            <span className="truncate font-mono text-xs text-cs-muted" title={agent.command.join(" ")}>{agent.command.join(" ")}</span>
            {end(chosen.model === `acp:${agent.id}`, agent.name, () => makeDefault("acp", `acp:${agent.id}`), { label: "Remove", run: () => removeAgent(agent.id) })}
          </li>
        ))}
      </ul>
      {!installed.length ? <p className="py-3 text-[13px] text-cs-muted">{hasProbedHarnessAvailability() ? "None found on this computer yet." : "Looking for them…"}</p> : null}
      <NotInstalled />
      <AddThroughAcp taken={agents.map((agent) => agent.command.join(" "))} />
      <HandoffEngines />
      <div className="flex gap-5 pt-5"><button type="button" onClick={() => openFull("models")} className={LINK}>Models</button><button type="button" onClick={() => openFull("providers")} className={LINK}>Accounts, paths and install commands</button></div>
    </>
  );
}

/** What the app can install by itself, the way a terminal would. */
function NotInstalled() {
  const missing = HARNESSES.filter((id) => !isHarnessAvailable(id) && harnessInstallCommand(id));
  if (!hasProbedHarnessAvailability() || !missing.length) return null;
  return (
    <section aria-label="Install a harness" className="pt-6">
      <h2 className="pb-2.5 text-sm font-semibold">Install a harness</h2>
      {missing.map((id) => <HarnessSetup key={id} harness={id} className="mb-2" />)}
    </section>
  );
}

/** One program that is here, with its sign-in while it has none. */
function InstalledRow({ id, version, signedIn, onSignedIn, children }: { id: HarnessId; version: string; signedIn?: boolean; onSignedIn: () => void; children: ReactNode }) {
  const signIn = useSignIn(id);
  const { step } = signIn;
  useEffect(() => {
    if (step === "done") onSignedIn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  const [connecting, setConnecting] = useState(false);
  const waiting = step === "browser";
  const line = waiting ? { text: "Finish in your browser" } : modelsLine(id, signedIn ?? (step === "done" || undefined));
  const name = HARNESS_TITLE[id];
  return (
    <li data-harness-row={id} className="group border-b border-cs-line text-[13px]">
      <div className={`${COLUMNS} h-[53px]`}>
        <span className="flex min-w-0 items-baseline gap-2.5"><span className="truncate text-sm font-medium">{name}</span><span className="shrink-0 font-mono text-xs text-cs-faint">{version}</span></span>
        <span className="truncate text-cs-muted">{THROUGH_ACP.includes(id) ? "ACP" : "Its own interface"}</span>
        <span className={`truncate ${line.warn ? "text-cs-wait" : "text-cs-muted"}`}>{line.text}</span>
        {waiting ? (
          <span className="flex justify-end"><button type="button" aria-label={`Stop signing in to ${name}`} onClick={signIn.cancel} className={LINK}>Cancel</button></span>
        ) : line.warn && supportsHarnessLogin(id) ? (
          <span className="flex justify-end"><button type="button" aria-label={`Sign in to ${name}`} onClick={signIn.start} className={BUTTON}>Sign in</button></span>
        ) : line.warn && hasProviderSignIn(id) ? (
          <span className="flex justify-end"><button type="button" aria-label={`Sign in to ${name}`} onClick={() => setConnecting(true)} className={BUTTON}>Sign in</button></span>
        ) : children}
      </div>
      {waiting ? <div className="pb-3"><SignInHelp harness={id} /></div> : null}
      {connecting ? <ConnectProvider harness={id} onClose={() => setConnecting(false)} /> : null}
      {signIn.trouble ? <p role="alert" className="pb-3 text-cs-wait">{signIn.trouble}</p> : null}
    </li>
  );
}

function AddThroughAcp({ taken }: { taken: string[] }) {
  const [registry, setRegistry] = useState<RegistryAgent[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ at: string; ok: boolean; message: string } | null>(null);
  // Read when the person reaches for it, not when Settings opens.
  const read = () => {
    if (registry || busy === "registry") return;
    setBusy("registry");
    setError("");
    loadRegistry().then(setRegistry, (reason) => setError(String(reason))).finally(() => setBusy(null));
  };
  const add = async (at: string, name: string, command: string[]) => {
    setBusy(at);
    setResult(null);
    const test = await testAgent({ id: "test", name, command });
    // A command says little about its name; the agent knows its own.
    if (at === "command" && test.name && test.name.length <= 40) name = test.name;
    if (test.ok) addAgent(name, command);
    setResult({ at, ok: test.ok, message: test.ok ? `${test.message} ${name} is in the harness menu now, under Added agents. It decides itself when to ask you before it changes files or runs commands.` : test.message });
    if (test.ok && at === "command") setLine("");
    setBusy(null);
  };
  const needle = query.trim().toLowerCase();
  const byName = (agent: RegistryAgent) => (agent.name.toLowerCase().startsWith(needle) ? 0 : agent.name.toLowerCase().includes(needle) ? 1 : 2);
  const shown = (registry ?? []).filter((agent) => `${agent.name} ${agent.description}`.toLowerCase().includes(needle)).sort((a, b) => (needle ? byName(a) - byName(b) : 0));
  const testLine = () => {
    const command = splitCommand(line.trim());
    if (!command) return setResult({ at: "command", ok: false, message: "Give one command with its options. Pipes, variables and quotes left open are not read." });
    const program = command.find((part, index) => index === 0 || !/^-/.test(part)) ?? command[0];
    const name = /^(npx|uvx|bunx|node|python3?)$/.test(program.split("/").pop() ?? "") ? (command.slice(1).find((part) => !part.startsWith("-")) ?? program) : program;
    void add("command", (name.split("/").pop() ?? name).replace(/@[\d.^~a-z-]+$/i, ""), command);
  };
  return (
    <section aria-label="Add a harness through ACP" className="pt-6">
      <h2 className="text-sm font-semibold">Add a harness through ACP</h2>
      <p className="pb-3.5 pt-0.5 text-[13px] text-cs-muted">Pick one from the ACP registry, or give the command that starts it.</p>
      <div className="overflow-hidden rounded-[10px] border border-cs-line">
        <label className="flex h-[42px] items-center gap-2.5 px-3.5 text-cs-faint">
          <ShellIcon name="search" size={14} />
          <input value={query} onFocus={read} onChange={(event) => { read(); setQuery(event.target.value); }} placeholder="Search the registry" aria-label="Search the registry" className="min-w-0 flex-1 bg-transparent text-[13px] text-cs-text outline-none placeholder:text-cs-faint" />
          {busy === "registry" ? <span className="text-xs">Reading it…</span> : registry ? <span className="text-xs">{shown.length}</span> : null}
        </label>
        {error ? <p role="alert" className="border-t border-cs-line px-3.5 py-2.5 text-[13px] text-cs-wait">{error} <button type="button" onClick={read} className="underline">Try again</button></p> : null}
        {registry ? (
          <ul aria-label="ACP registry" className="cs-scroll max-h-[264px] overflow-y-auto">
            {shown.map((agent) => {
              const added = !!agent.command && taken.includes(agent.command.join(" "));
              return (
                <li key={agent.id} data-registry-row={agent.id} className="border-t border-cs-line px-3.5 py-1.5">
                  <div className="flex min-h-8 items-center gap-3">
                    <span className="shrink-0 text-sm">{agent.name}</span>
                    <span className="min-w-0 flex-1 truncate text-[13px] text-cs-faint" title={agent.description}>{agent.description}</span>
                    {agent.command ? (
                      <button type="button" disabled={added || !!busy} title={agent.command.join(" ")} aria-label={`${added ? "Added" : "Install"} ${agent.name}`} onClick={() => void add(agent.id, agent.name, agent.command!)} className={BUTTON}>{added ? "Added" : busy === agent.id ? "Starting…" : "Install"}</button>
                    ) : <span className="shrink-0 text-[13px] text-cs-faint" title="Install it from its own site, then give its command below.">Download only</span>}
                  </div>
                  {result?.at === agent.id ? <Result {...result} /> : null}
                </li>
              );
            })}
            {!shown.length ? <li className="border-t border-cs-line px-3.5 py-3 text-[13px] text-cs-muted">No agent matches.</li> : null}
          </ul>
        ) : null}
      </div>
      <form onSubmit={(event) => { event.preventDefault(); if (line.trim() && !busy) testLine(); }} className="mt-3.5 flex h-[42px] items-center gap-2.5 rounded-[10px] border border-cs-line pl-3.5 pr-2 focus-within:border-cs-local">
        <ShellIcon name="terminal" size={14} className="text-cs-faint" />
        <input value={line} onChange={(event) => setLine(event.target.value)} placeholder="my-agent --acp" aria-label="Command that starts it" spellCheck={false} className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-cs-faint" />
        <button type="submit" disabled={!line.trim() || !!busy} className={BUTTON}>{busy === "command" ? "Starting…" : "Test it"}</button>
      </form>
      {result?.at === "command" ? <Result {...result} /> : null}
    </section>
  );
}
const Result = ({ ok, message }: { ok: boolean; message: string }) => (
  <p role={ok ? "status" : "alert"} className={`cs-selectable whitespace-pre-wrap break-words py-2 text-[13px] leading-[19px] ${ok ? "text-cs-ok" : "text-cs-wait"}`}>{message}</p>
);
