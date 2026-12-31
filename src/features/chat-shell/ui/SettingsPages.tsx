import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IS_LINUX, IS_MAC } from "../../../platform/tauri/platform";
import {
  applyChatFont, applySidebarBlur, applySidebarOpacity, applyThemePreference, isLightScheme, loadChatFont, loadInsetGlass, loadSidebarBlur, loadSidebarOpacity, loadThemePreference, loadTranscriptDetail,
  saveChatFont, saveInsetGlass, saveSidebarOpacity, saveThemePreference, saveTranscriptDetail, SIDEBAR_OPACITY_MIN, syncNativeGlass, type ChatFont, type ThemePreference,
} from "../../settings/model/appearance";
import { loadSoundsEnabled, saveSoundsEnabled } from "../../settings/model/sounds";
import { loadNotificationsEnabled, openNotificationSettings, probeNotificationPermission, requestNotificationPermission, saveNotificationsEnabled, type NotificationPermission } from "../../notifications/model/notifications";
import { getAllRateLimits, loadRateLimits, subscribeRateLimits } from "../../providers/model/rateLimitsCache";
import type { RateLimitProvider, RateLimitWindow } from "../../providers/model/rateLimits";
import { chatTheme, BACKGROUND_DEFAULT, parseHex, BACKGROUND_SWATCHES } from "../model/chatTheme";
import { LIGHT_BACKGROUND, saveBackground, saveProjectColors, useBackground, useProjectColors } from "../model/chatLayout";
import { loadAgents } from "../../../integrations/harness/providers/acp/acpAgents";
import { Popover } from "../../../shared/ui/Popover";
import { ExplorerMenu } from "../../files/ui/ExplorerMenu";
import { ColorPicker } from "./ColorPicker";
import { LAYER } from "../../../shared/lib/layers";
import { isTopic, saveShellSettings, setCapability, useShellSettings, type AlertKind, type AlertLevel, type Capability } from "../model/shellSettings";
import { sendToPhone } from "../model/phone";
import { loadUsage, resetLabel, shortCount, startOfDay, turnIsLocal, usageBy, usageByDay, type UsageTurn } from "../model/usage";
import { costByModel, dollars, loadPrices } from "../../usage-cost/usageCost";
import { loadMachineUsage, type MachineTurn, type MachineUsage, onceEach } from "../../usage-cost/machineUsage";
import type { RateTable } from "../../usage-cost/usagePricing";
import { useRemoteMachines } from "../../connections/model/connections";
import type { ShellProject } from "./ChatSidebar";
import { ShellIcon } from "./ShellIcon";

export function SettingRow({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div data-setting={title} className="flex min-h-[64px] items-center gap-6 border-t border-cs-line py-3 data-found:bg-cs-local/10">
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-5">{title}</p>
        {note ? <p className="text-[13px] leading-[18px] text-cs-muted">{note}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}
export function Switch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} className={`relative h-[18px] w-8 shrink-0 cursor-default rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-45 ${on ? "bg-cs-text" : "bg-cs-line"}`}>
      <span className={`absolute top-[2px] size-[14px] rounded-full transition-[left] ${on ? "left-4 bg-cs-canvas" : "left-[2px] bg-cs-muted"}`} />
    </button>
  );
}
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg bg-cs-raised p-[3px]">
      {options.map(([id, name]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onChange(id)} className={`h-[25px] cursor-default rounded-md px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${value === id ? "bg-cs-selected font-medium text-cs-text" : "text-cs-muted hover:text-cs-text"}`}>{name}</button>
      ))}
    </div>
  );
}
const Heading = ({ children, side }: { children: ReactNode; side?: ReactNode }) => <div className="flex h-9 items-center text-[13px] text-cs-faint"><h2 className="flex-1">{children}</h2>{side}</div>;

const SWATCH_NAMES = ["Graphite", "Black", "Green", "Plum", "Navy", "Sand"];

const CHAT_FONT_NAMES: Record<ChatFont, string> = { system: "Inter", serif: "Serif", mono: "JetBrains Mono" };
const CODE_FONT_NAMES = { jetbrains: "JetBrains Mono", system: "System mono" } as const;

