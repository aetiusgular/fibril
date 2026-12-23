import { Extension, Node, type AnyExtension, type JSONContent } from "@tiptap/core";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import type { Node as DocNode, Schema } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";

type Token = { type: string; raw: string; tokens?: Token[]; items?: Token[]; header?: Token[] | boolean; rows?: Token[][] };

/** A piece of the file the rich view cannot hold, such as HTML or front matter. It is shown as it is and written back untouched. */
export const RawBlock = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({ source: { default: "" } }),
  parseHTML: () => [{ tag: "pre[data-raw-block]", getAttrs: (node) => ({ source: (node as HTMLElement).textContent ?? "" }) }],
  renderHTML: ({ node }) => ["pre", { "data-raw-block": "", title: "Edit this part in Source" }, String(node.attrs.source)],
  renderMarkdown: (node) => String(node.attrs?.source ?? ""),
});

/** A line that is only wrapped in the file reads on as one line, as it does in a preview. The file keeps its own wrapping. */
const SoftBreaks = Extension.create({
  name: "softBreaks",
  addProseMirrorPlugins: () => {
    const find = (doc: DocNode) => {
      const breaks: Decoration[] = [];
      doc.descendants((node, pos, parent) => {
        if (!node.isText || parent?.type.spec.code) return;
        for (let at = node.text!.indexOf("\n"); at >= 0; at = node.text!.indexOf("\n", at + 1)) breaks.push(Decoration.inline(pos + at, pos + at + 1, { class: "soft-break" }));
      });
      return DecorationSet.create(doc, breaks);
    };
    const plugin: Plugin<DecorationSet> = new Plugin<DecorationSet>({
      state: { init: (_, state) => find(state.doc), apply: (change, before) => (change.docChanged ? find(change.doc) : before) },
      props: { decorations: (state) => plugin.getState(state) },
    });
    return [plugin];
  },
});

export function richExtensions(more: AnyExtension[] = [], image: AnyExtension = Image): AnyExtension[] {
  return [
    StarterKit.configure({ link: { openOnClick: false, autolink: false }, underline: false, codeBlock: { enableTabIndentation: true } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    image,
    RawBlock,
    SoftBreaks,
    Markdown,
    ...more,
  ];
}

const FRONT = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n+|$)/;
const FENCED = new Set(["code", "codespan"]);

function some(token: Token, test: (token: Token) => boolean): boolean {
  if (test(token)) return true;
  if (FENCED.has(token.type)) return false;
  // A table cell also has a `header`, and there it is true or false.
  const inside = [token.tokens, token.items, token.header, token.rows?.flat()].flatMap((list) => (Array.isArray(list) ? list : []));
  return inside.some((child) => some(child, test));
}
const html = (token: Token) => token.type === "html" || token.type === "def";
/** `[text][name]` reads its address from elsewhere in the file, which a block on its own does not have. */
const byName = (token: Token) => (token.type === "link" || token.type === "image") && token.raw.startsWith(token.type === "link" ? "[" : "![") && !/\]\([\s\S]*\)$/.test(token.raw);

type Block = { raw: string; nodes: JSONContent[]; plain: string[] };

