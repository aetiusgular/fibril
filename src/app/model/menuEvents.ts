import {
  listen,
  type EventCallback,
  type UnlistenFn,
} from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/**
 * Menu items that act in one window. Rust sends them to the focused window
 * only (`emit_to_focused` in menu.rs), but a plain `listen` is registered for
 * any target and hears an event sent to any window. So one View, Reload
 * reloaded every window (Mac 4.14), and New Tab or Close Tab acted in each.
 * Only Autosave is one setting for all of them.
 */
export const WINDOW_MENU_EVENTS: ReadonlySet<string> = new Set([
  "new_tab",
  "close_tab",
  "toggle_sidebar",
  "toggle_session_sidebar",
  "zoom_in",
  "zoom_out",
  "zoom_reset",
  "reload",
  "open_command_palette",
  "close_all_tabs",
  "close_other_tabs",
  "next_tab",
  "prev_tab",
  "back_tab",
  "forward_tab",
  "split_right",
  "split_down",
  "focus_left",
  "focus_right",
  "focus_up",
  "focus_down",
  "sidebar_opacity",
  "open_project",
  "browse_files",
  "go_to_file",
  "open_search",
  "open_inbox",
  "open_notes",
  "find_in_project",
  "find",
  "new_terminal",
  "new_terminal_tab",
  "new_browser_tab",
  "toggle_terminal",
  "open_model_picker",
  "open_settings",
  "check_for_updates",
  "new_folder",
]);

/** Listen for a menu event, in this window only when the item targets one. */
export function listenMenu<T>(
  event: string,
  handler: EventCallback<T>,
): Promise<UnlistenFn> {
  return WINDOW_MENU_EVENTS.has(event)
    ? getCurrentWebviewWindow().listen<T>(event, handler)
    : listen<T>(event, handler);
}
