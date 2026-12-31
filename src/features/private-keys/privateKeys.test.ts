// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { KeyCards } from "./KeyCards";
import { PastedKeys } from "./PastedKeys";
import { KeyGuard } from "./KeyGuard";
import { answered, askForKey, keyRequests } from "./keyRequests";
import { WaitingBubbles } from "../sessions/ui/WaitingBubbles";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  invoke.mockReset().mockResolvedValue("/keys/abc");
  localStorage.clear();
  for (const { id } of keyRequests()) answered(id);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const press = (words: string) => act(async () => [...host.querySelectorAll("button")].find((one) => one.textContent === words)!.click());
const fill = (text: string) => act(async () => {
  const field = host.querySelector("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

it("answers the agent at once, and refuses what is no name", () => {
  expect(askForKey("a", { name: "STRIPE_KEY", reason: "To test" }).isError).toBeUndefined();
  askForKey("a", { name: "STRIPE_KEY", reason: "Again" });
  expect(keyRequests()).toHaveLength(1);
  for (const input of [{}, { name: "a b", reason: "x" }, { name: "OK" }, { name: "$(ls)", reason: "x" }]) expect(askForKey("a", input).isError).toBe(true);
  for (let at = 0; at < 6; at += 1) askForKey("a", { name: `K${at}`, reason: "x" });
  expect(keyRequests()).toHaveLength(5);
});

it("saves what is typed to a file, and tells the chat only the path", async () => {
  askForKey("a", { name: "STRIPE_KEY", reason: "To test" });
  askForKey("b", { name: "OTHER", reason: "Not here" });
  const onAnswer = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  await act(async () => root.render(createElement(KeyCards, { chat: "a", onAnswer })));
  expect(host.textContent).not.toContain("OTHER");
  expect(host.querySelector("input")!.type).toBe("password");
  await fill("sk-secret");
  await press("Save");
  expect(invoke).toHaveBeenCalledWith("private_key_save", { value: "sk-secret" });
  // The chat was busy: the card stays, and the key is not written twice.
  expect(host.textContent).toContain("could not take it");
  await press("Save");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(onAnswer).toHaveBeenLastCalledWith("STRIPE_KEY (saved in `/keys/abc`; read it inside commands and never print it)");
  expect(JSON.stringify([onAnswer.mock.calls, keyRequests()])).not.toContain("sk-secret");
  expect(host.querySelector("form")).toBeNull();
});

it("tells the agent when it gets none", async () => {
  askForKey("a", { name: "STRIPE_KEY", reason: "To test" });
  const onAnswer = vi.fn();
  await act(async () => root.render(createElement(KeyCards, { chat: "a", onAnswer })));
  await press("Not now");
  expect(onAnswer).toHaveBeenCalledWith(expect.stringContaining("not giving you STRIPE_KEY"));
  expect(invoke).not.toHaveBeenCalled();
  expect(keyRequests()).toEqual([]);
});

it("still shows the card after a restart, and in another window until it is answered", async () => {
  expect(askForKey("a", { name: "STRIPE_KEY", reason: "To test" }).content[0].text).toContain("stays when the app restarts");
  vi.resetModules();
  const next = await import("./keyRequests");
  expect(next.keyRequests()).toEqual(keyRequests());
  next.askForKey("a", { name: "STRIPE_KEY", reason: "Again" });
  expect(next.keyRequests()).toHaveLength(1);
  next.answered(next.keyRequests()[0].id);
  expect(keyRequests()).toEqual([]);
  for (const broken of ["{", "null", '[null,{"id":"x"},{"id":"x","chat":"a","name":"$(ls)","reason":"y"}]']) {
    localStorage.setItem("fibril.keyRequests", broken);
    expect(keyRequests()).toEqual([]);
  }
});

it("keeps cards in the window when storage takes nothing", () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
  askForKey("a", { name: "STRIPE_KEY", reason: "To test" });
  expect(keyRequests()).toHaveLength(1);
  answered(keyRequests()[0].id);
  expect(keyRequests()).toEqual([]);
});

const KEY = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;
/** A browser writes past React's own setter here, so that React sees the change. happy-dom does not. */
const likeABrowser = (field: HTMLTextAreaElement) => {
  field.setRangeText = (text: string, start = field.selectionStart, end = field.selectionEnd) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, field.value.slice(0, start) + text + field.value.slice(end));
    field.setSelectionRange(start + text.length, start + text.length);
  };
  return field;
};
const paste = async (text: string) => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { getData: () => text } });
  await act(async () => { likeABrowser(host.querySelector("textarea")!).dispatchEvent(event); });
  return event.defaultPrevented;
};
const waiting = (canSave: boolean, onEdit = vi.fn()) =>
  act(async () => root.render(createElement(KeyGuard, { canSave, children: createElement(WaitingBubbles, { messages: [{ id: "m", text: "Deploy", attachments: [] }], onDelete: vi.fn(), onEdit, onEditingChange: vi.fn(), onSendNow: vi.fn(), onResume: vi.fn(), onLeave: vi.fn() }) })));
const edit = () => act(async () => host.querySelector<HTMLElement>("[aria-label='Edit waiting message']")!.click());

it("holds back a key pasted into a message that waits", async () => {
  const onEdit = vi.fn();
  await waiting(true, onEdit);
  await edit();
  expect(await paste("just words")).toBe(false);
  expect(await paste(`with this\n${KEY}`)).toBe(true);
  expect(await paste(KEY)).toBe(true);
  expect(host.querySelector("textarea")!.value).not.toContain(KEY);
  expect(host.querySelectorAll("[data-pasted-keys]")).toHaveLength(1);
  await press("Save privately");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(host.querySelector("[data-pasted-keys]")).toBeNull();
  await press("Save");
  expect(onEdit.mock.calls[0][1]).toContain("GITHUB_TOKEN (saved in `/keys/abc`");
  expect(onEdit.mock.calls[0][1]).not.toContain(KEY);
});

it("writes no file for another machine, and lets the keys go with the field", async () => {
  await waiting(false);
  await edit();
  await paste(KEY);
  expect([...host.querySelectorAll("[data-pasted-keys] button")].map((one) => one.textContent)).toEqual(["Paste as is", "Drop"]);
  await press("Cancel");
  await waiting(false);
  expect(host.querySelector("[data-pasted-keys]")).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
  await edit();
  await act(async () => { host.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "V", metaKey: true, shiftKey: true, bubbles: true })); });
  expect(await paste(KEY)).toBe(false);
});

it("saves pasted keys each in a file, and keeps them when that fails", async () => {
  const onInsert = vi.fn();
  const keys = [{ name: "GITHUB_TOKEN", value: "one", text: "one" }, { name: "GITHUB_TOKEN", value: "two", text: "T=two" }];
  await act(async () => root.render(createElement(PastedKeys, { keys, onInsert, onDrop: vi.fn() })));
  await press("Paste as is");
  expect(onInsert).toHaveBeenLastCalledWith("one\nT=two", keys);
  onInsert.mockClear();
  invoke.mockRejectedValueOnce(new Error("disk full"));
  await press("Save privately");
  expect(host.textContent).toContain("disk full");
  expect(onInsert).not.toHaveBeenCalled();
  await press("Save privately");
  expect(onInsert.mock.calls[0][0].split("\n").map((line: string) => line.split(" ")[0])).toEqual(["GITHUB_TOKEN", "GITHUB_TOKEN_2"]);
});
