// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));

let host: HTMLDivElement;
let root: Root;
let machines: object[];
const turn = (at: number, tokens: number) => ({ cwd: "/srv/kit", harness: "claude", model: "claude:x", at, tokens, input: tokens, output: 0, cacheRead: 0, cacheWrite: 0 });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetModules();
  localStorage.clear();
  const now = Date.now();
  invoke.mockReset().mockImplementation(async (command: string, args?: { machineId: string; method: string }) => {
    if (command === "usage_turns") return [turn(now, 1_000)];
    if (command === "remote_machines") return machines;
    if (command !== "remote_request") return undefined;
    if (args!.method === "environment.describe") return { capabilities: args!.machineId === "old" ? [] : ["usage.turns"] };
    return [turn(now, 1_000), turn(now - 1, 2_000)];
  });
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });
const draw = async () => {
  const { UsageSettings } = await import("./SettingsPages");
  await act(async () => root.render(createElement(UsageSettings, { providers: [], projectOf: () => null })));
  await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
};
const tokens = () => host.querySelector("[data-usage-model]")!.children[1].textContent;

it("adds the turns of chats on machines, each once, and says whose are in it", async () => {
  machines = [{ id: "m1", name: "Oslo", environmentId: "oslo", endpoint: "x" }, { id: "old", name: "Bergen", environmentId: "bergen", endpoint: "x" }];
  await draw();
  expect(tokens()).toBe("3k");
  expect(host.textContent).toContain("Counted from the chats on this computer and on Oslo.");
  expect(host.textContent).toContain("Bergen is not in it. Update its program under Settings, Machines.");
});

it("looks as before to somebody with no machine", async () => {
  machines = [];
  await draw();
  expect(tokens()).toBe("1k");
  expect(host.textContent).toContain("Counted from the chats on this computer. Input read from a cache is not in the token counts.");
  expect(invoke.mock.calls.some(([command]) => command === "remote_request")).toBe(false);
});
