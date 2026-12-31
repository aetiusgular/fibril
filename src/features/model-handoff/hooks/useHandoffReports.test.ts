// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block, Session } from "../../sessions/model/session";
const elsewhere = vi.hoisted(() => new Set<string>());
vi.mock("../../sessions/data/sessionNews", () => ({ worksElsewhere: (id: string) => elsewhere.has(id) }));
import { endedTurn, forgetHanded, handedWork, MOST_REPORTS, rememberHanded, reportText } from "../model/reports";
import { useHandoffReports } from "./useHandoffReports";

const user = (id: string, request = "app-lead-1"): Block => ({ id, role: "user", text: "do", appRequestId: request });
const said = (text: string): Block => ({ id: text, role: "assistant", text });
const child = (busy: boolean, ...blocks: Block[]) => ({ id: "child", title: "Build it", busy, blocks }) as unknown as Session;
const chat = (id: string) => ({ id, title: "", busy: false, blocks: [] }) as unknown as Session;
let root: Root;
const load = vi.fn();
const tell = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  localStorage.clear();
  elsewhere.clear();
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

/** As it is stored: `sessions.start` leaves no request ID on the first message. */
const stored = (id: string, ...more: Block[]) => ({ id, title: "Build it", busy: false, blocks: [{ id: "u1", role: "user", text: "do", startedAt: 1, durationMs: 5 }, said("Built."), ...more] }) as unknown as Session;
const own: Block = { id: "mine", role: "user", text: "And?", startedAt: 9, durationMs: 1 };
const minutes = (n: number) => act(async () => vi.advanceTimersByTimeAsync(n * 60_000));

it("reports once a session that ended in the background and left the app at once", async () => {
  await show();
  rememberHanded("app-lead-1", "lead");
  await show({ ...stored("app-lead-1"), busy: true });
  load.mockImplementation(async (id: string) => (id === "app-lead-1" ? stored(id) : null));
  await show();
  expect(tell).toHaveBeenCalledTimes(1);
  expect(tell).toHaveBeenCalledWith("lead", expect.stringContaining("> Built."), "report-app-lead-1-u1");
  expect(handedWork()[0].heard).toBe("u1");
  await minutes(30);
  await show(chat("other"));
  await show();
  expect(tell).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
});

it("does not take a turn for ended that another window runs, or that was saved halfway", async () => {
  await show();
  rememberHanded("app-lead-1", "lead");
  await show({ ...stored("app-lead-1"), busy: true });
  elsewhere.add("app-lead-1");
  load.mockResolvedValue(stored("app-lead-1"));
  await show();
  await minutes(30);
  expect(load).not.toHaveBeenCalled();
  elsewhere.clear();
  const half = stored("app-lead-1");
  half.blocks[0] = { ...half.blocks[0], durationMs: undefined };
  load.mockResolvedValue(half);
  await minutes(1);
  expect(load).toHaveBeenCalledTimes(1);
  expect(tell).not.toHaveBeenCalled();
  load.mockResolvedValue(stored("app-lead-1"));
  await minutes(1);
  expect(tell).toHaveBeenCalledTimes(1);
});

it("does not read a closed session at each change, and gives up on one that never ends", async () => {
  await show();
  rememberHanded("app-lead-1", "lead");
  const half = stored("app-lead-1");
  half.blocks[0] = { ...half.blocks[0], durationMs: undefined };
  load.mockResolvedValue(half);
  await show({ ...half, busy: true });
  await show();
  for (let at = 0; at < 20; at += 1) await show(...(at % 2 ? [] : [chat("other")]));
  expect(load.mock.calls.length).toBeLessThanOrEqual(2);
  await minutes(600);
  expect(load).toHaveBeenCalledTimes(10);
});

it("does not forget a session that left before it was saved, and does forget a deleted one", async () => {
  await show();
  rememberHanded("app-lead-1", "lead");
  await show({ ...stored("app-lead-1"), busy: true });
  load.mockResolvedValue(null);
  await show();
  expect(handedWork()).toHaveLength(1);
  load.mockImplementation(async (id: string) => (id === "app-lead-1" ? stored(id) : null));
  await minutes(1);
  expect(tell).toHaveBeenCalledTimes(1);
  rememberHanded("app-lead-2", "lead");
  await show({ ...stored("app-lead-2"), busy: true });
  load.mockResolvedValue(null);
  await show();
  await minutes(1);
  expect(handedWork().map((one) => one.to)).toEqual(["app-lead-1"]);
});

it("stops when the chat that would hear of it is deleted", async () => {
  await show();
  rememberHanded("app-lead-1", "lead");
  tell.mockResolvedValue(false);
  load.mockResolvedValue(null);
  await show(stored("app-lead-1"));
  expect(tell).toHaveBeenCalledTimes(1);
  expect(handedWork()).toEqual([]);
});

it("knows the lead's turns in a session as it is stored, and keeps the person's to itself", () => {
  const one = { to: "app-lead-1", from: "lead", times: 0 };
  expect(endedTurn(stored("app-lead-1"), one)).toEqual({ turn: "u1", answer: "Built.", failed: null });
  // Another chat's session, and the person's turn after the lead's.
  expect(endedTurn(stored("app-other-1"), one)).toBeNull();
  expect(endedTurn(stored("app-lead-1", own, said("Secret")), one)).toMatchObject({ turn: "u1", answer: "Built." });
  expect(endedTurn(stored("app-lead-1", own, said("Secret")), { ...one, heard: "u1" })).toBeNull();
  expect(endedTurn(stored("app-lead-1", user("3", "app-lead-2"), said("Fixed")), { ...one, heard: "u1" })).toMatchObject({ turn: "3", answer: "Fixed" });
  // What the person adds while it works is a part of the lead's turn.
  expect(endedTurn(stored("app-lead-1", { ...own, startedAt: undefined, durationMs: undefined, sentAt: 3 }, said("Done")), one)).toMatchObject({ turn: "u1", answer: "Done" });
  // Stopped before a word, and then the person wrote.
  const silent = stored("app-lead-1", own, said("Secret"));
  silent.blocks.splice(1, 1);
  expect(endedTurn(silent, one)).toEqual({ turn: "u1", answer: "", failed: null });
});

it("counts for the lead over all its sessions, also deleted ones, and anew when the person writes to it", async () => {
  const lead = (...words: string[]) => ({ id: "lead", title: "", busy: false, blocks: words.map((id) => ({ id, role: "user", text: "x" })) }) as unknown as Session;
  await show(lead("a"));
  const start = async (at: number, chatOfLead: Session) => {
    rememberHanded(`app-lead-${at}`, "lead");
    await show(chatOfLead, stored(`app-lead-${at}`));
  };
  for (let at = 0; at < MOST_REPORTS + 2; at += 1) {
    await start(at, lead("a"));
    if (at < MOST_REPORTS) forgetHanded((one) => one.to === `app-lead-${at}`);
  }
  expect(tell).toHaveBeenCalledTimes(MOST_REPORTS);
  expect(tell.mock.calls.at(-1)![1]).toContain("until the user writes to you");
  expect(tell.mock.calls.at(-2)![1]).not.toContain("until the user writes to you");
  // What was held back comes when the person goes on.
  const more = lead("a", "b");
  await show({ ...more, busy: true }, stored(`app-lead-${MOST_REPORTS}`), stored(`app-lead-${MOST_REPORTS + 1}`));
  expect(tell).toHaveBeenCalledTimes(MOST_REPORTS + 2);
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
