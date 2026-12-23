// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import { installPlainFields } from "./plainFields";

let remove: () => void;
beforeEach(() => { remove = installPlainFields(); });
afterEach(() => { remove(); document.body.innerHTML = ""; });

function focused(html: string): Element {
  document.body.innerHTML = html;
  const field = document.body.firstElementChild as HTMLElement;
  field.focus();
  field.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  return field;
}
const said = (field: Element) => ["autocorrect", "autocapitalize", "spellcheck"].map((name) => field.getAttribute(name));

it("keeps macOS from correcting a one-line field", () => {
  expect(said(focused('<input aria-label="Find a model">'))).toEqual(["off", "off", "false"]);
});

it("leaves a field alone that says what it wants", () => {
  expect(said(focused('<input autocorrect="on" spellcheck="true">'))).toEqual(["on", "off", "true"]);
});

it("does not touch prose", () => {
  expect(said(focused("<textarea></textarea>"))).toEqual([null, null, null]);
});
