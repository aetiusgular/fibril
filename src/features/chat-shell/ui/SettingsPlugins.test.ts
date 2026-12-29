// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as unknown[][]);
const packages = vi.hoisted(() => ({ now: [] as string[], fails: "" }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args?: { on?: boolean }) => {
    if (command === "pi_packages") return packages.now;
    if (command !== "pi_mid_task") throw new Error(`No ${command} here`);
    calls.push([command, args]);
    if (packages.fails) throw packages.fails;
    packages.now = args?.on ? ["git:github.com/x/pi-mid-task@v1"] : [];
  }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const available = vi.hoisted(() => ({ pi: true }));
vi.mock("../../../integrations/harness/core/availability", async (original) => ({
  ...(await original<object>()),
  isHarnessAvailable: () => available.pi,
}));
const { PluginSettings } = await import("./SettingsPlugins");

let root: Root;
const box = document.createElement("div");
const show = () => act(async () => root.render(createElement(PluginSettings, { tab: "plugins", cwd: "/repo", onSelect: () => {} })));
const row = () => box.querySelector<HTMLElement>('[data-plugin-row="pi-mid-task"]');
const flip = () => act(async () => row()!.querySelector<HTMLElement>('[role="switch"]')!.click());

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(box));
  Object.assign(packages, { now: ["npm:pi-subagents"], fails: "" });
  available.pi = true;
  calls.length = 0;
});
afterEach(() => act(async () => root.unmount()));

it("offers Pi's plugin, off until the person turns it on", async () => {
  await show();
  expect(row()!.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
  expect(calls).toEqual([]);
  await flip();
  expect(calls).toEqual([["pi_mid_task", { on: true }]]);
  expect(row()!.textContent).toContain("Installed");
  await flip();
  expect(calls.at(-1)).toEqual(["pi_mid_task", { on: false }]);
  expect(row()!.textContent).not.toContain("Installed");
});

it("says why it could not be added, and is not there without Pi", async () => {
  packages.fails = "git was not found";
  await show();
  await flip();
  expect(row()!.querySelector("[role=alert]")!.textContent).toBe("git was not found");
  expect(row()!.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
  available.pi = false;
  await act(async () => root.unmount());
  root = createRoot(box);
  await show();
  expect(row()).toBeNull();
});
