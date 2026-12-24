// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newSession, type Block, type Session } from "../../sessions/model/session";
import { saveShellSettings } from "../../chat-shell/model/shellSettings";

const at = vi.hoisted(() => ({ running: [] as string[] }));
vi.mock("../model/client", () => ({ chatRunning: (id: string) => at.running.includes(id), useComputerUseVersion: () => 0 }));
const { useShowLiveApp } = await import("./useShowLiveApp");

const said = (id: string): Block => ({ id, role: "user", text: "go" });
const step = (kind: string): Block => ({ id: crypto.randomUUID(), role: "tool", text: "", tool: { kind } });
const chat = (id: string, blocks: Block[], busy = true): Session => ({ ...newSession("claude", "/kit"), id, blocks, busy });
const show = vi.fn();
const Probe = ({ chat }: { chat: Session | null }) => { useShowLiveApp(chat, show); return null; };
let root: Root;
const see = (chat: Session | null) => act(async () => root.render(createElement(Probe, { chat })));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  show.mockClear();
  at.running = ["a", "b"];
  root = createRoot(document.createElement("div"));
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

it("opens once for each message whose agent works in an app", async () => {
  await see(chat("a", [said("1"), step("execute")]));
  expect(show).not.toHaveBeenCalled();
  await see(chat("a", [said("1"), step("computer-use")]));
  expect(show).toHaveBeenCalledTimes(1);
  // Closed by hand meanwhile: more steps of the same work leave it closed.
  await see(chat("a", [said("1"), step("computer-use"), step("computer-use")]));
  expect(show).toHaveBeenCalledTimes(1);
  await see(chat("a", [said("1"), step("computer-use"), said("2")]));
  expect(show).toHaveBeenCalledTimes(1);
  await see(chat("a", [said("1"), step("computer-use"), said("2"), step("computer-use")]));
  expect(show).toHaveBeenCalledTimes(2);
});

it("opens when you go to a chat that is at it, and not again on the way back", async () => {
  const a = chat("a", [said("1"), step("computer-use")]);
  await see(chat("b", [said("9")]));
  await see(a);
  expect(show).toHaveBeenCalledTimes(1);
  await see(chat("b", [said("9")]));
  await see(a);
  expect(show).toHaveBeenCalledTimes(1);
});

it("leaves the panel alone for work that is over, stopped, or switched off in Settings", async () => {
  await see(chat("a", [said("1"), step("computer-use")], false));
  at.running = [];
  await see(chat("b", [said("2"), step("computer-use")]));
  at.running = ["a", "b"];
  saveShellSettings({ live: false });
  await see(chat("b", [said("3"), step("computer-use")]));
  expect(show).not.toHaveBeenCalled();
});