/** One of a few names, picked from a small menu. */
export function Pick<T extends string>({ label, value, names, onChange }: { label: string; value: T; names: Record<T, string>; onChange: (value: T) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button type="button" aria-haspopup="menu" aria-label={`${label}, now ${names[value]}`} onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setAt({ x: box.right - 180, y: box.bottom + 4 }); }} className="flex h-8 cursor-default items-center gap-2 rounded-lg px-2 text-[13px] text-cs-muted outline-none hover:bg-cs-raised hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local">{names[value]}<ShellIcon name="down" size={11} /></button>
      {at ? <ExplorerMenu x={at.x} y={at.y} width={180} ariaLabel={label} onClose={() => setAt(null)} items={(Object.keys(names) as T[]).map((id) => ({ kind: "item", id, label: names[id], checked: id === value }))} onPick={(id) => { setAt(null); onChange(id as T); }} /> : null}
    </>
  );
}

export function AppearanceSettings() {
  const [font, setFont] = useState<ChatFont>(loadChatFont);
  const [picking, setPicking] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const background = useBackground();
  const colors = useProjectColors();
  const shell = useShellSettings();
  const [theme, setTheme] = useState<ThemePreference>(loadThemePreference);
  const [opacity, setOpacity] = useState(loadSidebarOpacity);
  const [glass, setGlass] = useState(loadInsetGlass);
  const [detail, setDetail] = useState(loadTranscriptDetail);
  const own = background ?? (isLightScheme() ? LIGHT_BACKGROUND : BACKGROUND_DEFAULT);
  const [hex, setHex] = useState(own);
  useEffect(() => setHex(own), [own]);
  const paint = () => applyThemePreference(loadThemePreference());
  const pick = (value: string | null) => { saveBackground(value); paint(); };
  const light = chatTheme(own).light;
  return (
    <>
      <div data-appearance-preview className="mb-5 flex items-center gap-4 rounded-xl border border-cs-line px-3.5 py-3.5 text-sm">
        <span className="min-w-0 flex-1 truncate">This is how a reply looks.</span>
        <span className="flex h-9 items-center gap-2.5 rounded-lg border border-cs-line bg-cs-raised px-3 font-mono text-xs"><ShellIcon name="terminal" size={13} className="text-cs-muted" />npm run check</span>
        <span className="flex h-9 items-center rounded-[10px] bg-cs-selected px-3">How does this read?</span>
      </div>
      <SettingRow title="Theme" note={background ? "The background you picked decides light or dark." : undefined}>
        <Choice label="Theme" value={background ? (light ? "light" : "dark") : theme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} onChange={(next) => { saveThemePreference(next); saveBackground(null); applyThemePreference(next); setTheme(next); }} />
      </SettingRow>
      <SettingRow title="Background" note="Text and status colors adjust so they stay readable.">
        {BACKGROUND_SWATCHES.map((color, index) => [color, SWATCH_NAMES[index]] as const).map(([color, name]) => (
          <button key={color} type="button" aria-label={name} title={name} aria-pressed={own.toLowerCase() === color.toLowerCase()} onClick={() => pick(color)} className={`grid size-[27px] cursor-default place-items-center rounded-lg border outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${own.toLowerCase() === color.toLowerCase() ? "border-cs-text" : "border-transparent hover:border-cs-line"}`}>
            <span className="size-[19px] rounded-[5px] border border-cs-line" style={{ background: color }} />
          </button>
        ))}
        <input
          ref={field} onFocus={() => setPicking(true)} onClick={() => setPicking(true)}
          aria-label="Background color code" value={hex} spellCheck={false} maxLength={7}
          onChange={(event) => { setHex(event.target.value); const color = parseHex(event.target.value); if (color && event.target.value.replace("#", "").length === 6) pick(color); }}
          onKeyDown={(event) => { if (event.key === "Enter") { const color = parseHex(hex); if (color) pick(color); else setHex(own); } }}
          onBlur={() => { const color = parseHex(hex); if (color) pick(color); else setHex(own); }}
          className="ml-1 h-8 w-[92px] rounded-lg border border-cs-line bg-cs-side px-3 font-mono text-xs outline-none focus:border-cs-local"
        />
        {picking ? (
          <Popover anchor={field} align="end" gap={8} layer={LAYER.dialog + 1} role="dialog" aria-label="Pick a color" onDismiss={() => setPicking(false)} ignore="[aria-label='Background color code']">
            <ColorPicker value={own} onPick={pick} onReset={() => pick(null)} />
          </Popover>
        ) : null}
      </SettingRow>
      <SettingRow title="Opacity" note="Lower it to let the desktop show through.">
        <input
          type="range" aria-label="Opacity" min={Math.round(SIDEBAR_OPACITY_MIN * 100)} max={100} value={Math.round(opacity * 100)}
          onChange={(event) => { const next = applySidebarOpacity(+event.target.value / 100); saveSidebarOpacity(next); setOpacity(next); syncNativeGlass(light ? "light" : "dark"); }}
          className="cs-range w-[190px]" style={{ ["--at" as string]: `${((opacity - SIDEBAR_OPACITY_MIN) / (1 - SIDEBAR_OPACITY_MIN)) * 100}%` }}
        />
        <span className="w-10 text-right text-[13px] tabular-nums">{Math.round(opacity * 100)}%</span>
      </SettingRow>
      {/* Only a Mac lets an app choose the blur. */}
      {IS_MAC ? (
        <SettingRow title="Blur behind the window" note="Softens the desktop when it shows through.">
          <Switch label="Blur behind the window" on={glass} disabled={opacity >= 1} onChange={(on) => { saveInsetGlass(on); setGlass(on); applySidebarBlur(loadSidebarBlur()); }} />
        </SettingRow>
      ) : null}
      <SettingRow title="Chat text size"><Choice label="Chat text size" value={shell.text} options={[["small", "Small"], ["default", "Default"], ["large", "Large"]]} onChange={(text) => saveShellSettings({ text })} /></SettingRow>
      <SettingRow title="Fonts" note="Chat, then code and terminal. Open terminals keep theirs.">
        <Pick label="Chat font" value={font} names={CHAT_FONT_NAMES} onChange={(next) => { saveChatFont(next); applyChatFont(next); setFont(next); }} />
        <Pick label="Code font" value={shell.code} names={CODE_FONT_NAMES} onChange={(code) => saveShellSettings({ code })} />
      </SettingRow>
      <SettingRow title="Chat width" note="Wide uses the whole pane."><Choice label="Chat width" value={shell.wide ? "wide" : "reading"} options={[["reading", "Reading"], ["wide", "Wide"]]} onChange={(value) => saveShellSettings({ wide: value === "wide" })} /></SettingRow>
      <SettingRow title="Finished work" note="Folded shows one line for each run of commands and edits.">
        <Choice label="Finished work" value={detail === "summary" ? "folded" : "open"} options={[["folded", "Folded"], ["open", "Open"]]} onChange={(value) => { const next = value === "folded" ? "summary" : "steps"; saveTranscriptDetail(next); setDetail(next); }} />
      </SettingRow>
      <SettingRow title="Project colors" note="The line under tabs and beside chat names."><Switch label="Project colors" on={colors} onChange={(on) => { saveProjectColors(on); paint(); }} /></SettingRow>
    </>
  );
}

