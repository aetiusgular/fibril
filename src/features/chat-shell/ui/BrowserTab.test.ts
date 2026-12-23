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
import { pageOf } from "../model/pageTabs";
import { saveShellSettings } from "../model/shellSettings";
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

const calls = (name: string) => invoke.mock.calls.filter(([command]) => command === name).map(([, args]) => args);
const tab = (id: string, visible: boolean, key = "one") =>
  createElement(StrictMode, null, createElement(BrowserTab, { key, id, start: "http://localhost:4555/", visible, focused: false }));
const draw = (node: ReturnType<typeof tab>) => act(async () => root.render(node));
/** What the page itself reports. */
const say = (id: string, word: Record<string, unknown>) => act(async () => { for (const hear of [...ears]) hear({ payload: { id, ...word } }); });
const answers = async (id: string, url = "http://localhost:4555/") => {
  const at = { url, back: false, forward: false };
  await say(id, { kind: "loading", value: url, at });
  await say(id, { kind: "loaded", value: url, at });
};
const fails = (id: string, url: string, cause: string, text = "") => say(id, { kind: "failed", value: url, why: { cause, text } });
const field = () => host.querySelector<HTMLInputElement>("[aria-label=Address]")!;
/** Types into the address field and presses Return. */
const visit = async (text: string) => {
  await act(async () => field().focus());
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
};
const button = (name: string) => [...host.querySelectorAll("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent) === name)!;
const press = (name: string) => act(async () => button(name).click());
/** Gives the tab a size and nothing lying over it, so its page can be placed. */
const roomy = () => {
  document.elementFromPoint = () => host.querySelector("[data-page-space]");
  return vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20, width: 400, height: 300, right: 410, bottom: 320, x: 10, y: 20 } as DOMRect);
};
const onShow = async (id: string) => {
  await act(async () => vi.advanceTimersByTimeAsync(300));
  return calls("browser_tab_place").filter((args) => args.id === id).at(-1)?.place != null;
};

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

it("lays the page over its tab once the site has answered, and no blank one before", async () => {
  const box = roomy();
  await draw(tab("d", true));
  expect(await onShow("d")).toBe(false);
  await say("d", { kind: "loading", value: "http://localhost:4555/" });
  await act(async () => vi.advanceTimersByTime(200));
  expect(calls("browser_tab_place").at(-1)).toEqual({ id: "d", place: { x: 10, y: 20, width: 400, height: 300, viewport: window.innerWidth } });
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
  await answers("e");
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
  await answers("f");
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
  await answers("low");
  await act(async () => vi.advanceTimersByTime(200));
  expect(calls("browser_tab_place").at(-1)).toMatchObject({ id: "low", place: { height: 83 } });
  // Something that does lie over it hides it all the same.
  document.elementFromPoint = (_x, y) => (y > 60 ? divider : host.querySelector("[data-page-space]"));
  await act(async () => vi.advanceTimersByTime(600));
  expect(calls("browser_tab_place").at(-1)).toEqual({ id: "low", place: null });
  box.mockRestore();
});

it("opens addresses, and looks up anything else with the search engine from Settings", async () => {
  await draw(tab("s", true));
  const last = () => calls("browser_tab_open").at(-1).url;
  await visit("google.com");
  expect(last()).toBe("https://google.com/");
  await visit("192.168.1.5:3000");
  expect(last()).toBe("http://192.168.1.5:3000/");
  await visit("weather oslo");
  expect(last()).toBe("https://www.google.com/search?q=weather%20oslo");
  await act(async () => saveShellSettings({ search: "duckduckgo" }));
  await visit("weather oslo");
  expect(last()).toBe("https://duckduckgo.com/?q=weather%20oslo");
  expect(field().placeholder).toContain("DuckDuckGo");
});

