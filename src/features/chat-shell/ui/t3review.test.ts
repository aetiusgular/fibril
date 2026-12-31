// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
type Hear = (event: { payload: unknown }) => void;
const ears = vi.hoisted(() => new Set<Hear>());
const listen = vi.hoisted(() => vi.fn(async (_name: string, hear: Hear) => { ears.add(hear); return () => void ears.delete(hear); }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke,
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ listen }),
}));
const openUrl = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
const agents = vi.hoisted(() => ({ takePage: vi.fn(), pageHandBack: vi.fn(), openedElsewhere: vi.fn(() => false), offeredFile: vi.fn(), leavePage: vi.fn() }));
vi.mock("../../page-agent/model/pageAgent", () => agents);
import { BrowserTab } from "./BrowserTab";
import { ShellContext, type ShellContextValue } from "./ShellContext";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  localStorage.clear();
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  host.remove();
  vi.unstubAllGlobals();
});

const tab = (id: string, visible: boolean, key = "one") =>
  createElement(StrictMode, null, createElement(BrowserTab, { key, id, start: "http://localhost:4555/", visible, focused: false }));
/** What the page itself reports. */
const say = (id: string, word: Record<string, unknown>) => act(async () => { for (const hear of [...ears]) hear({ payload: { id, ...word } }); });
const answers = async (id: string, url = "http://localhost:4555/") => {
  const at = { url, back: false, forward: false };
  await say(id, { kind: "loading", value: url, at });
  await say(id, { kind: "loaded", value: url, at });
};
const button = (name: string) => [...host.querySelectorAll("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent) === name)!;
const press = (name: string) => act(async () => button(name).click());

const picked = { what: 'button "Buy"', path: "button.buy", code: "<button>Buy</button>", look: "80 by 24" };
const PAGE = "http://localhost:4555/";
const point = async (id: string, handToChat: ShellContextValue["handToChat"], found: unknown) => {
  invoke.mockImplementation(async (command: string, args: { script: string }) => (command === "browser_tab_ask" ? JSON.stringify({ mark: "m", url: PAGE, title: "", taken: false, ...(args.script.includes('"picked"') ? { picked: found } : {}) }) : undefined));
  await act(async () => root.render(createElement(ShellContext.Provider, { value: { handToChat } as unknown as ShellContextValue }, tab(id, true))));
  await answers(id);
  await press("Point");
  await act(async () => vi.advanceTimersByTimeAsync(400));
};

it("names the page the element was on, also when the page went on meanwhile", async () => {
  const handToChat = vi.fn();
  await point("moved", handToChat, picked);
  await answers("moved", "http://localhost:4555/other");
  await act(async () => { host.querySelector<HTMLInputElement>("[aria-label='What should change']")!.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(handToChat.mock.calls[0][0].text).toContain("on `http://localhost:4555/`");
});

it("stays up when a page answers with something else than words", async () => {
  await point("odd", vi.fn(), { what: { a: 1 }, path: 3 }).catch(() => undefined);
  expect(host.querySelector("[aria-label=Address]")).not.toBeNull();
});

it("gives no sum when no model has a known price", async () => {
  const { UsageSettings } = await import("./SettingsPages");
  const turn = { cwd: "/a", harness: "claude", model: "claude:nobody-knows", at: Date.now(), tokens: 1_000, input: 1_000, output: 0, cacheRead: 0, cacheWrite: 0 };
  invoke.mockImplementation(async (command: string) => (command === "usage_turns" ? [turn] : command === "model_prices" ? '{"other":{"input_cost_per_token":1e-6,"output_cost_per_token":1e-6}}' : undefined));
  await act(async () => root.render(createElement(UsageSettings, { providers: [], projectOf: () => undefined })));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(invoke.mock.calls.some(([command]) => command === "model_prices")).toBe(false);
  await press("Estimate the cost at API prices");
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(host.textContent).toContain("no price");
  expect(host.textContent).not.toContain("$0.00");
});
