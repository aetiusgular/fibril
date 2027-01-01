import { AUTOMATION_WEEKDAYS, automationScheduleLabel, createAutomationTrigger, INTERVAL_MINUTES_MAX, INTERVAL_MINUTES_MIN, joinLocalMoment, type AutomationTrigger } from "../../automations/model/automations";

/** "Every weekday at 8:40, check that main is green": when, then what. */
export type ReadSchedule = { triggers: AutomationTrigger[]; prompt: string; name: string };

const MOST_TIMES = 20;
const START = "Start with when: every weekday at 8:40, every tuesday and friday at 13:42, every 2 hours, tomorrow at noon.";
const NAMES = AUTOMATION_WEEKDAYS.map((day) => day.toLowerCase());
const DAY = NAMES.join("|");
const SHORT = "mon|tues?|wed|thu(?:rs?)?|fri|sat|sun";
const PART = "morning|afternoon|evening|night";
const PART_TIME: Record<string, string> = { morning: "09:00", afternoon: "14:00", evening: "18:00", night: "22:00" };
const CLOCK = String.raw`(?:(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?|(noon|midnight))(?!\w|:\d)`;
const AND = String.raw`(?:\s*,\s*(?:(?:and|&)\s+)?|\s+and\s+|\s*&\s*)`;
const EVERY = String.raw`(?:(?:every|each|on)\s+)`;
const AFTER_DAY = String.raw`(?=\s*(?:$|[,:;&–-]|(?:and|at|to|through|then|noon|midnight|${PART})\b|\d))`;
const SOME_DAY = `(?:${DAY}|weekday|weekend|day|${PART})s?`;

class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };
const pattern = (source: string) => new RegExp(`^${source}`, "i");
const dayOf = (word: string) => NAMES.findIndex((day) => day.startsWith(word.toLowerCase().slice(0, 3)));

type Day = { kind: "daily" | "weekdays" } | { kind: "weekly"; day: number };
type Clock = { hour: number; minute: number; half?: string; exact: boolean };

/** Reads on from where it is, and stays there when what it looks for is not next. */
class Line {
  at = 0;
  constructor(readonly text: string) {}
  get rest() { return this.text.slice(this.at); }
  take(source: string): RegExpExecArray | null {
    const found = pattern(source).exec(this.rest);
    if (found) this.at += found[0].length;
    return found;
  }
}

function readClock(found: RegExpExecArray, from: number): Clock {
  const [hour, minute, half, word] = found.slice(from, from + 4);
  if (word) return { hour: word.toLowerCase() === "noon" ? 12 : 0, minute: 0, exact: true };
  const h = Number(hour);
  const m = Number(minute ?? 0);
  if (m > 59 || h > 23 || (half && (h < 1 || h > 12))) refuse(`${found[0].replace(/^[\s,&]*(?:and\s+)?(?:at\s+)?/i, "").trim()} is not a time of day.`);
  return { hour: h, minute: m, half: half?.[0].toLowerCase(), exact: h === 0 || h > 12 };
}

/** The times after "at", or a time that can be nothing else. */
function readTimes(line: Line): Clock[] {
  const first = line.take(String.raw`(?:(?:\s*,)?\s+at\s+|\s+(?=\d{1,2}(?::\d{2}|\s*[ap]\.?m)|noon|midnight))${CLOCK}`);
  if (!first) return [];
  const times = [readClock(first, 1)];
  // "9:00, 3 tests" is one time. "9:00, 11 and 17, look" is three.
  for (let more; (more = line.take(String.raw`${AND}(?:at\s+${CLOCK}|(?=\d{1,2}(?::\d{2}|\s*[ap]\.?m|${AND}|\s*[:;]\s)|noon|midnight)${CLOCK})`)); )
    times.push(readClock(more, more[1] ?? more[4] ? 1 : 5));
  return times;
}

type Named = { days: Day[]; part?: string };
function readDay(line: Line, first: boolean): Named | null {
  const every = line.take(EVERY);
  const end = first && every ? "" : AFTER_DAY;
  const range = line.take(String.raw`(${DAY}|${SHORT})s?\s*(?:to|through|-|–)\s*(${DAY}|${SHORT})s?\b`);
  if (range) {
    const [from, to] = [dayOf(range[1]), dayOf(range[2])];
    if (from === 1 && to === 5) return { days: [{ kind: "weekdays" }] };
    return { days: Array.from({ length: ((to - from + 7) % 7) + 1 }, (_, step) => ({ kind: "weekly", day: (from + step) % 7 })) };
  }
  const word = every
    ? line.take(String.raw`(day|weekday|weekend|${PART})\b${end}`)
    : line.take(first ? String.raw`(daily|weekdays|weekends)\b` : String.raw`(day|weekday|weekend|${PART})s?\b${end}`);
  if (word) {
    const kind = word[1].toLowerCase();
    if (kind.startsWith("weekend")) return { days: [{ kind: "weekly", day: 6 }, { kind: "weekly", day: 0 }] };
    return { days: [{ kind: kind.startsWith("weekday") ? "weekdays" : "daily" }], ...(PART_TIME[kind] ? { part: kind } : {}) };
  }
  const name = line.take(String.raw`(?:(${DAY})s?\b${first ? "(?!['’])" : AFTER_DAY}|(${SHORT})s?\b${AFTER_DAY})(?:\s+(${PART})s?\b)?`);
  return name && { days: [{ kind: "weekly", day: dayOf(name[1] ?? name[2]) }], ...(name[3] ? { part: name[3].toLowerCase() } : {}) };
}

