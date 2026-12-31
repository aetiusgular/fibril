// @vitest-environment happy-dom
// The quick window is a page of its own: what it knows of agents and models comes with the catalog event.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { QuickComposer } from "./QuickComposer";

const heard = vi.hoisted(() => new Map<string, (event: object) => void>());
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(async () => undefined), listen: vi.fn(async (name: string, call: (event: object) => void) => { heard.set(name, call); return () => {}; }) }));
vi.mock("./useQuickPickerMotion", () => ({ useQuickPickerMotion: () => {} }));
vi.mock("./QuickWorkspaceControls", () => ({ QuickWorkspaceControls: () => null }));
vi.mock("./QuickProjectIcon", () => ({ QuickProjectIcon: () => null, loadQuickProjectAppearance: () => ({}) }));
vi.mock("./QuickModelSelector", () => ({ QuickModelSelector: () => null }));
vi.mock("./useQuickAttachments", () => ({ useQuickAttachments: () => ({ files: [], clear: () => {} }) }));
vi.mock("../model/quickComposer", async (actual) => ({ ...(await actual<object>()), loadQuickProjects: () => ["/tmp/project"] }));

it("1: the quick window finds the name that the person typed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(createElement(QuickComposer, { onShown: () => {} })));
  await act(async () => heard.get("quick_composer_catalog")!({ payload: {
    models: { claude: [{ id: "haiku", name: "Haiku 4.5", harness: "claude" }, { id: "opus", name: "Opus 5.6", harness: "claude" }] }, availableHarnesses: ["claude"],
  } }));
  const box = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Tests by @Haiku-4.5");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  const call = vi.mocked(invoke).mock.calls.find(([command]) => command === "quick_composer_submit");
  expect(call?.[1]).toMatchObject({ request: { prompt: "Tests by @Haiku-4.5", names: ["Haiku-4.5"] } });
});
