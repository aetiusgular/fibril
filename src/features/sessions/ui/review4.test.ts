// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { asideMessages } from "../model/putAside";
import { Composer } from "./Composer";

vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));

it("keeps a message put aside in the list when its files cannot be read just now", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async (command: string) => { if (command === "inspect_paths") throw new Error("The disk is not there"); } });
  // As another window or a restart finds it.
  localStorage.setItem("fibril.aside", JSON.stringify([{ id: "1", text: "look at this", files: ["/Volumes/usb/shot.png"], at: 1 }]));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(createElement(Composer, {
    focused: false, harness: "claude", model: "", runtimeMode: "supervised", executionCwd: "~", hideTopBar: true,
    onFocus: vi.fn(), onCwdChange: vi.fn(), onModelChange: vi.fn(), onRuntimeModeChange: vi.fn(), onSubmit: vi.fn(),
  })));
  const press = (words: string) => act(async () => { [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(words))!.click(); });
  await press("1 message put aside");
  await press("look at this");
  await act(async () => { for (let at = 0; at < 20; at += 1) await new Promise((done) => setTimeout(done, 0)); });
  const problem = document.querySelector("[role=alert]")?.textContent;
  const left = asideMessages().map(({ files }) => files);
  act(() => root.unmount());
  vi.unstubAllGlobals();
  expect(problem).toMatch(/could not be read again/);
  expect(left).toEqual([["/Volumes/usb/shot.png"]]);
});
