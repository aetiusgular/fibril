// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { caretSnapshot } from "./insertAtCaret";
import { LiveText } from "./liveText";

let field: HTMLTextAreaElement;
let inputs = 0;

function box(value: string, start = value.length, end = start): LiveText {
  field.value = value;
  field.setSelectionRange(start, end);
  return new LiveText(field, caretSnapshot(field));
}

/** What the user does between two texts. */
function edit(value: string, caret = value.length) {
  field.value = value;
  field.setSelectionRange(caret, caret);
}

beforeEach(() => {
  field = document.createElement("textarea");
  document.body.append(field);
  inputs = 0;
  field.addEventListener("input", () => (inputs += 1));
});
afterEach(() => field.remove());

describe("LiveText", () => {
  it("grows at the caret and gives way to the full transcript", () => {
    const live = box("Fix  please", 4);
    live.show("the log in");
    expect(field.value).toBe("Fix the log in please");
    live.show("the login bug");
    expect(field.value).toBe("Fix the login bug please");
    expect(field.selectionStart).toBe(17);
    live.finish("The login bug.");
    expect(field.value).toBe("Fix The login bug. please");
    expect(inputs).toBe(3);
  });

  it("says nothing twice", () => {
    const live = box("");
    live.show("hello");
    live.show("hello");
    expect(inputs).toBe(1);
  });

  it("replaces a selection, and puts it back when nothing is kept", () => {
    const live = box("one two three", 4, 7);
    live.show("");
    expect(field.value).toBe("one two three");
    live.show("2");
    expect(field.value).toBe("one 2 three");
    live.drop();
    expect(field.value).toBe("one two three");
  });

  it("moves along when the user types before or after it", () => {
    const live = box("b");
    live.show("spoken");
    edit("a b spoken", 2);
    live.show("spoken words");
    expect(field.value).toBe("a b spoken words");
    // The caret stays where the user works.
    expect(field.selectionStart).toBe(2);
    edit("a b spoken words, typed");
    live.show("spoken words here");
    expect(field.value).toBe("a b spoken words here, typed");
  });

  it("keeps what the user changed inside it and adds only what comes after", () => {
    const live = box("");
    live.show("load quinn on");
    edit("load Qwen on", 9);
    live.show("load quinn on the rig");
    expect(field.value).toBe("load Qwen on the rig");
    live.finish("Load Quinn on the rig now.");
    expect(field.value).toBe("load Qwen on the rig now.");
  });

  it("leaves changed words in the box when the recording is dropped", () => {
    const live = box("");
    live.show("load quinn");
    edit("load Qwen", 9);
    live.show("load quinn on the");
    live.drop();
    expect(field.value).toBe("load Qwen");
  });

  it("notices that the app emptied the box", () => {
    const live = box("");
    expect(live.gone).toBe(false);
    live.show("send this");
    expect(live.gone).toBe(false);
    field.value = "";
    expect(live.gone).toBe(true);
  });
});
