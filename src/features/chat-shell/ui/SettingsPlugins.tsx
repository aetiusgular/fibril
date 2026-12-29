import { useEffect, useMemo, useState, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { listSkills, type DiscoveredSkill } from "../../../platform/tauri/fs";
import { pluginControl, pluginRowKey, scopeLabel } from "../../claude-plugins/model/pluginCli";
import { setPluginEnabled, useClaudePlugins } from "../../claude-plugins/model/plugins";
import { connectorStateLine, STATUS_LABEL } from "../../gateway-connectors/ui/ConnectorCard";
import { cancelSignIn, dockerStateMessage, refreshInstalled, signInAndTest, testConnector, useInstalledConnectors, type InstalledConnector } from "../../gateway-connectors/model/installed";
import { addOwnConnection, removeOwnConnection } from "../../gateway-connectors/model/ownConnections";
import { openConnectorsPage } from "../../gateway-connectors/model/navigation";
import { selectedProviderAccountId } from "../../providers/model/providerAccounts";
import { MCP_PROVIDER_LABELS } from "../../settings/model/mcp";
import { getCachedMcpSettings, loadMcpSettings, subscribeMcpSettings, type McpServerRow } from "../../settings/model/mcpSettingsCache";
import type { SettingsSectionId } from "../../settings/model/settings";
import { loadDisabledSkillPaths, saveDisabledSkillPaths, SKILLS_CHANGE_EVENT } from "../../skills/model/skills";
import { setConnection, useShellSettings } from "../model/shellSettings";
import { isHarnessAvailable } from "../../../integrations/harness/core/availability";
import { hasPiMidTask, setPiMidTask } from "../../../integrations/harness/providers/pi/piFiles";
import { Switch } from "./SettingsPages";
import { useOpenFullSettings } from "./SettingsWindow";
import { ShellIcon } from "./ShellIcon";

type Tab = Extract<SettingsSectionId, "connectors" | "skills" | "plugins">;
const COLUMNS = "grid grid-cols-[34px_minmax(0,1.75fr)_minmax(0,1fr)_minmax(0,0.75fr)_32px_20px] items-center gap-x-4";

function Row({ name, note, count, state, warn, control, onOpen, open, children }: {
  name: string; note: string; count?: string; state: ReactNode; warn?: boolean; control: ReactNode; onOpen: () => void; open?: boolean; children?: ReactNode;
}) {
  return (
    <li data-plugin-row={name} className="border-b border-cs-line py-3 last:border-b-0">
      <div className={`${COLUMNS} text-[13px]`}>
        <span aria-hidden className="grid size-[34px] place-items-center rounded-lg bg-cs-raised font-medium">{(/[\p{L}\p{N}]/u.exec(name)?.[0] ?? "?").toUpperCase()}</span>
        <span className="min-w-0"><span className="block truncate text-sm font-medium leading-5">{name}</span><span className="block truncate leading-[18px] text-cs-muted" title={note}>{note}</span></span>
        <span className="truncate text-cs-muted" title={count}>{count}</span>
        <span className={`truncate ${warn ? "text-cs-wait" : "text-cs-muted"}`}>{state}</span>
        {control}
        <button type="button" aria-label={`Open ${name}`} aria-expanded={open} onClick={onOpen} className="grid size-7 cursor-default place-items-center rounded-md text-cs-faint outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name={open ? "down" : "right"} size={13} /></button>
      </div>
      {children}
    </li>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="py-4 text-[13px] text-cs-muted">{children}</p>;
const firstLine = (text: string) => text.trim().split(/\n/)[0];

/** One server that several harnesses have of their own, as one line. */
export function groupServers(rows: readonly McpServerRow[]): { name: string; where: string; state: string; off: boolean }[] {
  const byName = new Map<string, McpServerRow[]>();
  for (const row of rows) byName.set(row.name, [...(byName.get(row.name) ?? []), row]);
  return [...byName].map(([name, list]) => {
    const states = [...new Set(list.map((row) => row.status.replace(/^[✓✗!⚠]\s*/u, "")))];
    return { name, where: [...new Set(list.map((row) => MCP_PROVIDER_LABELS[row.provider]))].join(", "), state: states.length === 1 ? states[0] : "Differs", off: list.every((row) => row.enabled === false) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function PluginSettings({ tab, cwd, onSelect }: { tab: Tab; cwd: string; onSelect: (section: SettingsSectionId) => void }) {
  const openFull = useOpenFullSettings();
  const { connectionsOff } = useShellSettings();
  const installed = useInstalledConnectors();
  const account = useMemo(() => selectedProviderAccountId("claude", cwd), [cwd]);
  const plugins = useClaudePlugins(account);
  const [servers, setServers] = useState<McpServerRow[]>(() => getCachedMcpSettings(cwd)?.servers ?? []);
  const [skills, setSkills] = useState<DiscoveredSkill[] | null>(null);
  const [skillsOff, setSkillsOff] = useState(loadDisabledSkillPaths);
  const [error, setError] = useState("");
  useEffect(() => {
    void refreshInstalled();
    const stop = subscribeMcpSettings(cwd, (snapshot) => setServers(snapshot.servers));
    void loadMcpSettings(cwd).then((snapshot) => setServers(snapshot.servers), () => undefined);
    let on = true;
    listSkills(cwd).then((list) => on && setSkills(list), (reason) => on && setError(String(reason)));
    const read = () => setSkillsOff(loadDisabledSkillPaths());
    window.addEventListener(SKILLS_CHANGE_EVENT, read);
    return () => { on = false; stop(); window.removeEventListener(SKILLS_CHANGE_EVENT, read); };
  }, [cwd]);
  const own = useMemo(() => groupServers(servers), [servers]);
  const list = plugins.plugins ?? [];
  const [opened, setOpened] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const add = () => (tab === "connectors" ? setAdding(true) : openFull(tab));
  const catalog = () => { openConnectorsPage("discover"); openFull("connectors"); };
  const state = (connector: InstalledConnector): { text: ReactNode; warn?: boolean } => {
    if (installed.signingIn.includes(connector.profileId)) return { text: <button type="button" className="underline" onClick={() => cancelSignIn(connector.profileId)}>Stop waiting</button> };
    if (installed.testing.includes(connector.profileId)) return { text: "Testing…" };
    const act = (label: string, run: () => Promise<unknown> | void) => <button type="button" className="cursor-default underline-offset-2 outline-none hover:underline focus-visible:underline" onClick={() => void Promise.resolve(run()).catch((reason) => setError(String(reason)))}>{label}</button>;
    if (connector.status === "needs-sign-in") return { warn: true, text: act("Sign in", () => signInAndTest(connector)) };
    if (connector.status === "needs-setup") return { warn: true, text: act("Set up", () => openFull("connectors")) };
    if (connector.status === "failed") return { warn: true, text: act("Failed, test again", () => testConnector(connector)) };
    if (connector.status === "untested") return { text: act("Test it", () => testConnector(connector)) };
    return { text: connector.auth === "oauth" ? "Signed in" : STATUS_LABEL.ready };
  };
  const tabs: [Tab, string, number | null][] = [
    ["connectors", "Connections", installed.connectors.length + own.length],
    ["skills", "Skills", skills?.length ?? null],
    ["plugins", "Plugins", plugins.plugins ? list.length : null],
  ];
  const docker = tab === "connectors" ? dockerStateMessage(installed.dockerState, installed.error) : null;
  return (
    <>
      <p className="-mt-1 pb-3 text-sm text-cs-muted">Set up once here, for the harnesses that take tools from this app.</p>
      <div className="flex items-end border-b border-cs-line">
        <div role="tablist" aria-label="Plugins" className="flex flex-1 gap-6">
          {tabs.map(([id, label, count]) => (
            <button key={id} type="button" role="tab" aria-selected={id === tab} onClick={() => onSelect(id)} className={`-mb-px cursor-default border-b-2 pb-2.5 pt-1.5 text-[13px] outline-none focus-visible:text-cs-local ${id === tab ? "border-cs-text font-medium" : "border-transparent text-cs-muted hover:text-cs-text"}`}>
              {label}{count === null ? null : <span className="ml-1.5 font-normal text-cs-muted">{count}</span>}
            </button>
          ))}
        </div>
        <button type="button" onClick={add} className="mb-1 flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] font-medium outline-none hover:bg-cs-selected/55 focus-visible:ring-2 focus-visible:ring-cs-local"><ShellIcon name="plus" size={13} />Add</button>
      </div>
      {error ? <p role="alert" className="cs-selectable pt-3 text-[13px] text-cs-wait">{error}</p> : null}
      {tab === "connectors" ? (
        <>
          {adding ? <AddConnection taken={installed.connectors.map((connector) => connector.sessionName)} onCatalog={catalog} onClose={() => setAdding(false)} /> : null}
          <ul aria-label="Connections" className="pt-1">
            {installed.connectors.map((connector) => {
              const at = state(connector);
              const tools = connector.test?.tools;
              return (
                <Row
                  key={connector.profileId} name={connector.title} note={firstLine(connector.description) || connector.server} state={at.text} warn={at.warn} open={opened === connector.sessionName}
                  onOpen={() => { if (connector.launch) setOpened(opened === connector.sessionName ? null : connector.sessionName); else { openConnectorsPage("yours"); openFull("connectors"); } }}
                  count={tools === undefined ? "" : `${tools} tool${tools === 1 ? "" : "s"}`}
                  control={<Switch label={connector.title} on={connector.status === "ready" && !connectionsOff.includes(connector.sessionName)} disabled={connector.status !== "ready"} onChange={(on) => setConnection(connector.sessionName, on)} />}
                >
                  {opened === connector.sessionName ? (
                    <div className="pl-[50px] pt-2 text-[13px] leading-[19px] text-cs-muted">
                      <p className="cs-selectable break-all font-mono text-xs">{[connector.launch?.command, ...(connector.launch?.args ?? [])].join(" ")}</p>
                      <p className="pt-1.5">{connector.test?.toolNames?.join(", ") || "It offers no tools."}</p>
                      <button type="button" onClick={() => removeOwnConnection(connector.sessionName)} className="mt-2 h-7 cursor-default rounded-[7px] bg-cs-selected px-3 font-medium text-cs-text outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-cs-local">Remove</button>
                    </div>
                  ) : null}
                  {connector.status === "failed" ? <p className="cs-selectable pl-[50px] pt-1 text-[13px] text-cs-muted">{connectorStateLine({} as never, connector, {})}</p> : null}
                </Row>
              );
            })}
            {own.map((server) => (
              <Row key={server.name} name={server.name} note={`Set in ${server.where}`} state={server.off ? "Off there" : server.state} control={<span />} onOpen={() => onSelect("mcp")} />
            ))}
          </ul>
          {docker && installed.connectors.some((connector) => !connector.launch) ? <p role="status" className="py-3 text-[13px] text-cs-muted">{docker}</p> : null}
          {!installed.connectors.length && !own.length && !adding ? <Empty>{installed.loading ? "Looking for connections…" : "No connections yet. Add one to give agents its tools."}</Empty> : null}
          <p className="pt-3 text-[13px] leading-[19px] text-cs-faint">A connection sends what the agent asks to that service, even from a chat on a local model.</p>
        </>
      ) : null}
      {tab === "skills" ? (
        <ul aria-label="Skills" className="pt-1">
          {skills?.map((skill) => (
            <Row
              key={skill.path} name={skill.name} note={firstLine(skill.description)} count={skill.scope === "user" ? "Yours, every project" : skill.scope === "builtin" ? "Built in" : "This project"} state={skill.source}
              onOpen={() => openFull("skills")}
              control={<Switch label={skill.name} on={!skillsOff.includes(skill.path)} onChange={(on) => { try { saveDisabledSkillPaths(on ? skillsOff.filter((path) => path !== skill.path) : [...skillsOff, skill.path]); setSkillsOff(loadDisabledSkillPaths()); } catch { setError("That could not be saved. Try again."); } }} />}
            />
          ))}
          {skills?.length === 0 ? <Empty>No skills yet. A skill is a folder with instructions an agent reads when they fit.</Empty> : null}
          {!skills && !error ? <Empty>Looking for skills…</Empty> : null}
        </ul>
      ) : null}
      {tab === "plugins" ? (
        <ul aria-label="Plugins" className="pt-1">
          <PiMidTask cwd={cwd} />
          {list.map((plugin) => {
            const key = pluginRowKey(plugin);
            const control = pluginControl(plugin);
            return (
              <Row
                key={key} name={plugin.name} note={plugin.marketplace} count={scopeLabel(plugin.scope)} state={plugin.errors.length ? "Has errors" : plugin.version && /\d/.test(plugin.version) ? `v${plugin.version}` : ""} warn={plugin.errors.length > 0} onOpen={() => openFull("plugins")}
                control={<Switch label={plugin.name} on={plugin.enabled} disabled={control.kind !== "switch" || plugins.pending.includes(key)} onChange={(on) => void setPluginEnabled(plugin, on, account)} />}
              >
                {plugins.rowErrors[key] ? <p role="alert" className="pl-[50px] pt-1 text-[13px] text-cs-wait">{plugins.rowErrors[key]}</p> : null}
              </Row>
            );
          })}
          {plugins.error ? <Empty>Claude Code's plugins could not be read: {plugins.error}</Empty> : plugins.plugins && !list.length ? <Empty>No plugins yet. These are Claude Code's, and only its chats use them.</Empty> : !plugins.plugins ? <Empty>Asking Claude Code…</Empty> : null}
        </ul>
      ) : null}
    </>
  );
}

const PI_MID_TASK = "https://github.com/aetiusgular/pi-mid-task";

/** The one plugin this app knows for Pi. Pi's own menus leave this to the person, and so does this. */
function PiMidTask({ cwd }: { cwd: string }) {
  const [on, setOn] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const there = isHarnessAvailable("pi");
  useEffect(() => {
    let live = true;
    if (there) hasPiMidTask(cwd).then((found) => live && setOn(found), (reason) => live && setError(String(reason)));
    return () => { live = false; };
  }, [cwd, there]);
  if (!there) return null;
  const change = async (next: boolean) => {
    setBusy(true);
    setError("");
    try {
      await setPiMidTask(next);
      setOn(next);
    } catch (reason) {
      setError(String(reason instanceof Error ? reason.message : reason));
    }
    setBusy(false);
  };
  return (
    <Row
      name="pi-mid-task" note="Pi answers a message you send while it works, then finishes its task" count="For Pi, every project"
      state={busy ? (on ? "Removing…" : "Installing…") : on ? "Installed" : ""} open={open} onOpen={() => setOpen(!open)}
      control={<Switch label="pi-mid-task" on={!!on} disabled={busy || on === undefined} onChange={(next) => void change(next)} />}
    >
      {open ? (
        <div className="cs-selectable pl-[50px] pt-2 text-[13px] leading-[19px] text-cs-muted">
          <p>It tells Pi's model that your message came in the middle of a task, and lets Send now leave a running command going in the background. Without it Pi gets just your words, may drop its task, and Send now stops the command.</p>
          <p className="pt-1.5">It wraps Pi's bash, works in Pi's terminal too, and counts for chats opened from now on. On another machine, run <span className="font-mono text-xs">pi install</span> there. <button type="button" className="underline" onClick={() => void openUrl(PI_MID_TASK)}>What it does</button></p>
        </div>
      ) : null}
      {error ? <p role="alert" className="cs-selectable pl-[50px] pt-1 text-[13px] text-cs-wait">{error}</p> : null}
    </Row>
  );
}

function AddConnection({ taken, onCatalog, onClose }: { taken: string[]; onCatalog: () => void; onClose: () => void }) {
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true);
    setError("");
    const result = await addOwnConnection(line, taken);
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.message);
  };
  return (
    <section aria-label="Add a connection" className="border-b border-cs-line py-4">
      <form onSubmit={(event) => { event.preventDefault(); if (line.trim() && !busy) void submit(); }} className="flex h-[42px] items-center gap-2.5 rounded-[10px] border border-cs-line pl-3.5 pr-2 focus-within:border-cs-local">
        <ShellIcon name="plug" size={14} className="text-cs-faint" />
        <input
          autoFocus value={line} onChange={(event) => setLine(event.target.value)} disabled={busy} spellCheck={false} aria-label="Address or command" placeholder="https://mcp.example.com/mcp  or  npx -y some-mcp-server"
          onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}
          className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-cs-faint"
        />
        <button type="submit" disabled={!line.trim() || busy} className="h-7 shrink-0 cursor-default rounded-[7px] bg-cs-selected px-3 text-[13px] font-medium outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-50">{busy ? "Connecting…" : "Connect"}</button>
      </form>
      <p className="flex items-baseline gap-4 pt-2 text-[13px] leading-[19px] text-cs-muted">
        <span className="flex-1">{busy ? "If it asks you to sign in, your browser opens." : "It is started once to read its tools. Only add one you trust: it runs as you."}</span>
        <button type="button" onClick={onCatalog} className="cursor-default outline-none hover:text-cs-text focus-visible:text-cs-local">Browse Docker's catalog</button>
        <button type="button" onClick={onClose} className="cursor-default outline-none hover:text-cs-text focus-visible:text-cs-local">Cancel</button>
      </p>
      {error ? <p role="alert" className="cs-selectable whitespace-pre-wrap break-words pt-2 text-[13px] leading-[19px] text-cs-wait">{error}</p> : null}
    </section>
  );
}
