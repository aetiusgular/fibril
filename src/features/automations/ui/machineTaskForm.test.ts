import { expect, it } from "vitest";
import { botTaskPrompt } from "../../bots/model/bots";
import { readSchedule } from "../../chat-shell/model/scheduleText";
import type { HostTask } from "../../connections/model/protocol";
import { createAutomationTrigger, newAutomationDraft } from "../model/automations";
import { lineFor, machineChange } from "./machineTaskForm";

const at = (kind: string, time = "09:00", more = {}) => createAutomationTrigger("time", kind, { time, ...more });
const weekly = (dayOfWeek: number, time?: string) => at("weekly", time, { dayOfWeek });

it("says days and times in a line that the other page reads the same", () => {
  expect(lineFor([at("daily", "05:40"), at("daily", "11:40"), at("daily", "17:40")], "Read it")).toBe("every day at 05:40, 11:40 and 17:40, Read it");
  expect(lineFor([at("weekdays", "8:40")], "check main")).toBe("every weekday at 08:40, check main");
  expect(lineFor([weekly(2, "13:42"), weekly(5, "13:42"), weekly(0, "00:00")], "scan")).toBe("every tuesday and friday at 13:42 and every sunday at 00:00, scan");
  expect(lineFor([at("interval", "09:00", { intervalMinutes: 90 })], "look")).toBe("every 90 minutes, look");
  expect(lineFor([at("interval", "09:00", { intervalMinutes: 60 })], "look")).toBe("every hour, look");
  expect(lineFor([at("interval", "09:00", { intervalMinutes: 1440 })], "look")).toBe("every 24 hours, look");
  expect(lineFor([at("daily"), at("daily")], "two\n\nlines")).toBe("every day at 09:00, two lines");
});

it("leaves out what can't be said, or would be read as something else", () => {
  expect(lineFor([], "x")).toBe("");
  expect(lineFor([at("once")], "x")).toBe("");
  expect(lineFor([at("hourly", "09:00", { minute: 15 })], "x")).toBe("");
  expect(lineFor([at("interval"), at("daily")], "x")).toBe("");
  expect(lineFor([at("daily"), at("interval")], "x")).toBe("");
  for (const prompt of ["", "10:30 is when it broke, look", "until friday, scan", "look, then every friday at 9:00 scan", "x".repeat(4_000)])
    expect(lineFor([at("daily")], prompt), prompt.slice(0, 40)).toBe("");
});

it("leaves the note for a bot out of the line", () => {
  const line = lineFor([at("daily")], botTaskPrompt({ name: "Any name" }, "Read the mail"));
  expect(line).toBe("every day at 09:00, Read the mail");
  expect(readSchedule(line)?.prompt).toBe("Read the mail");
});

it("changes only what differs, on the task as it is there", () => {
  const was = { ...newAutomationDraft("/x", "pi", "pi:a"), name: "A", prompt: "Look", triggers: [at("daily")] };
  expect(machineChange(was, { ...was, enabled: false, runtimeMode: "full-access", triggers: [...was.triggers] })).toBeNull();
  const kept = { name: "B", prompt: "Look twice", line: "old", trigger: at("weekdays", "08:00"), byItself: { later: true } } as unknown as HostTask;
  // The same thing was changed there: neither wipes out the other.
  expect(() => machineChange(was, { ...was, name: "C" })!(kept)).toThrow("A was changed on another computer");
  expect(() => machineChange(was, { ...was, triggers: [at("daily", "10:00")] })!(kept)).toThrow("changed on another computer");
  expect(machineChange(was, { ...was, name: " C " })!({ ...kept, name: "A" })).toEqual({ name: "C", triggers: [kept.trigger] });
  expect(machineChange(was, { ...was, triggers: [at("daily", "10:00")] })!({ ...kept, trigger: at("daily") })).toEqual({ line: "every day at 10:00, Look twice", triggers: [expect.objectContaining({ time: "10:00" })] });
  expect(machineChange(was, { ...was, onlyIf: " test -f x " })!({ ...kept, onlyIf: "old" })).toEqual({ onlyIf: "test -f x", triggers: [kept.trigger] });
  expect(machineChange({ ...was, onlyIf: "old" }, was)!({ ...kept, onlyIf: "old" })).toHaveProperty("onlyIf", undefined);
  expect(machineChange(was, { ...was, byItself: { limit: true, restart: true } })!(kept).byItself).toEqual({ limit: true, restart: true, later: true });
  expect(machineChange({ ...was, byItself: { limit: true } }, was)!({ ...kept, byItself: { limit: true } })).toHaveProperty("byItself", undefined);
});