const CAPABILITY_ROWS: [Capability, string, string][] = [
  ["artifacts", "Artifacts", "Pages, notes and sheets open beside the chat and are kept as local files."],
  ["visuals", "Visuals in replies", "Charts and diagrams drawn inside the chat. Off shows their source."],
  ["webSearch", "Web search", "Search connections set up here, such as Exa. The query leaves this machine, also from local models."],
  ["browser", "Browser", "Agents can open pages in a tab here, click and take pictures. You are asked once for each site."],
  ["computerUse", "Computer use", "Agents can see and control the apps you allow, one chat at a time."],
  ["memory", "Project memory", "A chat can save something for later chats in the same project."],
  ["pastChats", "Search past chats", "Agents can read other chats in the same project."],
];

export function CapabilitySettings() {
  const { access, off, live } = useShellSettings();
  return (
    <>
      <p className="pb-4 text-sm text-cs-muted">What agents may do in new chats. You can change it in each chat.</p>
      <SettingRow title="Run commands" note={`Ask first shows a card before each command or change.${loadAgents().length ? " An agent you added decides itself when to ask." : ""}`}>
        <Choice label="Run commands" value={access} options={[["supervised", "Ask first"], ["auto-accept-edits", "Edit without asking"], ["full-access", "Never ask"]]} onChange={(next) => saveShellSettings({ access: next })} />
      </SettingRow>
      {CAPABILITY_ROWS.filter(([id]) => id !== "computerUse" || IS_MAC || IS_LINUX).map(([id, title, note]) => (
        <SettingRow key={id} title={title} note={note}><Switch label={title} on={!off.includes(id)} onChange={(on) => setCapability(id, on)} /></SettingRow>
      ))}
      {IS_MAC || IS_LINUX ? (
        <SettingRow title="Show the app while an agent uses it" note="Opens the side panel with a live picture. Close it and it stays closed until your next message.">
          <Switch label="Show the app while an agent uses it" on={live} onChange={(on) => saveShellSettings({ live: on })} />
        </SettingRow>
      ) : null}
    </>
  );
}

