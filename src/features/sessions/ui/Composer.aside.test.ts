// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ShellContext, type ShellContextValue } from "../../chat-shell/ui/ShellContext";
import { setComposerFiles } from "../model/draftCache";
import { asideMessages, putAside } from "../model/putAside";
import type { Attachment } from "../model/session";
import { type HarnessAvailability, setHarnessAvailability } from "../../../integrations/harness/core/availabilityState";
import { Composer } from "./Composer";

vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));

const KEY = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;
const LONG = "a line\n".repeat(6_000);
let calls: Record<string, (args: Record<string, unknown>) => unknown>;
let clean: () => void = () => {};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  setComposerFiles("chat", []);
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

const picture = (id = "p") => ({ id, name: "shot.png", mimeType: "image/png", kind: "image", size: 3, data: "AAA", keep: true }) as Attachment;
const alert = () => document.querySelector("[role=alert]")?.textContent ?? "";
/** Opens a box with a picture in it, as one that was pasted. */
const withPicture = async (extra: Record<string, unknown> = {}) => {
  setComposerFiles("chat", [picture()]);
  return mount({ sessionId: "chat", initialDraft: "look at this", onDraftChange: vi.fn(), ...extra });
};

it("writes a pasted picture to disk before the message is put aside", async () => {
  const wrote = vi.fn(() => "/tmp/shot.png");
  calls.write_attachment = wrote;
  const view = await withPicture();
  await view.key("s", { metaKey: true });
  await settle();
  expect(wrote).toHaveBeenCalledExactlyOnceWith({ name: "shot.png", data: "AAA", keep: true });
  expect(asideMessages()).toMatchObject([{ text: "look at this", files: ["/tmp/shot.png"] }]);
  expect(view.field().value).toBe("");
  expect(view.host.querySelector("img[src*='AAA']")).toBeNull();
});

it("keeps the message in the box and says so when the picture cannot be written", async () => {
  calls.write_attachment = () => { throw new Error("disk full"); };
  const view = await withPicture();
  await view.key("s", { metaKey: true });
  await settle();
  expect(alert()).toMatch(/message stays here.*disk full/);
  expect(asideMessages()).toEqual([]);
  expect(view.field().value).toBe("look at this");
  expect(view.host.querySelector("img[src*='AAA']")).not.toBeNull();
  putAside("half a thought", []);
  await settle();
  await view.press("1 message put aside");
  await view.press("half a thought");
  await settle();
  expect(asideMessages()).toHaveLength(1);
  expect(view.field().value).toBe("look at this");
});

it("puts aside once, and sends nothing, when more is pressed while the picture is written", async () => {
  let written: (path: string) => void = () => {};
  calls.write_attachment = () => new Promise<string>((done) => { written = done; });
  const view = await withPicture();
  await view.key("s", { metaKey: true });
  await view.key("s", { metaKey: true });
  await view.key("Enter");
  await act(async () => written("/tmp/shot.png"));
  await settle();
  expect(asideMessages()).toHaveLength(1);
  expect(view.onSubmit).not.toHaveBeenCalled();
  expect(view.field().value).toBe("");
});

it("keeps what was pasted while the picture was written", async () => {
  const written: ((path: string) => void)[] = [];
  calls.write_attachment = () => new Promise<string>((done) => { written.push(done); });
  const view = await withPicture();
  await view.key("s", { metaKey: true });
  await view.paste(LONG);
  await settle();
  await act(async () => written[0]("/tmp/shot.png"));
  await settle();
  expect(asideMessages()).toEqual([]);
  await act(async () => written[1]("/tmp/pasted-text.txt"));
  await settle();
  expect(view.host.querySelector("img[src*='AAA']")).not.toBeNull();
  expect(view.host.textContent).toContain("pasted-text.txt");
});

it("says why the files of a message stay aside, and gives its words", async () => {
  putAside("read this", [{ ...picture(), path: "/shot.png" }]);
  const view = await mount({ harness: "fx" });
  await view.press("1 message put aside");
  await view.press("read this");
  await settle();
  expect(alert()).toContain("fx takes no files here");
  expect(view.field().value).toBe("read this");
  expect(asideMessages()).toHaveLength(1);
});

it("offers no file for a key on another machine", async () => {
  const save = vi.fn();
  calls.private_key_save = save;
  const view = await mount({ remoteSession: true });
  await view.paste(`use this\n${KEY}`);
  const held = () => view.host.querySelector("[data-pasted-keys]");
  expect([...held()!.querySelectorAll("button")].map((one) => one.textContent)).toEqual(["Paste as is", "Drop"]);
  await view.press("Paste as is");
  expect(view.field().value).toBe(`use this\n${KEY}`);
  expect(held()).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it("makes a long paste a file after a path or later in the words, and not after a command", async () => {
  calls.write_attachment = () => "/tmp/pasted-text.txt";
  for (const [draft, file] of [["/btw", false], ["  /btw why: ", false], ["/plan ", false], ["/Users/me/log.txt says ", true], ["not /btw ", true], ["", true]] as const) {
    const view = await mount({ initialDraft: draft });
    view.field().setSelectionRange(draft.length, draft.length);
    await view.paste(LONG);
    await settle();
    expect(view.host.textContent!.includes("pasted-text.txt"), draft).toBe(file);
    clean();
    clean = () => {};
  }
});

it("goes on to a new chat with Cmd+Enter once the message was taken", async () => {
  calls.write_attachment = () => "/tmp/pasted-text.txt";
  const newChatLike = vi.fn();
  const view = await mount({}, { newChatLike });
  await view.paste(LONG);
  await settle();
  await view.key("Enter", { metaKey: true });
  await settle();
  expect(newChatLike).toHaveBeenCalledTimes(1);
});

it("lists models first after /compare with nothing after the @", async () => {
  calls.notes_list = () => [];
  calls.list_project_files = () => [{ name: "a.ts", path: "/repo/a.ts", relative: "a.ts" }];
  const view = await mount({ hideTopBar: false, cwd: "/repo", executionCwd: "/repo" });
  const type = (text: string) => act(async () => {
    const field = view.field();
    field.value = text;
    field.setSelectionRange(text.length, text.length);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const first = () => view.host.querySelector("[data-mention-picker] [role=option]")?.textContent ?? "";
  setHarnessAvailability({ claude: true } as HarnessAvailability);
  await type("/compare @");
  await settle();
  expect(first()).toMatch(/Model$/);
  await type("look at @");
  await settle();
  expect(first()).not.toMatch(/Model$/);
});
