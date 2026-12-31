const DAY = 24 * 60 * 60_000;

/** Runs `work` unless it ran in the last day, in any window of the app. */
export function onceADay(name: string, work: () => unknown, now = Date.now()): boolean {
  const key = `fibril.daily.${name}`;
  try {
    const last = Number(localStorage.getItem(key));
    // A clock that was set back must not stop it for good.
    if (last && last <= now && now - last < DAY) return false;
    localStorage.setItem(key, String(now));
  } catch {
    // Without a note of it, it would run again and again.
    return false;
  }
  void work();
  return true;
}
