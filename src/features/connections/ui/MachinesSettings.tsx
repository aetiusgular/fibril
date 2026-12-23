import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { HARNESS_TITLE } from "../../sessions/model/session";
import { ShellIcon } from "../../chat-shell/ui/ShellIcon";
import { Pick, SettingRow } from "../../chat-shell/ui/SettingsPages";
import { ExplorerMenu } from "../../files/ui/ExplorerMenu";
import { useMachineSetup } from "../hooks/useMachineSetup";
import { connectMachine, disconnectMachine, remoteRequest, renameMachine, useRemoteMachineOnline, useRemoteMachines, useRemoteMachineTrouble } from "../model/connections";
import { useMachineChats } from "../model/machineChats";
import { REMOTE_PROVIDERS, type HostDescriptor, type RemoteMachine } from "../model/protocol";
import { hostProgram, saveRunsOn, useRunsOn } from "../model/runsOn";
import { MachineProgress } from "./MachineProgress";

const MAIN = "h-[30px] shrink-0 cursor-default rounded-lg bg-cs-text px-3 text-[13px] font-medium text-cs-canvas outline-none focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40";
const LINE = "h-[30px] shrink-0 cursor-default rounded-lg border border-cs-line px-3 text-[13px] outline-none hover:bg-cs-raised focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40";
const QUIET = "h-[30px] shrink-0 cursor-default rounded-lg px-3 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40";
const FIELD = "h-9 w-full rounded-lg border border-cs-line bg-cs-side px-3 text-[13px] outline-none placeholder:text-cs-faint focus:border-cs-local";
const UNINSTALL = "~/.fibril-host/bin/fibril-host service uninstall";
const list = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Computers that stay on and run chats: adding one, what it has, and where new chats go. */
export function MachinesSettings() {
  const { machines, loaded } = useRemoteMachines();
  const runsOn = useRunsOn();
  const chats = useMachineChats(true);
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState("");
  const [port, setPort] = useState("");
  const [note, setNote] = useState("");
  const setup = useMachineSetup((machine, wish) => {
    setAdding(false);
    setTarget("");
    setPort("");
    setNote(
      "machine" in wish
        ? `${machine.name} is ${wish.update ? "up to date and connected" : "connected"}.`
        : `${machine.name} is connected. New project now has it under “Runs on”.`,
    );
  });
  const begin = (wish: Parameters<typeof setup.begin>[0]) => {
    setNote("");
    void setup.begin(wish);
  };
  const working = useMemo(() => {
    const count = new Map<string, number>();
    for (const { environmentId, state } of chats.byId.values()) if (state === "working" || state === "needs") count.set(environmentId, (count.get(environmentId) ?? 0) + 1);
    return count;
  }, [chats]);
  // One that was removed elsewhere is no place to start.
  const place = machines.some((machine) => machine.environmentId === runsOn) ? runsOn : "";
  const progress = setup.busy ? <MachineProgress setup={setup} /> : null;
  return (
    <div data-setting-id="remote-machines" data-machines className="flex flex-col text-cs-text">
      <p className="pb-4 text-[13px] leading-5 text-cs-muted">A computer that stays on can run your chats. They go on when this one is off, with the models and sign-ins that are there. Fibril reaches it over SSH.</p>
      {machines.map((machine) => (
        <Machine
          key={machine.id} machine={machine} working={working.get(machine.environmentId) ?? 0} busy={setup.busy}
          progress={setup.wish && "machine" in setup.wish && setup.wish.machine.id === machine.id ? progress : null}
          onReconnect={(update) => begin({ machine, update })}
          onRemoved={(text) => {
            if (runsOn === machine.environmentId) saveRunsOn("");
            setNote(text);
          }}
        />
      ))}
      {loaded && !machines.length && !adding ? (
        <p className="border-t border-cs-line py-5 text-[13px] text-cs-faint">No machine yet. A desktop at home, a server or a VPS will do.</p>
      ) : null}
      {setup.error ? <p role="alert" className="cs-selectable whitespace-pre-wrap break-words border-t border-cs-line py-3 text-[13px] leading-5 text-cs-bad">{setup.error}</p> : null}
      {note ? <p role="status" className="border-t border-cs-line py-3 text-[13px] text-cs-muted">{note}</p> : null}
      <div className="border-t border-cs-line py-3">
        {adding ? (
          <AddMachine
            target={target} port={port} busy={setup.busy} known={machines} progress={setup.wish && "target" in setup.wish ? progress : null}
            onTarget={setTarget} onPort={setPort}
            onCancel={() => { setAdding(false); setup.setError(""); }}
            onConnect={() => begin({ target: target.trim(), port: port ? Number(port) : null })}
          />
        ) : (
          <button type="button" disabled={setup.busy} onClick={() => { setAdding(true); setNote(""); setup.setError(""); }} className={`${LINE} flex items-center gap-2`}><ShellIcon name="plus" size={14} />Add a machine</button>
        )}
      </div>
      {machines.length ? (
        <SettingRow title="New projects and chats run on" note="Each one can still go somewhere else.">
          <Pick label="New projects and chats run on" value={place} names={Object.fromEntries([["", "This computer"], ...machines.map((machine) => [machine.environmentId, machine.name])])} onChange={saveRunsOn} />
        </SettingRow>
      ) : null}
      <ByAddress onConnected={(machine) => setNote(`${machine.name} is connected.`)} />
    </div>
  );
}

