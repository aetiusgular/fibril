// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShellContext } from "../../chat-shell/ui/ShellContext";
import { AccessPicker } from "./AccessPicker";

// ACP says an agent MAY ask before it runs a tool, so the app cannot promise
// it for one that was added by its command. OpenCode, for one, never does by
// default: it wrote a file and ran a command in a chat set to "Ask first".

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

async function open(agentAsks: boolean, value: "supervised" | "auto" = "supervised", busy = false) {
  const picker = createElement(AccessPicker, { value, onChange: () => {}, unsandboxed: true, agentAsks, busy });
  await act(async () => root.render(createElement(ShellContext.Provider, { value: {} as never }, picker)));
  const button = container.querySelector<HTMLButtonElement>("[data-access-picker-trigger]")!;
  await act(async () => button.click());
  const menu = document.querySelector("[data-access-picker]")!;
  return { button, menu, rows: [...menu.querySelectorAll('[role="option"]')].map((row) => row.textContent ?? "") };
}

describe("the access menu of an agent added by its command", () => {
  it("does not promise that it asks first", async () => {
    const { button, menu, rows } = await open(true);
    expect(button.textContent).toBe("When it asks");
    expect(button.title).not.toContain("Ask before commands");
    expect(rows.join(" ")).not.toContain("Ask before commands");
    expect(rows).toHaveLength(3);
    expect(menu.textContent).toContain("An added agent decides itself when to ask");
  });
  it("still shows Auto when a chat is already in it", async () => {
    expect((await open(true, "auto")).rows).toHaveLength(4);
  });
  it("keeps the promise for the agents the app sets up", async () => {
    const { button, menu, rows } = await open(false);
    expect(button.textContent).toBe("Ask first");
    expect(rows).toHaveLength(4);
    expect(menu.textContent).toContain("Ask before commands and file changes.");
    expect(menu.textContent).not.toContain("decides itself");
  });
  it("says in plain words what Never ask does, and that it counts at once", async () => {
    const { menu, rows } = await open(false, "supervised", true);
    expect(rows.at(-1)).toBe("Never askRuns commands and changes files without a question.");
    expect(menu.textContent).toContain("Never ask counts at once.");
    expect(menu.textContent).not.toContain("next turn");
  });
});
