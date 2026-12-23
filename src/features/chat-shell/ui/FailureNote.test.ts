// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../sessions/model/session";
import { AgentTranscript } from "../../sessions/ui/AgentTranscript";
import { ShellContext, type ShellContextValue } from "./ShellContext";

const login = vi.hoisted(() => ({ start: vi.fn(), cancel: vi.fn(async () => undefined) }));
vi.mock("../../../integrations/harness/core/auth", async (original) => ({
  ...(await original<typeof import("../../../integrations/harness/core/auth")>()),
  loginHarness: login.start,
  cancelHarnessLogin: login.cancel,
}));
const machine = vi.hoisted(() => ({ knownRemoteMachine: vi.fn() }));
vi.mock("../../connections/model/connections", async (original) => ({
  ...(await original<typeof import("../../connections/model/connections")>()),
  knownRemoteMachine: machine.knownRemoteMachine,
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const ask = (id: string): Block => ({ id, role: "user", text: "Run ls", startedAt: Date.now() - 20_000, durationMs: 900 });
const failed = (id: string): Block => ({ id, role: "system", text: "The 'gpt-6.2-sol' model is not supported.", notice: "error" });
const show = (blocks: Block[], more: Partial<Parameters<typeof AgentTranscript>[0]> = {}, shell: Partial<ShellContextValue> | null = {}) =>
  act(() => root.render(createElement(ShellContext.Provider, { value: shell as ShellContextValue | null }, createElement(AgentTranscript, { blocks, cwd: "/r", busy: false, harness: "pi", visible: true, ...more }))));
const notes = () => [...container.querySelectorAll<HTMLElement>("[data-failure]")];
const button = (note: HTMLElement, name: string) => [...note.querySelectorAll("button")].find((one) => one.textContent === name);

it("shows why a reply stopped as an error, with ways on", () => {
  const onRetryLastTurn = vi.fn();
  const menu = vi.fn();
  window.addEventListener("open_model_picker", menu);
  show([ask("u"), failed("e")], { onRetryLastTurn });
  expect(notes().map((note) => note.getAttribute("role"))).toEqual(["alert"]);
  expect(notes()[0].textContent).toContain("not supported");
  act(() => button(notes()[0], "Switch model")!.click());
  expect(menu).toHaveBeenCalledTimes(1);
  act(() => button(notes()[0], "Try again")!.click());
  expect(onRetryLastTurn).toHaveBeenCalledTimes(1);
  window.removeEventListener("open_model_picker", menu);
});

it("offers to try again only for the last message, and not while the agent works", () => {
  show([ask("u"), failed("e"), ask("u2"), failed("e2")], { onRetryLastTurn: vi.fn() });
  expect(notes().map((note) => !!button(note, "Try again"))).toEqual([false, true]);
  show([ask("u"), failed("e")], { onRetryLastTurn: vi.fn(), busy: true });
  expect(notes().some((note) => !!button(note, "Try again"))).toBe(false);
});

it("says in plain words that nothing answers at a model's address, above the error itself", () => {
  show([ask("u"), { ...failed("e"), text: "Connection error.: connect ECONNREFUSED 127.0.0.1:8899" }]);
  expect([...notes()[0].querySelectorAll("p")].map((line) => line.textContent)).toEqual(["Nothing answers at 127.0.0.1:8899.", "Connection error.: connect ECONNREFUSED 127.0.0.1:8899"]);
});

describe("without a sign-in", () => {
  const signedOut = (id: string, text = "Not logged in · Please run /login"): Block => ({ ...failed(id), text });
  const said = (note = notes()[0]) => [...note.querySelectorAll("p")].map((line) => line.textContent);
  const names = (note = notes()[0]) => [...note.querySelectorAll("button")].map((one) => one.textContent);
  const press = (name: string) => act(async () => button(notes()[0], name)!.click());
  beforeEach(() => { login.start.mockReset(); login.cancel.mockClear(); });

  it("says so in place of the program's own words, and signs in from the card", async () => {
    let finish!: () => void;
    login.start.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    const onRetryLastTurn = vi.fn();
    show([ask("u"), signedOut("e")], { harness: "claude", providerAccountId: "work", onRetryLastTurn });
    expect(said()).toEqual(["Claude Code is not signed in."]);
    expect(names()).toEqual(["Switch model", "Try again", "Sign in"]);
    await press("Sign in");
    expect(login.start).toHaveBeenCalledWith("claude", "work");
    expect(said()).toEqual(["Finish signing in to Claude Code in your browser."]);
    expect(names()).toEqual(["Cancel"]);
    await act(async () => finish());
    expect(said()).toEqual(["Signed in to Claude Code."]);
    expect(names()).toEqual(["Try again"]);
    await press("Try again");
    expect(onRetryLastTurn).toHaveBeenCalledTimes(1);
  });

  it("takes a sign-in back, and says why one failed", async () => {
    let fail!: (reason: Error) => void;
    login.start.mockImplementation(() => new Promise<void>((_, reject) => { fail = reject; }));
    show([ask("u"), signedOut("e")], { harness: "codex" });
    await press("Sign in");
    await press("Cancel");
    expect(login.cancel).toHaveBeenCalledWith("codex", undefined);
    await act(async () => fail(new Error("Codex sign-in exited unexpectedly.")));
    expect(said()).toEqual(["Codex is not signed in."]);
    await press("Sign in");
    await act(async () => fail(new Error("Port 1455 is already in use")));
    expect(said()).toEqual(["Codex is not signed in.", "Port 1455 is already in use"]);
    expect(names()).toContain("Sign in");
  });

  it("tells a refused key and a sign-in that ended from one that never was", () => {
    show([ask("u"), signedOut("e", "unexpected status 401 Unauthorized: Incorrect API key provided: sk-ab****cd. You can find your API key at https://platform.openai.com/account/api-keys., url: https://api.openai.com/v1/responses, cf-ray: 1")], { harness: "codex" });
    expect(said()).toEqual(["The API key of Codex was refused."]);
    show([ask("u"), signedOut("e", "Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.")], { harness: "codex" });
    expect(said()).toEqual(["The sign-in of Codex has ended."]);
    show([ask("u"), signedOut("e", "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses, cf-ray: 1")], { harness: "codex" });
    expect(said()).toEqual(["Codex is not signed in."]);
  });

  it("offers it for the last message only", () => {
    show([ask("u"), signedOut("e"), ask("u2"), { ...failed("e2"), text: "Something else." }], { harness: "claude", onRetryLastTurn: vi.fn() });
    expect(said()).toEqual(["Claude Code was not signed in."]);
    expect(names()).toEqual([]);
  });

  it("signs in on the machine the chat runs on, in a terminal there", async () => {
    machine.knownRemoteMachine.mockReturnValue({ id: "m", name: "Rig", environmentId: "env" });
    const signInThere = vi.fn();
    show([ask("u"), signedOut("e")], { harness: "claude", cwd: "remote://env/home/ada/app" }, { signInThere });
    expect(said()).toEqual(["Claude Code is not signed in on Rig."]);
    await press("Sign in there");
    expect(signInThere).toHaveBeenCalledWith("remote://env/home/ada/app", "claude auth login");
    expect(login.start).not.toHaveBeenCalled();
  });

  it("stays out of the older layouts, which have a dialog for it", () => {
    show([ask("u"), signedOut("e")], { harness: "claude" }, null);
    expect(container.textContent).not.toContain("logged in");
  });
});