const two = (value: number) => String(value).padStart(2, "0");
/** "Every evening at 7" is 19:00. */
const onClock = ({ hour, minute, half }: Clock, part?: string) => {
  if (half) hour = (hour % 12) + (half === "p" ? 12 : 0);
  else if ((part === "afternoon" || part === "evening") && hour >= 1 && hour < 12) hour += 12;
  else if (part === "night" && hour >= 6 && hour <= 12) hour = (hour + 12) % 24;
  return `${two(hour)}:${two(minute)}`;
};
function sure(times: Clock[]) {
  if (times.some(({ half }) => half) && times.some(({ half, exact }) => !half && !exact)) refuse("Say am or pm with every time, or use times like 17:40.");
}

function readDays(line: Line): AutomationTrigger[] {
  const found = new Map<string, AutomationTrigger>();
  for (let first = true; ; first = false) {
    const start = line.at;
    if (!first && !line.take(AND)) break;
    const named: Named[] = [];
    for (let next = readDay(line, first); next; ) {
      named.push(next);
      const before = line.at;
      next = line.take(AND) ? readDay(line, false) : null;
      if (!next) line.at = before;
    }
    if (!named.length) {
      line.at = start;
      break;
    }
    const times = readTimes(line);
    sure(times);
    for (const { days, part } of named)
      for (const day of days)
        for (const time of times.length ? times.map((one) => onClock(one, part)) : [PART_TIME[part ?? ""] ?? "09:00"]) {
          const key = `${day.kind} ${day.kind === "weekly" ? day.day : ""} ${time}`;
          if (!found.has(key)) found.set(key, createAutomationTrigger("time", day.kind, { time, ...(day.kind === "weekly" ? { dayOfWeek: day.day } : {}) }));
        }
  }
  return [...found.values()];
}

function readOnce(line: Line, now: Date): AutomationTrigger | null {
  const found = line.take(String.raw`(today|tomorrow|tonight)\b`);
  if (!found) return null;
  const word = found[1].toLowerCase();
  const time = line.take(String.raw`\s+(?:at\s+|(?=\d{1,2}(?::\d{2}|\s*[ap]\.?m)|noon|midnight))${CLOCK}`);
  const clock = time ? onClock(readClock(time, 1), word === "tonight" ? "night" : undefined) : word === "tonight" ? "22:00" : "09:00";
  const day = new Date(now);
  if (word === "tomorrow") day.setDate(day.getDate() + 1);
  const at = joinLocalMoment(`${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`, clock);
  if (at === null || at <= now.getTime()) return refuse("That time has passed.");
  return createAutomationTrigger("time", "once", { at, time: clock });
}

function readInterval(line: Line): AutomationTrigger | null {
  const found = line.take(String.raw`(?:every|each)\s+(?:(\d+)\s*)?(minutes?|mins?|hours?|hrs?)\b`);
  if (!found) return null;
  const minutes = Number(found[1] ?? 1) * (/^h/i.test(found[2]) ? 60 : 1);
  if (minutes < INTERVAL_MINUTES_MIN || minutes > INTERVAL_MINUTES_MAX) refuse("It can run every 5 minutes at most, and once in 30 days at least.");
  return createAutomationTrigger("time", "interval", { intervalMinutes: minutes });
}

/** What still speaks of when, after everything that could be read. Left in the task it would be lost there. */
const STILL_WHEN = [
  String.raw`\s*,?\s*(?:and|or|&|plus)\s+(?:(?:at|on|every|each|the)\s+)*(?:\d|(?:${SOME_DAY}|noon|midnight|every)\b(?!['’]))`,
  String.raw`\s*,?\s*(?:(?:at|on)\s+)?(?:\d{1,2}:\d{2}|\d{1,2}\s*[ap]m\b|(?:${DAY}|noon|midnight)\b(?!['’]))`,
  String.raw`\s*,?\s*(?:until|till|except|excluding)\b`,
  String.raw`\s+(?:but|from|between|starting|beginning|through|or|of\s+(?:the|each|every)|in\s+(?:january|february|march|april|may|june|july|august|september|october|november|december))\b`,
  String.raw`\s*(?:[-–]\s*\d|[-–]?\s*(?:${DAY}|${SHORT})\b|/)`,
  String.raw`\s+(?:pacific|eastern|central|mountain)(?=\s+time\b|\s*,)`,
].map(pattern);
/** It goes by this computer's clock. */
const ZONE = /^\s*(?:UTC|GMT|[PMCE][SD]T|CES?T|BST|Z)\b/;
const LATER = new RegExp(String.raw`(?:,|;|\band)\s*(?:then\s+)?((?:every|each|on)\s+${SOME_DAY}\s+at\s+\d[\d:]*)`, "i");

