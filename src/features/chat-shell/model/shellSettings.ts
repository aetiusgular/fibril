import { useSyncExternalStore } from "react";
import type { RuntimeMode } from "../../sessions/model/session";
import { SEARCHES, type SearchEngine } from "./address";

/** Settings the window adds: chat width, text size, capabilities, alert rules. */
const KEY = "fibril.settings";
export const SHELL_SETTINGS_CHANGE = "fibril:settings-change";

export type Capability = "artifacts" | "visuals" | "webSearch" | "browser" | "computerUse" | "memory" | "pastChats";
export type AlertKind = "needs" | "finished" | "scheduled" | "usage";
export type AlertLevel = "alert" | "badge" | "off";
export type ShellSettings = {
  access: Exclude<RuntimeMode, "auto">;
  off: Capability[];
  alerts: Record<AlertKind, AlertLevel>;
  /** Minutes after midnight, or null for no quiet hours. */
  quiet: { from: number; to: number } | null;
  phone: { on: boolean; topic: string };
  wide: boolean;
  text: "small" | "default" | "large";
  /** Code and terminals: the font that comes with the app, or the system's own. */
  code: "jetbrains" | "system";
  /** Connections that start in no chat, by the name chats see. */
  connectionsOff: string[];
  /** Where words typed into a browser tab go. */
  search: SearchEngine;
  /** The side panel opens with the live picture when an agent uses an app. */
  live: boolean;
  /** A likely next message stands grey in the empty message box. */
  guess: boolean;
  /** The Mac does not go to sleep while an agent works here. */
  awake: boolean;
};
export const SHELL_DEFAULTS: ShellSettings = {
  access: "supervised",
  off: [],
  alerts: { needs: "alert", finished: "badge", scheduled: "alert", usage: "badge" },
  quiet: null,
  phone: { on: false, topic: "" },
  wide: false,
  text: "default",
  code: "jetbrains",
  connectionsOff: [],
  search: "google",
  live: true,
  guess: true,
  awake: false,
};
const CAPABILITIES: Capability[] = ["artifacts", "visuals", "webSearch", "browser", "computerUse", "memory", "pastChats"];
const LEVELS: AlertLevel[] = ["alert", "badge", "off"];

/** Anything unreadable falls back to its default, one field at a time. */
export function parseShellSettings(raw: string | null): ShellSettings {
  let saved: Partial<Record<keyof ShellSettings, unknown>> = {};
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) saved = value;
  } catch {
    /* defaults */
  }
  const minute = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 1440;
  const quiet = saved.quiet as { from?: unknown; to?: unknown } | null | undefined;
  const alerts = (saved.alerts ?? {}) as Record<string, unknown>;
  const phone = (saved.phone ?? {}) as { on?: unknown; topic?: unknown };
  const topic = typeof phone.topic === "string" ? phone.topic : "";
  return {
    access: saved.access === "auto-accept-edits" || saved.access === "full-access" ? saved.access : "supervised",
    off: Array.isArray(saved.off) ? CAPABILITIES.filter((id) => (saved.off as unknown[]).includes(id)) : [],
    alerts: Object.fromEntries(
      Object.entries(SHELL_DEFAULTS.alerts).map(([kind, level]) => [kind, LEVELS.includes(alerts[kind] as AlertLevel) ? alerts[kind] : level]),
    ) as ShellSettings["alerts"],
    quiet: quiet && minute(quiet.from) && minute(quiet.to) ? { from: quiet.from as number, to: quiet.to as number } : null,
    phone: { on: phone.on === true && isTopic(topic), topic },
    wide: saved.wide === true,
    text: saved.text === "small" || saved.text === "large" ? saved.text : "default",
    code: saved.code === "system" ? "system" : "jetbrains",
    connectionsOff: Array.isArray(saved.connectionsOff) ? saved.connectionsOff.filter((name): name is string => typeof name === "string").slice(0, 200) : [],
    search: Object.keys(SEARCHES).includes(String(saved.search)) ? (saved.search as SearchEngine) : "google",
    live: saved.live !== false,
    guess: saved.guess !== false,
    awake: saved.awake === true,
  };
}

/** ntfy topics are 1 to 64 letters, digits, `_` and `-` (ntfy.sh docs). */
export const isTopic = (topic: string) => /^[A-Za-z0-9_-]{1,64}$/.test(topic);

let raw: string | null | undefined;
let current = SHELL_DEFAULTS;
export function loadShellSettings(): ShellSettings {
  let next: string | null = null;
  try {
    next = localStorage.getItem(KEY);
  } catch {
    /* defaults */
  }
  if (next !== raw) {
    raw = next;
    current = parseShellSettings(next);
  }
  return current;
}
export function saveShellSettings(patch: Partial<ShellSettings>) {
  const next = { ...loadShellSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* holds until the next read */
  }
  applyShellSettings();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SHELL_SETTINGS_CHANGE));
}
function subscribe(change: () => void) {
  window.addEventListener(SHELL_SETTINGS_CHANGE, change);
  window.addEventListener("storage", change);
  return () => {
    window.removeEventListener(SHELL_SETTINGS_CHANGE, change);
    window.removeEventListener("storage", change);
  };
}
export const useShellSettings = () => useSyncExternalStore(subscribe, loadShellSettings, () => SHELL_DEFAULTS);

export const capabilityOn = (id: Capability) => !loadShellSettings().off.includes(id);
export const setCapability = (id: Capability, on: boolean) => {
  const off = loadShellSettings().off.filter((entry) => entry !== id);
  saveShellSettings({ off: on ? off : [...off, id] });
};

export const setConnection = (name: string, on: boolean) => {
  const off = loadShellSettings().connectionsOff.filter((entry) => entry !== name);
  saveShellSettings({ connectionsOff: on ? off : [...off, name] });
};

/** The page's own classes for text size and width. */
export function applyShellSettings() {
  if (typeof document === "undefined") return;
  const { wide, text, code } = loadShellSettings();
  const root = document.documentElement.classList;
  root.toggle("cs-wide", wide);
  root.toggle("cs-text-small", text === "small");
  root.toggle("cs-text-large", text === "large");
  root.toggle("cs-system-mono", code === "system");
}

/** An app command an agent may not use while its capability is off, as a reason it can read. */
export function capabilityRefusal(action: string): string | null {
  const rule: [RegExp, Capability, string][] = [
    [/^artifacts\./, "artifacts", "Artifacts are switched off in Settings, Capabilities."],
    [/^memory\./, "memory", "Project memory is switched off in Settings, Capabilities."],
    [/^sessions\.(list|read|search)$/, "pastChats", "Searching past chats is switched off in Settings, Capabilities."],
  ];
  const hit = rule.find(([match, id]) => match.test(action) && !capabilityOn(id));
  return hit ? hit[2] : null;
}

/** Whether `now` is inside quiet hours, which may run past midnight. */
export function isQuiet(quiet: ShellSettings["quiet"], now: Date): boolean {
  if (!quiet || quiet.from === quiet.to) return false;
  const at = now.getHours() * 60 + now.getMinutes();
  return quiet.from < quiet.to ? at >= quiet.from && at < quiet.to : at >= quiet.from || at < quiet.to;
}

/** Whether an event may interrupt right now. A badge still updates when this is false. */
export const mayAlert = (kind: AlertKind, now = new Date()) => {
  const settings = loadShellSettings();
  return settings.alerts[kind] === "alert" && !isQuiet(settings.quiet, now);
};
export const showsBadge = (kind: AlertKind) => loadShellSettings().alerts[kind] !== "off";
