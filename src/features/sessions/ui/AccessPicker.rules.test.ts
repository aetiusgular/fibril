// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ShellContext } from "../../chat-shell/ui/ShellContext";
import type { RuntimeMode } from "../model/session";
import { AccessPicker } from "./AccessPicker";

// "Allow all commands in this chat" leaves the mode at "Ask first", which is
// then no longer the whole truth.

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function show(allowed: string[], value: RuntimeMode = "supervised") {
  const onOpen = vi.fn();
  const picker = createElement(AccessPicker, { value, onChange: () => {}, rules: { allowed, onOpen } });
  await act(async () => root.render(createElement(ShellContext.Provider, { value: {} as never }, picker)));
  const button = container.querySelector<HTMLButtonElement>("[data-access-picker-trigger]")!;
  return { button, onOpen };
}

it("says that something in this chat is allowed without asking, and leads there", async () => {
  const { button, onOpen } = await show(["bash"]);
  expect(button.textContent).toBe("Ask first, 1 rule");
  expect(button.title).toContain("Runs without asking in this chat: bash.");
  await act(async () => button.click());
  const row = document.querySelector<HTMLButtonElement>("[data-access-rules]")!;
  expect(row.textContent).toContain("Runs without asking in this chat");
  expect(row.textContent).toContain("bash");
  await act(async () => row.click());
  expect(onOpen).toHaveBeenCalledOnce();
  expect(document.querySelector("[data-access-picker]")).toBeNull();
});

it("counts more than one", async () => {
  expect((await show(["bash", "edit"])).button.textContent).toBe("Ask first, 2 rules");
});

it("says nothing of it without a rule, or where nothing asks anyway", async () => {
  expect((await show([])).button.textContent).toBe("Ask first");
  const { button } = await show(["bash"], "full-access");
  expect(button.textContent).toBe("Never ask");
  await act(async () => button.click());
  expect(document.querySelector("[data-access-rules]")).toBeNull();
});
