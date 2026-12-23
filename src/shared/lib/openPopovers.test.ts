import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closePopovers, trackPopover } from "./openPopovers";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("closes the menus that were open, not one the same press opened, and none twice", () => {
  const old = vi.fn();
  const fresh = vi.fn();
  const gone = vi.fn();
  const letOld = trackPopover(old);
  trackPopover(gone)();
  vi.runAllTimers();
  const letFresh = trackPopover(fresh);
  closePopovers();
  expect(old).toHaveBeenCalledTimes(1);
  expect(fresh).not.toHaveBeenCalled();
  letOld();
  vi.runAllTimers();
  closePopovers();
  expect(old).toHaveBeenCalledTimes(1);
  expect(fresh).toHaveBeenCalledTimes(1);
  expect(gone).not.toHaveBeenCalled();
  letFresh();
});
