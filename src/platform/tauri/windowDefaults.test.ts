// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

const message = vi.hoisted(() => vi.fn(async () => undefined));
const openUrl = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@tauri-apps/plugin-dialog", () => ({ message }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
import { installWindowDefaults } from "./windowDefaults";

// Following a link would reach for the network.
(window as unknown as { happyDOM: { settings: { navigation: { disableMainFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableMainFrameNavigation = true;
installWindowDefaults();
afterEach(() => { document.body.replaceChildren(); openUrl.mockClear(); message.mockClear(); });

const click = (html: string, options: MouseEventInit = {}) => {
  document.body.innerHTML = html;
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, button: 0, ...options });
  document.querySelector("[data-at]")!.dispatchEvent(event);
  return event.defaultPrevented;
};

it("opens a link for a new window in the system's browser, also from inside it", () => {
  expect(click('<a href="https://example.com/a" target="_blank"><b data-at>x</b></a>')).toBe(true);
  expect(click('<a data-at href="https://example.com/b">x</a>', { ctrlKey: true })).toBe(true);
  expect(click('<a data-at href="mailto:a@b.co" target="_blank">x</a>')).toBe(true);
  expect(openUrl.mock.calls).toEqual([["https://example.com/a"], ["https://example.com/b"], ["mailto:a@b.co"]]);
});

it("leaves every other click alone", () => {
  expect(click('<a data-at href="https://example.com/a">x</a>')).toBe(false);
  expect(click('<a data-at href="javascript:void 0" target="_blank">x</a>')).toBe(false);
  expect(click('<a data-at href="https://example.com/a" target="_blank">x</a>', { metaKey: true })).toBe(false);
  expect(click('<a data-at href="https://example.com/a" target="_blank">x</a>', { button: 1 })).toBe(false);
  expect(click("<p data-at>x</p>")).toBe(false);
  expect(openUrl).not.toHaveBeenCalled();
});

it("shows an alert of the app's own, which the web view would drop", () => {
  window.alert("Could not update this session.");
  expect(message).toHaveBeenCalledWith("Could not update this session.");
});
