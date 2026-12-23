import type { AutomationDraft, AutomationTrigger } from "./automations";

/**
 * When a schedule fires next. Apart from the rest because the program on
 * another machine reckons with it too, where there is no app around it.
 */

export const INTERVAL_MINUTES_MIN = 5;
export const INTERVAL_MINUTES_MAX = 43_200;

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export function nextTriggersRunAt(
  triggers: readonly AutomationTrigger[],
  after = Date.now(),
): number {
  const times = triggers.filter((trigger) => trigger.kind === "time");
  const next = Math.min(
    Infinity,
    ...times.map((trigger) => nextAutomationRunAt(trigger, after)),
  );
  // No time trigger, or only spent one-time ones: a placeholder a year out.
  // The store disables a spent one-time automation, and refuses to claim one.
  return Number.isFinite(next) ? next : after + YEAR_MS;
}

export function nextAutomationRunAt(
  schedule: Pick<
    AutomationDraft,
    "scheduleKind" | "minute" | "time" | "dayOfWeek"
  > &
    Partial<Pick<AutomationTrigger, "at" | "intervalMinutes">>,
  after = Date.now(),
): number {
  if (schedule.scheduleKind === "once") {
    const at = schedule.at ?? 0;
    // Infinity, not a date: a spent one-time run has no next occurrence.
    return Number.isFinite(at) && at > after ? at : Infinity;
  }
  if (schedule.scheduleKind === "interval") {
    const minutes = clamp(
      schedule.intervalMinutes ?? 60,
      INTERVAL_MINUTES_MIN,
      INTERVAL_MINUTES_MAX,
    );
    return Math.floor(after / 60_000) * 60_000 + minutes * 60_000;
  }
  const start = new Date(after);
  start.setSeconds(0, 0);
  const [hour, minute] = parseTime(schedule.time);
  if (schedule.scheduleKind === "hourly") {
    const candidate = new Date(start);
    candidate.setMinutes(clamp(schedule.minute, 0, 59), 0, 0);
    if (candidate.getTime() <= after)
      candidate.setHours(candidate.getHours() + 1);
    return candidate.getTime();
  }

  const candidate = new Date(start);
  candidate.setHours(hour, minute, 0, 0);
  if (schedule.scheduleKind === "daily") {
    if (candidate.getTime() <= after)
      candidate.setDate(candidate.getDate() + 1);
    return candidate.getTime();
  }
  if (schedule.scheduleKind === "weekdays") {
    if (candidate.getTime() <= after)
      candidate.setDate(candidate.getDate() + 1);
    while (candidate.getDay() === 0 || candidate.getDay() === 6) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.getTime();
  }

  const day = clamp(schedule.dayOfWeek, 0, 6);
  let days = (day - candidate.getDay() + 7) % 7;
  if (days === 0 && candidate.getTime() <= after) days = 7;
  candidate.setDate(candidate.getDate() + days);
  return candidate.getTime();
}

export function parseTime(value: string): [number, number] {
  const [hour, minute] = value.split(":").map(Number);
  return [clamp(hour, 0, 23), clamp(minute, 0, 59)];
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
