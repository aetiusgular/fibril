// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block, Session } from "../../sessions/model/session";
import { withoutModels } from "../model/modelMentions";
import { endedTurn, MOST_REPORTS, rememberHanded } from "../model/reports";
import { useHandoffReports } from "./useHandoffReports";

const user = (id: string, appRequestId: string | undefined = "app-lead-1"): Block => ({ id, role: "user", text: "do", appRequestId });
const said = (text: string): Block => ({ id: text, role: "assistant", text });
const chat = (id: string, busy: boolean, ...blocks: Block[]) => ({ id, title: "Build it", busy, blocks }) as unknown as Session;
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

it("ends the back and forth also when the lead starts a new session each time", async () => {
  await show();
  const all: Session[] = [];
  // The lead answers each report with one more session.
  for (let at = 0; at < 3 * MOST_REPORTS; at += 1) {
    if (tell.mock.calls.length < at) break;
    rememberHanded(`child-${at}`, "lead");
    all.push(chat(`child-${at}`, false, user(`u${at}`, `app-lead-${at}`), said("Not yet.")));
    await show(...all);
  }
  expect(tell.mock.calls.length).toBeLessThanOrEqual(MOST_REPORTS);
});

it("tries again by itself when the lead did not take the report", async () => {
  await show();
  rememberHanded("child", "lead");
  tell.mockResolvedValueOnce(false);
  await show(chat("child", false, user("1"), said("Built.")));
  expect(tell).toHaveBeenCalledTimes(1);
  // Nothing else happens in the app: both chats are idle, and the lead waits to be told.
  await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000));
  expect(tell).toHaveBeenCalledTimes(2);
});

it("still reports a turn when the person wrote there before the lead was told", () => {
  const session = chat("child", false, user("1"), said("Built."), { ...user("2"), appRequestId: undefined }, said("Hi"));
  expect(endedTurn(session, { to: "child", from: "lead", times: 0 })).toMatchObject({ turn: "1", answer: "Built." });
});

it("leaves the lines of code as they were typed when it takes the names out", () => {
  const code = "Fix this:\ndef f():\n    if x:\n        return 1";
  expect(withoutModels(`@Haiku-4.5 ${code}`, [{ handle: "Haiku-4.5", harness: "claude", id: "h", name: "Haiku 4.5" }])).toBe(code);
});

it("held: tells once, whatever changes while it is told", async () => {
  await show();
  rememberHanded("child", "lead");
  let take = (_: boolean) => undefined as void;
  tell.mockImplementationOnce(() => new Promise<boolean>((done) => { take = done; }));
  const child = chat("child", false, user("1"), said("Built."));
  await show(child);
  await show(child, chat("x", true));
  await act(async () => take(true));
  await show(child, chat("x", false));
  expect(tell).toHaveBeenCalledTimes(1);
});
