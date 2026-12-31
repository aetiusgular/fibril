// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { KeyCards } from "./KeyCards";
import { PastedKeys } from "./PastedKeys";
import { answered, askForKey, keyRequests } from "./keyRequests";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  invoke.mockReset().mockResolvedValue("/keys/abc");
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

it("saves pasted keys each in a file, and keeps them when that fails", async () => {
  const onInsert = vi.fn();
  const keys = [{ name: "GITHUB_TOKEN", value: "one", text: "one" }, { name: "GITHUB_TOKEN", value: "two", text: "T=two" }];
  await act(async () => root.render(createElement(PastedKeys, { keys, onInsert, onDrop: vi.fn() })));
  await press("Paste as is");
  expect(onInsert).toHaveBeenLastCalledWith("one\nT=two");
  onInsert.mockClear();
  invoke.mockRejectedValueOnce(new Error("disk full"));
  await press("Save privately");
  expect(host.textContent).toContain("disk full");
  expect(onInsert).not.toHaveBeenCalled();
  await press("Save privately");
  expect(onInsert.mock.calls[0][0].split("\n").map((line: string) => line.split(" ")[0])).toEqual(["GITHUB_TOKEN", "GITHUB_TOKEN_2"]);
});
