// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppearanceSettings, CapabilitySettings, NotificationSettings } from "./SettingsPages";
import { GeneralSettings } from "./GeneralSettings";
import { OWN_SETTINGS, SettingsWindow } from "./SettingsWindow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), convertFileSrc: (path: string) => path }));
const own = { general: createElement(GeneralSettings), appearance: createElement(AppearanceSettings), chat: createElement(CapabilitySettings), inbox: createElement(NotificationSettings) };
let root: Root;
let section: string;
const onSelect = vi.fn();
const show = () => act(async () => root.render(createElement(SettingsWindow, { section: section as never, own, onSelect, onClose: () => {}, children: "The full page" })));
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  onSelect.mockClear();
  section = "general";
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await show();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
const find = async (words: string) => {
  const input = document.querySelector<HTMLInputElement>('[aria-label="Search settings"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, words); input.dispatchEvent(new Event("input", { bubbles: true })); });
  return [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Settings pages"] button')];
};

it("finds a setting by its name or by another word for it, and says which page it is on", async () => {
  expect((await find("transparent"))[0].textContent).toBe("OpacityAppearance");
  expect((await find("colorblind"))[0].textContent).toBe("Diff colorsAppearance");
  expect((await find("archive"))[0].textContent).toContain("Archive");
  expect(await find("zzzz")).toHaveLength(0);
});

it("goes to the row on the window's own page", async () => {
  await act(async () => (await find("quiet hours"))[0].click());
  expect(onSelect).toHaveBeenCalledWith("inbox", undefined);
  section = "inbox";
  await show();
  expect(document.querySelector('[data-setting="Quiet hours"]')?.hasAttribute("data-found")).toBe(true);
});

it("opens the full page where only that one has the setting", async () => {
  await act(async () => (await find("diff colors"))[0].click());
  expect(onSelect).toHaveBeenCalledWith("appearance", "diff-colors");
  section = "appearance";
  await show();
  expect(document.querySelector("[data-settings-body]")?.textContent).toContain("The full page");
});

it("lists only rows its own pages have", async () => {
  for (const [id, title] of OWN_SETTINGS) {
    section = id;
    await show();
    expect([...document.querySelectorAll("[data-setting]")].map((row) => row.getAttribute("data-setting")), title).toContain(title);
  }
});
