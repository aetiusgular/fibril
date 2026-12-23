// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn(async () => () => undefined));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke,
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ listen }),
}));
import { BrowserTab } from "./BrowserTab";
import { ShellContext, type ShellContextValue } from "./ShellContext";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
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

const calls = (name: string) => invoke.mock.calls.filter(([command]) => command === name).map(([, args]) => args);
const tab = (id: string, visible: boolean, key = "one") =>
  createElement(StrictMode, null, createElement(BrowserTab, { key, id, start: "http://localhost:4555/", visible, focused: false }));
const draw = (node: ReturnType<typeof tab>) => act(async () => root.render(node));

it("opens its page the first time it is looked at, also when it was drawn hidden first", async () => {
  await draw(tab("a", false));
  expect(calls("browser_tab_open")).toEqual([]);
  await draw(tab("a", true));
  expect(calls("browser_tab_open")).toEqual([{ id: "a", url: "http://localhost:4555/" }]);
});

it("opens a page whose tab moved to another pane before anyone looked at it", async () => {
  await draw(tab("b", false, "left"));
  await draw(tab("b", false, "right"));
  await draw(tab("b", true, "right"));
  expect(calls("browser_tab_open")).toHaveLength(1);
});

it("keeps an open page through a move, and closes it with its tab", async () => {
  await draw(tab("c", true, "left"));
  await draw(tab("c", true, "right"));
  await act(async () => vi.advanceTimersByTime(5_000));
  expect(calls("browser_tab_open")).toHaveLength(1);
  expect(calls("browser_tab_close")).toEqual([]);

  await act(async () => root.render(null));
  await act(async () => vi.advanceTimersByTime(5_000));
  expect(calls("browser_tab_close")).toEqual([{ id: "c" }]);
});

it("lays the page over its tab once the page is there, not only before", async () => {
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 400, height: 300, right: 410, bottom: 320, x: 10, y: 20 } as DOMRect);
  document.elementFromPoint = () => host.querySelector("[data-page-space]");
  let built = () => {};
  invoke.mockImplementation((command: string) => (command === "browser_tab_open" ? new Promise<void>((done) => { built = done; }) : Promise.resolve()));
  await draw(tab("d", true));
  await act(async () => vi.advanceTimersByTime(200));
  // Sent while the page is still being made, when there is nothing to place yet.
  const early = calls("browser_tab_place").length;
  await act(async () => built());
  await act(async () => vi.advanceTimersByTime(200));
  expect(calls("browser_tab_place").slice(early)).toEqual([{ id: "d", place: { x: 10, y: 20, width: 400, height: 300, viewport: window.innerWidth } }]);
  box.mockRestore();
});

it("leaves a picture of the page under a menu that opens over it", async () => {
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 400, height: 300, right: 410, bottom: 320, x: 10, y: 20 } as DOMRect);
  const menu = document.createElement("div");
  let covered = false;
  document.elementFromPoint = () => (covered ? menu : host.querySelector("[data-page-space]"));
  const urls = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:still");
  const freed = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
  const still = () => host.querySelector("[data-page-space] img");
  invoke.mockImplementation(async (command: string) => (command === "browser_tab_picture" ? new ArrayBuffer(4) : undefined));
  await draw(tab("e", true));
  await act(async () => vi.advanceTimersByTime(100));
  invoke.mockClear();

  covered = true;
  await act(async () => vi.advanceTimersByTimeAsync(100));
  // The picture first: once hidden, the page has nothing to show.
  expect(invoke.mock.calls.map(([command, args]) => [command, args.place])).toEqual([["browser_tab_picture", undefined], ["browser_tab_place", null]]);
  expect(still()?.getAttribute("src")).toBe("blob:still");

  covered = false;
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(calls("browser_tab_place").at(-1).place).not.toBeNull();
  expect(still()).toBeNull();
  expect(freed).toHaveBeenCalledWith("blob:still");
  for (const spy of [box, urls, freed]) spy.mockRestore();
});

it("hides the page for a menu even when no picture comes", async () => {
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 400, height: 300, right: 410, bottom: 320, x: 10, y: 20 } as DOMRect);
  let covered = false;
  document.elementFromPoint = () => (covered ? document.body : host.querySelector("[data-page-space]"));
  invoke.mockImplementation((command: string) => (command === "browser_tab_picture" ? new Promise(() => {}) : Promise.resolve()));
  await draw(tab("f", true));
  await act(async () => vi.advanceTimersByTime(100));
  covered = true;
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(calls("browser_tab_place").at(-1).place).toBeNull();
  expect(calls("browser_tab_picture")).toHaveLength(1);
  box.mockRestore();
});

it("keeps one listener while the rest of the app changes, so no word of the page is missed", async () => {
  const within = (chats: ShellContextValue["chats"]) =>
    createElement(ShellContext.Provider, { value: { chats } as ShellContextValue }, createElement(BrowserTab, { id: "g", start: "http://localhost:4555/", visible: true, focused: false }));
  listen.mockClear();
  await act(async () => root.render(within([])));
  await act(async () => root.render(within([])));
  await act(async () => root.render(within([])));
  expect(listen).toHaveBeenCalledTimes(1);
});

it("shows the page in a low pane too, where the divider reaches over its edge", async () => {
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 400, height: 83, right: 410, bottom: 103, x: 10, y: 20 } as DOMRect);
  const divider = document.createElement("div");
  document.elementFromPoint = (_x, y) => (y < 24 || y > 99 ? divider : host.querySelector("[data-page-space]"));
  await draw(tab("low", true));
  await act(async () => vi.advanceTimersByTime(200));
  expect(calls("browser_tab_place").at(-1)).toMatchObject({ id: "low", place: { height: 83 } });
  // Something that does lie over it hides it all the same.
  document.elementFromPoint = (_x, y) => (y > 60 ? divider : host.querySelector("[data-page-space]"));
  await act(async () => vi.advanceTimersByTime(600));
  expect(calls("browser_tab_place").at(-1)).toEqual({ id: "low", place: null });
  box.mockRestore();
});
