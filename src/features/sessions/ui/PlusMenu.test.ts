// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Popover } from "../../../shared/ui/Popover";
import { Beside, PlusGroup, PlusRow } from "./PlusMenu";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const line = (label: string) => createElement(PlusRow, { key: label, icon: null, label, hint: `About ${label}`, onClick: () => {} });
const group = (names: string[], more: { open?: boolean; onOpen?: (open: boolean) => void } = {}) =>
  act(async () => root.render(createElement(PlusGroup, { id: "g", icon: null, label: "Group", hint: "", open: false, onOpen: () => {}, ...more, children: names.map(line) })));

it("takes no more than a line for a row, and says why one cannot be used", async () => {
  await act(async () => root.render(createElement("div", null, line("Upload"), createElement(PlusRow, { icon: null, label: "Off", hint: "Not here", disabled: true, onClick: () => {} }))));
  const [upload, off] = host.querySelectorAll("button");
  expect(upload.textContent).toBe("Upload");
  expect(upload.title).toBe("About Upload");
  expect(off.textContent).toBe("OffNot here");
});

it("shows the only row of a group in its place, and nothing for an empty one", async () => {
  await group(["One"]);
  expect(host.textContent).toBe("One");
  await group([]);
  expect(host.textContent).toBe("");
});

it("opens beside its row, on a click or when the mouse rests there", async () => {
  vi.useFakeTimers();
  const onOpen = vi.fn();
  await group(["One", "Two"], { onOpen });
  expect(document.body.textContent).toBe("Group");
  const place = host.querySelector("button")!.parentElement!;
  const over = (type: string) => act(async () => place.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse" })));
  await over("pointerover");
  await over("pointerout");
  act(() => vi.advanceTimersByTime(500));
  expect(onOpen).not.toHaveBeenCalled();
  await over("pointerover");
  act(() => vi.advanceTimersByTime(500));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(true);
  await group(["One", "Two"], { open: true });
  const beside = document.querySelector<HTMLElement>('[role="group"][aria-label="Group"]')!;
  expect(beside.textContent).toBe("OneTwo");
  expect(["left", "right"]).toContain(beside.dataset.popoverSide);
});

it("lets every popover scroll what does not fit, unless it scrolls a part itself", async () => {
  const popover = (className?: string) => createElement(Popover, { anchor: { x: 1, y: 1 }, className, "aria-label": "it", children: "rows" });
  await act(async () => root.render(popover("p-1")));
  expect(document.querySelector('[aria-label="it"]')!.className).toContain("overflow-y-auto");
  await act(async () => root.render(popover("overflow-hidden")));
  expect(document.querySelector('[aria-label="it"]')!.className).not.toContain("overflow-y-auto");
  await act(async () => root.render(createElement(Beside, { level: 2, children: popover("p-1") })));
  expect(["left", "right"]).toContain(document.querySelector<HTMLElement>('[aria-label="it"]')!.dataset.popoverSide);
});
