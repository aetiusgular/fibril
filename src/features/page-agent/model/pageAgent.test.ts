// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HarnessEvent } from "../../../integrations/harness/core/types";
import { drivePage, pageOf, setPage } from "../../chat-shell/model/pageTabs";
import { rememberSiteRule } from "../../browser-tools/model/siteRules";

const native = vi.hoisted(() => ({ calls: [] as { command: string; args: Record<string, unknown> }[], picture: true }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: Record<string, unknown>) => {
    native.calls.push({ command, args });
    if (command === "browser_tab_picture") {
      if (!native.picture) throw new Error("The page gave no image.");
      return new ArrayBuffer(4);
    }
    return undefined;
  }),
}));
/** The page as it answers: what it says to each request. */
const page = vi.hoisted(() => ({
  asks: [] as Record<string, unknown>[],
  lines: [] as string[], mark: "one", url: "http://localhost:5173/", title: "Kit", taken: false,
  on: {} as Record<string, (ask: Record<string, unknown>) => Record<string, unknown> | Promise<Record<string, unknown>>>,
}));
vi.mock("./pageCalls", () => ({
  callPage: vi.fn(async (_id: string, ask: { do: string }) => {
    page.asks.push(ask);
    const more = await (page.on[ask.do]?.(ask) ?? (ask.do === "read" ? { lines: page.lines } : ask.do === "quiet" ? { quiet: 900, ready: true } : ask.do === "has" ? { has: false } : {}));
    return { mark: page.mark, url: page.url, title: page.title, taken: page.taken, ...more };
  }),
}));
vi.mock("./picture", () => ({ smallPicture: async () => ({ data: "AAAA", mimeType: "image/jpeg" }) }));
const { answerPageQuestion, bindPages, handlePageCall, leavePage, openedElsewhere, pageHandBack, releaseChat, takePage } = await import("./pageAgent");

type Chat = { cwd: string; who: string; runtimeMode: "supervised" | "full-access"; planning: boolean };
let chat: Chat;
let told: HarnessEvent[];
let opened: string[];
/** The browser tabs that were opened, by ID. */
let tabs: string[];
let gone: Set<string>;
const went: string[] = [];
/** A tab that opens each address at once, as the real one does after a while. */
function tabFor(id: string) {
  drivePage(id, {
    isOpen: () => !!pageOf(id).shown,
    go: (url) => {
      went.push(url);
      setPage(id, { url, loading: true, asked: true, problem: null });
      page.url = url;
      page.mark = `m${went.length}`;
      queueMicrotask(() => setPage(id, { url, shown: url, loading: false, asked: false, title: page.title }));
    },
  });
}
beforeEach(() => {
  localStorage.clear();
  native.calls = [];
  native.picture = true;
  Object.assign(page, { asks: [], lines: ['- heading "Kit" [level=1]', '- button "Save" [ref=e1]'], mark: "one", url: "", title: "Kit", taken: false, on: {} });
  chat = { cwd: "/code/kit", who: "Claude Code", runtimeMode: "supervised", planning: false };
  told = [];
  opened = [];
  tabs = [];
  gone = new Set();
  went.length = 0;
  bindPages({
    chat: (id) => (id === "chat" ? chat : undefined),
    openTab: (_chat, url) => { const id = `tab-${Math.random()}`; tabs.push(id); opened.push(url); tabFor(id); return id; },
    hasTab: (id) => !gone.has(id),
    tell: (_chat, event) => void told.push(event),
    color: () => ({ on: "#36c", ink: "#fff" }),
  });
});
afterEach(() => { releaseChat("chat"); for (const id of [...tabs, "dead"]) leavePage(id); vi.useRealTimers(); });

const call = async (action: string, input: Record<string, unknown> = {}) => {
  const { content, isError } = await handlePageCall("chat", action, input);
  return { text: content.map((part) => (part.type === "text" ? part.text : `[${part.mimeType}]`)).join("\n"), isError: !!isError };
};
const question = () => told.filter((event) => event.type === "approval.requested").at(-1) as Extract<HarnessEvent, { type: "approval.requested" }>;
const soon = () => new Promise((done) => setTimeout(done, 30));

