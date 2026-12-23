import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState, type Editor, type NodeViewProps } from "@tiptap/react";
import Image from "@tiptap/extension-image";
import { Placeholder } from "@tiptap/extension-placeholder";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ShellIcon, type ShellIconName } from "../../chat-shell/ui/ShellIcon";
import { MarkdownFileImage } from "../../sessions/ui/AgentMarkdown";
import { LAYER } from "../../../shared/lib/layers";
import { Popover } from "../../../shared/ui/Popover";
import { pickFiles } from "../../../platform/tauri/fs";
import { isImagePath } from "../model/filePreview";
import { relativeTo } from "../model/relativeTo";
import { richExtensions, RichSource } from "../editor/richMarkdown";
import { ExplorerMenu, type ExplorerMenuItem } from "./ExplorerMenu";

type Block = { id: string; label: string; words?: string; run: (editor: Editor) => void };
/** Every kind of block, for the slash menu, the plus and the first drop-down. */
export const BLOCKS: Block[] = [
  { id: "text", label: "Body text", words: "paragraph", run: (editor) => editor.chain().focus().clearNodes().run() },
  { id: "h1", label: "Heading 1", words: "title", run: (editor) => editor.chain().focus().clearNodes().setHeading({ level: 1 }).run() },
  { id: "h2", label: "Heading 2", run: (editor) => editor.chain().focus().clearNodes().setHeading({ level: 2 }).run() },
  { id: "h3", label: "Heading 3", run: (editor) => editor.chain().focus().clearNodes().setHeading({ level: 3 }).run() },
  { id: "list", label: "Bulleted list", words: "ul", run: (editor) => editor.chain().focus().toggleBulletList().run() },
  { id: "numbers", label: "Numbered list", words: "ol ordered", run: (editor) => editor.chain().focus().toggleOrderedList().run() },
  { id: "checks", label: "Checklist", words: "todo task", run: (editor) => editor.chain().focus().toggleTaskList().run() },
  { id: "quote", label: "Quote", run: (editor) => editor.chain().focus().toggleBlockquote().run() },
  { id: "code", label: "Code", words: "fence snippet", run: (editor) => editor.chain().focus().toggleCodeBlock().run() },
  { id: "table", label: "Table", words: "grid", run: (editor) => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: "line", label: "Divider", words: "hr rule", run: (editor) => editor.chain().focus().setHorizontalRule().run() },
];
export function matchingBlocks(words: string): Block[] {
  const wanted = words.trim().toLowerCase();
  return BLOCKS.filter(({ label, words: more = "" }) => !wanted || `${label} ${more}`.toLowerCase().split(/\s+/).some((word) => word.startsWith(wanted)) || label.toLowerCase().startsWith(wanted));
}
const nameOf = (editor: Editor) =>
  editor.isActive("heading") ? `Heading ${editor.getAttributes("heading").level}` : editor.isActive("codeBlock") ? "Code" : editor.isActive("table") ? "Table" : editor.isActive("taskList") ? "Checklist" : editor.isActive("orderedList") ? "Numbered list" : editor.isActive("bulletList") ? "Bulleted list" : editor.isActive("blockquote") ? "Quote" : "Body text";

/** The words after a slash that starts the line the caret is in. */
function slashOf(editor: Editor): string | null {
  const { $from, empty } = editor.state.selection;
  if (!empty || $from.parent.type.name !== "paragraph" || $from.parentOffset !== $from.parent.content.size) return null;
  return /^\/([\w ]{0,20})$/.exec($from.parent.textContent)?.[1] ?? null;
}

