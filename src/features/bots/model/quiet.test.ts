import { expect, it } from "vitest";
import { lastNewsAt, saidNothing } from "./quiet";

const said = (...texts: [string, string][]) => saidNothing(texts.map(([role, text]) => ({ role, text })));
it("is quiet only when nothing was all it said", () => {
  expect(said(["user", "Look"], ["assistant", "Nothing to report."])).toBe(true);
  expect(said(["user", "Look"], ["assistant", "**Nothing to report**"], ["tool", "x"])).toBe(true);
  expect(said(["user", "Look"], ["assistant", "Nothing to report. But the disk is full."])).toBe(false);
  expect(said(["assistant", "Nothing to report."], ["user", "Really?"])).toBe(false);
  expect(said()).toBe(false);
});
it("knows when it last had news", () => {
  const turn = (startedAt: number, text: string) => [{ role: "user", text: "Look", startedAt, durationMs: 5 }, { role: "assistant", text }];
  expect(lastNewsAt([...turn(10, "The disk is full."), ...turn(20, "Nothing to report."), ...turn(30, "Nothing to report.")])).toBe(15);
  expect(lastNewsAt(turn(20, "Nothing to report."))).toBe(0);
});
