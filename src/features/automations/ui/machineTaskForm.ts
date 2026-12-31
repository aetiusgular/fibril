import { useEffect, useState } from "react";
import { botTaskPrompt } from "../../bots/model/bots";
import { readSchedule } from "../../chat-shell/model/scheduleText";
import { changeMachineTask } from "../../connections/model/machineTasks";
import type { HostTask } from "../../connections/model/protocol";
import type { ByItself } from "../../sessions/model/session";
import {
  AUTOMATION_WEEKDAYS,
  type AutomationDraft,
  type AutomationTrigger,
} from "../model/automations";

/** What the form changes. `byItself` is there only for a task on a machine. */
export type FormDraft = AutomationDraft & { byItself?: ByItself };

export const goesOn = ({ byItself }: Pick<FormDraft, "byItself">) =>
  !!(byItself?.limit || byItself?.restart);

const listed = (words: string[]) =>
  words.join(", ").replace(/, (?=[^,]*$)/, " and ");
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const keyOf = (one: AutomationTrigger) =>
  one.scheduleKind === "interval"
    ? `interval ${one.intervalMinutes ?? 60}`
    : `${one.scheduleKind} ${one.scheduleKind === "weekly" ? one.dayOfWeek : one.scheduleKind === "hourly" ? one.minute : ""} ${one.time.padStart(5, "0")}`;
const keysOf = (triggers: readonly AutomationTrigger[]) =>
  [...new Set(triggers.map(keyOf))].sort().join();

function timesOf(triggers: readonly AutomationTrigger[]): string {
  const [{ scheduleKind, intervalMinutes = 60 }] = triggers;
  if (scheduleKind === "interval")
    return intervalMinutes % 60
      ? `every ${intervalMinutes} minutes`
      : `every ${intervalMinutes === 60 ? "hour" : `${intervalMinutes / 60} hours`}`;
  const timesOn = new Map<string, string[]>();
  for (const one of triggers) {
    const day =
      one.scheduleKind === "weekly"
        ? AUTOMATION_WEEKDAYS[one.dayOfWeek]?.toLowerCase()
        : { daily: "day", weekdays: "weekday" }[one.scheduleKind as string];
    // "Tomorrow" would be another day tomorrow, and ":15 of each hour" has no words.
    if (!day) return "";
    timesOn.set(day, [...(timesOn.get(day) ?? []), one.time.padStart(5, "0")]);
  }
  const daysAt = new Map<string, string[]>();
  for (const [day, all] of timesOn) {
    const times = listed([...new Set(all)]);
    daysAt.set(times, [...(daysAt.get(times) ?? []), day]);
  }
  return [...daysAt]
    .map(([times, days]) => `every ${listed(days)} at ${times}`)
    .join(" and ");
}

/** What `botTaskPrompt` puts around the name, after the words of the task. */
const [BOT_NOTE, BOT_NOTE_END] = botTaskPrompt({ name: "\0" }, "").split("\0");
/** A machine cuts off the rest. */
const LINE_MOST = 4_000;

/** A line that reads as these times and words on the other page, or none. */
export function lineFor(
  triggers: readonly AutomationTrigger[],
  prompt: string,
): string {
  const times = triggers.length ? timesOf(triggers) : "";
  const note = prompt.endsWith(BOT_NOTE_END) ? prompt.lastIndexOf(BOT_NOTE) : -1;
  const words = flat(note > 0 ? prompt.slice(0, note) : prompt);
  const line = `${times}, ${words}`;
  const read = times && line.length <= LINE_MOST ? readSchedule(line) : null;
  return read &&
    keysOf(read.triggers) === keysOf(triggers) &&
    read.prompt === words.charAt(0).toUpperCase() + words.slice(1)
    ? line
    : "";
}

/** For `changeMachineTask`: only what differs between the two. Null when nothing does. */
export function machineChange(
  was: FormDraft,
  now: FormDraft,
): Parameters<typeof changeMachineTask>[1] | null {
  const differ = (...keys: (keyof FormDraft)[]) =>
    keys.some((key) => JSON.stringify(was[key]) !== JSON.stringify(now[key]));
  const name = differ("name");
  const prompt = differ("prompt");
  const times = differ("triggers");
  const agent = differ("harness", "model", "modelSettings");
  const ifBusy = differ("ifBusy");
  const onlyIf = differ("onlyIf");
  const byItself = goesOn(was) !== goesOn(now);
  if (!(name || prompt || times || agent || ifBusy || onlyIf || byItself)) return null;
  return (kept) => {
    const there = kept.triggers ?? [kept.trigger];
    // What is changed here was changed there too: neither may wipe out the other.
    if (
      (name && kept.name !== was.name.trim()) ||
      (prompt && kept.prompt !== was.prompt) ||
      (times && keysOf(there) !== keysOf(was.triggers)) ||
      (agent &&
        (kept.harness !== was.harness ||
          kept.model !== was.model ||
          JSON.stringify(kept.modelSettings) !== JSON.stringify(was.modelSettings)))
    )
      throw new Error(
        `${was.name} was changed on another computer meanwhile. Nothing was saved. Open it again.`,
      );
    const triggers = times ? now.triggers : there;
    const { limit: _limit, restart: _restart, ...others } = kept.byItself ?? {};
    return {
      triggers,
      ...(name ? { name: now.name.trim() } : {}),
      ...(prompt ? { prompt: now.prompt } : {}),
      ...(prompt || times
        ? { line: lineFor(triggers, prompt ? now.prompt : kept.prompt) }
        : {}),
      ...(agent
        ? { harness: now.harness, model: now.model, modelSettings: now.modelSettings }
        : {}),
      ...(ifBusy ? { ifBusy: now.ifBusy } : {}),
      ...(onlyIf ? { onlyIf: now.onlyIf?.trim() || undefined } : {}),
      ...(byItself
        ? {
            byItself: goesOn(now)
              ? { ...others, limit: true, restart: true }
              : Object.keys(others).length
                ? others
                : undefined,
          }
        : {}),
    };
  };
}

/**
 * The task as its machine has it: the list does not say whether it has a
 * lasting chat, nor whose clock it goes by. A change that throws saves nothing.
 */
async function lookAt(id: string): Promise<HostTask | undefined> {
  let task: HostTask | undefined;
  await changeMachineTask(id, (kept) => {
    task = kept;
    throw new Error("Only looked at.");
  }).catch(() => undefined);
  return task;
}

/** Undefined until the machine has answered. `version` changes when it is to be asked again. */
export function useKeptTask(id: string | undefined, version: string) {
  const [task, setTask] = useState<HostTask>();
  useEffect(() => {
    if (!id) return;
    let on = true;
    void lookAt(id).then((found) => {
      if (on && found) setTask(found);
    });
    return () => {
      on = false;
    };
  }, [id, version]);
  return task;
}
