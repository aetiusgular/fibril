// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ props: [] as Record<string, unknown>[], refresh: vi.fn(async () => undefined), check: vi.fn(async () => undefined) }));
vi.mock("../../terminal/ui/TerminalView", () => ({ TerminalView: (props: Record<string, unknown>) => { seen.props.push(props); return null; } }));
vi.mock("../../../platform/tauri/fs", async (original) => ({ ...(await original<object>()), homeDir: async () => "/home/ada" }));
vi.mock("../../../platform/tauri/pty", async (original) => ({ ...(await original<object>()), killPty: vi.fn(async () => undefined) }));
vi.mock("../../../integrations/harness/core/child", async (original) => ({ ...(await original<object>()), resolvePiBinary: async () => ({ path: "/bin/pi" }), resolveOpenCodeBinary: async () => ({ path: "/bin/opencode" }) }));
vi.mock("../../../integrations/harness/core/registry", async (original) => ({ ...(await original<object>()), refreshHarnessCatalogs: seen.refresh }));
vi.mock("../../../integrations/harness/core/install", async (original) => ({ ...(await original<object>()), checkSignedIn: seen.check }));
const { ConnectProvider } = await import("./ConnectProvider");

let root: Root;
let box: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  seen.props.length = 0;
  seen.refresh.mockClear();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });
const press = (name: string) => act(async () => [...document.querySelectorAll("button")].find((one) => one.textContent?.startsWith(name))!.click());

it("runs Pi's own sign-in for the provider that was picked, and reads its models after", async () => {
  await act(async () => root.render(createElement(ConnectProvider, { harness: "pi", onClose: () => undefined })));
  await press("ChatGPT");
  expect(seen.props[0].command).toEqual({ program: "/bin/pi", args: ["auth", "login", "openai-codex"] });
  await act(async () => (seen.props[0].onEnd as (code: number) => void)(0));
  expect(seen.refresh).toHaveBeenCalledWith(["pi"], { force: true });
  expect(document.querySelector('[role="status"]')?.textContent).toBe("Done.");
  await press("Another provider");
  await press("OpenAI");
  expect(seen.props.at(-1)!.command).toEqual({ program: "/bin/pi", args: ["auth", "login", "openai", "--api-key"] });
});

it("leaves the choice of a provider to OpenCode, which asks itself", async () => {
  await act(async () => root.render(createElement(ConnectProvider, { harness: "opencode", onClose: () => undefined })));
  expect(seen.props[0].command).toEqual({ program: "/bin/opencode", args: ["auth", "login"] });
});
