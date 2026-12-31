// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Session } from "../../sessions/model/session";

const helper = vi.hoisted(() => ({ canRunHelper: vi.fn(() => true), helperRouteForSession: vi.fn(() => ({ kind: "route", harness: "pi" })), runHelperPrompt: vi.fn(async () => "Run the tests") }));
vi.mock("../../../integrations/harness/core/helperPrompt", () => helper);
import { useNextMessage } from "./useNextMessage";

it("asks no agent when the turn ends in a window nobody sees", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const root = createRoot(document.createElement("div"));
  const blocks = [{ id: "1", role: "user", text: "Fix it" }, { id: "2", role: "assistant", text: "Fixed" }];
  const Probe = ({ busy }: { busy: boolean }) => { useNextMessage({ session: { id: "a", busy, blocks, harness: "pi", cwd: "/a" } as unknown as Session, cwd: "/a", on: true }); return null; };
  for (const busy of [true, false]) {
    await act(async () => root.render(createElement(Probe, { busy })));
    await act(async () => vi.advanceTimersByTimeAsync(400));
  }
  act(() => root.unmount());
  hidden.mockRestore();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(helper.runHelperPrompt).not.toHaveBeenCalled();
});
