// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearComposerDraft, getComposerFiles, setComposerFiles } from "../model/draftCache";
import type { Attachment } from "../model/session";
import { Composer } from "./Composer";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({ ...(await importOriginal<typeof import("@tauri-apps/api/core")>()), invoke }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));

const notes: Attachment = { id: "n", name: "notes.md", mimeType: "text/markdown", kind: "file", size: 3, path: "/kit/notes.md" };
let root: Root | null = null;
let box: HTMLElement;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
async function open(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
  await act(async () => root!.render(createElement(StrictMode, null, createElement(Composer, {
    sessionId: "chat", focused: false, harness: "codex", model: "", runtimeMode: "supervised", executionCwd: "~", initialDraft: "read this", hideTopBar: true,
    onFocus: vi.fn(), onCwdChange: vi.fn(), onModelChange: vi.fn(), onRuntimeModeChange: vi.fn(), onSubmit: vi.fn(), ...props,
  }))));
  await settle();
}
async function close() {
  await act(async () => root?.unmount());
  root = null;
  box.remove();
  await settle();
}
const send = () => act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  clearComposerDraft("chat");
  invoke.mockReset();
  invoke.mockImplementation(async (name: string, args: { paths?: string[] }) =>
    name === "inspect_paths" ? args.paths!.filter((path) => path !== "/kit/gone.md").map((path) => ({ path, name: path.split("/").pop(), size: 3, isDir: false })) : null);
});
afterEach(async () => {
  await close();
  vi.unstubAllGlobals();
});

it("has the attached files again when a chat is closed and opened", async () => {
  setComposerFiles("chat", [notes]);
  await open();
  expect(box.textContent).toContain("notes.md");
  await close();
  expect(getComposerFiles("chat")).toHaveLength(1);
  await open();
  expect(box.textContent).toContain("notes.md");
  await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')!.click());
  await close();
  await open();
  expect(box.textContent).not.toContain("notes.md");
});

it("reads them again after a restart, and does not take the cursor", async () => {
  localStorage.setItem("fibril.draft.later", JSON.stringify({ text: "read this", files: ["/kit/notes.md", "/kit/gone.md"], at: Date.now() }));
  const elsewhere = document.body.appendChild(document.createElement("input"));
  elsewhere.focus();
  const submit = vi.fn();
  await open({ sessionId: "later", onSubmit: submit });
  expect(box.textContent).toContain("notes.md");
  expect(box.textContent).not.toContain("gone.md");
  expect(document.activeElement).toBe(elsewhere);
  await send();
  expect(submit.mock.calls[0][1].map((file: Attachment) => file.path)).toEqual(["/kit/notes.md"]);
  elsewhere.remove();
  clearComposerDraft("later");
});

it("lets go of them when the message is sent, and keeps them when it is not taken", async () => {
  setComposerFiles("chat", [notes]);
  await open({ onSubmit: () => false });
  await send();
  expect(box.textContent).toContain("notes.md");
  expect(getComposerFiles("chat")).toHaveLength(1);
  await close();
  // The first message of a chat puts a new box in this one's place while it is being sent.
  const during: number[] = [];
  await open({ onSubmit: () => { during.push(getComposerFiles("chat").length); return true; } });
  await send();
  expect(during).toEqual([0]);
  expect(getComposerFiles("chat")).toEqual([]);
  expect(box.textContent).not.toContain("notes.md");
});