const ALERTS: [AlertKind, string, string][] = [
  ["needs", "A chat needs me", "It wants approval or has a question."],
  ["finished", "A chat finishes", "Only if I'm looking at something else."],
  ["scheduled", "A scheduled task fails", "Runs that go well stay quiet."],
  ["usage", "A usage limit is close", "At 80% of the session or the week."],
];
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const minutes = (value: string) => { const [h, m] = value.split(":").map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };

const PERMISSION_NOTE: Partial<Record<NotificationPermission, string>> = {
  prompt: "Your system is asking about this now. Press Allow there.",
  denied: "Your system does not let this app show them. You can allow it in the system's settings.",
  unsupported: "Notifications are not available here.",
};

export function NotificationSettings() {
  const { alerts, quiet, phone } = useShellSettings();
  const [on, setOn] = useState(loadNotificationsEnabled);
  const [sound, setSound] = useState(loadSoundsEnabled);
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const [topic, setTopic] = useState(phone.topic);
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const look = async () => {
      const now = await probeNotificationPermission();
      if (gone) return;
      setPermission(now);
      // Asks, or waits for the answer to a question that is still open.
      if (now !== "prompt") return;
      const answer = await requestNotificationPermission();
      if (!gone) setPermission(answer);
    };
    void look();
    // Back from the system's settings, where it may have been allowed.
    window.addEventListener("focus", look);
    return () => { gone = true; window.removeEventListener("focus", look); };
  }, [on]);
  return (
    <>
      <Heading>Tell me when</Heading>
      {ALERTS.map(([kind, title, note]) => (
        <SettingRow key={kind} title={title} note={note}>
          <Choice<AlertLevel> label={title} value={alerts[kind]} options={[["alert", "Alert"], ["badge", "Badge"], ["off", "Off"]]} onChange={(level) => saveShellSettings({ alerts: { ...alerts, [kind]: level } })} />
        </SettingRow>
      ))}
      {/* Beside the heading, not under it: a line that comes and goes would move the switches from under the pointer. */}
      <div className="flex items-baseline justify-between gap-3 pt-4">
        <Heading>Where alerts go</Heading>
        {!on && !phone.on ? <p role="status" className="text-[13px] leading-[19px] text-cs-wait">Nowhere yet. Turn one of these on.</p> : null}
      </div>
      <SettingRow title={IS_MAC ? "This Mac" : "This computer"} note={on ? PERMISSION_NOTE[permission ?? "granted"] : undefined}>
        {on && permission === "denied" ? <button type="button" onClick={() => void openNotificationSettings().catch(() => undefined)} className="h-8 cursor-default rounded-lg bg-cs-raised px-3 text-[13px] outline-none hover:bg-cs-selected focus-visible:ring-2 focus-visible:ring-cs-local">Open settings</button> : null}
        <Switch label="Notifications on this computer" on={on} onChange={(next) => { saveNotificationsEnabled(next); setOn(next); }} />
      </SettingRow>
      <SettingRow title="Sound"><Switch label="Sound" on={sound} onChange={(next) => { saveSoundsEnabled(next); setSound(next); }} /></SettingRow>
      <SettingRow title="Phone, through ntfy" note={sent ?? "Sends the chat's name and nothing from inside it. Anyone who knows the topic can read it, so pick a hard one."}>
        <input
          aria-label="ntfy topic" value={topic} placeholder="topic" spellCheck={false} onChange={(event) => { setTopic(event.target.value); setSent(null); }}
          onBlur={() => saveShellSettings({ phone: { on: phone.on && isTopic(topic), topic } })} className="h-8 w-40 rounded-lg border border-cs-line bg-cs-side px-3 font-mono text-xs outline-none focus:border-cs-local"
        />
        {phone.on ? <button type="button" onClick={() => void sendToPhone("Test from Fibril").then((ok) => setSent(ok ? "Sent a test. It should be on your phone." : "ntfy did not take it. Check the topic and your connection."))} className="h-8 cursor-default rounded-lg bg-cs-raised px-3 text-[13px] outline-none hover:bg-cs-selected focus-visible:ring-2 focus-visible:ring-cs-local">Test</button> : null}
        <Switch label="Phone alerts" on={phone.on} disabled={!isTopic(topic)} onChange={(next) => saveShellSettings({ phone: { on: next, topic } })} />
      </SettingRow>
      <SettingRow title="Quiet hours" note="Alerts are held back. Badges still update.">
        {quiet ? (
          <>
            <input type="time" aria-label="Quiet from" value={clock(quiet.from)} onChange={(event) => { const from = minutes(event.target.value); if (from !== null) saveShellSettings({ quiet: { ...quiet, from } }); }} className="cs-time" />
            <span className="text-[13px] text-cs-muted">to</span>
            <input type="time" aria-label="Quiet to" value={clock(quiet.to)} onChange={(event) => { const to = minutes(event.target.value); if (to !== null) saveShellSettings({ quiet: { ...quiet, to } }); }} className="cs-time" />
          </>
        ) : null}
        <Switch label="Quiet hours" on={!!quiet} onChange={(next) => saveShellSettings({ quiet: next ? { from: 60, to: 480 } : null })} />
      </SettingRow>
    </>
  );
}

