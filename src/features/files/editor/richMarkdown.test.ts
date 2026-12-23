// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { matchBlocks, richExtensions, RichSource } from "./richMarkdown";

let editor: Editor;
function open(source: string) {
  editor = new Editor({ extensions: richExtensions() });
  const rich = new RichSource(editor.markdown!, editor.schema);
  const doc = rich.read(source);
  if (doc) editor.commands.setContent(doc, { emitUpdate: false });
  return { rich, doc, text: () => rich.write(editor.state.doc) };
}
afterEach(() => editor?.destroy());
/** Puts text at the end of the block that holds `find`. */
function typeAfter(find: string, text: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(find)) at = pos + node.text.indexOf(find) + find.length;
  });
  if (at < 0) throw new Error(`"${find}" is not there`);
  editor.view.dispatch(editor.state.tr.insertText(text, at));
}

const ODD = `---
title: derm
tags: [a, b]
---

# derm 0.3.0
This release makes *the gate* quieter,
as long as \`ls\` is __inside__ a VM & <host>.


Setext heading
==============

* star
* list
    * nested four spaces

1) one
2) two

- [x] done
- [ ] open

| a | b |
|---|:-:|
| 1 | 2 |

<details>
<summary>More</summary>
</details>

See [the docs][docs] and a footnote[^1].

~~~sh
brew install derm
~~~

***

snake_case and 5 * 3 & more

[docs]: https://example.com
[^1]: Here.
`;

describe("the rich Markdown source", () => {
  it("writes a file back exactly when nothing changed", () => {
    expect(open(ODD).text()).toBe(ODD);
  });
  it("changes only the block that was edited", () => {
    const { text } = open(ODD);
    typeAfter("snake_case", "_too");
    expect(text()).toBe(ODD.replace("snake_case and", "snake_case_too and"));
  });
  it("keeps HTML, front matter and named links as they are", () => {
    const { doc } = open(ODD);
    const raw = doc!.content!.filter((node) => node.type === "rawBlock").map((node) => node.attrs!.source as string);
    expect(raw[0]).toContain("title: derm");
    expect(raw.join("\n")).toContain("<summary>More</summary>");
    expect(raw.join("\n")).toContain("[the docs][docs]");
  });
  it("ticks one box and leaves its neighbours", () => {
    const { text } = open("Before\n\n- [x] done\n- [ ] open\n\n* other\n");
    let at = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "taskItem" && !node.attrs.checked) at = pos;
    });
    editor.view.dispatch(editor.state.tr.setNodeAttribute(at, "checked", true));
    expect(text()).toBe("Before\n\n- [x] done\n- [x] open\n\n* other\n");
  });
  it("adds and removes blocks without touching the rest", () => {
    const { text } = open("# One\ntext\n\n\n* a\n\nend\n");
    editor.commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "first" }] });
    expect(text()).toBe("first\n\n# One\ntext\n\n\n* a\n\nend\n");
    editor.commands.setContent({ type: "doc", content: editor.getJSON().content!.slice(0, 2) }, { emitUpdate: false });
    expect(text()).toBe("first\n\n# One\n");
  });
  it("leaves plain characters plain in an edited block", () => {
    const { text } = open("a\n");
    typeAfter("a", " & b < c, snake_case, x[0], ~/dev");
    expect(text()).toBe("a & b < c, snake_case, x[0], ~/dev\n");
  });
  it("still guards characters that would mean something", () => {
    const { text, rich } = open("a\n");
    typeAfter("a", " *not bold* <b>");
    const written = text();
    const again = rich.read(written)!;
    expect(editor.schema.nodeFromJSON(again).textContent).toBe("a *not bold* <b>");
  });
  it("starts an empty file and ends it with a line", () => {
    const { text } = open("");
    editor.commands.insertContent("hello");
    expect(text()).toBe("hello\n");
  });
  it("keeps a file with no line at its end that way", () => {
    const { text } = open("one\n\ntwo");
    typeAfter("one", "!");
    expect(text()).toBe("one!\n\ntwo");
  });
  it("matches moved and repeated blocks in order", () => {
    expect([...matchBlocks([["a"], ["b"], ["c"]], ["a", "x", "c"])]).toEqual([[0, 0], [2, 2]]);
    expect([...matchBlocks([["a"], ["b", "b2"], ["c"]], ["n", "b", "b2", "m"])]).toEqual([[1, 1]]);
  });
});