it("says why a site did not open, takes the old page away, and goes back to it", async () => {
  const box = roomy();
  await draw(tab("t", true));
  await answers("t");
  expect(await onShow("t")).toBe(true);

  await visit("googe.com");
  await fails("t", "https://googe.com/", "unknown", "A server with the specified hostname could not be found.");
  expect(host.querySelector("[role=alert]")?.textContent).toContain("googe.com was not found.");
  expect(field().value).toBe("https://googe.com/");
  expect(host.textContent).not.toContain("Loading");
  expect(await onShow("t")).toBe(false);

  await press("Try again");
  expect(calls("browser_tab_open").at(-1)).toEqual({ id: "t", url: "https://googe.com/" });
  expect(host.querySelector("[role=alert]")).toBeNull();
  await fails("t", "https://googe.com/", "unknown");
  await press("Search Google for \u201cgooge.com\u201d");
  expect(calls("browser_tab_open").at(-1).url).toBe("https://www.google.com/search?q=googe.com");
  await fails("t", "https://www.google.com/search?q=googe.com", "offline");

  // The page from before is still there: Back shows it, without telling it to go back itself.
  await press("Back");
  expect(field().value).toBe("http://localhost:4555/");
  expect(await onShow("t")).toBe(true);
  expect(calls("browser_tab_go")).toEqual([]);
  box.mockRestore();
});

it("tries http where a typed site has no https, once, and never for an address written out", async () => {
  await draw(tab("u", true));
  await answers("u");
  const opened = () => calls("browser_tab_open").map(({ url }) => url).slice(1);
  await visit("old.example.com");
  await fails("u", "https://old.example.com/", "refused");
  expect(opened()).toEqual(["https://old.example.com/", "http://old.example.com/"]);
  expect(host.querySelector("[role=alert]")).toBeNull();
  await fails("u", "http://old.example.com/", "refused");
  expect(opened()).toHaveLength(2);
  expect(host.querySelector("[role=alert]")?.textContent).toContain("refused");

  await visit("https://old.example.com");
  await fails("u", "https://old.example.com/", "refused");
  expect(opened()).toHaveLength(3);
  // A bad certificate is said, not walked around.
  await visit("expired.badssl.com");
  await fails("u", "https://expired.badssl.com/", "unsafe");
  expect(opened()).toHaveLength(4);
  expect(button("Open in your browser")).toBeTruthy();
  // A link that fails later has nothing to do with the address typed before.
  await visit("example.com");
  await answers("u", "https://example.com/");
  await fails("u", "https://gone.example.com/", "refused");
  expect(opened()).toHaveLength(5);
});

it("says after a while that a site has not answered, and stops waiting when told", async () => {
  const box = roomy();
  await draw(tab("v", true));
  await answers("v");
  await visit("googe.com");
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  // For a moment the old page stays, as in any browser.
  expect(await onShow("v")).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(host.querySelector("[role=status] p")?.textContent).toContain("Waiting for googe.com");
  expect(await onShow("v")).toBe(false);
  await press("Stop waiting");
  expect(calls("browser_tab_go").at(-1)).toEqual({ id: "v", action: "stop" });
  expect(field().value).toBe("http://localhost:4555/");
  expect(await onShow("v")).toBe(true);
  // An answer that comes late is shown like any other.
  await visit("googe.com");
  await act(async () => vi.advanceTimersByTimeAsync(9_000));
  await answers("v", "https://googe.com/");
  expect(await onShow("v")).toBe(true);
  box.mockRestore();
});

