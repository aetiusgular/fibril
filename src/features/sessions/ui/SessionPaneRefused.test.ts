// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { clearComposerDraft, getComposerDraft, setComposerDraft } from "../model/draftCache";
import { SessionPane, type SessionPaneProps } from "./SessionPane";

type Props = { initialDraft?: string; onDraftChange: (text: string) => void; onSubmit: (text: string, files: unknown[]) => unknown };
const seen = vi.hoisted(() => ({ props: null as unknown, mounts: 0 }));
vi.mock("./Composer", async () => {
  const { useEffect } = await import("react");
  return { Composer: (props: unknown) => { seen.props = props; useEffect(() => { seen.mounts += 1; }, []); return null; } };
});
vi.mock("../hooks/useFileDrop", () => ({ useFileDrop: () => false }));
vi.mock("./AgentTranscript", () => ({ AgentTranscript: () => null }));

it("gives the message back when it is refused after the box was cleared, unless something new was typed", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  clearComposerDraft("chat");
  const noop = () => {};
  let refuse: (error: Error) => void = noop;
  const known: Record<string, unknown> = {
    session: { id: "chat", title: "Chat", cwd: "/repo", harness: "codex", model: "", modelSettings: {}, runtimeMode: "supervised", blocks: [{ id: "u", role: "user", text: "Hello" }] },
    visible: true, focused: true, inSplit: false, composerFocused: false, recents: [],
    onSubmit: () => new Promise<boolean>((_, reject) => { refuse = reject; }),
  };
  const pane = new Proxy(known, { ownKeys: (t) => Reflect.ownKeys(t), get: (t, key) => t[key as string] }) as unknown as SessionPaneProps;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(createElement(SessionPane, pane)));
  const box = () => seen.props as Props;
  const send = (text: string) => act(() => { box().onDraftChange(""); void box().onSubmit(text, []); });

  send("Build the thing");
  const before = seen.mounts;
  await act(async () => refuse(new Error("Project folder not found")));
  expect(box().initialDraft).toBe("Build the thing");
  expect(getComposerDraft("chat")).toBe("Build the thing");
  expect(seen.mounts).toBe(before + 1);

  send("Second");
  act(() => { box().onDraftChange("Newer words"); setComposerDraft("chat", "Newer words"); });
  await act(async () => refuse(new Error("no")));
  expect(getComposerDraft("chat")).toBe("Newer words");
  act(() => root.unmount());
});
