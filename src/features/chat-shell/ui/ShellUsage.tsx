import { useEffect } from "react";
import { loadRateLimits, useCachedRateLimits } from "../../providers/model/rateLimitsCache";
import type { RateLimitProvider } from "../../providers/model/rateLimits";
import { showsBadge } from "../model/shellSettings";
import { announceApp } from "../model/phone";
import { resetLabel } from "../model/usage";
import { ShellIcon } from "./ShellIcon";

const NAME: Record<RateLimitProvider, string> = { claude: "Claude", codex: "Codex", opencode: "OpenCode", devin: "Devin" };

/** One line of plan usage: the window closest to its limit, and when it resets. */
export function ShellUsage({ providers, onOpen }: { providers: readonly RateLimitProvider[]; onOpen: () => void }) {
  const provider = providers[0] ?? "claude";
  const limits = useCachedRateLimits(provider);
  useEffect(() => {
    void Promise.resolve(loadRateLimits(provider)).catch(() => undefined);
  }, [provider]);
  const empty = !limits.session && !limits.weekly && !limits.monthly;
  useEffect(() => {
    if (!empty) return;
    // You may have just signed in from a terminal.
    const again = () => void Promise.resolve(loadRateLimits(provider, "default", true)).catch(() => undefined);
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [provider, empty]);
  useEffect(() => {
    for (const [name, window_] of [["session", limits.session], ["week", limits.weekly]] as const) {
      if (!window_ || window_.usedPercent < 80) continue;
      // Once per window, so a limit that stays high does not nag.
      const key = `fibril.usageAlert.${provider}.${name}`;
      const mark = String(window_.resetsAt ?? "open");
      if (localStorage.getItem(key) === mark) continue;
      localStorage.setItem(key, mark);
      announceApp("usage", `${NAME[provider]} ${name} limit: ${Math.round(window_.usedPercent)}% used`, "You set an alert for this.");
    }
  }, [provider, limits.session, limits.weekly]);
  const windows = [limits.session, limits.weekly, limits.monthly].filter((entry) => entry !== null);
  const top = windows.sort((a, b) => b.usedPercent - a.usedPercent)[0];
  const reset = top?.resetsAt ? resetLabel(top.resetsAt, Date.now()) : null;
  const text = top ? `${NAME[provider]} ${Math.round(top.usedPercent)}%${reset ? `, resets ${reset}` : ""}` : "Usage";
  return (
    <button
      type="button"
      onClick={onOpen}
      title={top ? `${text}. Open usage` : "Open usage"}
      className="flex min-w-0 flex-1 cursor-default items-center gap-2.5 rounded-md py-1 text-left text-xs text-cs-muted outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local"
    >
      <ShellIcon name="gauge" className={top && top.usedPercent >= 80 && showsBadge("usage") ? "text-cs-wait" : ""} />
      <span className="truncate">{text}</span>
    </button>
  );
}
