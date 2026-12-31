import { expect, it } from "vitest";
import { ranLate } from "./automations";

const at = 1_800_000_000_000;
const run = (minutes: number, more = {}) => ({ trigger: "scheduled" as const, scheduledFor: at, createdAt: at + minutes * 60_000, status: "succeeded" as const, ...more });

it("says how late a run was, and why", () => {
  expect(ranLate(run(134), false)).toBe("Ran 2 h 14 min late, because this computer was asleep or off, or Fibril was closed.");
  expect(ranLate(run(60), true)).toBe("Ran 1 h late, because the machine was asleep or off.");
});

it("says nothing about a run on time, one started by hand, or a skipped one, which has its own words", () => {
  expect(ranLate(run(1), false)).toBeNull();
  expect(ranLate(run(500, { trigger: "manual" }), false)).toBeNull();
  expect(ranLate(run(500, { status: "skipped" }), false)).toBeNull();
});
