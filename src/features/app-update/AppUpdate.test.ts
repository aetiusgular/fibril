// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: { plugins: { updater: { pubkey: "key" } } },
  check: vi.fn(), download: vi.fn(), install: vi.fn(), relaunch: vi.fn(), findWork: vi.fn(), ask: vi.fn(), message: vi.fn(), version: vi.fn(),
}));
vi.mock("../../../src-tauri/tauri.conf.json", () => mocks.config);
vi.mock("@tauri-apps/api/app", () => ({ getVersion: mocks.version, getBundleType: async () => "app", BundleType: { Deb: "deb", Rpm: "rpm" } }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: mocks.ask, message: mocks.message }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));
vi.mock("../settings/model/sounds", () => ({ announceUpdateAvailable: vi.fn() }));
vi.mock("./openWork", () => ({ findWork: mocks.findWork, saveWindows: async () => true, letWindowsGoOn: async () => undefined }));
vi.mock("../sessions/ui/AgentMarkdown", () => ({ AgentMarkdown: ({ text }: { text: string }) => text }));

const HOURS = 60 * 60_000;
let root: Root;
let place: HTMLElement;
let props: ComponentProps<typeof import("./AppUpdate").AppUpdate>;
const whatsNew = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.resetModules();
  vi.resetAllMocks();
  localStorage.clear();
  mocks.config.plugins.updater.pubkey = "key";
  mocks.version.mockResolvedValue("0.1.3");
  mocks.findWork.mockResolvedValue([]);
  mocks.check.mockImplementation(async () => ({ version: "0.1.4", body: "Faster tabs", download: mocks.download, install: mocks.install, close: async () => undefined }));
  place = document.body.appendChild(document.createElement("div"));
  root = createRoot(document.createElement("div"));
  props = { slot: place, onOpenWhatsNew: whatsNew };
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function show(more: Partial<typeof props> = {}) {
  const { AppUpdate } = await import("./AppUpdate");
  await act(async () => { root.render(createElement(AppUpdate, { ...props, ...more })); await vi.advanceTimersByTimeAsync(10); });
}
const button = (name: string) => [...document.querySelectorAll("button")].find((entry) => entry.textContent === name);
const press = (name: string) => act(async () => { button(name)!.click(); await vi.advanceTimersByTimeAsync(10); });

it("looks at launch and every six hours, and downloads nothing by itself", async () => {
  await show();
  expect(mocks.check).toHaveBeenCalledTimes(1);
  expect(place.textContent).toContain("Fibril 0.1.4 is here");
  await act(async () => vi.advanceTimersByTimeAsync(12 * HOURS));
  expect(mocks.check).toHaveBeenCalledTimes(3);
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.ask).not.toHaveBeenCalled();
  expect(mocks.message).not.toHaveBeenCalled();
});

it("stops looking when the switch goes off, and looks when it goes on", async () => {
  const { setOutboundCallAllowed } = await import("../settings/model/outboundCalls");
  setOutboundCallAllowed("app-update", false);
  await show();
  await act(async () => vi.advanceTimersByTimeAsync(12 * HOURS));
  expect(mocks.check).not.toHaveBeenCalled();
  expect(place.textContent).toBe("");
  await act(async () => { setOutboundCallAllowed("app-update", true); await vi.advanceTimersByTimeAsync(10); });
  expect(mocks.check).toHaveBeenCalledOnce();
  await act(async () => { setOutboundCallAllowed("app-update", false); await vi.advanceTimersByTimeAsync(12 * HOURS); });
  expect(mocks.check).toHaveBeenCalledOnce();
});

it("takes the offer away when the switch goes off", async () => {
  await show();
  expect(place.textContent).toContain("0.1.4 is here");
  const { setOutboundCallAllowed } = await import("../settings/model/outboundCalls");
  await act(async () => { setOutboundCallAllowed("app-update", false); await vi.advanceTimersByTimeAsync(10); });
  expect(place.textContent).toBe("");
  expect(mocks.check).toHaveBeenCalledOnce();
});

it("says that a version was taken back until OK is pressed", async () => {
  await show();
  await press("Update");
  mocks.check.mockResolvedValue(null);
  await press("Restart");
  expect(place.querySelector('[role="alert"]')?.textContent).toContain("0.1.4 was taken back");
  expect([...place.querySelectorAll("button")].map((one) => one.textContent)).toEqual(["OK"]);
  await press("OK");
  expect(place.textContent).toBe("");
});

it("shows nothing and asks nothing in a build without a key", async () => {
  mocks.config.plugins.updater.pubkey = "";
  await show();
  await act(async () => vi.advanceTimersByTimeAsync(12 * HOURS));
  expect(mocks.check).not.toHaveBeenCalled();
  expect(place.textContent).toBe("");
});

it("has the release notes behind What's new, and goes away with Later", async () => {
  await show();
  await press("What's new");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Faster tabs");
  await press("Later");
  expect(place.textContent).toBe("");
  await act(async () => vi.advanceTimersByTimeAsync(6 * HOURS));
  expect(place.textContent).toBe("");
});

it("downloads on Update and installs only on Restart", async () => {
  await show();
  await press("Update");
  expect(place.textContent).toContain("Restart to finish");
  expect(mocks.install).not.toHaveBeenCalled();
  await press("Restart");
  expect(mocks.install).toHaveBeenCalledOnce();
  expect(mocks.relaunch).toHaveBeenCalledOnce();
});

it("shows how far the download is", async () => {
  mocks.download.mockImplementation((tell: (event: unknown) => void) => {
    tell({ event: "Started", data: { contentLength: 100 } });
    tell({ event: "Progress", data: { chunkLength: 42 } });
    return new Promise(() => undefined);
  });
  await show();
  await press("Update");
  expect(place.textContent).toContain("42%");
  expect(button("Update")).toBeUndefined();
});

it("names what would be cut off, waits, and can be told not to", async () => {
  mocks.findWork.mockResolvedValue(["The chat “Login”"]);
  await show();
  await press("Update");
  await press("Restart");
  expect(place.textContent).toContain("The chat “Login”");
  expect(button("Restart now")).toBeDefined();
  await press("When they are done");
  expect(place.textContent).toContain("Restarts when");
  await press("Don't restart");
  mocks.findWork.mockResolvedValue([]);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(mocks.install).not.toHaveBeenCalled();
  expect(place.textContent).toContain("Restart to finish");
});

it("says what went wrong and tries again", async () => {
  mocks.download.mockRejectedValueOnce("No space left on device (os error 28)");
  await show();
  await press("Update");
  expect(place.querySelector('[role="alert"]')?.textContent).toContain("ree some space");
  await press("Try again");
  expect(place.textContent).toContain("Restart to finish");
});

it("says once what was installed, and only when that version runs", async () => {
  mocks.check.mockResolvedValue(null);
  await show({ installed: { version: "0.1.4" } });
  expect(place.textContent).toBe("");
  act(() => root.unmount());
  root = createRoot(document.createElement("div"));
  mocks.version.mockResolvedValue("0.1.4");
  vi.resetModules();
  await show({ installed: { version: "0.1.4" } });
  expect(place.textContent).toContain("Updated to 0.1.4");
  await press("What's new");
  expect(whatsNew).toHaveBeenCalledWith("0.1.4");
  expect(place.textContent).toBe("");
});

it("is nowhere while the sidebar is hidden, and there when it opens", async () => {
  await show({ slot: null });
  expect(document.body.textContent).toBe("");
  await show();
  expect(place.textContent).toContain("Fibril 0.1.4 is here");
});
