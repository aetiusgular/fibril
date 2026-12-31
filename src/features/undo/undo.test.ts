import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { currentOffer, holdOffer, offerUndo, takeBack, UNDO_MS } from "./undo";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });
it("can be taken back once, for a few seconds, longer while the pointer is on it", () => {
  const undo = vi.fn();
  offerUndo("Archived", undo);
  vi.advanceTimersByTime(UNDO_MS - 1);
  holdOffer(true);
  vi.advanceTimersByTime(UNDO_MS * 3);
  expect(currentOffer()?.text).toBe("Archived");
  takeBack();
  takeBack();
  expect(undo).toHaveBeenCalledTimes(1);
  const second = vi.fn();
  offerUndo("Archived", second);
  vi.advanceTimersByTime(UNDO_MS);
  takeBack();
  expect(second).not.toHaveBeenCalled();
});
