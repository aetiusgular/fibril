// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ShellContext, type ShellContextValue } from "../../chat-shell/ui/ShellContext";
import { getComposerDraft, setComposerDraft } from "../model/draftCache";
import { asideMessages, putAside } from "../model/putAside";
import type { Attachment } from "../model/session";
import { Composer } from "./Composer";

vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));

const KEY = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;
const OTHER = `ghp_9${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 35)}`;
const LONG = "a line\n".repeat(6_000);
let calls: Record<string, (args: Record<string, unknown>) => unknown>;
let clean: () => void = () => {};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  calls = {};
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async (command: string, args: Record<string, unknown>) => calls[command]?.(args) });
});
afterEach(() => { clean(); clean = () => {}; vi.unstubAllGlobals(); });

async function mount(extra: Record<string, unknown> = {}, shell?: Partial<ShellContextValue>) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onSubmit = vi.fn();
  const box = createElement(Composer, {
    focused: false, harness: "claude", model: "", runtimeMode: "supervised", executionCwd: "~", hideTopBar: true,
    onFocus: vi.fn(), onCwdChange: vi.fn(), onModelChange: vi.fn(), onRuntimeModeChange: vi.fn(), onSubmit, ...extra,
  });
  await act(async () => root.render(shell ? createElement(ShellContext.Provider, { value: shell as ShellContextValue }, box) : box));
  clean = () => { act(() => root.unmount()); host.remove(); };
  const field = () => host.querySelector("textarea")!;
  return {
    host, onSubmit, field,
    paste: (text: string) => act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.assign(event, { clipboardData: { getData: (kind: string) => (kind === "text/plain" ? text : ""), files: [], items: [], types: ["text/plain"] } });
      field().dispatchEvent(event);
      // What the page does with a paste nobody took.
      if (!event.defaultPrevented) { field().setRangeText(text, field().selectionStart, field().selectionEnd, "end"); field().dispatchEvent(new Event("input", { bubbles: true })); }
    }),
    key: (key: string, more: KeyboardEventInit = {}) => act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); }),
    press: (words: string) => act(async () => { [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(words))!.click(); }),
  };
}
const settle = () => act(async () => { for (let at = 0; at < 20; at += 1) await new Promise((done) => setTimeout(done, 0)); });

it("holds back a pasted key in a chat on another machine too, and keeps it out of the saved draft", async () => {
  const view = await mount({ remoteSession: true, sessionId: "far", onDraftChange: (text: string) => setComposerDraft("far", text) });
  await view.paste(KEY);
  expect(getComposerDraft("far") ?? "").not.toContain(KEY);
  expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
  expect(view.host.querySelector("[data-pasted-keys]")).not.toBeNull();
});

it("still holds a key that was pasted while another was being saved", async () => {
  let saved: (path: string) => void = () => {};
  calls.private_key_save = () => new Promise<string>((done) => { saved = done; });
  const view = await mount();
  await view.paste(KEY);
  await view.press("Save privately");
  await view.paste(`SECOND=${OTHER}`);
  expect(view.host.querySelector("[data-pasted-keys]")!.textContent).toContain("SECOND");
  await act(async () => saved("/keys/one"));
  expect(view.host.querySelector("[data-pasted-keys]")?.textContent ?? view.field().value).toContain("SECOND");
});

it("does not lose a long paste when a message is taken back while the file is written", async () => {
  putAside("half a thought", []);
  let written: (path: string) => void = () => {};
  calls.write_attachment = () => new Promise<string>((done) => { written = done; });
  const view = await mount();
  await view.paste(LONG);
  await settle();
  await view.press("1 message put aside");
  await view.press("half a thought");
  await act(async () => written("/tmp/pasted-text.txt"));
  await settle();
  const kept = view.host.textContent!.includes("pasted-text.txt") || view.field().value.includes("a line") || asideMessages().some((one) => one.files.length || one.text.includes("a line"));
  expect(kept).toBe(true);
});

it("leaves a long paste in a side question, which takes no files", async () => {
  calls.write_attachment = () => "/tmp/pasted-text.txt";
  const onBtwCommand = vi.fn();
  const view = await mount({ onBtwCommand, initialDraft: "/btw what does this say: " });
  await view.paste(LONG);
  await settle();
  await view.key("Enter");
  await settle();
  expect(view.onSubmit).not.toHaveBeenCalled();
  expect(onBtwCommand).toHaveBeenCalledTimes(1);
});

it("stays with a refused message that has only files", async () => {
  calls.write_attachment = () => "/tmp/pasted-text.txt";
  const newChatLike = vi.fn();
  const view = await mount({ onSubmit: () => false }, { newChatLike });
  await view.paste(LONG);
  await settle();
  await view.key("Enter", { metaKey: true });
  await settle();
  expect(view.host.textContent).toContain("pasted-text.txt");
  expect(newChatLike).not.toHaveBeenCalled();
});

it("keeps a message aside whose files the agent in this chat cannot take", async () => {
  const file = { id: "f", name: "notes.txt", mimeType: "text/plain", kind: "file", size: 3, path: "/notes.txt" } as Attachment;
  putAside("read this", [file]);
  // As after a restart, when only the path is known.
  vi.resetModules();
  const { Composer: Fresh } = await import("./Composer");
  const { asideMessages: list } = await import("../model/putAside");
  calls.inspect_paths = () => [{ path: "/notes.txt", name: "notes.txt", size: 3, isDir: false }];
  const host = document.body.appendChild(document.createElement("div"));
  const { createRoot: freshRoot } = await import("react-dom/client");
  const react = await import("react");
  const root = freshRoot(host);
  await react.act(async () => root.render(react.createElement(Fresh, { focused: false, harness: "fx", model: "", runtimeMode: "supervised", executionCwd: "~", hideTopBar: true, onFocus: vi.fn(), onCwdChange: vi.fn(), onModelChange: vi.fn(), onRuntimeModeChange: vi.fn(), onSubmit: vi.fn() })));
  clean = () => { react.act(() => root.unmount()); host.remove(); };
  const press = (words: string) => react.act(async () => { [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(words))!.click(); });
  await press("1 message put aside");
  await press("read this");
  await react.act(async () => { for (let at = 0; at < 20; at += 1) await new Promise((done) => setTimeout(done, 0)); });
  expect(host.querySelector("textarea")!.value).toBe("read this");
  expect(host.textContent!.includes("notes.txt") || host.querySelector("[role=alert]") !== null || list().length > 0).toBe(true);
});
