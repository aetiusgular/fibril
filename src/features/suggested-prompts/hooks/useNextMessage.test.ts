// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "../../sessions/model/session";

const helper = vi.hoisted(() => ({ canRunHelper: vi.fn(() => true), helperRouteForSession: vi.fn(() => ({ kind: "route", harness: "pi" })), runHelperPrompt: vi.fn() }));
vi.mock("../../../integrations/harness/core/helperPrompt", () => helper);
import { useNextMessage } from "./useNextMessage";

let root: Root;
let shown: string | null;
let answer: (text: string) => void;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  helper.runHelperPrompt.mockReset().mockImplementation(() => new Promise<string>((done) => { answer = done; }));
  helper.canRunHelper.mockReturnValue(true);
  root = createRoot(document.createElement("div"));
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });
const blocks = [{ id: "1", role: "user", text: "Fix it" }, { id: "2", role: "assistant", text: "Fixed" }];
let holds = false;
function Probe({ session, on }: { session: Session; on: boolean }) { shown = useNextMessage({ session, cwd: "/a", on, written: () => holds }); return null; }
const draw = async (busy: boolean, id = "a", on = true) => {
  await act(async () => root.render(createElement(Probe, { on, session: { id, busy, blocks, harness: "pi", cwd: "/a" } as unknown as Session })));
  await act(async () => vi.advanceTimersByTimeAsync(400));
};

it("asks once when a turn ends, and shows the answer until the next turn", async () => {
  await draw(false);
  expect(helper.runHelperPrompt).not.toHaveBeenCalled();
  await draw(true);
  await draw(false);
  await draw(false);
  expect(helper.runHelperPrompt).toHaveBeenCalledTimes(1);
  await act(async () => answer("Run the tests"));
  expect(shown).toBe("Run the tests");
  await draw(true);
  expect(shown).toBeNull();
});

it("drops an answer that comes too late, and stops asking", async () => {
  await draw(true);
  await draw(false);
  const { signal } = helper.runHelperPrompt.mock.calls[0][1];
  await draw(true);
  expect(signal.aborted).toBe(true);
  await act(async () => answer("Run the tests"));
  expect(shown).toBeNull();
});

it("asks nothing when it is off, when the agent cannot, or when another chat came on show", async () => {
  await draw(true, "a", false);
  await draw(false, "a", false);
  await draw(true, "a");
  await draw(false, "b");
  helper.canRunHelper.mockReturnValue(false);
  await draw(true, "b");
  await draw(false, "b");
  expect(helper.runHelperPrompt).not.toHaveBeenCalled();
});

it("asks nothing while the box holds words, and again once it is empty", async () => {
  holds = true;
  await draw(true);
  await draw(false);
  expect(helper.runHelperPrompt).not.toHaveBeenCalled();
  holds = false;
  await draw(true);
  await draw(false);
  expect(helper.runHelperPrompt).toHaveBeenCalledTimes(1);
});
