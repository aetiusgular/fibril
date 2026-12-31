// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "../../sessions/model/session";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
const run = vi.hoisted(() => vi.fn());
vi.mock("../../../integrations/harness/core/helperPrompt", () => ({ canRunHelper: () => true, helperRouteForSession: () => ({}), runHelperPrompt: run }));
import { rememberRemoteSession } from "../../connections/model/connections";
import { useNextMessage } from "./useNextMessage";

let root: Root;
let shown: string | null;
let can: string[];
let answers: unknown[];
let asked: unknown[];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  localStorage.clear();
  can = [];
  asked = [];
  invoke.mockReset().mockImplementation(async (command: string, args?: { method: string; params: unknown }) => {
    if (command === "remote_machines") return [{ id: "m1", name: "Oslo", environmentId: "oslo", endpoint: "x" }];
    if (args?.method === "environment.describe") return { capabilities: can };
    asked.push(args?.params);
    return new Promise((done) => setTimeout(() => done(answers.shift()), 100));
  });
  rememberRemoteSession("shell", "there");
  root = createRoot(document.createElement("div"));
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });
const blocks = [{ id: "1", role: "user", text: "Fix it" }, { id: "2", role: "assistant", text: "Fixed" }];
function Probe({ session }: { session: Session }) { shown = useNextMessage({ session, cwd: "remote://oslo/srv/kit", on: true }); return null; }
const draw = async (busy: boolean, ms = 1_000) => {
  await act(async () => root.render(createElement(Probe, { session: { id: "shell", busy, blocks, harness: "pi", cwd: "remote://oslo/srv/kit" } as unknown as Session })));
  await act(async () => vi.advanceTimersByTimeAsync(ms));
};

it("offers nothing when the program there is too old, and then the guess of the chat's agent there", async () => {
  answers = [{ waits: true }, { text: "Run the tests" }];
  await draw(true);
  await draw(false);
  expect([asked, shown]).toEqual([[], null]);
  can = ["sessions.guess"];
  await draw(true);
  await draw(false);
  expect(asked).toEqual([{ sessionId: "there" }, { sessionId: "there" }]);
  expect(shown).toBe("Run the tests");
  expect(run).not.toHaveBeenCalled();
});

it("stops asking when the next turn begins", async () => {
  can = ["sessions.guess"];
  answers = Array.from({ length: 50 }, () => ({ waits: true }));
  await draw(true);
  await draw(false, 550);
  const before = asked.length;
  await draw(true, 5_000);
  expect(before).toBeGreaterThan(0);
  expect(asked.length).toBeLessThanOrEqual(before + 1);
  expect(shown).toBeNull();
});
