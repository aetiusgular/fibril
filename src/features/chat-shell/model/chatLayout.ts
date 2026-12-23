import { useSyncExternalStore } from "react";
import { applyShellSettings } from "./shellSettings";
import { BACKGROUND_DEFAULT, chatTheme, parseHex, projectMark } from "./chatTheme";

/**
 * Settings the chat layout owns: whether it is on, the background color, and
 * project colors. No imports from `settings`, which reads this file.
 */
const LAYOUT_KEY = "fibril.chatLayout";
export const BACKGROUND_KEY = "fibril.background";
const PROJECT_COLORS_KEY = "fibril.projectColors";
export const CHAT_SHELL_CHANGE = "fibril:shell-change";
/** The light theme's own background when none is picked. */
export const LIGHT_BACKGROUND = "#fafafa";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode or a full disk: the change holds for this window.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHAT_SHELL_CHANGE));
}
function subscribe(change: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CHAT_SHELL_CHANGE, change);
  window.addEventListener("storage", change);
  return () => {
    window.removeEventListener(CHAT_SHELL_CHANGE, change);
    window.removeEventListener("storage", change);
  };
}

export const loadChatLayout = () => read(LAYOUT_KEY) !== "0";
export const saveChatLayout = (on: boolean) => write(LAYOUT_KEY, on ? null : "0");
export const subscribeChatLayout = subscribe;
export const useChatLayout = () => useSyncExternalStore(subscribe, loadChatLayout, () => true);

/** The picked background, or null for the theme's own. */
export const loadBackground = (): string | null => parseHex(read(BACKGROUND_KEY) ?? "");
export const saveBackground = (hex: string | null) => write(BACKGROUND_KEY, hex && parseHex(hex));
export const useBackground = () => useSyncExternalStore(subscribe, loadBackground, () => null);

export const loadProjectColors = () => read(PROJECT_COLORS_KEY) !== "0";
export const saveProjectColors = (on: boolean) => write(PROJECT_COLORS_KEY, on ? null : "0");
export const useProjectColors = () => useSyncExternalStore(subscribe, loadProjectColors, () => true);

/** A picked background decides light or dark by itself; without one the theme does. */
export function chatScheme(scheme: "light" | "dark"): "light" | "dark" {
  if (!loadChatLayout()) return scheme;
  const hex = loadBackground();
  return hex ? (chatTheme(hex).light ? "light" : "dark") : scheme;
}

let painted = chatTheme(BACKGROUND_DEFAULT).tokens;
/** Puts the palette on the page. Called whenever the theme is applied. */
export function paintChatTheme(scheme: "light" | "dark") {
  const root = document.documentElement;
  applyShellSettings();
  root.classList.toggle("layout-chat", loadChatLayout());
  root.classList.toggle("cs-no-project-colors", !loadProjectColors());
  const hex = loadBackground() ?? (scheme === "light" ? LIGHT_BACKGROUND : BACKGROUND_DEFAULT);
  const { tokens } = chatTheme(hex);
  if (tokens === painted && root.style.getPropertyValue("--color-cs-canvas")) return;
  painted = tokens;
  for (const [name, color] of Object.entries(tokens)) root.style.setProperty(`--color-cs-${name}`, color);
  window.dispatchEvent(new Event(CHAT_SHELL_CHANGE));
}

export function chatTokens(): Record<string, string> {
  return painted;
}
/** A project's color, kept visible on the current background. */
export const useChatTokens = () => useSyncExternalStore(subscribe, chatTokens, chatTokens);
export { projectMark };
