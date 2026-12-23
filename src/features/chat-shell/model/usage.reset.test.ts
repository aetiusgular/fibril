import { expect, it } from "vitest";
import { resetLabel } from "./usage";
const now = new Date(2026, 11, 22, 18, 0).getTime();
const day = 86_400_000;
it("names a weekday only when it is the next one", () => {
  expect(resetLabel(now + 3 * 3_600_000, now)).toMatch(/^9:00/);
  expect(resetLabel(now + 3 * day, now)).toMatch(/^Fri/);
  expect(resetLabel(now + 12 * day, now)).toBe("Jan 3");
  expect(resetLabel(now + 12 * day, now, true)).toBe("January 3");
});
