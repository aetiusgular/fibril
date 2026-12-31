// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<object>()), invoke }));
vi.mock("../sessions/ui/Composer", () => ({ Composer: ({ children }: { children?: ReactNode }) => children }));
vi.mock("../sessions/hooks/useFileDrop", () => ({ useFileDrop: () => false }));
vi.mock("../sessions/ui/AgentTranscript", () => ({ AgentTranscript: () => null }));
import type { Block } from "../sessions/model/session";
import { SessionPane, type SessionPaneProps } from "../sessions/ui/SessionPane";
import { askForKey } from "./keyRequests";

it("marks the answer of a key card, so that the app can tell it from a message", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  invoke.mockImplementation(async (command: string) => (command === "private_key_save" ? "/keys/abc" : undefined));
  const blocks = [
    { id: "u", role: "user", text: "Deploy it" },
    // The agent went on without the key, and asks about something else.
    { id: "a", role: "approval", text: "npm test", approval: { requestId: 7 } },
  ] as unknown as Block[];
  const onSubmit = vi.fn(() => true);
  const known: Record<string, unknown> = {
    session: { id: "chat", title: "Chat", cwd: "/repo", harness: "codex", model: "", modelSettings: {}, runtimeMode: "supervised", busy: true, blocks },
    visible: true, focused: true, inSplit: false, composerFocused: false, recents: [],
    onSubmit,
  };
  const pane = new Proxy(known, { ownKeys: (t) => Reflect.ownKeys(t), get: (t, key) => t[key as string] }) as unknown as SessionPaneProps;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  askForKey("chat", { name: "STRIPE_KEY", reason: "To deploy" });
  await act(async () => root.render(createElement(SessionPane, pane)));
  const card = host.querySelector("[data-key-card]")!;
  await act(async () => [...card.querySelectorAll("button")].find((one) => one.textContent === "Not now")!.click());
  act(() => root.unmount());
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith("chat", expect.stringContaining("not giving you STRIPE_KEY"), [], { keyAnswer: true });
});
