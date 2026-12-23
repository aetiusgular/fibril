import { expect, it } from "vitest";
import { readSchedule, scheduleLabel, whenLabel } from "./scheduleText";

const now = new Date(2026, 11, 22, 10, 0);
const read = (text: string) => {
  const found = readSchedule(text, now);
  return found && [scheduleLabel({ ...found.trigger, minute: found.trigger.minute }), found.prompt];
};

it("reads when and what from one line", () => {
  expect(read("Every weekday at 8:40, check that main is green")).toEqual(["Weekdays at 8:40 AM", "Check that main is green"]);
  expect(read("every day at 5:10 pm: write the digest")).toEqual(["Every day at 5:10 PM", "Write the digest"]);
  expect(read("Mondays at 9:10 scan upstream issues")).toEqual(["Mondays at 9:10 AM", "Scan upstream issues"]);
  expect(read("every morning run the tests")).toEqual(["Every day at 9:00 AM", "Run the tests"]);
  expect(read("every 30 minutes look at the queue")).toEqual(["Every 30 minutes", "Look at the queue"]);
  expect(readSchedule("tomorrow at noon, ping me", now)?.trigger).toMatchObject({ scheduleKind: "once", at: new Date(2026, 11, 23, 12, 0).getTime() });
});

it("does not guess", () => {
  for (const text of ["check main", "every weekday at 8:40", "every minute do it", "today at 9:00, too late", "every weekday at 27:00 do it", ""]) expect(readSchedule(text, now), text).toBeNull();
  expect(read("every day 3 tests must pass")).toEqual(["Every day at 9:00 AM", "3 tests must pass"]);
});

it("names the task and the next run", () => {
  expect(readSchedule("every weekday at 8:40, check that main is green and tell me what broke", now)?.name).toBe("Check that main is green and tell me what");
  expect(whenLabel(new Date(2026, 11, 23, 8, 40).getTime(), now.getTime())).toBe("Wed 8:40 AM");
  expect(whenLabel(new Date(2026, 11, 30, 8, 40).getTime(), now.getTime())).toBe("Wed 30 Dec");
});
