// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Composer } from "./Composer";

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));

const prompts = [
  {
    id: "changes" as const,
    label: "Review 2 changed files",
    prompt: "Review the uncommitted changes in this folder.",
  },
];

async function mount(extra: Record<string, unknown>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onSubmit = vi.fn();
  const onDismiss = vi.fn();
  await act(async () =>
    root.render(
      createElement(Composer, {
        focused: false,
        harness: "codex",
        model: "",
        runtimeMode: "supervised",
        executionCwd: "~",
        hideTopBar: true,
        onFocus: vi.fn(),
        onCwdChange: vi.fn(),
        onModelChange: vi.fn(),
        onRuntimeModeChange: vi.fn(),
        onSubmit,
        suggestedPrompts: prompts,
        onDismissSuggestedPrompts: onDismiss,
        ...extra,
      }),
    ),
  );
  return {
    container,
    onSubmit,
    onDismiss,
    done: () => {
      act(() => root.unmount());
      container.remove();
      vi.restoreAllMocks();
    },
  };
}

it("fills the input from a chip and never sends it (#46)", async () => {
  const view = await mount({});
  try {
    const chip = [...view.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Review 2 changed files",
    )!;
    expect(chip).toBeTruthy();
    await act(async () => chip.click());
    const textarea = view.container.querySelector("textarea")!;
    expect(textarea.value).toBe(prompts[0]!.prompt);
    expect(view.onSubmit).not.toHaveBeenCalled();
    // With text in the input, the chips step aside.
    expect(view.container.querySelector("[data-suggested-prompts]")).toBeNull();
  } finally {
    view.done();
  }
});

it("shows no chips while a turn runs or over a draft the user wrote", async () => {
  for (const extra of [{ busy: true }, { initialDraft: "my own words" }]) {
    const view = await mount(extra);
    try {
      expect(
        view.container.querySelector("[data-suggested-prompts]"),
      ).toBeNull();
      expect(view.container.querySelector("textarea")!.value).toBe(
        "initialDraft" in extra ? "my own words" : "",
      );
    } finally {
      view.done();
    }
  }
});

it("hides them for the chat on close", async () => {
  const view = await mount({});
  try {
    const close = view.container.querySelector<HTMLButtonElement>(
      '[aria-label="Hide suggestions in this chat"]',
    )!;
    await act(async () => close.click());
    expect(view.onDismiss).toHaveBeenCalledOnce();
  } finally {
    view.done();
  }
});

const type = (view: Awaited<ReturnType<typeof mount>>, key: string, more: KeyboardEventInit = {}) =>
  act(async () => { view.container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });

it("shows a likely next message grey in the empty box, and Tab writes it without sending", async () => {
  const view = await mount({ nextMessage: "Run the tests" });
  try {
    const box = view.container.querySelector("textarea")!;
    expect(box.placeholder).toBe("Run the tests");
    expect(box.value).toBe("");
    await type(view, "Tab", { shiftKey: true });
    expect(box.value).toBe("");
    await type(view, "Tab");
    expect(box.value).toBe("Run the tests");
    expect(view.onSubmit).not.toHaveBeenCalled();
  } finally {
    view.done();
  }
});

it("offers no next message while the agent works, and sends nothing on Return", async () => {
  const busy = await mount({ nextMessage: "Run the tests", busy: true });
  expect(busy.container.querySelector("textarea")!.placeholder).not.toBe("Run the tests");
  busy.done();
  const view = await mount({ nextMessage: "Run the tests" });
  await type(view, "Enter");
  expect(view.onSubmit).not.toHaveBeenCalled();
  view.done();
});

it("puts a message aside with the save key, and gives it back", async () => {
  localStorage.clear();
  const view = await mount({ initialDraft: "half a thought", sessionId: "aside" });
  try {
    const box = view.container.querySelector("textarea")!;
    await type(view, "s", { metaKey: true });
    expect(box.value).toBe("");
    const button = (words: string) => [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(words))!;
    // Another one is written meanwhile. It takes the place of the one that comes back.
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "something else"); box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => button("1 message put aside").click());
    await act(async () => button("half a thought").click());
    expect(box.value).toBe("half a thought");
    expect(JSON.parse(localStorage.getItem("fibril.aside")!).map((one: { text: string }) => one.text)).toEqual(["something else"]);
    expect(view.onSubmit).not.toHaveBeenCalled();
  } finally {
    view.done();
    localStorage.clear();
  }
});

it("keeps a pasted key out of the message, and the rest of the paste in", async () => {
  const key = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;
  const view = await mount({});
  try {
    const box = view.container.querySelector("textarea")!;
    const paste = async (text: string) => act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.assign(event, { clipboardData: { getData: (kind: string) => (kind === "text/plain" ? text : ""), files: [], items: [], types: ["text/plain"] } });
      box.dispatchEvent(event);
    });
    await paste(`TOKEN=${key}\nPORT=3000`);
    expect(box.value).toBe("PORT=3000");
    const held = view.container.querySelector("[data-pasted-keys]")!;
    expect(held.textContent).toContain("TOKEN");
    expect(view.container.innerHTML).not.toContain(key);
    await act(async () => [...held.querySelectorAll("button")].find((one) => one.textContent === "Drop")!.click());
    expect(view.container.querySelector("[data-pasted-keys]")).toBeNull();
    // Cmd+Shift+V is a plain paste, which the page makes itself.
    await type(view, "v", { metaKey: true, shiftKey: true });
    await paste(key);
    expect(view.container.querySelector("[data-pasted-keys]")).toBeNull();
  } finally {
    view.done();
  }
});

it("makes a file of a very long paste, and leaves a shorter one to the page", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async (command: string) => (command === "write_attachment" ? "/tmp/pasted-text.txt" : undefined) });
  const view = await mount({ harness: "claude" });
  try {
    const box = view.container.querySelector("textarea")!;
    const paste = (text: string) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.assign(event, { clipboardData: { getData: (kind: string) => (kind === "text/plain" ? text : ""), files: [], items: [], types: ["text/plain"] } });
      box.dispatchEvent(event);
      return event.defaultPrevented;
    };
    let taken = true;
    await act(async () => { taken = paste("a line\n".repeat(100)); });
    expect(taken).toBe(false);
    await act(async () => { taken = paste("a line\n".repeat(6_000)); });
    expect(taken).toBe(true);
    await vi.waitFor(async () => { await act(async () => undefined); expect(view.container.textContent).toContain("pasted-text.txt"); });
    expect(box.value).toBe("");
  } finally {
    view.done();
  }
});
