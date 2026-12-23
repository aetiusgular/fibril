// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Composer } from "./Composer";

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));

async function withComposer(
  work: (render: (initialDraft: string) => void, box: () => HTMLTextAreaElement) => Promise<void>,
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (initialDraft: string) =>
    root.render(
      createElement(Composer, {
        focused: false,
        harness: "codex",
        model: "",
        runtimeMode: "supervised",
        executionCwd: "~",
        initialDraft,
        hideTopBar: true,
        onFocus: vi.fn(),
        onCwdChange: vi.fn(),
        onModelChange: vi.fn(),
        onRuntimeModeChange: vi.fn(),
        onSubmit: vi.fn(),
      }),
    );
  try {
    await work(render, () => container.querySelector("textarea")!);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  }
}

it("keeps the textarea's text node when a parent re-renders with the latest draft", () =>
  withComposer(async (render, box) => {
    await act(async () => render("你"));
    const textarea = box();
    expect(textarea.defaultValue).toBe("你");
    // A remote session's poll re-renders the pane with the draft typed so
    // far. Rewriting the text node makes WebKit commit the IME composition.
    textarea.value = "你好";
    await act(async () => render("你好"));
    expect(textarea.defaultValue).toBe("你");
    expect(textarea.value).toBe("你好");
  }));

it("never takes back a letter that was typed while the pane re-rendered", () =>
  withComposer(async (render, box) => {
    await act(async () => render("hello"));
    const textarea = box();
    expect(textarea.selectionStart).toBe(5);
    const typed = (value: string) =>
      act(async () => {
        textarea.value = value;
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await typed("hello t");
    // The next letter is in the field, and its event has yet to be handled,
    // when the pane passes on the draft it knows.
    textarea.value = "hello th";
    await act(async () => render("hello t"));
    expect(textarea.value).toBe("hello th");
    await typed("hello th");
    await typed("hello the");
    expect(textarea.value).toBe("hello the");
  }));