/** Optional backslashes and entities the writer adds. Each is dropped only when the text still reads the same without it. */
const TIDY: ((text: string) => string)[] = [
  (text) => text.replace(/&(amp|lt|gt);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">" })[name] as string),
  (text) => text.replace(/&lt;/g, "<"),
  (text) => text.replace(/&gt;/g, ">"),
  (text) => text.replace(/&amp;/g, "&"),
  (text) => text.replace(/\\([_[\]~*`])/g, "$1"),
  ...["_", "[", "]", "~", "*", "`"].map((mark) => (text: string) => text.split(`\\${mark}`).join(mark)),
];

/** Reads a Markdown file into blocks and writes it back, changing only the blocks that were edited. */
export class RichSource {
  private blocks: Block[] = [];
  private tail = "";
  private written = new WeakMap<DocNode, { plain: string; tidy?: string }>();
  private manager: MarkdownManager;
  private schema: Schema;
  constructor(manager: MarkdownManager, schema: Schema) {
    this.manager = manager;
    this.schema = schema;
  }

  /** The document to edit, or null when this file is only safe to edit as source. */
  read(source: string): JSONContent | null {
    this.blocks = [];
    this.tail = /\n*$/.exec(source)?.[0] ?? "";
    let rest = source;
    const lead = /^\n+/.exec(rest)?.[0] ?? "";
    rest = rest.slice(lead.length);
    const front = !lead ? FRONT.exec(rest)?.[0] : undefined;
    if (front) {
      this.add(front, true);
      rest = rest.slice(front.length);
    }
    const tokens = this.manager.instance.lexer(rest) as unknown as Token[];
    if (tokens.map((token) => token.raw).join("") !== rest) return null;
    for (const token of tokens) {
      const last = this.blocks[this.blocks.length - 1];
      if (token.type === "space") {
        if (last) last.raw += token.raw;
        continue;
      }
      // Two pieces with no blank line between them are one to the reader.
      this.add(token.raw, some(token, (one) => html(one) || byName(one)));
    }
    if (lead && this.blocks[0]) this.blocks[0].raw = lead + this.blocks[0].raw;
    const content = this.blocks.flatMap((block) => block.nodes);
    return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
  }

  private add(raw: string, asIs: boolean) {
    const text = raw.replace(/\n+$/, "");
    let nodes: JSONContent[] = [];
    if (!asIs) {
      try {
        nodes = this.manager.parse(text).content ?? [];
        for (const node of nodes) {
          const made = this.schema.nodeFromJSON(node);
          made.check();
          // What the writer cannot say again would be lost by an edit nearby.
          if (!this.reads(this.plain(made), made)) nodes = [];
        }
      } catch {
        nodes = [];
      }
    }
    if (!nodes.length) nodes = [{ type: "rawBlock", attrs: { source: text } }];
    this.blocks.push({ raw, nodes, plain: nodes.map((node) => this.plain(this.schema.nodeFromJSON(node))) });
  }

  private entry(node: DocNode) {
    let entry = this.written.get(node);
    if (!entry) {
      entry = { plain: node.type.name === "rawBlock" ? `\0${String(node.attrs.source)}` : this.manager.renderNodeToMarkdown(node.toJSON() as JSONContent) };
      this.written.set(node, entry);
    }
    return entry;
  }
  private plain(node: DocNode): string {
    return this.entry(node).plain;
  }

  private tidy(node: DocNode): string {
    const entry = this.entry(node);
    if (entry.tidy !== undefined) return entry.tidy;
    let text = entry.plain.replace(/^\0/, "").replace(/^\n+|\n+$/g, "");
    if (node.type.name !== "rawBlock" && node.type.name !== "codeBlock" && /\\[_[\]~*`]|&(?:amp|lt|gt);/.test(text) && text.length < 60_000) {
      for (const change of TIDY) {
        const next = change(text);
        if (next !== text && this.reads(next, node)) text = next;
      }
    }
    return (entry.tidy = text);
  }
  private reads(text: string, node: DocNode): boolean {
    try {
      const tokens = this.manager.instance.lexer(text) as unknown as Token[];
      if (tokens.some((token) => some(token, html))) return false;
      const parsed = this.manager.parse(text).content ?? [];
      return parsed.length === 1 && this.schema.nodeFromJSON(parsed[0]).eq(node);
    } catch {
      return false;
    }
  }

  write(doc: DocNode): string {
    const now: DocNode[] = [];
    doc.forEach((node) => void now.push(node));
    while (now.length && blank(now[now.length - 1])) now.pop();
    const kept = matchBlocks(this.blocks.map((block) => block.plain), now.map((node) => this.plain(node)));
    let out = "";
    const put = (text: string) => {
      if (out && !out.endsWith("\n\n")) out = `${out.replace(/\n+$/, "")}\n\n`;
      out += text;
    };
    for (let at = 0, previous = -2; at < now.length; ) {
      const block = kept.get(at);
      if (block === undefined) {
        put(this.tidy(now[at]));
        previous = -2;
        at += 1;
        continue;
      }
      const { raw, plain } = this.blocks[block];
      // Next to the block it always followed, the space between them stays as it was.
      if (previous === block - 1) out += raw;
      else put(block ? raw.replace(/^\n+/, "") : raw);
      previous = block;
      at += plain.length;
    }
    return out ? out.replace(/\n*$/, "") + (this.blocks.length ? this.tail : "\n") : "";
  }
}
const blank = (node: DocNode) => node.type.name === "paragraph" && node.childCount === 0;

/** Which block starts at each place in `now`: the longest run of blocks that are still there, in order. */
export function matchBlocks(before: string[][], now: string[]): Map<number, number> {
  const fits = (block: number, at: number) => before[block].every((text, step) => now[at + step] === text);
  const found = new Map<number, number>();
  let top = 0;
  let start = 0;
  while (top < before.length && start < now.length && fits(top, start)) {
    found.set(start, top);
    start += before[top].length;
    top += 1;
  }
  let bottom = before.length;
  let end = now.length;
  while (bottom > top && end - before[bottom - 1].length >= start && fits(bottom - 1, end - before[bottom - 1].length)) {
    bottom -= 1;
    end -= before[bottom].length;
    found.set(end, bottom);
  }
  const rows = bottom - top;
  const columns = end - start;
  if (!rows || !columns || rows * columns > 4_000_000) return found;
  const best = Array.from({ length: rows + 1 }, () => new Uint32Array(columns + 1));
  const takes = (row: number, column: number) => start + column + before[top + row].length <= end && fits(top + row, start + column);
  for (let row = rows - 1; row >= 0; row -= 1)
    for (let column = columns - 1; column >= 0; column -= 1)
      best[row][column] = Math.max(best[row + 1][column], best[row][column + 1], takes(row, column) ? 1 + best[row + 1][column + before[top + row].length] : 0);
  for (let row = 0, column = 0; row < rows && column < columns; ) {
    if (takes(row, column) && best[row][column] === 1 + best[row + 1][column + before[top + row].length]) {
      found.set(start + column, top + row);
      column += before[top + row].length;
      row += 1;
    } else if (best[row + 1][column] >= best[row][column + 1]) row += 1;
    else column += 1;
  }
  return found;
}

