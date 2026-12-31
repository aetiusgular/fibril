// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { QuickComposer } from "./QuickComposer";

const native = vi.hoisted(() => ({
  hide: vi.fn(),
  shown: () => {},
  submitFails: false,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ hide: native.hide }),
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn().mockResolvedValue(undefined),
  listen: vi.fn(async (name, callback) => {
    if (name === "quick_composer_shown") native.shown = callback;
    return () => {};
  }),
}));
vi.mock("../../../platform/tauri/fs", () => ({
  pickFiles: async () => ["/tmp/image.png"],
  basename: (path: string) => path.split("/").pop(),
  subscribeGitChanged: () => () => {},
  gitBranches: async () => null,
}));
vi.mock("./useQuickPickerMotion", () => ({ useQuickPickerMotion: () => {} }));
vi.mock("./QuickProjectIcon", () => ({
  QuickProjectIcon: () => null,
  loadQuickProjectAppearance: () => ({}),
}));
vi.mock("./QuickModelSelector", () => ({ QuickModelSelector: () => null }));
vi.mock("../model/quickComposer", async (actual) => ({
  ...(await actual<object>()),
  loadQuickProjects: () => ["/tmp/project"],
  initialQuickChoice: () => ({ harness: "codex", model: "test" }),
  resolveQuickModel: () => ({
    harness: "codex",
    id: "test",
    name: "Test model",
  }),
}));

let root: Root;
let container: HTMLDivElement;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    callback();
    return 0;
  });
  native.submitFails = false;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "inspect_paths")
      return [
        { path: "/tmp/image.png", name: "image.png", size: 4, isDir: false },
      ];
    if (cmd === "read_file_base64") return "dGVzdA==";
    if (cmd === "quick_composer_submit" && native.submitFails)
      throw new Error("Could not start session");
    return undefined;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(QuickComposer, { onShown: () => {} })),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const KEY = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;
/** A browser writes past React's own setter here, so that React sees the change. happy-dom does not. */
const likeABrowser = (field: HTMLTextAreaElement) => {
  field.setRangeText = (text: string, start = field.selectionStart, end = field.selectionEnd) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, field.value.slice(0, start) + text + field.value.slice(end));
    field.setSelectionRange(start + text.length, start + text.length);
  };
  return field;
};
const paste = (text: string) => act(async () => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { getData: (kind: string) => (kind === "text/plain" ? text : ""), files: [], items: [], types: ["text/plain"] } });
  likeABrowser(container.querySelector("textarea")!).dispatchEvent(event);
});
const press = (words: string) => act(async () => [...container.querySelectorAll("button")].find((one) => one.textContent === words)!.click());

it("puts a held key into the prompt the way the person says", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "private_key_save" ? "/keys/abc" : undefined));
  const field = container.querySelector("textarea")!;
  await paste(`Use this\n${KEY}`);
  expect(field.value).toBe("Use this\n");
  await press("Save privately");
  expect(field.value).toMatch(/^Use this\nGITHUB_TOKEN \(saved in `\/keys\/abc`/);
  await paste(KEY);
  await press("Drop");
  expect(field.value).not.toContain(KEY);
  await paste(KEY);
  await press("Paste as is");
  expect(field.value).toContain(KEY);
  // What React holds, and would send.
  expect(field.parentElement!.querySelector("[aria-hidden]")!.textContent!.trim()).toBe(field.value.trim());
  expect(container.querySelector("[data-pasted-keys]")).toBeNull();
});