/** What the machine says about itself, asked again now and then. */
function useDescription(machine: RemoteMachine, online: boolean | undefined, busy: boolean): HostDescriptor | undefined {
  const [found, setFound] = useState<HostDescriptor>();
  useEffect(() => {
    if (busy || online === false) return;
    let live = true;
    const ask = () => void remoteRequest<HostDescriptor>(machine.id, "environment.describe", { supportedProviders: REMOTE_PROVIDERS }).then((next) => live && setFound(next), () => undefined);
    ask();
    const timer = window.setInterval(ask, 15_000);
    return () => { live = false; window.clearInterval(timer); };
  }, [machine.id, online, busy]);
  return found;
}

function Machine({ machine, working, busy, progress, onReconnect, onRemoved }: {
  machine: RemoteMachine; /** Chats at work there. */ working: number; /** Something is being set up. */ busy: boolean; progress: ReactNode;
  onReconnect: (update: boolean) => void; onRemoved: (note: string) => void;
}) {
  const online = useRemoteMachineOnline(machine.id);
  const trouble = useRemoteMachineTrouble(machine.id);
  const about = useDescription(machine, online, busy);
  const [own, setOwn] = useState("");
  useEffect(() => { void hostProgram().then(setOwn); }, []);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [asking, setAsking] = useState<"rename" | "remove" | "update" | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const older = online && !!own && !!about && about.program !== own;
  const address = machine.ssh ? `${machine.ssh.target}${machine.ssh.port ? `, port ${machine.ssh.port}` : ""}` : machine.endpoint;
  const agents = (about?.providers ?? []).map((id) => HARNESS_TITLE[id]);
  const chats = working === 1 ? "1 chat is" : `${working} chats are`;
  const said = online === undefined ? "Connecting…" : !online ? (trouble?.kind === "stopped" ? "Fibril’s program isn’t running there. Reconnect starts it." : trouble?.kind === "page" ? "SSH there waits until you open a page. Reconnect shows which." : "Can’t be reached. Its chats go on there.") : !about ? "Connected" : agents.length ? `Connected, with ${list(agents)}` : "Connected, but no agent is installed there";
  const remove = async (signOut: boolean) => {
    setRemoving(true);
    setError("");
    try {
      if (signOut) await remoteRequest(machine.id, "devices.revokeSelf");
      await disconnectMachine(machine.id);
      onRemoved(signOut ? `${machine.name} is removed, and this computer is signed out of it.` : `${machine.name} is removed from this computer.`);
    } catch (reason) {
      setError(`Could not sign out of ${machine.name}, so it was not removed. ${String(reason).replace(/^Error: /, "")}`);
      setRemoving(false);
    }
  };
  return (
    <section aria-label={machine.name} data-machine={machine.name} className="border-t border-cs-line py-3">
      <div className="flex min-h-10 items-center gap-3.5">
        <ShellIcon name="machine" size={18} className={online ? "" : "text-cs-faint"} />
        <div className="min-w-0 flex-1">
          {asking === "rename" ? (
            <input
              autoFocus aria-label="Name" defaultValue={machine.name} maxLength={100} onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => { const name = event.currentTarget.value.trim(); setAsking(null); if (name && name !== machine.name) void renameMachine(machine.id, name).catch((reason) => setError(String(reason))); }}
              onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); else if (event.key === "Escape") { event.stopPropagation(); event.currentTarget.value = machine.name; event.currentTarget.blur(); } }}
              className="h-6 w-60 rounded border border-cs-local bg-cs-side px-1.5 text-sm outline-none"
            />
          ) : (
            <p className="truncate text-sm leading-5">{machine.name}{address === machine.name ? null : <span className="pl-2.5 text-[13px] text-cs-faint">{address}</span>}</p>
          )}
          <p role="status" className={`text-[13px] leading-[18px] ${online === false ? "text-cs-wait" : "text-cs-muted"}`}>{said}{working && online !== false ? `. ${chats} at work.` : ""}</p>
          {online === false && trouble?.said ? <p className="cs-selectable line-clamp-3 break-words text-xs leading-[18px] text-cs-faint">{trouble.said}</p> : null}
        </div>
        {machine.ssh && online === false ? <button type="button" disabled={busy} onClick={() => onReconnect(false)} className={LINE}>Reconnect</button> : null}
        {machine.ssh && older ? <button type="button" disabled={busy} title="This app brings a newer host program" onClick={() => (working ? setAsking("update") : onReconnect(true))} className={LINE}>Update</button> : null}
        <button type="button" aria-label={`Actions for ${machine.name}`} aria-haspopup="menu" disabled={busy || removing} onClick={(event) => setMenu(event.currentTarget)} className="grid size-7 shrink-0 cursor-default place-items-center rounded-md text-cs-muted outline-none hover:bg-cs-raised hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40"><ShellIcon name="more" /></button>
      </div>
      {error ? <p role="alert" className="cs-selectable break-words pl-8 pt-2 text-[13px] leading-5 text-cs-bad">{error}</p> : null}
      {progress ? <div className="pl-8 pt-3">{progress}</div> : null}
      {asking === "update" ? (
        <Ask text={`${chats} at work on ${machine.name}. An update now stops ${working === 1 ? "it" : "them"}. Without one the program is replaced the next time nothing runs there and you reconnect.`}>
          <button type="button" onClick={() => { setAsking(null); onReconnect(true); }} className={MAIN}>Stop and update</button>
          <button type="button" onClick={() => setAsking(null)} className={QUIET}>Not now</button>
        </Ask>
      ) : null}
      {asking === "remove" ? (
        <Ask text={<>Remove {machine.name} from this computer? Its chats and projects stay there and go on, and come back when you add it again. To take Fibril’s program off the machine, run <code className="cs-selectable rounded bg-cs-raised px-1 font-mono text-xs">{UNINSTALL}</code> there.</>}>
          <button type="button" disabled={removing} onClick={() => void remove(true)} className={MAIN}>Remove and sign out</button>
          <button type="button" disabled={removing} title="For a machine that can’t be reached any more. It would still accept this computer." onClick={() => void remove(false)} className={LINE}>Only remove</button>
          <button type="button" disabled={removing} onClick={() => { setAsking(null); setError(""); }} className={QUIET}>Cancel</button>
        </Ask>
      ) : null}
      {menu ? (
        <ExplorerMenu
          anchor={menu} width={170} ariaLabel={`Actions for ${machine.name}`} onClose={() => setMenu(null)}
          items={[{ kind: "item", id: "rename", label: "Rename" }, ...(machine.ssh ? [{ kind: "item" as const, id: "reconnect", label: "Reconnect" }] : []), { kind: "sep" }, { kind: "item", id: "remove", label: "Remove", danger: true }]}
          onPick={(id) => { setMenu(null); setError(""); if (id === "reconnect") onReconnect(false); else setAsking(id as "rename" | "remove"); }}
        />
      ) : null}
    </section>
  );
}

