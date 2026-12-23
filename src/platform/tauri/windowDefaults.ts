import { message } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

/**
 * What two of Tauri's plugins would put into every page, the websites in browser tabs
 * included. There a link for a new tab did nothing, and `confirm()` counted as yes
 * without a question. So the plugins keep their scripts (`quiet_plugin.rs`), and each
 * of the app's own windows calls this. `confirm()` cannot wait for an answer: use `ask`.
 */
export function installWindowDefaults() {
  window.alert = (text?: unknown) => void message(String(text ?? ""));
  window.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey) return;
    const link = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
    if (!link?.href || !(link.target === "_blank" || event.ctrlKey || event.shiftKey)) return;
    if (!/^(https?|mailto|tel):/i.test(link.href)) return;
    event.preventDefault();
    void openUrl(link.href);
  });
}