it("opens a local server at once and gives the page as text", async () => {
  const { text } = await call("browser_navigate", { url: "localhost:5173" });
  expect(opened).toEqual(["http://localhost:5173/"]);
  expect(text).toContain("Page: http://localhost:5173/");
  expect(text).toContain("Title: Kit");
  expect(text).toContain('- button "Save" [ref=e1]');
  expect(told).toEqual([]);
  // The next address goes into the same tab.
  await call("browser_navigate", { url: "http://localhost:5173/two" });
  expect(opened).toHaveLength(1);
  expect(went.at(-1)).toBe("http://localhost:5173/two");
});

it("asks before another site opens, and once is for this turn", async () => {
  const going = call("browser_navigate", { url: "https://example.com/docs" });
  await soon();
  expect(opened).toEqual([]);
  expect(question()).toMatchObject({ site: { server: "Claude Code", host: "example.com", chatKey: "chat", projectKey: "/code/kit" } });
  expect(question().requestId).toBeLessThan(0);
  expect(answerPageQuestion("chat", question().requestId, "allow")).toBe(true);
  expect((await going).text).toContain("Page: https://example.com/docs");
  expect(told.at(-1)).toEqual({ type: "approval.resolved", requestId: question().requestId, decision: "allow" });
  await call("browser_navigate", { url: "https://example.com/more" });
  expect(told.filter((event) => event.type === "approval.requested")).toHaveLength(1);
  releaseChat("chat");
  const again = call("browser_navigate", { url: "https://example.com/docs" });
  await soon();
  expect(told.filter((event) => event.type === "approval.requested")).toHaveLength(2);
  answerPageQuestion("chat", question().requestId, "deny");
  expect(await again).toMatchObject({ isError: true, text: expect.stringContaining("said no to example.com") });
});

it("says that a link led nowhere, and brings the page back for the next step", async () => {
  await call("browser_navigate", { url: "localhost:5173" });
  const [tab] = tabs;
  page.on.click = () => {
    setPage(tab, { url: "http://localhost:59999/", loading: false, asked: false, problem: { url: "http://localhost:59999/", cause: "refused", text: "" } });
    return { said: 'Clicked link "a dead link".' };
  };
  const { text } = await call("browser_click", { target: "e1" });
  expect(text).toContain("Nothing answers at localhost:59999.");
  expect(text).toContain("The page before it is still here");
  expect((await call("browser_snapshot")).text).toContain("Nothing answers at localhost:59999.");
  page.on.click = () => ({ said: "Clicked." });
  expect((await call("browser_click", { target: "e1" })).text).not.toContain("Nothing answers");
  expect(pageOf(tab)).toMatchObject({ problem: null, url: "http://localhost:5173/" });
});

it("tells of a page that stands still once, and in the tab that it asks", async () => {
  await call("browser_navigate", { url: "localhost:5173" });
  page.on.click = () => { throw new Error("The page did not answer."); };
  expect((await call("browser_click", { target: "e1" })).text).toBe("The page did not answer.");
  page.on.click = () => { setPage(tabs[0], { dialog: { kind: "confirm", host: "localhost", text: "Sure?", preset: "" } }); return new Promise(() => undefined); };
  expect((await call("browser_click", { target: "e1" })).text).toContain('"Sure?"');
  expect(pageOf(tabs[0]).agent?.last).toBe("The page asks something");
});

it("keeps to a site's rule, and never asks in a chat that may do all", async () => {
  rememberSiteRule("project", "/code/kit", "docs.rs", "always");
  rememberSiteRule("chat", "chat", "bad.example", "never");
  expect((await call("browser_navigate", { url: "https://docs.rs/serde" })).text).toContain("docs.rs/serde");
  expect((await call("browser_navigate", { url: "https://bad.example/" })).text).toContain("does not want bad.example");
  chat.runtimeMode = "full-access";
  expect((await call("browser_navigate", { url: "https://example.com/" })).text).toContain("example.com");
  expect((await call("browser_navigate", { url: "https://bad.example/" })).isError).toBe(true);
  expect(told).toEqual([]);
});