const Unfold = ({ children }: { children: ReactNode }) => (
  <summary className="flex cursor-default list-none items-center gap-1.5 outline-none hover:text-cs-text focus-visible:text-cs-text focus-visible:underline [&::-webkit-details-marker]:hidden">
    <ShellIcon name="right" size={13} className="transition-transform group-open:rotate-90" />{children}
  </summary>
);

const Ask = ({ text, children }: { text: ReactNode; children: ReactNode }) => (
  <div role="group" className="ml-8 mt-3 flex flex-col gap-3 rounded-[10px] border border-cs-line bg-cs-side p-3.5">
    <p className="text-[13px] leading-5 text-cs-muted">{text}</p>
    <div className="flex flex-wrap gap-2">{children}</div>
  </div>
);

function AddMachine({ target, port, busy, known, progress, onTarget, onPort, onCancel, onConnect }: {
  target: string; port: string; busy: boolean; known: readonly RemoteMachine[]; progress: ReactNode;
  onTarget: (text: string) => void; onPort: (text: string) => void; onCancel: () => void; onConnect: () => void;
}) {
  const [hosts, setHosts] = useState<string[]>([]);
  useEffect(() => { void invoke<string[]>("remote_ssh_hosts").then((found) => setHosts(Array.isArray(found) ? found : []), () => undefined); }, []);
  const suggested = hosts.filter((host) => !known.some((machine) => machine.ssh?.target === host)).slice(0, 8);
  return (
    <form aria-label="Add a machine" onSubmit={(event: FormEvent) => { event.preventDefault(); if (target.trim() && !busy) onConnect(); }} className="flex flex-col gap-3 rounded-[10px] border border-cs-line p-4">
      <div className="flex gap-3">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-[13px]">SSH address<input autoFocus required disabled={busy} value={target} onChange={(event) => onTarget(event.target.value)} placeholder="user@host, or a name from your SSH config" className={FIELD} /></label>
        <label className="flex w-28 flex-col gap-1.5 text-[13px]">Port<input type="number" min={1} max={65535} disabled={busy} value={port} onChange={(event) => onPort(event.target.value)} placeholder="Usual one" className={`${FIELD} [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`} /></label>
      </div>
      {suggested.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-cs-muted">
          <span className="pr-1">From your SSH config</span>
          {suggested.map((host) => <button key={host} type="button" disabled={busy} aria-pressed={target === host} onClick={() => onTarget(host)} className={`h-7 cursor-default rounded-md px-2 font-mono text-xs text-cs-text outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${target === host ? "bg-cs-selected" : "bg-cs-raised hover:bg-cs-selected"}`}>{host}</button>)}
        </div>
      ) : null}
      {progress ?? (
        <>
          <p className="text-[13px] leading-5 text-cs-muted">Fibril puts its host program and Node into ~/.fibril-host there, about 120 MB, and starts it for your account. Install Pi, Codex, Claude Code or another agent on the machine and sign in there.</p>
          <details className="group text-[13px] leading-5 text-cs-muted">
            <Unfold>What this changes on the machine</Unfold>
            <ul className="flex list-disc flex-col gap-1 pl-9 pt-1.5">
              <li>Linux: a systemd service for your user, and lingering (<code className="font-mono text-xs">loginctl enable-linger</code>), so it goes on after you log out. Without systemd, as in many containers, it runs in the background and starts again when you reconnect.</li>
              <li>Mac: a program that starts when you log in. Stay logged in and keep the Mac awake. A locked screen is fine.</li>
              <li>Windows: a scheduled task for your account. Stay signed in and keep the PC awake.</li>
              <li>It listens on that machine only. This computer reaches it through SSH.</li>
            </ul>
          </details>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onCancel} className={QUIET}>Cancel</button>
            <button type="submit" disabled={!target.trim()} className={MAIN}>Connect</button>
          </div>
        </>
      )}
    </form>
  );
}

