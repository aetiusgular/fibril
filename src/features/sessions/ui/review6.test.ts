// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { getComposerDraft, getComposerFiles, setComposerDraft, setComposerFiles } from "../model/draftCache";
import { asideMessages } from "../model/putAside";
import type { Attachment } from "../model/session";
import { SessionPane, type SessionPaneProps } from "./SessionPane";

type Props = { onDraftChange: (text: string) => void; onSubmit: (text: string, files: unknown[]) => unknown };
const seen = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("./Composer", () => ({ Composer: (props: unknown) => { seen.props = props; return null; } }));
vi.mock("../hooks/useFileDrop", () => ({ useFileDrop: () => false }));
vi.mock("./AgentTranscript", () => ({ AgentTranscript: () => null }));

const file = (name: string) => ({ id: name, name, path: `/kit/${name}`, mimeType: "text/plain", kind: "file", size: 1 }) as Attachment;
beforeEach(() => { localStorage.clear(); setComposerDraft("chat", ""); setComposerFiles("chat", []); });

/** Sends "First" with a file, does something while the answer is out, and has it refused. */
async function refusedAfter(meanwhile: () => void) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async () => undefined });
  let answer: (ok: boolean) => void = () => {};
  const known: Record<string, unknown> = {
    session: { id: "chat", title: "Chat", cwd: "/repo", harness: "codex", model: "", modelSettings: {}, runtimeMode: "supervised", blocks: [{ id: "u", role: "user", text: "Hello" }] },
    visible: true, focused: true, inSplit: false, composerFocused: false, recents: [],
    onSubmit: () => new Promise<boolean>((done) => { answer = done; }),
  };
  const pane = new Proxy(known, { ownKeys: (t) => Reflect.ownKeys(t), get: (t, key) => t[key as string] }) as unknown as SessionPaneProps;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(createElement(SessionPane, pane)));
  const box = () => seen.props as Props;
  act(() => { box().onDraftChange(""); void box().onSubmit("First", [file("first.txt")]); });
  act(meanwhile);
  await act(async () => answer(false));
  act(() => root.unmount());
  vi.unstubAllGlobals();
}

it("held: gives words and files back to an empty box", async () => {
  await refusedAfter(() => {});
  expect(getComposerDraft("chat")).toBe("First");
  expect(getComposerFiles("chat").map(({ name }) => name)).toEqual(["first.txt"]);
});

it("does not lose files attached while the answer was out", async () => {
  await refusedAfter(() => setComposerFiles("chat", [file("newer.txt")]));
  expect(getComposerFiles("chat").map(({ name }) => name)).toContain("newer.txt");
});

it("keeps the refused words somewhere when something new was typed", async () => {
  await refusedAfter(() => (seen.props as Props).onDraftChange("Newer words"));
  const kept = [getComposerDraft("chat"), ...asideMessages().map(({ text }) => text)].join("\n");
  expect(kept).toContain("Newer words");
  expect(kept).toContain("First");
});
