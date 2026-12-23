import { afterEach, expect, it, vi } from "vitest";
import { sessionReminderPresets } from "./sessionReminderPresets";

afterEach(() => vi.restoreAllMocks());

it("writes the times the way the person's own clock does", () => {
  const plain = Date.prototype.toLocaleTimeString;
  const speak = (locale: string) =>
    vi.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(function (this: Date, _, options) {
      return plain.call(this, locale, options);
    });
  const labels = () =>
    sessionReminderPresets(new Date(2026, 11, 23, 13, 5)).map((item) => item.label.replace(/\s/g, " "));

  speak("en-US");
  expect(labels()).toEqual([
    "In 1 hour (2:05 PM)", "In 3 hours (4:05 PM)", "This evening (6:00 PM)",
    "Tomorrow (9:00 AM)", "Next week (Mon 9:00 AM)",
  ]);
  speak("de-DE");
  expect(labels()).toEqual([
    "In 1 hour (14:05)", "In 3 hours (16:05)", "This evening (18:00)",
    "Tomorrow (9:00)", "Next week (Mon 9:00)",
  ]);
});
