import type { HostSession } from "../src/features/connections/model/protocol";
import { stillLooking } from "../src/features/by-itself/model/lookAgain";
import { saidNothing } from "../src/features/bots/model/quiet";
import { SHELL_DEFAULTS, isQuiet, isTopic, parseShellSettings, type AlertKind, type ShellSettings } from "../src/features/chat-shell/model/shellSettings";
import { sessionDisplayTitle } from "../src/features/sessions/model/session";
import type { HostEngine } from "./engine";
import type { HostStore } from "./store";
import { onTheirClock, zoneExists } from "./tasks";

/** Fibril asks what is new at least every 10 seconds, and later when the system slows it down. */
const CONNECTED_MS = 90_000;
const KEY = "phone";

export type PhoneSettings = Pick<ShellSettings, "alerts" | "quiet" | "phone"> & { timeZone: string };
export type Happened = "finished" | "failed" | "needs" | "limit" | "gaveUp";

const LINES: Record<Happened, [AlertKind, string]> = {
  finished: ["finished", "Finished"],
  failed: ["needs", "Failed"],
  needs: ["needs", "Needs you"],
  gaveUp: ["needs", "Needs you"],
  limit: ["usage", "Usage limit"],
};

/** ntfy.sh is a public server, so the line holds a chat's name and nothing from inside it. */
async function post(topic: string, line: string): Promise<void> {
  const response = await fetch(`https://ntfy.sh/${topic}`, { method: "POST", body: line, redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`ntfy answered ${response.status}`);
}

/**
 * Tells the person's phone what became of a chat while Fibril is not there to
 * do it. The settings are the ones made in Fibril, which sends them here.
 */
export class HostPhone {
  private settings: PhoneSettings;
  private lastSeen = 0;
  private told = new Map<string, number>();
  private waiting = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    private readonly store: HostStore,
    engine: HostEngine,
    private readonly send: (topic: string, line: string) => Promise<void> = post,
  ) {
    this.settings = read(store.setting(KEY));
    engine.onNews = (value, what) => this.news(value, what);
  }

  set(value: unknown): void {
    const v = (value ?? {}) as Record<string, unknown>;
    if (v.on === true && !isTopic(String(v.topic ?? ""))) throw new Error("Invalid topic");
    if (!zoneExists(String(v.timeZone))) throw new Error("This machine does not know your time zone");
    const text = JSON.stringify({ phone: { on: v.on, topic: v.topic }, alerts: v.alerts, quiet: v.quiet, timeZone: v.timeZone });
    this.settings = read(text);
    this.store.setSetting(KEY, text);
  }

  /** Fibril asked what is new, so it is there and tells the phone itself. */
  seen(): void {
    this.lastSeen = Date.now();
  }

  /** When the phone was last told about a chat from here. */
  toldAt(id: string): number | undefined {
    return this.told.get(id);
  }

  private news(value: HostSession, what: Happened): void {
    const { session } = value;
    if (what === "finished" && (saidNothing(session.blocks) || stillLooking(session))) return;
    const [kind, word] = LINES[what];
    this.say(kind, `${word}: ${sessionDisplayTitle(session.title, session.harness)}`, session.id);
  }

  /** Waits a moment where Fibril was there just now: it may have gone since. */
  say(kind: AlertKind, line: string, id?: string): void {
    const happened = Date.now();
    if (!this.wanted(kind)) return;
    const now = () => {
      if (id) this.told.set(id, Date.now());
      void this.send(this.settings.phone.topic, line.slice(0, 200)).catch((error) =>
        console.error("Telling the phone failed:", error instanceof Error ? error.message : "unknown error"),
      );
    };
    if (happened - this.lastSeen >= CONNECTED_MS) return now();
    const timer = setTimeout(() => {
      this.waiting.delete(timer);
      if (this.lastSeen <= happened) now();
    }, CONNECTED_MS);
    timer.unref?.();
    this.waiting.add(timer);
  }

  private wanted(kind: AlertKind): boolean {
    const { phone, alerts, quiet, timeZone } = this.settings;
    return phone.on && alerts[kind] === "alert" && !onTheirClock(timeZone, () => isQuiet(quiet, new Date()));
  }

  close(): void {
    for (const timer of this.waiting) clearTimeout(timer);
    this.waiting.clear();
  }
}

function read(text: string | undefined): PhoneSettings {
  const { alerts, quiet, phone } = text ? parseShellSettings(text) : SHELL_DEFAULTS;
  let timeZone = "UTC";
  try {
    timeZone = String((JSON.parse(text ?? "{}") as { timeZone?: unknown }).timeZone ?? "UTC");
  } catch {
    /* UTC */
  }
  return { alerts, quiet, phone, timeZone };
}
