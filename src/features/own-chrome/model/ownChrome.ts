import { useSyncExternalStore } from "react";
import type { Session } from "../../sessions/model/session";

/**
 * "Use my Chrome": Claude Code works in the Chrome you are signed in to,
 * through Anthropic's own extension (`claude --chrome`,
 * https://code.claude.com/docs/en/chrome). Off for every chat until you turn
 * it on, whatever Claude Code's own default is: started the way Fibril starts
 * it, Claude Code does not follow that default (seen with 2.1.358).
 *
 * Kept by chat in browser storage and never among the model's settings, which
 * the next chat starts with.
 */
export const OWN_CHROME_KEY = "fibril.ownChrome.chats.v1";
const CHANGE_EVENT = "fibril:own-chrome";
const MAX_CHATS = 500;

let cache: string[] | null = null;
let version = 0;

export function sanitizeChats(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter((id): id is string => typeof id === "string" && !!id && id.length <= 200);
  return [...new Set(ids)].slice(-MAX_CHATS);
}

function chats(): string[] {
  if (cache) return cache;
  try {
    cache = sanitizeChats(JSON.parse(window.localStorage.getItem(OWN_CHROME_KEY) ?? "[]"));
  } catch {
    cache = [];
  }
  return cache;
}

/** Pi does it through the server `claude --claude-in-chrome-mcp`, set up in Pi as `claude-in-chrome`. */
export const canUseOwnChrome = (harness: Session["harness"]): boolean => harness === "claude" || harness === "pi";

export const ownChromeOn = (session: Pick<Session, "harness"> & { id?: string }): boolean =>
  canUseOwnChrome(session.harness) && !!session.id && chats().includes(session.id);

export function setOwnChrome(chatId: string, on: boolean): void {
  if (!chatId || chats().includes(chatId) === on) return;
  cache = sanitizeChats([...chats().filter((id) => id !== chatId), ...(on ? [chatId] : [])]);
  version += 1;
  try {
    window.localStorage.setItem(OWN_CHROME_KEY, JSON.stringify(cache));
  } catch {
    // Storage full or blocked: the switch holds for this window only.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== OWN_CHROME_KEY && event.key !== null) return;
    cache = null;
    version += 1;
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Re-renders when a chat's switch changes, in this window or another. */
export const useOwnChromeVersion = (): number => useSyncExternalStore(subscribe, () => version, () => 0);

/**
 * A scheduled task keeps its switch beside its model settings, under a name no
 * model has. Each run hands it to its chat and leaves it out of the settings.
 */
const TASK_KEY = "fibril.ownChrome";
type Settings = Record<string, string>;

export const taskOwnChrome = (settings?: Settings): boolean => settings?.[TASK_KEY] === "on";

/** The task's settings as the model knows them. */
export function modelSettingsOnly(settings?: Settings): Settings {
  const { [TASK_KEY]: _own, ...rest } = settings ?? {};
  return rest;
}

export const withTaskOwnChrome = (settings: Settings | undefined, on: boolean): Settings => ({
  ...modelSettingsOnly(settings),
  ...(on ? { [TASK_KEY]: "on" } : {}),
});

/** For tests: forget the copy in memory. */
export function resetOwnChromeCache(): void {
  cache = null;
}
