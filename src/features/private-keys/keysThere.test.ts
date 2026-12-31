// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
import { rememberRemoteSession } from "../connections/model/connections";
import { KeyCards, saveKey } from "./KeyCards";
import { PastedKeys } from "./PastedKeys";

const HERE = "remote://oslo/srv/kit";
let can: string[];
let asked: { id: string; chat: string; name: string; reason: string }[];
let calls: [string, unknown][];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  localStorage.clear();
  can = ["keys"];
  asked = [{ id: "k1", chat: "there", name: "STRIPE_KEY", reason: "To pay" }];
  calls = [];
  invoke.mockReset().mockImplementation(async (command: string, args?: { method: string; params: Record<string, unknown> }) => {
    if (command === "remote_machines") return [{ id: "m1", name: "Oslo", environmentId: "oslo", endpoint: "x" }];
    if (command !== "remote_request") return "/here/file";
    calls.push([args!.method, args!.params]);
    if (args!.method === "environment.describe") return { capabilities: can };
    if (args!.method === "keys.save") return "/home/ada/.fibril-host/private-keys/abc";
    if (args!.method === "keys.list") return asked;
    if (args!.method === "keys.answered") { asked = asked.filter((one) => one.id !== args!.params.id); return {}; }
    throw new Error("Host rejected request: Unsupported host method");
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const wait = (ms = 0) => act(async () => vi.advanceTimersByTimeAsync(ms));
const press = async (words: string) => { await act(async () => [...host.querySelectorAll("button")].find((one) => one.textContent === words)!.click()); await wait(); };
const cards = () => host.querySelectorAll("[data-key-card]").length;

it("writes a key on the machine where the agent runs, and nowhere on this computer", async () => {
  // First with a program that does not know it: nothing may go there.
  can = [];
  await expect(saveKey("sk-secret", HERE)).rejects.toThrow("Update it under Settings, Machines.");
  expect(calls.map(([method]) => method)).toEqual(["environment.describe"]);
  can = ["keys"];
  expect(await saveKey("sk-secret", HERE)).toBe("/home/ada/.fibril-host/private-keys/abc");
  expect(calls.at(-1)).toEqual(["keys.save", { value: "sk-secret" }]);
  expect(invoke.mock.calls.some(([command]) => command === "private_key_save")).toBe(false);
  expect(JSON.stringify({ ...localStorage })).not.toContain("sk-secret");
  expect(await saveKey("sk-secret", "/here")).toBe("/here/file");
});

it("offers to save a pasted key for a chat there, and names the machine", async () => {
  const onInsert = vi.fn();
  await act(async () => root.render(createElement(PastedKeys, { keys: [{ name: "A_KEY", value: "sk-1", text: "sk-1" }], cwd: HERE, onInsert, onDrop: () => undefined })));
  expect([...host.querySelectorAll("button")].find((one) => one.textContent === "Save privately")!.title).toContain("Oslo");
  await press("Save privately");
  expect(onInsert.mock.calls[0][0]).toContain("/home/ada/.fibril-host/private-keys/abc");
  expect(onInsert.mock.calls[0][0]).not.toContain("sk-1");
});

it("shows the card an agent there asked for, and takes it away on the machine once it is answered", async () => {
  rememberRemoteSession("shell", "there");
  const onAnswer = vi.fn(async (_text: string): Promise<unknown> => false);
  await act(async () => root.render(createElement(KeyCards, { chat: "shell", cwd: HERE, onAnswer })));
  await wait();
  expect(cards()).toBe(1);
  expect(host.textContent).toContain("Oslo");
  await press("Not now");
  expect(host.textContent).toContain("The chat could not take it just now.");
  expect(asked).toHaveLength(1);
  onAnswer.mockResolvedValue(true);
  await press("Not now");
  expect(cards()).toBe(0);
  expect(asked).toEqual([]);
  // Asked for again later, it is a new card.
  asked = [{ id: "k2", chat: "there", name: "STRIPE_KEY", reason: "To pay" }];
  await wait(6_000);
  expect(cards()).toBe(1);
});

it("does not bring back a card whose answer the machine did not hear", async () => {
  rememberRemoteSession("shell", "there");
  const kept = invoke.getMockImplementation()!;
  let deaf = true;
  invoke.mockImplementation(async (command: string, args: { method: string }) => { if (deaf && args?.method === "keys.answered") throw new Error("Machine is unreachable."); return kept(command, args); });
  await act(async () => root.render(createElement(KeyCards, { chat: "shell", cwd: HERE, onAnswer: async () => true })));
  await wait();
  await press("Not now");
  expect(cards()).toBe(0);
  await wait(6_000);
  expect(cards()).toBe(0);
  deaf = false;
  await wait(6_000);
  expect(asked).toEqual([]);
});

it("asks no machine for a chat on this computer", async () => {
  await act(async () => root.render(createElement(KeyCards, { chat: "local", cwd: "/here", onAnswer: () => true })));
  await wait(20_000);
  expect(invoke).not.toHaveBeenCalled();
});