it("answers while the person has not, and the same question goes on", async () => {
  vi.useFakeTimers();
  const first = call("browser_navigate", { url: "https://example.com/" });
  await vi.advanceTimersByTimeAsync(46_000);
  expect((await first).text).toMatch(/asked in the chat whether example\.com may be opened.*Call browser_navigate again/s);
  const second = call("browser_navigate", { url: "https://example.com/" });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(told.filter((event) => event.type === "approval.requested")).toHaveLength(1);
  answerPageQuestion("chat", question().requestId, "allow");
  await vi.advanceTimersByTimeAsync(5_000);
  expect((await second).text).toContain("Page: https://example.com/");
});

it("takes the question back when the turn ends", async () => {
  const going = call("browser_navigate", { url: "https://example.com/" });
  await soon();
  releaseChat("chat");
  expect((await going).isError).toBe(true);
  expect(told.at(-1)).toMatchObject({ type: "approval.resolved", decision: "cancelled" });
  expect(answerPageQuestion("chat", question().requestId, "allow")).toBe(false);
  expect(answerPageQuestion("chat", 7, "allow")).toBe(false);
});

it("does not read a page that a link led to before its site is allowed", async () => {
  await call("browser_navigate", { url: "http://localhost:5173" });
  page.on.click = () => { page.url = "https://elsewhere.example/in"; page.mark = "two"; page.lines = ["- text: secret"]; return { said: 'Clicked link "Out".' }; };
  const going = call("browser_click", { target: "e1" });
  await vi.waitFor(() => expect(question()).toMatchObject({ site: { host: "elsewhere.example" } }), 3_000);
  answerPageQuestion("chat", question().requestId, "deny");
  const { text } = await going;
  expect(text).toContain('Clicked link "Out".');
  expect(text).toContain("said no to elsewhere.example");
  expect(text).not.toContain("secret");
});

it("only takes web addresses, and says what to do with a file", async () => {
  expect((await call("browser_navigate", { url: "file:///tmp/a.html" })).text).toContain("http.server");
  expect((await call("browser_navigate", { url: "javascript:alert(1)" })).isError).toBe(true);
  expect((await call("browser_navigate", {})).isError).toBe(true);
  expect(opened).toEqual([]);
});

it("says why a page did not open", async () => {
  bindPages({ chat: () => chat, hasTab: () => true, tell: () => undefined, color: () => ({ on: "#36c", ink: "#fff" }), openTab: (_chat, url) => {
    drivePage("dead", { isOpen: () => false, go: () => setPage("dead", { url, loading: false, asked: false, problem: { url, cause: "refused", text: "" } }) });
    return "dead";
  } });
  const { text, isError } = await call("browser_navigate", { url: "http://localhost:9" });
  expect(isError).toBe(true);
  expect(text).toContain("Nothing answers at localhost:9. If it is your own server, start it and try again.");
});

it("needs a page and a reading before it can act", async () => {
  expect((await call("browser_click", { target: "e1" })).text).toContain("browser_navigate");
  expect((await call("browser_snapshot")).text).toContain("browser_navigate");
  expect((await call("browser_dance")).isError).toBe(true);
});

it("gives only what changed after a step", async () => {
  page.lines = Array.from({ length: 40 }, (_, index) => `- text: line ${index}`);
  await call("browser_navigate", { url: "http://localhost:5173" });
  page.on.click = () => { page.lines = [...page.lines.slice(0, 39), "- status: Saved"]; return { said: 'Clicked button "Save".' }; };
  const { text } = await call("browser_click", { target: "e1", element: "Save" });
  expect(text).toContain('Clicked button "Save".');
  expect(text).toContain("+ - status: Saved");
  expect(text).toContain("- - text: line 39");
  expect(text).not.toContain("line 20");
  // It acts on the page it read, and says which.
  expect(page.asks.find((ask) => ask.do === "click")).toMatchObject({ target: "e1", mark: page.mark });
  page.on.click = () => ({ said: "Clicked." });
  expect((await call("browser_click", { target: "e1" })).text).toContain("Nothing on the page changed");
  expect(pageOf(tabs[0]).agent).toMatchObject({ chat: "chat", who: "Claude Code", phase: "working" });
  releaseChat("chat");
  expect(pageOf(tabs[0]).agent).toBeNull();
});