/** A Markdown file as a page you write on. The file's own text stays the master: this reads it and hands back the new text. */
export function RichMarkdown({ text, path, cwd, active, onText, onSave, onRefuse, host, flushRef }: {
  text: string; path: string; cwd: string; active: boolean;
  onText: (text: string) => void; onSave: () => void;
  /** This file is only safe as source. */
  onRefuse: () => void;
  host: RefObject<HTMLDivElement | null>;
  /** Hands over what was typed in the last moment, before a save or a change of view. */
  flushRef: { current: () => void };
}) {
  const extensions = useMemo(() => richExtensions(
    [Placeholder.configure({ showOnlyCurrent: true, includeChildren: false, placeholder: ({ node }) => (node.type.name === "paragraph" ? "Type / for blocks" : node.type.name === "heading" ? "Heading" : "") })],
    Image.extend({ addNodeView: () => ReactNodeViewRenderer((props: NodeViewProps) => (
      <NodeViewWrapper data-rich-image className={props.selected ? "is-selected" : undefined}><MarkdownFileImage src={String(props.node.attrs.src ?? "")} alt={props.node.attrs.alt ?? undefined} title={props.node.attrs.title ?? undefined} path={path} root={cwd} /></NodeViewWrapper>
    )) }),
  ), [path, cwd]);
  const calls = useRef({ onText, onSave, onRefuse });
  calls.current = { onText, onSave, onRefuse };
  const source = useRef<RichSource | null>(null);
  const given = useRef<string | null>(null);
  const timer = useRef(0);
  const [slash, setSlash] = useState<{ words: string; x: number; y: number } | null>(null);
  const [row, setRow] = useState(0);
  const closed = useRef(false);
  const menu = useRef({ open: false, count: 0, pick: () => {}, move: (_by: number) => {} });

  const editor = useEditor({
    extensions,
    editorProps: {
      attributes: { class: "cs-rich cs-selectable", "aria-label": "Rich text", spellcheck: "false" },
      handleKeyDown: (_view, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && !event.shiftKey && !event.altKey) { event.preventDefault(); flushRef.current(); calls.current.onSave(); return true; }
        if (!menu.current.open) return false;
        if (event.key === "Escape") { closed.current = true; setSlash(null); return true; }
        if (!menu.current.count) return false;
        if (event.key === "ArrowDown") { menu.current.move(1); return true; }
        if (event.key === "ArrowUp") { menu.current.move(-1); return true; }
        if (event.key === "Enter" || event.key === "Tab") { menu.current.pick(); return true; }
        return false;
      },
      handleClick: (_view, _at, event) => {
        const link = (event.target as HTMLElement).closest?.("a[href]");
        if (!link || !(event.metaKey || event.ctrlKey)) return false;
        const href = link.getAttribute("href") ?? "";
        if (/^(https?|mailto):/i.test(href)) void openUrl(href);
        return true;
      },
    },
    onUpdate: () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => flushRef.current(), 120);
    },
    onTransaction: ({ editor: now }) => {
      const words = now.isFocused ? slashOf(now) : null;
      if (words === null) { closed.current = false; setSlash(null); return; }
      if (closed.current) return;
      const box = now.view.coordsAtPos(now.state.selection.from);
      setSlash((before) => { if (before?.words !== words) setRow(0); return { words, x: box.left, y: box.bottom + 6 }; });
    },
    onBlur: () => setSlash(null),
  }, [extensions]);

  flushRef.current = () => {
    if (!timer.current) return;
    window.clearTimeout(timer.current);
    timer.current = 0;
    if (!editor || editor.isDestroyed || !source.current) return;
    const next = source.current.write(editor.state.doc);
    if (next === given.current) return;
    given.current = next;
    calls.current.onText(next);
  };
  useEffect(() => () => flushRef.current(), [flushRef]);

  // The file as it is now: opened, changed on disk, or typed into as source.
  useEffect(() => {
    if (!editor || editor.isDestroyed || text === given.current) return;
    const reader = new RichSource(editor.markdown!, editor.schema);
    const doc = reader.read(text);
    if (!doc) { calls.current.onRefuse(); return; }
    source.current = reader;
    given.current = text;
    window.clearTimeout(timer.current);
    timer.current = 0;
    const { from, to } = editor.state.selection;
    editor.chain().setMeta("addToHistory", false).setContent(doc, { emitUpdate: false }).run();
    const end = editor.state.doc.content.size;
    if (editor.isFocused) editor.commands.setTextSelection({ from: Math.min(from, end), to: Math.min(to, end) });
  }, [editor, text]);
  useEffect(() => { if (active && editor && !editor.isDestroyed && !editor.isFocused) editor.commands.focus(undefined, { scrollIntoView: false }); }, [active, editor]);

  const found = slash ? matchingBlocks(slash.words) : [];
  const choose = useCallback((block: Block | undefined) => {
    if (!editor || !block) return;
    const { $from } = editor.state.selection;
    editor.chain().focus().deleteRange({ from: $from.start(), to: $from.end() }).run();
    block.run(editor);
    setSlash(null);
  }, [editor]);
  menu.current = { open: !!slash, count: found.length, pick: () => choose(found[row]), move: (by) => setRow((at) => (at + by + found.length) % found.length) };

  if (!editor) return null;
  return (
    <div className="flex h-full min-h-0 flex-col bg-cs-canvas font-sans text-cs-text">
      <RichToolbar editor={editor} path={path} />
      <div ref={host} data-rich-scroll className="cs-scroll min-h-0 flex-1 overflow-auto" onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); editor.commands.focus("end"); } }}>
        <EditorContent editor={editor} className="mx-auto w-full max-w-[704px] px-8 pb-40 pt-11" />
      </div>
      {slash && found.length ? (
        <Popover anchor={{ x: slash.x, y: slash.y }} width={200} aria-label="Blocks" role="listbox" layer={LAYER.popover} className="p-1 font-sans">
          {found.map((block, at) => (
            <div key={block.id} role="option" aria-selected={at === row} onMouseMove={() => setRow(at)} onMouseDown={(event) => { event.preventDefault(); choose(block); }} className={`flex h-7 cursor-default items-center rounded-md px-2 text-[13px] ${at === row ? "bg-cs-selected" : ""}`}>{block.label}</div>
          ))}
        </Popover>
      ) : null}
    </div>
  );
}

