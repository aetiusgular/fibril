// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block, Session } from "../../sessions/model/session";
import { endedTurn, handedWork, MOST_REPORTS, rememberHanded, reportText } from "../model/reports";
import { useHandoffReports } from "./useHandoffReports";

const user = (id: string, request = "app-lead-1"): Block => ({ id, role: "user", text: "do", appRequestId: request });
const said = (text: string): Block => ({ id: text, role: "assistant", text });
const child = (busy: boolean, ...blocks: Block[]) => ({ id: "child", title: "Build it", busy, blocks }) as unknown as Session;
let root: Root;
const load = vi.fn();
const tell = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  localStorage.clear();
  load.mockReset().mockResolvedValue(undefined);
  tell.mockReset().mockResolvedValue(true);
  root = createRoot(document.createElement("div"));
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });
function Probe({ sessions }: { sessions: Session[] }) { useHandoffReports({ sessions, load, tell }); return null; }
const show = async (...sessions: Session[]) => {
  await act(async () => root.render(createElement(Probe, { sessions })));
  await act(async () => vi.advanceTimersByTimeAsync(2_000));
};

it("tells the lead once for each turn it gave, and nothing of the person's", async () => {
  await show();
  rememberHanded("child", "lead");
  await show(child(true, user("1")));
  expect(tell).not.toHaveBeenCalled();
  await show(child(false, user("1"), said("Built.")));
  await show(child(false, user("1"), said("Built.")), { id: "other", busy: false, blocks: [] } as unknown as Session);
  expect(tell).toHaveBeenCalledTimes(1);
  expect(tell).toHaveBeenCalledWith("lead", expect.stringContaining("> Built."), "report-child-1");
  // The person writes there, then the lead again.
  await show(child(true, user("1"), said("Built."), { ...user("2"), appRequestId: undefined }));
  await show(child(false, user("1"), said("Built."), { ...user("2"), appRequestId: undefined }, said("Hi")));
  expect(tell).toHaveBeenCalledTimes(1);
  await show(child(true, user("3", "app-lead-2")));
  await show(child(false, user("3", "app-lead-2"), said("Fixed")));
  expect(tell).toHaveBeenLastCalledWith("lead", expect.stringContaining("> Fixed"), "report-child-3");
});

it("tries again when the lead did not take it", async () => {
  await show();
  rememberHanded("child", "lead");
  tell.mockResolvedValueOnce(false);
  await show(child(false, user("1"), said("Built.")));
  expect(handedWork()[0].heard).toBeUndefined();
  await show(child(true, user("1"), said("Built.")));
  await show(child(false, user("1"), said("Built.")));
  expect(tell).toHaveBeenCalledTimes(2);
});

it("catches up after a restart, and forgets a deleted session", async () => {
  rememberHanded("child", "lead");
  rememberHanded("gone", "lead");
  load.mockImplementation(async (id: string) => (id === "child" ? child(false, user("1"), said("Built.")) : null));
  await show();
  expect(tell).toHaveBeenCalledTimes(1);
  expect(handedWork().map((one) => one.to)).toEqual(["child"]);
});

it("ends at a number of reports, and says how a turn failed", () => {
  const session = child(false, user("1"), said("half"), { id: "s", role: "system", text: "Usage limit reached" });
  expect(endedTurn(session, { to: "child", from: "lead", times: MOST_REPORTS })).toBeNull();
  const ended = endedTurn(session, { to: "child", from: "lead", times: 0 })!;
  expect(ended).toEqual({ turn: "1", answer: "half", failed: "Usage limit reached" });
  const text = reportText({ title: 'a"\nb', id: "child", ...ended, answer: "one\ntwo", last: true });
  expect(text).toContain("stopped: Usage limit reached");
  expect(text).toContain("> one\n> two");
  expect(text).toContain("no more about this session");
});