/** For a host program that someone runs behind an address of its own. */
function ByAddress({ onConnected }: { onConnected: (machine: RemoteMachine) => void }) {
  const [url, setUrl] = useState("http://127.0.0.1:17374");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connect = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    void connectMachine("", url, token)
      .then((machine) => { setToken(""); onConnected(machine); }, (reason) => setError(String(reason)))
      .finally(() => setBusy(false));
  };
  return (
    <details className="group border-t border-cs-line py-3 text-[13px] text-cs-muted">
      <Unfold>Connect without SSH</Unfold>
      <form onSubmit={connect} className="flex flex-col gap-3 pt-3">
        <p className="leading-5">For a host program you run yourself behind HTTPS or your own tunnel. <code className="font-mono text-xs">fibril-host pair</code> gives a token for this computer.</p>
        <div className="flex gap-3">
          <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-cs-text">Address<input required disabled={busy} value={url} onChange={(event) => setUrl(event.target.value)} className={FIELD} /></label>
          <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-cs-text">Token<input required type="password" autoComplete="off" disabled={busy} value={token} onChange={(event) => setToken(event.target.value)} className={FIELD} /></label>
        </div>
        {error ? <p role="alert" className="cs-selectable break-words text-cs-bad">{error}</p> : null}
        <button type="submit" disabled={busy} className={`${LINE} self-start text-cs-text`}>{busy ? "Connecting…" : "Connect"}</button>
      </form>
    </details>
  );
}