it("puts a page's question in the tab, and hands the answer back", async () => {
  const box = roomy();
  await draw(tab("z", true));
  await answers("z");
  const ask = (kind: string, value: string, preset = "") => say("z", { kind: "dialog", value, ask: { kind, host: "example.com", preset } });
  const answer = () => calls("browser_tab_answer").at(-1);

  await ask("confirm", "Delete the repository?");
  expect(host.querySelector("[role=alertdialog]")?.textContent).toContain("example.com says");
  expect(host.querySelector("[role=alertdialog]")?.textContent).toContain("Delete the repository?");
  expect(await onShow("z")).toBe(false);
  await press("Cancel");
  expect(answer()).toEqual({ id: "z", yes: false, text: "" });
  expect(await onShow("z")).toBe(true);

  await ask("alert", "Saved.");
  expect(button("Cancel")).toBeUndefined();
  await press("OK");
  expect(answer()).toEqual({ id: "z", yes: true, text: "" });

  await ask("prompt", "Name?", "Ada");
  const input = host.querySelector<HTMLInputElement>("[role=alertdialog] input")!;
  expect(input.value).toBe("Ada");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(answer()).toEqual({ id: "z", yes: false, text: "" });
  await ask("prompt", "Name?", "Ada");
  await press("OK");
  expect(answer()).toEqual({ id: "z", yes: true, text: "Ada" });
  expect(host.querySelector("[role=alertdialog]")).toBeNull();
  box.mockRestore();
});

it("points a download to the system's browser, in the tab where there is no page to stay on", async () => {
  await draw(tab("w", true));
  await say("w", { kind: "download", value: "http://localhost:4555/a.zip" });
  await say("w", { kind: "stopped", value: "" });
  expect(host.querySelector("[role=alert]")?.textContent).toContain("This address is a download.");
  expect(pageOf("w").loading).toBe(false);
});

it("says in the tab what the app itself refuses to open", async () => {
  await draw(tab("x", true));
  invoke.mockImplementation((command: string) => (command === "browser_tab_open" ? Promise.reject("Only web addresses open here.") : Promise.resolve()));
  await visit("file:///etc/hosts");
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Only web addresses open here.");
});

it("gives the keyboard back once an address is on its way", async () => {
  await draw(tab("y", true));
  await answers("y");
  await visit("google.com");
  expect(document.activeElement).not.toBe(field());
  await answers("y", "https://www.google.com/");
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(document.activeElement).not.toBe(field());
});

it("hands a file a page wants to save to the person's own browser", async () => {
  await draw(tab("files", true));
  await answers("files");
  await say("files", { kind: "download", value: "https://example.com/report.zip" });
  expect(host.querySelector("[role=status]")?.textContent).toBe("Your own browser can save this file.");
  await press("Open it there");
  expect(openUrl).toHaveBeenCalledWith("https://example.com/report.zip");
  expect(host.querySelector("[role=status]")).toBeNull();

  // The address of a file the page made itself means nothing elsewhere.
  await say("files", { kind: "download", value: "blob:https://example.com/5e1c" });
  expect(host.querySelector("[role=status]")?.textContent).toContain("made the file itself");
  expect(button("Open it there")).toBeUndefined();
});

/** The items of the menu behind the three dots, wherever it is drawn. */
const more = async () => {
  await press("More");
  return [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
};

it("signs out of every page, and says so only when it is done", async () => {
  await draw(tab("out", true));
  // Nothing has been opened yet that could be signed out of.
  let item = (await more()).find((each) => each.textContent === "Sign out of every page here")!;
  expect(item.hasAttribute("disabled") || item.getAttribute("aria-disabled") === "true").toBe(true);
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

  await answers("out");
  invoke.mockImplementation(async (name: string, args: { action?: string }) => {
    if (name === "browser_tab_go" && args.action === "forget") throw "Signing out of every page needs macOS 14 or later.";
  });
  item = (await more()).find((each) => each.textContent === "Sign out of every page here")!;
  await act(async () => item.click());
  expect(host.querySelector("[role=status]")?.textContent).toBe("Signing out of every page needs macOS 14 or later.");

  invoke.mockResolvedValue(undefined);
  item = (await more()).find((each) => each.textContent === "Sign out of every page here")!;
  await act(async () => item.click());
  expect(host.querySelector("[role=status]")?.textContent).toBe("Cookies and sign-ins are gone. Reload to see it.");
});
