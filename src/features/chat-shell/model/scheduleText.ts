import { AUTOMATION_WEEKDAYS, automationScheduleLabel, createAutomationTrigger, INTERVAL_MINUTES_MAX, INTERVAL_MINUTES_MIN, joinLocalMoment, type AutomationTrigger } from "../../automations/model/automations";

/** "Every weekday at 8:40, check that main is green": when, then what. */
export type ReadSchedule = { trigger: AutomationTrigger; prompt: string; name: string };

const CLOCK = String.raw`(?:(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?|(noon|midnight))`;
const DAYS = AUTOMATION_WEEKDAYS.map((day) => day.toLowerCase()).join("|");
const PART_OF_DAY: Record<string, string> = { morning: "09:00", afternoon: "14:00", evening: "18:00", night: "22:00" };

function clock(hour: string | undefined, minute: string | undefined, half: string | undefined, word: string | undefined): string | null {
  if (word) return word === "noon" ? "12:00" : "00:00";
  if (hour === undefined) return null;
  let h = Number(hour);
  const m = Number(minute ?? 0);
  // "at 9" alone could be a count of something; the caller only asks after "at".
  if (half) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (half.startsWith("p") ? 12 : 0);
  }
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The schedule at the start of the text and what is left, or null when there is none. */
export function readSchedule(text: string, now = new Date()): ReadSchedule | null {
  const line = text.trim();
  const done = (trigger: AutomationTrigger, length: number): ReadSchedule | null => {
    const prompt = line.slice(length).replace(/^\s*(?:[,:;-]|then\b|to\b)?\s*/i, "").trim();
    if (!prompt) return null;
    return { trigger, prompt: prompt.charAt(0).toUpperCase() + prompt.slice(1), name: taskName(prompt) };
  };
  // A bare number is only a time after "at": "every day 3 tests" is not 3 o'clock.
  const at = String.raw`(?:\s+(?:at\s+|(?=\d{1,2}(?::\d{2}|\s*[ap]\.?m)|noon|midnight))${CLOCK}(?!\w|:\d))?`;
  const wrong = (found: RegExpExecArray, from: number) => (found[from] ?? found[from + 3]) !== undefined && clock(found[from], found[from + 1], found[from + 2]?.toLowerCase(), found[from + 3]?.toLowerCase()) === null;
  const interval = /^(?:every|each)\s+(?:(\d+)\s*)?(minutes?|mins?|hours?|hrs?)\b/i.exec(line);
  if (interval) {
    const minutes = Number(interval[1] ?? 1) * (/^h/i.test(interval[2]) ? 60 : 1);
    if (minutes < INTERVAL_MINUTES_MIN || minutes > INTERVAL_MINUTES_MAX) return null;
    return done(createAutomationTrigger("time", "interval", { intervalMinutes: minutes }), interval[0].length);
  }
  const daily = new RegExp(String.raw`^(?:(?:every|each)\s+(day|weekday|morning|afternoon|evening|night)|(daily|weekdays))${at}`, "i").exec(line);
  if (daily) {
    if (wrong(daily, 3)) return null;
    const word = (daily[1] ?? daily[2]).toLowerCase();
    const time = clock(daily[3], daily[4], daily[5]?.toLowerCase(), daily[6]?.toLowerCase()) ?? PART_OF_DAY[word] ?? "09:00";
    return done(createAutomationTrigger("time", word.startsWith("weekday") ? "weekdays" : "daily", { time }), daily[0].length);
  }
  const weekly = new RegExp(String.raw`^(?:(?:every|each|on)\s+)?(${DAYS})s?\b${at}`, "i").exec(line);
  if (weekly) {
    if (wrong(weekly, 2)) return null;
    const time = clock(weekly[2], weekly[3], weekly[4]?.toLowerCase(), weekly[5]?.toLowerCase()) ?? "09:00";
    return done(createAutomationTrigger("time", "weekly", { time, dayOfWeek: AUTOMATION_WEEKDAYS.findIndex((day) => day.toLowerCase() === weekly[1].toLowerCase()) }), weekly[0].length);
  }
  const once = new RegExp(String.raw`^(today|tomorrow|tonight)${at}`, "i").exec(line);
  if (once) {
    if (wrong(once, 2)) return null;
    const word = once[1].toLowerCase();
    const time = clock(once[2], once[3], once[4]?.toLowerCase(), once[5]?.toLowerCase()) ?? (word === "tonight" ? "22:00" : "09:00");
    const day = new Date(now);
    if (word === "tomorrow") day.setDate(day.getDate() + 1);
    const moment = joinLocalMoment(`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`, time);
    if (moment === null || moment <= now.getTime()) return null;
    return done(createAutomationTrigger("time", "once", { at: moment, time }), once[0].length);
  }
  return null;
}

function taskName(prompt: string): string {
  const words = prompt.split(/[.!?\n]/)[0].split(/\s+/);
  let name = "";
  for (const word of words) {
    if (`${name} ${word}`.trim().length > 42) break;
    name = `${name} ${word}`.trim();
  }
  name = (name || prompt.slice(0, 42)).replace(/[,;:]$/, "").replace(/\s+(and|then|or|that|the|a|to|of|in|on|for)$/i, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** "Weekdays at 8:40 AM", in this computer's own clock style. */
export function scheduleLabel(schedule: Parameters<typeof automationScheduleLabel>[0]): string {
  if (schedule.scheduleKind === "once" || schedule.scheduleKind === "interval" || schedule.scheduleKind === "hourly") return automationScheduleLabel(schedule);
  const [hour, minute] = schedule.time.split(":").map(Number);
  const time = new Date(2000, 0, 1, hour, minute).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = schedule.scheduleKind === "daily" ? "Every day" : schedule.scheduleKind === "weekdays" ? "Weekdays" : `${AUTOMATION_WEEKDAYS[schedule.dayOfWeek]}s`;
  return `${day} at ${time}`;
}
/** "Tue 8:40 AM" within a week, "Mon 28 Dec" beyond it. */
export function whenLabel(at: number, now = Date.now()): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  const date = new Date(at);
  const weekday = date.toLocaleDateString(undefined, { weekday: "short" });
  if (Math.abs(at - now) < 6 * 86_400_000) return `${weekday} ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  return `${weekday} ${date.getDate()} ${date.toLocaleDateString(undefined, { month: "short" })}`;
}
