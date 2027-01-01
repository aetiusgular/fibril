// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import source from "./pageScript.js?raw";
import type { PageAsk, PageTold } from "../model/pageCalls";

let ask: (one: PageAsk) => PageTold;
beforeEach(() => {
  document.body.innerHTML = "";
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  ask = (0, eval)(source)();
});
/** The person clicks an element while pointing. */
function point(el: Element) {
  document.elementFromPoint = () => el;
  ask({ do: "pick" });
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  Object.defineProperty(click, "isTrusted", { value: true });
  el.dispatchEvent(click);
  return ask({ do: "picked" }).picked!;
}

const typing = (...all: Element[]) => { for (const one of all) Object.defineProperty(one, "isContentEditable", { value: true, configurable: true }); };

it("says the label of an editor, and keeps the words around it", () => {
  document.body.innerHTML = '<div><p>Around</p><div class="editor" role="textbox" aria-label="Your answer" contenteditable="true"><p>hunter2</p></div></div>';
  const editor = document.querySelector(".editor")!;
  typing(editor, editor.querySelector("p")!);
  expect(point(editor)).toMatchObject({ what: 'textbox "Your answer"', path: "div > div.editor" });
  const all = point(document.querySelector("div")!);
  expect(all.code).toContain("<p>Around</p>");
  expect(JSON.stringify(all)).not.toContain("hunter2");
});

it("keeps the place short with long class names too, and uses an id of a usual length", () => {
  document.body.innerHTML = '<main id="shop"><button>Buy</button></main>';
  const button = document.querySelector("button")!;
  expect(point(button).path).toBe("#shop > button");
  button.className = "a".repeat(5_000);
  expect(point(button).path.length).toBeLessThanOrEqual(400);
});

it("leaves out what Fibril itself draws over the page", () => {
  document.body.innerHTML = "<p>Words</p>";
  const all = point(document.documentElement);
  expect(all.code).toContain("<p>Words</p>");
  expect(all.code).not.toContain("2147483647");
});
