// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { onceADay } from "./onceADay";

beforeEach(() => localStorage.clear());
it("runs once a day, and again after the clock was set back", () => {
  const work = vi.fn();
  const day = 24 * 60 * 60_000;
  const start = 10 * day;
  expect(onceADay("a", work, start)).toBe(true);
  expect(onceADay("a", work, start + day - 1)).toBe(false);
  expect(onceADay("b", work, start)).toBe(true);
  expect(onceADay("a", work, start + day)).toBe(true);
  expect(onceADay("a", work, start - day)).toBe(true);
  expect(work).toHaveBeenCalledTimes(4);
});
