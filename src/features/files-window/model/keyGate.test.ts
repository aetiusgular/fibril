// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimKeys, keysFor } from "./keyGate";

const press = (target: EventTarget, key: string, more: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  return event;
};
let release = () => {};
afterEach(() => { release(); release = () => {}; document.body.innerHTML = ""; });

describe("keys while a window lies over the app", () => {
  const behind = vi.fn();
  window.addEventListener("keydown", behind, true);
  const setUp = () => {
    behind.mockClear();
    document.body.innerHTML = '<textarea id="chat"></textarea><div id="panel"><div id="list"><input id="name"></div></div><div role="menu" id="menu"></div>';
    return Object.fromEntries(["chat", "panel", "list", "name", "menu"].map((id) => [id, document.getElementById(id)!])) as Record<string, HTMLElement>;
  };

  it("reach the app when no window is open", () => {
    press(setUp().chat, "t", { metaKey: true });
    expect(behind).toHaveBeenCalledTimes(1);
  });

  it("go to the part with the focus, then outwards, and never to the app", () => {
    const { panel, list, name } = setUp();
    const order: string[] = [];
    keysFor(name, () => order.push("name"));
    keysFor(list, (event) => { order.push("list"); if (event.key === "Enter") event.preventDefault(); });
    keysFor(panel, () => order.push("panel"));
    release = claimKeys(panel);
    expect(press(name, "a").defaultPrevented).toBe(false);
    expect(order).toEqual(["name", "list", "panel"]);
    order.length = 0;
    press(name, "Enter");
    expect(order).toEqual(["name", "list"]);
    expect(behind).not.toHaveBeenCalled();
  });

  it("go to the window even when the focus was lost to the page behind", () => {
    const { chat, panel } = setUp();
    const seen = vi.fn();
    keysFor(panel, seen);
    release = claimKeys(panel);
    press(chat, "Escape");
    expect(seen).toHaveBeenCalledTimes(1);
    expect(behind).not.toHaveBeenCalled();
  });

  it("leave zoom, an open menu and a word being composed alone", () => {
    const { panel, menu, name } = setUp();
    const seen = vi.fn();
    keysFor(panel, seen);
    release = claimKeys(panel);
    press(panel, "=", { metaKey: true });
    press(menu, "ArrowDown");
    expect(behind).toHaveBeenCalledTimes(2);
    press(name, "Enter", { isComposing: true });
    expect(seen).not.toHaveBeenCalled();
    release();
    press(panel, "Escape");
    expect(seen).not.toHaveBeenCalled();
  });
});