/** On its own, so a redraw during a press keeps the button that the press began on. */
function Tool({ label, icon, letter, on, off, run }: { label: string; icon?: ShellIconName; letter?: React.ReactNode; on?: boolean; off?: boolean; run: (event: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={on} disabled={off} onMouseDown={(event) => event.preventDefault()} onClick={run} className={`grid size-[26px] shrink-0 cursor-default place-items-center rounded-md text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local disabled:opacity-40 ${on ? "bg-cs-selected text-cs-text" : "text-cs-muted enabled:hover:bg-cs-selected/60 enabled:hover:text-cs-text"}`}>{icon ? <ShellIcon name={icon} size={15} /> : letter}</button>
  );
}

function RichToolbar({ editor, path }: { editor: Editor; path: string }) {
  const now = useEditorState({ editor, selector: ({ editor: at }) => ({ name: nameOf(at), bold: at.isActive("bold"), italic: at.isActive("italic"), strike: at.isActive("strike"), list: at.isActive("bulletList"), checks: at.isActive("taskList"), quote: at.isActive("blockquote"), link: at.isActive("link"), code: at.isActive("codeBlock"), table: at.isActive("table") }) });
  const [menu, setMenu] = useState<{ kind: "turn" | "add"; x: number; y: number } | null>(null);
  const [asking, setAsking] = useState<{ kind: "link" | "image"; box: DOMRect } | null>(null);
  const at = (event: React.MouseEvent<HTMLElement>) => event.currentTarget.getBoundingClientRect();
  const turn: ExplorerMenuItem[] = BLOCKS.slice(0, 9).map(({ id, label }) => ({ kind: "item", id, label, checked: label === now.name }));
  const add: ExplorerMenuItem[] = [
    ...BLOCKS.slice(4).map(({ id, label }): ExplorerMenuItem => ({ kind: "item", id, label })),
    ...(now.table ? [{ kind: "sep" as const }, { kind: "item" as const, id: "row", label: "Add a row" }, { kind: "item" as const, id: "column", label: "Add a column" }, { kind: "item" as const, id: "no-row", label: "Remove this row" }, { kind: "item" as const, id: "no-column", label: "Remove this column" }, { kind: "item" as const, id: "no-table", label: "Remove the table" }] : []),
  ];
  const pick = (id: string) => {
    setMenu(null);
    const chain = editor.chain().focus();
    if (id === "row") chain.addRowAfter().run();
    else if (id === "column") chain.addColumnAfter().run();
    else if (id === "no-row") chain.deleteRow().run();
    else if (id === "no-column") chain.deleteColumn().run();
    else if (id === "no-table") chain.deleteTable().run();
    else BLOCKS.find((block) => block.id === id)?.run(editor);
  };
  const rule = <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-cs-line" />;
  return (
    <div role="toolbar" aria-label="Formatting" className="flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-cs-line pl-2.5 pr-2 [scrollbar-width:none]">
      <button type="button" aria-haspopup="menu" aria-label={`Turn into, now ${now.name}`} onMouseDown={(event) => event.preventDefault()} onClick={(event) => setMenu({ kind: "turn", x: at(event).left, y: at(event).bottom + 4 })} className="flex h-[26px] shrink-0 cursor-default items-center gap-2 rounded-md px-2 text-[13px] text-cs-muted outline-none hover:bg-cs-selected/60 hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">{now.name}<ShellIcon name="down" size={11} /></button>
      {rule}
      <Tool label="Bold" letter={<b>B</b>} on={now.bold} off={now.code} run={() => editor.chain().focus().toggleBold().run()} />
      <Tool label="Italic" letter={<i className="font-medium">I</i>} on={now.italic} off={now.code} run={() => editor.chain().focus().toggleItalic().run()} />
      <Tool label="Strikethrough" letter={<s>S</s>} on={now.strike} off={now.code} run={() => editor.chain().focus().toggleStrike().run()} />
      {rule}
      <Tool label="Bulleted list" icon="list" on={now.list} run={() => editor.chain().focus().toggleBulletList().run()} />
      <Tool label="Checklist" icon="check" on={now.checks} run={() => editor.chain().focus().toggleTaskList().run()} />
      <Tool label="Quote" icon="quote" on={now.quote} run={() => editor.chain().focus().toggleBlockquote().run()} />
      {rule}
      <Tool label="Link" icon="link" on={now.link} off={now.code} run={(event) => setAsking({ kind: "link", box: at(event) })} />
      <Tool label="Image" icon="image" run={(event) => setAsking({ kind: "image", box: at(event) })} />
      <Tool label="Add a block" icon="plus" run={(event) => setMenu({ kind: "add", x: at(event).left, y: at(event).bottom + 4 })} />
      {menu ? <ExplorerMenu x={menu.x} y={menu.y} width={190} ariaLabel={menu.kind === "turn" ? "Turn into" : "Add a block"} items={menu.kind === "turn" ? turn : add} onPick={pick} onClose={() => setMenu(null)} /> : null}
      {asking ? <AskAddress key={asking.kind} kind={asking.kind} box={asking.box} editor={editor} path={path} onClose={() => { setAsking(null); editor.commands.focus(); }} /> : null}
    </div>
  );
}

function AskAddress({ kind, box, editor, path, onClose }: { kind: "link" | "image"; box: DOMRect; editor: Editor; path: string; onClose: () => void }) {
  const [address, setAddress] = useState(kind === "link" ? String(editor.getAttributes("link").href ?? "") : "");
  const [note, setNote] = useState("");
  const had = kind === "link" && editor.isActive("link");
  const done = (value: string) => {
    const target = value.trim();
    const chain = editor.chain().focus();
    if (kind === "image") { if (target) chain.setImage({ src: target }).run(); }
    else if (!target) chain.extendMarkRange("link").unsetLink().run();
    else {
      const href = /^[a-z][a-z0-9+.-]*:|^[#/.]|\.(md|markdown|txt|html?)(#|$)/i.test(target) || !/^[\w-]+(\.[\w-]+)+/.test(target) ? target : `https://${target}`;
      if (editor.state.selection.empty && !had) chain.insertContent({ type: "text", text: target, marks: [{ type: "link", attrs: { href } }] }).run();
      else chain.extendMarkRange("link").setLink({ href }).run();
    }
    onClose();
  };
  const choose = async () => {
    const picked = (await pickFiles("Choose an image"))?.[0];
    if (!picked) return;
    if (!isImagePath(picked)) setNote("That is not an image.");
    else done(relativeTo(path, picked));
  };
  return (
    <Popover anchor={box} width={300} role="dialog" aria-label={kind === "link" ? "Link" : "Image"} onDismiss={onClose} className="p-2 font-sans">
      <form onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); done(address); }} className="flex flex-col gap-2">
        <input autoFocus aria-label="Address" value={address} onChange={(event) => setAddress(event.target.value)} placeholder={kind === "link" ? "Address or file" : "Address, or a file in the project"} spellCheck={false} className="h-8 rounded-lg border border-cs-line bg-cs-canvas px-2.5 text-[13px] outline-none placeholder:text-cs-faint focus:border-cs-local" />
        {note ? <p role="alert" className="text-xs text-cs-bad">{note}</p> : null}
        <div className="flex items-center gap-2 text-[13px]">
          {kind === "image" ? <button type="button" onClick={() => void choose()} className="h-7 cursor-default rounded-md px-2 text-cs-muted outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Choose a file</button> : had ? <button type="button" onClick={() => done("")} className="h-7 cursor-default rounded-md px-2 text-cs-muted outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Remove the link</button> : null}
          <button type="submit" className="ml-auto h-7 cursor-default rounded-md bg-cs-selected px-3 font-medium outline-none focus-visible:ring-1 focus-visible:ring-cs-local">{kind === "link" ? "Link" : "Add"}</button>
        </div>
      </form>
    </Popover>
  );
}
