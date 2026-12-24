// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TAB_GROUP_COLORS, tabGroupColor } from "../../features/workspace/model/tabGroups";
import { useProjectMenu } from "./useProjectMenu";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []), convertFileSrc: (path: string) => path }));

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

function open(chat: boolean, path = "/code/gate-kit") {
  let menu!: ReturnType<typeof useProjectMenu>;
  const Host = () => { menu = useProjectMenu({ chat }); return menu.element; };
  act(() => root.render(createElement(Host)));
  act(() => menu.open(path, 10, 10));
  return document.querySelector<HTMLElement>('[role="menu"]')!;
}

it("offers only what the chat layout shows", () => {
  const text = open(true).textContent!;
  expect(text).toContain("Pin project");
  expect(text).toContain("Project logo");
  // Characters and groups are drawn on the older layouts' rail only.
  expect(text).not.toContain("Mascot");
  expect(text).not.toContain("Move to group");
});

it("marks the color the project has, picked or not", () => {
  const swatch = open(true).querySelectorAll<HTMLButtonElement>('[aria-label^="Color "]');
  const own = TAB_GROUP_COLORS.indexOf(tabGroupColor("gate-kit") as (typeof TAB_GROUP_COLORS)[number]);
  expect([...swatch].map((entry) => entry.getAttribute("aria-pressed") === "true").indexOf(true)).toBe(own);
});

it("leaves the older layouts' menu as it was", () => {
  const text = open(false).textContent!;
  expect(text).toContain("Mascot");
  expect(text).toContain("Move to group");
});

it("leaves out what needs the folder on this computer, for a project on another one", () => {
  expect(open(true).textContent).toMatch(/Reveal in|Open Containing Folder/);
  act(() => root.unmount());
  root = createRoot(box);
  const text = open(true, "remote://env/home/ada/kit").textContent!;
  expect(text).toContain("Pin project");
  expect(text).not.toMatch(/Reveal in|Open Containing Folder|Open in editor/);
});
