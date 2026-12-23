// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { HarnessUpdateNotice } from "./HarnessUpdateNotice";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) => (command === "harness_update_check_claim" ? true : "2.1.285")),
}));
vi.mock("../../../integrations/harness/core/availability", () => ({
  probeHarnessAvailability: vi.fn(async () => undefined),
  isHarnessAvailable: (id: string) => id === "claude" || id === "pi",
}));
vi.mock("../../../integrations/harness/core/child", () => ({
  inspectHarnessBinary: vi.fn(async () => ({ path: "/bin/x", version: "2.1.284" })),
  updateHarnessCli: vi.fn(async () => undefined),
}));
vi.mock("../../sessions/model/models", () => ({ isPickerProviderVisible: () => true }));
vi.mock("../../../integrations/harness/core/registry", () => ({ refreshHarnessCatalogs: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(async () => undefined), listen: vi.fn(async () => () => undefined) }));
vi.mock("../../sessions/ui/HarnessIcon", () => ({ HarnessIcon: () => null }));

it("is a line in the chat layout's sidebar, and lies over nothing until it is pressed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(document.createElement("div"));
  const show = (slot: HTMLElement | null) => act(async () => { root.render(createElement(HarnessUpdateNotice, { slot })); await new Promise((done) => setTimeout(done, 0)); });
  const card = () => document.querySelector('[role="dialog"][aria-label="Harness updates"]');
  // The sidebar is hidden: no place, so nothing at all.
  await show(null);
  expect(document.body.textContent).toBe("");
  await show(place);
  expect(place.textContent).toBe("Updates for 2 harnesses");
  expect(card()).toBeNull();
  expect(document.querySelector('section[aria-label="Harness updates"]')).toBeNull();
  await act(async () => place.querySelector("button")!.click());
  expect(card()?.textContent).toContain("2.1.284 → 2.1.285");
  await act(async () => card()!.querySelector<HTMLButtonElement>('[aria-label="Dismiss harness updates"]')!.click());
  expect(place.textContent).toBe("");
  act(() => root.unmount());
  place.remove();
  vi.unstubAllGlobals();
});
