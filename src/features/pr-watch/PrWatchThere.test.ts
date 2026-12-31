// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
import { PrWatchThere } from "./PrWatchThere";

let can: string[];
let list: Record<string, unknown>[];
let fails: string | null;
const sets: unknown[] = [];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  can = ["prs.watch"];
  list = [];
  fails = null;
  sets.length = 0;
  invoke.mockReset().mockImplementation(async (command: string, args?: { method: string; params: { on: boolean; sessionId: string } }) => {
    if (command === "remote_machines") return [{ id: "m1", name: "Oslo", environmentId: "oslo", endpoint: "x" }];
    if (args?.method === "environment.describe") return { capabilities: can };
    if (args?.method === "prs.list") return list;
    if (args?.method === "prs.watch") {
      sets.push(args.params);
      if (fails) throw new Error(`Host rejected request: ${fails}`);
      list = args.params.on ? [{ repo: "A/b", number: 7, chat: args.params.sessionId }] : [];
      return list;
    }
    throw new Error("Unsupported host method");
  });
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });
const draw = (more = {}) => act(async () => root.render(createElement(PrWatchThere, { cwd: "remote://oslo/srv/kit", chat: "c1", url: "https://github.com/a/b/pull/7", ...more })));
const toggle = () => host.querySelector<HTMLButtonElement>("[role=switch]");

it("offers nothing where the program is too old, or for what is no pull request", async () => {
  can = [];
  await draw();
  expect(host.textContent).toBe("");
  can = ["prs.watch"];
  await draw({ url: "https://example.com/a/b/pull/7" });
  expect(host.textContent).toBe("");
});

it("switches the news on for this chat on the machine, and off again", async () => {
  await draw();
  expect(toggle()!.getAttribute("aria-checked")).toBe("false");
  await act(async () => toggle()!.click());
  expect(sets).toEqual([{ sessionId: "c1", repo: "a/b", number: 7, on: true }]);
  expect(toggle()!.getAttribute("aria-checked")).toBe("true");
  await act(async () => toggle()!.click());
  expect(toggle()!.getAttribute("aria-checked")).toBe("false");
});

it("says why it could not be switched on, and which chat has it", async () => {
  fails = "gh is not signed in to GitHub on this machine. Run gh auth login there.";
  await draw();
  await act(async () => toggle()!.click());
  expect(host.querySelector("[role=alert]")!.textContent).toBe(fails);
  expect(toggle()!.getAttribute("aria-checked")).toBe("false");
  list = [{ repo: "a/b", number: 7, chat: "other", problem: "GitHub did not answer in time." }];
  await draw({ url: "https://github.com/a/b/pull/7", chat: "c2" });
  expect(host.textContent).toContain("another chat follows it");
  expect(host.textContent).toContain("GitHub did not answer in time.");
});

it("cannot be switched on before the first message", async () => {
  await draw({ chat: undefined });
  expect(toggle()!.disabled).toBe(true);
});
