// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block, Session } from "../../sessions/model/session";
import { MOST_REPORTS, rememberHanded } from "../model/reports";
import { useHandoffReports } from "./useHandoffReports";

const said = (text: string): Block => ({ id: text, role: "assistant", text });
const child = (id: string) => ({ id, title: "Build it", busy: false, blocks: [{ id: `u-${id}`, role: "user", text: "do", startedAt: 1, durationMs: 5 }, said("Built.")] }) as unknown as Session;
const lead = (busy: boolean, ...blocks: Block[]) => ({ id: "lead", title: "", busy, blocks }) as unknown as Session;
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

it("goes on with reports when the person writes to the lead from the phone", async () => {
  const mine: Block = { id: "a", role: "user", text: "Plan it" };
  await show(lead(false, mine));
  const all: Session[] = [];
  for (let at = 0; at <= MOST_REPORTS; at += 1) {
    rememberHanded(`app-lead-${at}`, "lead");
    all.push(child(`app-lead-${at}`));
    await show(lead(false, mine), ...all);
  }
  expect(tell).toHaveBeenCalledTimes(MOST_REPORTS);
  // conversation.send of the phone: submitSession(id, text, files, { appRequestId: commandId }).
  const phone: Block = { id: "b", role: "user", text: "Go on", appRequestId: "3f0e8a54-1f0c-4f57-9a55-0c4f3a6f1b11" };
  await show(lead(true, mine, phone), ...all);
  await show(lead(false, mine, phone, said("ok")), ...all);
  expect(tell).toHaveBeenCalledTimes(MOST_REPORTS + 1);
});

it("tells of a closed session with the next change once the lead takes messages again", async () => {
  await show(lead(false));
  rememberHanded("app-lead-1", "lead");
  await show(lead(false), { ...child("app-lead-1"), busy: true });
  load.mockImplementation(async (id: string) => child(id));
  tell.mockResolvedValue(false);
  await show(lead(false));
  // Such as an orchestration of the lead that is paused, or the lead at work in another window.
  await act(async () => vi.advanceTimersByTimeAsync(15 * 60_000));
  expect(tell).toHaveBeenCalledTimes(10);
  tell.mockClear().mockResolvedValue(true);
  await show(lead(true));
  await show(lead(false));
  await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
  expect(tell).toHaveBeenCalledTimes(1);
});
