import { expect, it } from "vitest";
import { readSchedule, scheduleRefusal, triggersLabel, whenLabel } from "./scheduleText";

const now = new Date(2026, 11, 22, 10, 0);
const read = (text: string) => {
  const found = readSchedule(text, now);
  return found && [triggersLabel(found.triggers), found.prompt];
};

it("reads when and what from one line", () => {
  expect(read("Every weekday at 8:40, check that main is green")).toEqual(["Weekdays at 8:40 AM", "Check that main is green"]);
  expect(read("every day at 5:10 pm: write the digest")).toEqual(["Every day at 5:10 PM", "Write the digest"]);
  expect(read("Mondays at 9:10 scan upstream issues")).toEqual(["Mondays at 9:10 AM", "Scan upstream issues"]);
  expect(read("every morning run the tests")).toEqual(["Every day at 9:00 AM", "Run the tests"]);
  expect(read("every 30 minutes look at the queue")).toEqual(["Every 30 minutes", "Look at the queue"]);
  expect(readSchedule("tomorrow at noon, ping me", now)?.triggers[0]).toMatchObject({ scheduleKind: "once", at: new Date(2026, 11, 23, 12, 0).getTime() });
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

const days = (text: string) => readSchedule(text, now)?.triggers.map(({ scheduleKind, dayOfWeek, time }) => (scheduleKind === "weekly" ? `${dayOfWeek} ${time}` : `${scheduleKind} ${time}`));

it("reads several days and several times", () => {
  expect(days("every tuesday and friday at 13:42, scan")).toEqual(["2 13:42", "5 13:42"]);
  expect(read("every tuesday and friday at 13:42, scan")).toEqual(["Tuesdays and Fridays at 1:42 PM", "Scan"]);
  expect(days("every day at 5:40, 11:40, 17:40 and 23:40, drive")).toEqual(["daily 05:40", "daily 11:40", "daily 17:40", "daily 23:40"]);
  expect(read("every day at 5:40, 11:40, 17:40 and 23:40, drive")).toEqual(["Every day at 5:40 AM, 11:40 AM, 5:40 PM and 11:40 PM", "Drive"]);
  expect(days("Mondays, Wednesdays & Fridays at 9 and at 5 pm: x")).toBeUndefined();
  expect(days("Mondays, Wednesdays & Fridays at 9 am and at 5 pm: x")).toEqual(["1 09:00", "1 17:00", "3 09:00", "3 17:00", "5 09:00", "5 17:00"]);
  expect(days("every mon, tue and thu at noon and midnight, x")).toEqual(["1 12:00", "1 00:00", "2 12:00", "2 00:00", "4 12:00", "4 00:00"]);
  expect(days("every tuesday at 9:00 and every friday at 10:30, x")).toEqual(["2 09:00", "5 10:30"]);
  expect(read("every tuesday at 9:00 and friday at 10:30, x")).toEqual(["Tuesdays at 9:00 AM, and Fridays at 10:30 AM", "X"]);
  expect(days("monday to friday at 8:40, x")).toEqual(["weekdays 08:40"]);
  expect(days("every weekday and saturday at 8:40, x")).toEqual(["weekdays 08:40", "6 08:40"]);
  expect(days("weekends at 10:00, x")).toEqual(["6 10:00", "0 10:00"]);
  expect(days("every morning and evening, x")).toEqual(["daily 09:00", "daily 18:00"]);
  expect(days("every friday evening at 7, x")).toEqual(["5 19:00"]);
  expect(days("every tuesday and tuesday at 9:00 and 9:00, x")).toEqual(["2 09:00"]);
  expect(read("every day at 9:00, 3 tests must pass")).toEqual(["Every day at 9:00 AM", "3 tests must pass"]);
  expect(read("every day at 9:00 and tell me what broke")?.[1]).toBe("Tell me what broke");
});

it("refuses what it cannot read to the end, and says why", () => {
  const why = (text: string) => (expect(readSchedule(text, now), text).toBeNull(), scheduleRefusal(text, now));
  expect(why("every day at 9:00 and 25:00, x")).toBe("25:00 is not a time of day.");
  expect(why("every day at 5 and 7 pm, x")).toBe("Say am or pm with every time, or use times like 17:40.");
  expect(why("every day at 9:00 until friday, x")).toBe("I could not read “until friday”. Say only days and times, then a comma, then what to do.");
  for (const text of [
    "every day except sunday at 9:00, x", "every day at 9:00 except sundays, x", "every tuesday at 9:00 UTC, x", "every day at 9:00-17:00, x", "every hour from 9:00 to 17:00, x",
    "every tuesday and the 3rd at 9:00, x", "every 2 hours and at noon, x", "tomorrow at 9:00 and 15:00, x", "tomorrow and friday at 9:00, x", "every tuesday of the month at 9:00, x",
    "every tuesday or friday at 9:00, x", "every tuesday/friday at 9:00, x", "every day at 9:00, 17:00 check it, and every friday at 10:00, scan", "every other tuesday at 9:00, x", "every 2 weeks, x",
  ])
    expect(why(text), text).toMatch(/\.$/);
  expect(why("check main")).toBe("Start with when: every weekday at 8:40, every tuesday and friday at 13:42, every 2 hours, tomorrow at noon.");
  expect(why("every weekday at 8:40")).toBe("Now say what to do then.");
  expect(why("every minute do it")).toBe("It can run every 5 minutes at most, and once in 30 days at least.");
  expect(why("today at 9:00, too late")).toBe("That time has passed.");
  expect(why("every mon, tue, wed and thu at 1:00, 2:00, 3:00, 4:00, 5:00 and 6:00, x")).toBe("That is 24 times. A task can have 20.");
  expect(scheduleRefusal("every day at 9:00, x", now)).toBe("");
});