function parse(text: string, now: Date): ReadSchedule {
  const line = new Line(text.trim());
  const one = readInterval(line) ?? readOnce(line, now);
  const triggers = one ? [one] : readDays(line);
  if (!triggers.length) refuse(START);
  if (triggers.length > MOST_TIMES) refuse(`That is ${triggers.length} times. A task can have ${MOST_TIMES}.`);
  const left = line.rest;
  if (ZONE.test(left) || STILL_WHEN.some((when) => when.test(left)))
    refuse(`I could not read “${left.replace(/^[\s,]+/, "").split(/[,:;](?!\d)/)[0].slice(0, 40).trim()}”. Say only days and times, then a comma, then what to do.`);
  const prompt = left.replace(/^\s*(?:[,:;-]|then\b|to\b|and\b)?\s*/i, "").trim();
  if (!prompt) refuse("Now say what to do then.");
  const later = LATER.exec(prompt);
  if (later) refuse(`“${later[1]}” comes too late in the line. Say all days and times first, or make it a task of its own.`);
  return { triggers, prompt: prompt.charAt(0).toUpperCase() + prompt.slice(1), name: taskName(prompt) };
}

const tried = (text: string, now: Date): ReadSchedule | string => {
  try {
    return parse(text, now);
  } catch (reason) {
    if (reason instanceof Refused) return reason.message;
    throw reason;
  }
};
/** The whole schedule at the start of the text and what is left, or null when any of it cannot be read. */
export function readSchedule(text: string, now = new Date()): ReadSchedule | null {
  const read = tried(text, now);
  return typeof read === "string" ? null : read;
}
/** Why `readSchedule` gives null, in a sentence. */
export function scheduleRefusal(text: string, now = new Date()): string {
  const read = tried(text, now);
  return typeof read === "string" ? read : "";
}

/** A short name from the first words of what to do. */
export function taskName(prompt: string): string {
  const words = prompt.split(/[.!?\n]/)[0].split(/\s+/);
  let name = "";
  for (const word of words) {
    if (`${name} ${word}`.trim().length > 42) break;
    name = `${name} ${word}`.trim();
  }
  name = (name || prompt.slice(0, 42)).replace(/[,;:]$/, "").replace(/\s+(and|then|or|that|the|a|to|of|in|on|for)$/i, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : (words[0] ?? ""));
type Times = Parameters<typeof automationScheduleLabel>[0];

/** "Tuesdays and Fridays at 1:42 PM", in this computer's own clock style. */
export function triggersLabel(triggers: readonly Times[]): string {
  const clock = (time: string) => {
    const [hour, minute] = time.split(":").map(Number);
    return new Date(2000, 0, 1, hour, minute).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  };
  const ofDay = new Map<string, string[]>();
  const parts: string[] = [];
  for (const one of triggers) {
    if (one.scheduleKind === "once" || one.scheduleKind === "interval" || one.scheduleKind === "hourly") {
      parts.push(automationScheduleLabel(one));
      continue;
    }
    const day = one.scheduleKind === "daily" ? "Every day" : one.scheduleKind === "weekdays" ? "Weekdays" : `${AUTOMATION_WEEKDAYS[one.dayOfWeek]}s`;
    ofDay.set(day, [...(ofDay.get(day) ?? []), clock(one.time)]);
  }
  // Days with the same times are said together.
  const together = new Map<string, string[]>();
  for (const [day, times] of ofDay) together.set(listed(times), [...(together.get(listed(times)) ?? []), day]);
  for (const [times, days] of together) parts.push(`${listed(days)} at ${times}`);
  return parts.join(", and ");
}
/** "Tue 8:40 AM" within a week, "Mon 28 Dec" beyond it. */
export function whenLabel(at: number, now = Date.now()): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  const date = new Date(at);
  const weekday = date.toLocaleDateString(undefined, { weekday: "short" });
  if (Math.abs(at - now) < 6 * 86_400_000) return `${weekday} ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  return `${weekday} ${date.getDate()} ${date.toLocaleDateString(undefined, { month: "short" })}`;
}