const PROVIDER: Record<RateLimitProvider, string> = { claude: "Claude", codex: "Codex", opencode: "OpenCode", devin: "Devin" };

type CountedTurn = UsageTurn & Partial<Pick<MachineTurn, "local" | "name">>;
const countsAsLocal = (turn: CountedTurn) => turn.local ?? turnIsLocal(turn);
const together = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

export function UsageSettings({ providers, projectOf }: { providers: readonly RateLimitProvider[]; projectOf: (cwd: string) => ShellProject | null }) {
  const [here, setTurns] = useState<UsageTurn[] | null>(null);
  const { machines } = useRemoteMachines();
  const [there, setThere] = useState<MachineUsage | null>(null);
  const turns = useMemo(() => here && onceEach<CountedTurn>(here, there?.turns ?? []), [here, there]);
  const [error, setError] = useState<string | null>(null);
  const [, tick] = useState(0);
  const now = useMemo(() => Date.now(), []);
  const [span, setSpan] = useState<"7" | "30" | "90">("7");
  const count = Number(span);
  const [prices, setPrices] = useState<RateTable | "loading" | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    loadUsage(startOfDay(now, count - 1)).then((found) => { if (!gone) setTurns(found); }, (reason: unknown) => { if (!gone) setError(String(reason)); });
    return () => { gone = true; };
  }, [now, count]);
  useEffect(() => {
    setThere(null);
    if (!machines.length) return;
    let gone = false;
    void loadMachineUsage(machines, startOfDay(now, count - 1)).then((found) => { if (!gone) setThere(found); });
    return () => { gone = true; };
  }, [machines, now, count]);
  const estimate = () => {
    setPrices("loading");
    setPriceError(null);
    loadPrices().then(setPrices, (reason: unknown) => { setPrices(null); setPriceError(String(reason)); });
  };
  const table = prices === "loading" ? null : prices;
  const models = useMemo(() => costByModel(turns ?? [], table, countsAsLocal), [turns, table]);
  const total = models.reduce((sum, row) => sum + (row.usd ?? 0), 0);
  useEffect(() => {
    // An answer without numbers can be from before you signed in, so ask again.
    const known = (provider: RateLimitProvider) => Object.values(getAllRateLimits()).some((entry) => entry.provider === provider && (entry.session || entry.weekly || entry.monthly));
    for (const provider of providers) void Promise.resolve(loadRateLimits(provider, "default", !known(provider))).catch(() => undefined);
    return subscribeRateLimits(() => tick((n) => n + 1));
  }, [providers]);
  const limits = Object.values(getAllRateLimits()).filter((entry) => providers.includes(entry.provider) && (entry.session || entry.weekly || entry.monthly));
  const days = usageByDay(turns ?? [], now, count, countsAsLocal);
  const most = Math.max(1, ...days.flatMap((day) => [day.local, day.hosted]));
  const rows = usageBy(turns ?? [], (turn) => projectOf(turn.cwd)?.key ?? "", countsAsLocal);
  const byKey = new Map((turns ?? []).map((turn) => { const own = projectOf(turn.cwd); return [own?.key ?? "", own] as const; }));
  return (
    <>
      {limits.map((entry) => (
        <section key={entry.provider} aria-label={`${PROVIDER[entry.provider]} plan`}>
          <Heading>{PROVIDER[entry.provider]} plan</Heading>
          {entry.session ? <Limit name="Current session" window={entry.session} /> : null}
          {entry.weekly ? <Limit name="This week" window={entry.weekly} /> : null}
          {entry.monthly ? <Limit name="This month" window={entry.monthly} /> : null}
        </section>
      ))}
      {limits.length === 0 ? <p className="pb-3 text-[13px] leading-5 text-cs-muted">Sign in to Claude Code or Codex to see how much of your plan is left.</p> : null}
      <Heading side={<span className="flex items-center gap-4 text-xs text-cs-muted"><Key color="bg-cs-local">Local</Key><Key color="bg-cs-muted">Hosted</Key><Choice label="Days shown" value={span} options={[["7", "7 days"], ["30", "30 days"], ["90", "90 days"]]} onChange={setSpan} /></span>}>Tokens</Heading>
      {error ? <p role="alert" className="py-6 text-[13px] text-cs-bad">{error}</p> : (
        <div data-usage-days className="flex h-[158px] items-end pb-1 pt-3" role="img" aria-label={days.map((day) => `${day.label}: ${shortCount(day.local)} local, ${shortCount(day.hosted)} hosted`).join(". ")}>
          {days.map((day) => (
            <div key={day.day} title={`${shortCount(day.local)} local, ${shortCount(day.hosted)} hosted`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
              <div className={`flex min-h-0 w-full flex-1 items-end justify-center ${count > 7 ? "px-px" : "gap-0.5"}`}>
                <span className="max-w-[22px] flex-1 rounded-t-[3px] bg-cs-local" style={{ height: day.local ? `max(2px, ${(day.local / most) * 100}%)` : 1 }} />
                <span className="max-w-[22px] flex-1 rounded-t-[3px] bg-cs-muted" style={{ height: day.hosted ? `max(2px, ${(day.hosted / most) * 100}%)` : 1 }} />
              </div>
              <span className="h-4 whitespace-nowrap text-xs text-cs-muted">{count > 7 && (days.length - 1 - days.indexOf(day)) % (count > 30 ? 15 : 5) ? "" : day.label}</span>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-[1fr_110px_110px] pt-3 text-sm">
        <span className="flex h-10 items-center text-[13px] text-cs-faint">By project</span>
        <span className="flex h-10 items-center justify-end text-[13px] text-cs-faint">Hosted</span>
        <span className="flex h-10 items-center justify-end text-[13px] text-cs-faint">Local</span>
        {rows.map((row) => {
          const project = byKey.get(row.key);
          return (
            <div key={row.key} data-usage-project={project?.name ?? "No project"} className="contents [&>*]:flex [&>*]:h-[42px] [&>*]:items-center [&>*]:border-t [&>*]:border-cs-line">
              <span className="min-w-0 gap-2.5"><span aria-hidden className="h-3.5 w-[3px] rounded-sm" style={{ background: project?.color ?? "var(--color-cs-faint)" }} /><span className="truncate">{project?.name ?? "No project"}</span></span>
              <span className="justify-end tabular-nums text-cs-muted">{shortCount(row.hosted)}</span>
              <span className="justify-end tabular-nums text-cs-muted">{shortCount(row.local)}</span>
            </div>
          );
        })}
      </div>
      {turns?.length === 0 ? <p className="border-t border-cs-line py-4 text-[13px] text-cs-muted">No turns in the last {count} days.</p> : null}
      {models.length ? (
        <div className="grid grid-cols-[1fr_110px_110px_110px] pt-5 text-sm">
          <span className="flex h-10 items-center text-[13px] text-cs-faint">By model</span>
          <span className="flex h-10 items-center justify-end text-[13px] text-cs-faint">Tokens</span>
          <span className="flex h-10 items-center justify-end text-[13px] text-cs-faint">From cache</span>
          <span className="flex h-10 items-center justify-end text-[13px] text-cs-faint">{table ? "At API prices" : ""}</span>
          {models.map((row) => (
            <div key={`${row.harness} ${row.model}`} data-usage-model={row.model} className="contents [&>*]:flex [&>*]:h-[42px] [&>*]:items-center [&>*]:border-t [&>*]:border-cs-line">
              <span className="min-w-0"><span className="truncate">{row.name}</span></span>
              <span className="justify-end tabular-nums text-cs-muted">{shortCount(row.tokens)}</span>
              <span className="justify-end tabular-nums text-cs-muted">{shortCount(row.read)}</span>
              <span className="justify-end tabular-nums text-cs-muted">{!table ? "" : row.local ? "local" : row.usd === null ? "no price" : dollars(row.usd)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {models.some((row) => !row.local) ? (
        table ? <p className="border-t border-cs-line pt-3 text-[13px] text-cs-muted">{models.some((row) => !row.local && row.usd !== null) ? `Together ${dollars(total)}${models.some((row) => !row.local && row.usd === null) ? ", without the models that have no price" : ""}. This is what the same tokens cost at API prices, not what your plan charges.` : "No price is known for these models."}</p>
          : <button type="button" disabled={prices === "loading"} onClick={estimate} title="Reads LiteLLM's public price list from GitHub. Nothing about your use is sent." className="mt-3 h-8 cursor-default rounded-lg bg-cs-raised px-3 text-[13px] outline-none hover:bg-cs-selected focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-50">{prices === "loading" ? "Reading prices…" : "Estimate the cost at API prices"}</button>
      ) : null}
      {priceError ? <p role="alert" className="pt-2 text-[13px] text-cs-bad">{priceError}</p> : null}
      <p className="py-4 text-xs text-cs-faint">
        Counted from the chats on this computer{there?.names.length ? ` and on ${together(there.names)}` : ""}. Input read from a cache is not in the token counts.
        {there?.asleep.length ? ` ${together(there.asleep)} did not answer, so ${there.asleep.length > 1 ? "their turns are" : "its turns are"} not in it.` : ""}
        {there?.outdated.map((name) => ` ${name} is not in it. Update its program under Settings, Machines.`)}
      </p>
    </>
  );
}
const Key = ({ color, children }: { color: string; children: ReactNode }) => <span className="flex items-center gap-1.5"><span className={`size-2 rounded-[2px] ${color}`} />{children}</span>;
function Limit({ name, window }: { name: string; window: RateLimitWindow }) {
  const used = Math.round(window.usedPercent);
  const soon = window.resetsAt !== null && window.resetsAt - Date.now() < 86_400_000;
  const when = window.resetsAt === null ? "" : resetLabel(window.resetsAt, Date.now(), true);
  return (
    <div className="pb-4">
      <div className="flex h-7 items-center text-sm"><span className="flex-1">{name}</span><span className="text-[13px] text-cs-muted">{when ? `Resets ${soon ? "at " : ""}${when}` : ""}</span></div>
      <div className="flex items-center gap-4">
        <div role="meter" aria-label={name} aria-valuenow={used} aria-valuemin={0} aria-valuemax={100} className="h-1.5 flex-1 overflow-hidden rounded-full bg-cs-line"><div className={`h-full ${used >= 90 ? "bg-cs-bad" : used >= 80 ? "bg-cs-wait" : "bg-cs-text"}`} style={{ width: `${used}%` }} /></div>
        <span className="w-[72px] text-right text-[13px] tabular-nums">{used}% used</span>
      </div>
    </div>
  );
}
