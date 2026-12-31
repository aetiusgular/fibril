// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ label: "main", check: vi.fn(), download: vi.fn() }));
vi.mock("../../../src-tauri/tauri.conf.json", () => ({ plugins: { updater: { pubkey: "key" } } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), convertFileSrc: (path: string) => path }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.1.3", getBundleType: async () => "app", BundleType: { Deb: "deb", Rpm: "rpm" } }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ getCurrentWebviewWindow: () => ({ label: mocks.label }), getAllWebviewWindows: async () => [] }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ isMaximized: async () => false, onResized: async () => () => {} }) }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("./openWork", () => ({ findWork: async () => [], saveWindows: async () => true, letWindowsGoOn: async () => undefined }));

import { downloadUpdate, lookForUpdate, restartToUpdate } from "../../app/model/updater";
import { SettingsView } from "../settings/ui/SettingsView";

let root: Root;
const row = () => document.querySelector('[data-setting-id="update"]')!;
const buttons = () => [...row().querySelectorAll("button")].map((one) => one.textContent);
async function show() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(SettingsView, {
    section: "general", cwd: "/repo", sessions: [], onClose: vi.fn(), onSelectSection: vi.fn(),
    onOpenSession: vi.fn(), onArchiveSession: vi.fn(), onDeleteSession: vi.fn(), onOpenWhatsNew: vi.fn(),
  })));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.label = "main";
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("says in another window that updates are in the main window, without buttons", async () => {
  mocks.label = "moved-2";
  await show();
  expect(row().textContent).toContain("Updates are in the main window");
  expect(buttons()).toEqual([]);
});

it("can look again after a version was taken back", async () => {
  mocks.check.mockResolvedValue({ version: "0.1.4", download: mocks.download, close: async () => undefined });
  await show();
  await act(async () => { await lookForUpdate(); await downloadUpdate(); });
  expect(buttons()).toEqual(["Restart"]);
  mocks.check.mockResolvedValue(null);
  await act(async () => restartToUpdate());
  expect(row().textContent).toContain("0.1.4 was taken back");
  expect(buttons()).toContain("Check for updates");
});
