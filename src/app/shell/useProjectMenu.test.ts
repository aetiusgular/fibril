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

function open(path = "/code/gate-kit") {
  let menu!: ReturnType<typeof useProjectMenu>;
  const Host = () => { menu = useProjectMenu({}); return menu.element; };
  act(() => root.render(createElement(Host)));
  act(() => menu.open(path, 10, 10));
  return document.querySelector<HTMLElement>('[role="menu"]')!;
}

it("offers what can be done with a project", () => {
  const text = open().textContent!;
  expect(text).toContain("Pin project");
  expect(text).toContain("Project logo");
  expect(text).not.toContain("Mascot");
  expect(text).not.toContain("Move to group");
});

it("marks the color the project has, picked or not", () => {
  const swatch = open().querySelectorAll<HTMLButtonElement>('[aria-label^="Color "]');
  const own = TAB_GROUP_COLORS.indexOf(tabGroupColor("gate-kit") as (typeof TAB_GROUP_COLORS)[number]);
  expect([...swatch].map((entry) => entry.getAttribute("aria-pressed") === "true").indexOf(true)).toBe(own);
});

it("leaves out what needs the folder on this computer, for a project on another one", () => {
  expect(open().textContent).toMatch(/Reveal in|Open Containing Folder/);
  act(() => root.unmount());
  root = createRoot(box);
  const text = open("remote://env/home/ada/kit").textContent!;
  expect(text).toContain("Pin project");
  expect(text).not.toMatch(/Reveal in|Open Containing Folder|Open in editor/);
});
