// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Block, Session } from "../../sessions/model/session";
import { lookAgainPrompt, stillLooking } from "../model/lookAgain";
import { useLookAgain } from "./useLookAgain";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("calls a chat on this computer again, once, when its time has come", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const blocks = (...said: string[]): Block[] => said.map((text, index) => ({ id: `${index}`, role: index % 2 ? "assistant" : "user", text }));
  let sessions = [{ id: "a", busy: true, byItself: { later: true }, blocks: blocks("Watch", "Not yet.") }, { id: "b", busy: true, blocks: blocks("Watch", "LOOK AGAIN IN 5 MINUTES: x") }] as unknown as Session[];
  const send = vi.fn(async () => true);
  const root = createRoot(document.createElement("div"));
  const update = (id: string, change: (session: Session) => Session) => { sessions = sessions.map((entry) => (entry.id === id ? change(entry) : entry)); };
  const Hook = () => { useLookAgain({ sessions, update, send }); return null; };
  const draw = () => act(async () => root.render(createElement(Hook)));
  await draw();
  sessions = sessions.map((entry) => ({ ...entry, busy: false }));
  update("a", (entry) => ({ ...entry, blocks: blocks("Watch", "Not yet.\nLOOK AGAIN IN 1 HOUR: the run") }));
  await draw();
  expect(sessions[0].lookAgain).toMatchObject({ what: "the run" });
  expect(sessions[0].blocks[1].text).toBe("Not yet.");
  expect(sessions[1].lookAgain).toBeUndefined();
  await draw();
  await act(async () => vi.advanceTimersByTimeAsync(59 * 60_000));
  expect(send).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(2 * 60_000));
  await draw();
  await act(async () => vi.advanceTimersByTimeAsync(3 * 60 * 60_000));
  expect(send.mock.calls).toEqual([["a", lookAgainPrompt({ at: 0, what: "the run" })]]);
  expect(sessions[0].lookAgain).toBeUndefined();
  await act(async () => root.unmount());
});

it("is quiet only about a look that led to another", () => {
  const called = lookAgainPrompt({ at: 0, what: "the run" });
  const after = (asked: string, answer: string, more: object = {}) => stillLooking({ byItself: { later: true }, blocks: [{ id: "u", role: "user", text: asked }, { id: "a", role: "assistant", text: answer }], ...more } as unknown as Session);
  expect(after(called, "LOOK AGAIN IN 1 HOUR: the run")).toBe(true);
  expect(after(called, "It is done.")).toBe(false);
  expect(after("Do this now", "Done.", { lookAgain: { at: 1, what: "x" } })).toBe(false);
});