it("gives a long page in parts", async () => {
  page.lines = Array.from({ length: 900 }, (_, index) => `- text: this is line number ${index} of the page`);
  const first = (await call("browser_navigate", { url: "http://localhost:5173" })).text;
  expect(first.length).toBeLessThan(13_000);
  const next = Number(/offset (\d+)/.exec(first)![1]);
  const second = (await call("browser_snapshot", { offset: next })).text;
  const last = /line number (\d+) of the page(?!.*line number)/s.exec(first)![1];
  expect(second).toContain(`line number ${Number(last) + 1} of the page`);
  expect(second).not.toContain(`line number ${last} of the page`);
});

it("waits while the person has the page, and reads it anew afterwards", async () => {
  await call("browser_navigate", { url: "http://localhost:5173" });
  takePage("chat");
  let done = false;
  const going = call("browser_click", { target: "e1" }).then((told) => { done = true; return told; });
  await soon();
  expect(done).toBe(false);
  page.lines = ["- text: You were here"];
  pageHandBack("chat");
  const { text } = await going;
  // What it wanted to click was chosen before the person changed the page.
  expect(page.asks.some((ask) => ask.do === "click")).toBe(false);
  expect(text).toMatch(/The person had the page.*not done/s);
  expect(text).toContain("You were here");
});

it("notices the person's own click in the page", async () => {
  await call("browser_navigate", { url: "http://localhost:5173" });
  page.on.click = () => { page.taken = true; return {}; };
  const going = call("browser_click", { target: "e1" });
  await soon();
  page.taken = false;
  pageHandBack("chat");
  expect((await going).text).toContain("The person had the page");
});

it("only reads in a plan turn", async () => {
  chat.planning = true;
  expect((await call("browser_navigate", { url: "http://localhost:5173" })).isError).toBe(false);
  for (const [action, input] of [["browser_click", { target: "e1" }], ["browser_type", { target: "e1", text: "x" }], ["browser_press_key", { key: "Enter" }], ["browser_select_option", { target: "e1", values: ["a"] }]] as const)
    expect((await call(action, input)).text).toContain("plan");
  expect(page.asks.some((ask) => ["click", "type", "key", "select"].includes(String(ask.do)))).toBe(false);
});

it("takes a picture without its own pointer in it", async () => {
  await call("browser_navigate", { url: "http://localhost:5173" });
  page.asks = [];
  expect((await call("browser_take_screenshot")).text).toContain("[image/jpeg]");
  const hands = page.asks.filter((ask) => ask.do === "hand");
  expect(hands[0]).not.toHaveProperty("name");
  expect(hands.at(-1)).toMatchObject({ name: "Claude Code" });
  native.picture = false;
  const { text, isError } = await call("browser_take_screenshot");
  expect(isError).toBe(true);
  expect(text).toContain("browser_snapshot");
});

it("waits for words, and gives up in time", async () => {
  await call("browser_navigate", { url: "http://localhost:5173" });
  let asked = 0;
  page.on.has = () => ({ has: ++asked >= 3 });
  expect((await call("browser_wait_for", { text: "Done" })).text).toContain('"Done" is there');
  page.on.has = () => ({ has: false });
  expect((await call("browser_wait_for", { text: "Never", time: 0.3 })).text).toContain('"Never" did not come');
  expect((await call("browser_wait_for", { textGone: "Loading" })).text).toContain('"Loading" is gone');
  expect((await call("browser_wait_for", {})).isError).toBe(true);
});

it("opens in its own tab what a link wants in a new one", async () => {
  await call("browser_navigate", { url: "http://localhost:5173" });
  page.on.click = () => { expect(openedElsewhere(tabs[0], "http://localhost:5173/new")).toBe(true); return { said: "Clicked." }; };
  const { text } = await call("browser_click", { target: "e1" });
  expect(went.at(-1)).toBe("http://localhost:5173/new");
  expect(text).toContain("wanted a tab of its own");
  // A click of the person's is not the agent's.
  releaseChat("chat");
  expect(openedElsewhere(tabs[0], "http://localhost:5173/three")).toBe(false);
});

it("starts over when its tab was closed", async () => {
  await call("browser_navigate", { url: "http://localhost:5173" });
  gone.add(tabs[0]);
  leavePage(tabs[0]);
  expect((await call("browser_snapshot")).text).toContain("closed");
  await call("browser_navigate", { url: "http://localhost:5173" });
  expect(opened).toHaveLength(2);
});
