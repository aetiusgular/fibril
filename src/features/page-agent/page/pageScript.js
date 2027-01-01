// Runs inside a web page in the app's browser tab, apart from the page's own
// scripts: it reads the page for an agent and does what the agent asks. The app
// sends this file as text and calls the function it gives back with one
// request at a time (`pageCalls.ts`). It keeps to the platform: no imports, and
// no style sheets or inline code, which a page's own rules may forbid.
(function () {
  "use strict";
  /** Tells this document from the one before or after it. */
  const MARK = Math.random().toString(36).slice(2, 10);
  const now = () => performance.now();

  // ---- What the agent calls each element -------------------------------------------------
  let count = 0;
  const elements = new Map();
  const names = new WeakMap();
  function refOf(el) {
    let ref = names.get(el);
    if (!ref) {
      ref = `e${++count}`;
      names.set(el, ref);
      elements.set(ref, new WeakRef(el));
    }
    return ref;
  }

  // ---- Reading ---------------------------------------------------------------------------
  const tidy = (text) => (text || "").replace(/[\s\u00a0\u200b\ufeff]+/g, " ").trim();
  const cut = (text, most) => (text.length > most ? `${text.slice(0, most - 1)}\u2026` : text);
  const quote = (text) => `"${cut(text, 160).replace(/"/g, "'")}"`;
  const NOT_READ = new Set(["script", "style", "template", "noscript", "head", "meta", "link", "title", "base", "source", "track", "param", "datalist"]);
  /** Their words are their name, so they are not said twice. */
  const SAYS_ITSELF = new Set(["link", "button", "heading", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "checkbox", "radio", "switch", "treeitem", "clickable", "tooltip"]);
  const TAKES_VALUE = new Set(["textbox", "searchbox", "combobox", "spinbutton", "slider"]);
  /** What an agent can act on, or ask a picture of. */
  const REFERRED = new Set(["link", "button", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "checkbox", "radio", "switch", "treeitem", "clickable", "gridcell", ...TAKES_VALUE, "listbox", "img", "canvas", "video", "iframe", "dialog", "alertdialog", "table", "grid", "main", "navigation", "banner", "contentinfo", "complementary", "region", "form", "article"]);
  const INPUTS = { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", number: "spinbutton", search: "searchbox", file: "button", color: "button" };
  const TAGS = {
    button: "button", summary: "button", textarea: "textbox", ul: "list", ol: "list", menu: "list", li: "listitem", nav: "navigation", main: "main", aside: "complementary",
    article: "article", table: "table", tr: "row", td: "cell", th: "columnheader", dialog: "dialog", details: "group", fieldset: "group", hr: "separator", progress: "progressbar", meter: "meter",
    p: "paragraph", blockquote: "blockquote", pre: "code", iframe: "iframe", canvas: "canvas", video: "video", audio: "audio", option: "option", figure: "figure", dt: "term", dd: "definition",
  };
  const label = (el) => tidy(el.getAttribute("aria-label")) || tidy((el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => (id && el.getRootNode().getElementById?.(id)?.textContent) || "").join(" "));
  const editor = (el) => el.isContentEditable && !el.parentElement?.isContentEditable;

  /** What an element is, `""` for one that only holds others, or `null` for one to pass over. */
  function roleOf(el, style) {
    const given = (el.getAttribute("role") || "").trim().split(/\s+/)[0].toLowerCase();
    if (given && !["presentation", "none", "generic", "group", "text"].includes(given)) return given;
    const tag = el.localName;
    if (tag === "input") return el.type === "hidden" ? null : INPUTS[el.type] || "textbox";
    if (tag === "select") return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if ((tag === "a" || tag === "area") && el.hasAttribute("href")) return "link";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "img") return el.getAttribute("alt") === "" && !el.title ? null : "img";
    if (tag === "svg") return label(el) || el.querySelector(":scope > title") ? "img" : null;
    if ((tag === "header" || tag === "footer") && !el.closest("article, aside, main, nav, section")) return tag === "header" ? "banner" : "contentinfo";
    if (tag === "section" || tag === "form") return label(el) ? (tag === "form" ? "form" : "region") : "";
    if (editor(el)) return "textbox";
    const own = given ? "" : TAGS[tag] || "";
    if (own && !["listitem", "paragraph", "cell", "row", "figure", "definition", "term"].includes(own)) return own;
    // A page can make anything a button, and only the pointer over it tells.
    const above = el.parentElement;
    const pointer = style.cursor === "pointer" && !(above && getComputedStyle(above).cursor === "pointer") && !el.closest("a[href], button, label, summary, [role=button], [role=link]");
    if (pointer || el.hasAttribute("onclick") || (el.hasAttribute("tabindex") && el.tabIndex >= 0 && !own)) return "clickable";
    return own;
  }

  /** The words someone sees in an element, or what its pictures are called. */
  function wordsOf(el) {
    const words = tidy(el.innerText ?? el.textContent);
    if (words) return words;
    return tidy([...el.querySelectorAll("img[alt], [aria-label], svg title, [title]")].map((part) => part.getAttribute("alt") || part.getAttribute("aria-label") || part.textContent || part.getAttribute("title")).join(" "));
  }
  const labelsOf = (el) => [...(el.labels || [])];
  /** A label's own words, without those of the field in it. */
  const wordsAround = (el) => [...el.childNodes].map((node) => (node.nodeType === 3 ? node.data : node.nodeType === 1 && !/^(select|textarea|input|button|script|style)$/.test(node.localName) ? wordsAround(node) : " ")).join("");
  function nameOf(el, role) {
    const own = label(el);
    if (own) return own;
    const tag = el.localName;
    if (tag === "input" || tag === "textarea" || tag === "select") {
      if (["submit", "reset", "button"].includes(el.type)) return tidy(el.value) || (el.type === "submit" ? "Submit" : el.type === "reset" ? "Reset" : "");
      const of = tidy(labelsOf(el).map(wordsAround).join(" "));
      return of || tidy(el.getAttribute("placeholder")) || tidy(el.title) || tidy(el.getAttribute("alt")) || tidy(el.name);
    }
    if (tag === "img") return tidy(el.alt) || tidy(el.title);
    if (tag === "svg") return tidy(el.querySelector(":scope > title")?.textContent);
    if (tag === "fieldset") return tidy(el.querySelector(":scope > legend")?.textContent);
    if (tag === "table") return tidy(el.caption?.textContent);
    if (tag === "figure") return tidy(el.querySelector("figcaption")?.textContent);
    if (SAYS_ITSELF.has(role)) return wordsOf(el) || tidy(el.title);
    return tidy(el.title);
  }

  function stateOf(el, role) {
    const is = (name) => el.getAttribute(`aria-${name}`);
    const out = [];
    if (role === "heading") out.push(`level=${/^h[1-6]$/.test(el.localName) ? el.localName[1] : is("level") || 2}`);
    if (el.checked || is("checked") === "true") out.push("checked");
    else if (el.indeterminate || is("checked") === "mixed") out.push("partly checked");
    if (is("selected") === "true" || (el.localName === "option" && el.selected)) out.push("selected");
    if (is("pressed") === "true") out.push("pressed");
    const details = el.localName === "summary" ? el.parentElement : null;
    const expanded = details?.localName === "details" ? String(details.open) : is("expanded");
    if (expanded === "true" || expanded === "false") out.push(expanded === "true" ? "expanded" : "collapsed");
    if (is("current") && is("current") !== "false") out.push("current");
    if (el.disabled || is("disabled") === "true" || el.matches?.(":disabled")) out.push("disabled");
    if (el.readOnly && role === "textbox") out.push("read only");
    if (el.required || is("required") === "true") out.push("required");
    if (is("invalid") === "true" || (el.localName === "input" && el.value && el.validity && !el.validity.valid)) out.push("invalid");
    if (el.getRootNode().activeElement === el && el !== document.body) out.push("active");
    return out;
  }
  const MANY = 40;
  function valueOf(el, role) {
    if (el.localName === "select") {
      const words = (one) => tidy(one.label || one.textContent);
      const all = [...el.options];
      const chosen = [...el.selectedOptions].map(words).join(", ");
      return `${chosen}${all.length > 1 ? ` (options: ${all.slice(0, MANY).map(words).join(", ")}${all.length > MANY ? `, and ${all.length - MANY} more` : ""})` : ""}`;
    }
    if (el.localName === "input" && el.type === "password") return el.value ? "(filled in)" : "";
    if (el.localName === "input" || el.localName === "textarea") return tidy(el.value);
    if (editor(el)) return tidy(el.innerText);
    return tidy(el.getAttribute(`aria-valuetext`) || el.getAttribute(`aria-valuenow`)) || (role === "combobox" ? wordsOf(el) : "");
  }

  /** What is in an element as it is drawn: a component's own parts, with what was put in them. */
  function insideOf(el) {
    if (el.shadowRoot) return [...el.shadowRoot.childNodes];
    if (el.localName === "slot") {
      const given = el.assignedNodes({ flatten: true });
      if (given.length) return given;
    }
    if (el.localName === "details" && !el.open) return [...el.children].filter((child) => child.localName === "summary").slice(0, 1);
    return [...el.childNodes];
  }

  /** Lines of one element, with the loose words between them. */
  class Lines {
    constructor(words = true) { this.all = []; this.loose = ""; this.words = words; }
    say(text) { if (this.words) this.loose += text; }
    end() {
      const text = tidy(this.loose);
      this.loose = "";
      if (text) this.all.push({ text });
    }
  }
  const linkTo = (el) => {
    if (!el.href || typeof el.href !== "string") return "";
    const to = el.href.startsWith(`${location.origin}/`) ? el.href.slice(location.origin.length) : el.href;
    return to.length <= 80 && !/^(javascript|data|blob):/i.test(to) ? ` (${to})` : "";
  };

  function take(node, into) {
    if (node.nodeType === 3) return into.say(node.data);
    if (node.nodeType !== 1 || NOT_READ.has(node.localName) || node === hand.el || node === pick.el) return;
    const el = node;
    if (el.getAttribute("aria-hidden") === "true") return;
    const style = getComputedStyle(el);
    if (style.display === "none") return;
    if (el.localName === "br") return into.say(" ");
    // Its words are the name of the field, the table or the group it belongs to.
    if ((el.localName === "label" && el.control && getComputedStyle(el.control).display !== "none") || el.localName === "caption" || el.localName === "legend") {
      into.end();
      const inner = new Lines(false);
      for (const child of insideOf(el)) take(child, inner);
      return void into.all.push(...inner.all);
    }
    const role = roleOf(el, style);
    if (role === null) return;
    const seen = style.visibility === "visible";
    const flows = /^(inline|contents|ruby)/.test(style.display);
    if (!role) {
      if (!flows) into.end();
      for (const child of insideOf(el)) if (seen || child.nodeType === 1) take(child, into);
      if (!flows) into.end();
      return;
    }
    into.end();
    const name = seen ? nameOf(el, role) : "";
    const own = seen && SAYS_ITSELF.has(role);
    const inner = new Lines(!own);
    if (role === "iframe") {
      let body = null;
      try { body = el.contentDocument?.body; } catch { /* another site's page */ }
      if (body) take(body, inner);
      else inner.say(`(a page of ${(() => { try { return new URL(el.src).host || "another site"; } catch { return "another site"; } })()}, which cannot be read from here)`);
    } else if (!TAKES_VALUE.has(role) && !["img", "canvas", "video", "audio", "listbox"].includes(role)) {
      for (const child of insideOf(el)) if (seen || child.nodeType === 1) take(child, inner);
    } else if (role === "listbox") {
      if (el.localName !== "select") for (const child of insideOf(el)) take(child, inner);
    }
    inner.end();
    const kids = inner.all;
    if (!seen) return void into.all.push(...kids);
    const value = TAKES_VALUE.has(role) || el.localName === "select" ? valueOf(el, role) : "";
    const referred = REFERRED.has(role);
    // An empty box says nothing.
    if (!kids.length && !name && !value && !(referred && !["main", "navigation", "banner", "contentinfo", "complementary", "region", "article", "table", "form", "img"].includes(role)) && role !== "separator") return;
    if (role === "row" && kids.length && kids.every((kid) => !kid.ref && !kid.kids?.length)) {
      const cells = kids.map((kid) => kid.value ?? kid.text ?? kid.name ?? "");
      return void into.all.push({ role, value: cells.join(" | ") });
    }
    const line = { role, name, state: stateOf(el, role), ref: referred ? refOf(el) : "", more: role === "link" ? linkTo(el) : "" };
    if (value) line.value = cut(value, 600);
    // A list item, a paragraph or a cell is mostly just words.
    if (kids.length === 1 && kids[0].text && !line.value) line.value = kids[0].text;
    else if (kids.length) line.kids = kids;
    // A box with a single thing in it and no name of its own adds nothing.
    if (!name && !referred && line.kids?.length === 1 && ["listitem", "paragraph", "cell", "figure", "group", "definition"].includes(role)) return void into.all.push(line.kids[0]);
    into.all.push(line);
  }
  function write(lines, depth, out) {
    const room = "  ".repeat(depth);
    for (const line of lines) {
      if (line.text) { out.push(`${room}- text: ${line.text}`); continue; }
      const state = (line.state || []).map((one) => ` [${one}]`).join("");
      out.push(`${room}- ${line.role}${line.name && line.name !== line.value ? ` ${quote(line.name)}` : ""}${state}${line.ref ? ` [ref=${line.ref}]` : ""}${line.more || ""}${line.value ? `: ${line.value}` : line.kids ? ":" : ""}`);
      if (line.kids) write(line.kids, depth + 1, out);
    }
    return out;
  }
  function read() {
    const lines = new Lines();
    if (document.body) take(document.body, lines);
    lines.end();
    return write(lines.all, 0, []);
  }

  // ---- Acting ----------------------------------------------------------------------------
  class Refusal extends Error {}
  function find(ref) {
    const name = String(ref || "").match(/\be\d+\b/)?.[0];
    if (!name) throw new Refusal("Name the element by its ref from the page as text, such as e12.");
    const el = elements.get(name)?.deref();
    if (!el || !el.isConnected) throw new Refusal(`${name} is not on the page any more. Read the page again with browser_snapshot.`);
    return el;
  }
  const kindOf = (el) => roleOf(el, getComputedStyle(el)) || el.localName;
  /** `typed`: its words are what the person typed, so only its label is said. */
  const say = (el, typed = false) => {
    const role = kindOf(el);
    const name = typed ? label(el) : nameOf(el, role) || (SAYS_ITSELF.has(role) ? "" : wordsOf(el));
    return `${role === "clickable" ? "" : `${role} `}${name ? quote(cut(name, 60)) : ""}`.trim() || role;
  };
  const owns = (el, hit) => {
    for (let at = hit; at; at = at.parentNode || at.host) if (at === el) return true;
    return false;
  };
  function under(doc, x, y) {
    let hit = doc.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  }
  function bringIntoView(el) {
    const box = el.getBoundingClientRect();
    const { innerWidth, innerHeight } = el.ownerDocument.defaultView;
    if (box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const frame = el.ownerDocument.defaultView.frameElement;
    if (frame) bringIntoView(frame);
  }
  /** A point of the element that a click reaches. */
  function spotOn(el) {
    bringIntoView(el);
    const doc = el.ownerDocument;
    const { innerWidth, innerHeight } = doc.defaultView;
    let cover;
    const areas = [...el.getClientRects()].filter((box) => box.width >= 1 && box.height >= 1);
    for (const box of areas.slice(0, 6))
      for (const [across, down] of [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]]) {
        const x = box.left + box.width * across;
        const y = box.top + box.height * down;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        const hit = under(doc, x, y);
        if (!hit) continue;
        const through = getComputedStyle(el).pointerEvents === "none" && owns(hit, el);
        if (owns(el, hit) || through || labelsOf(el).some((one) => owns(one, hit))) return { hit, x, y };
        cover ??= hit;
      }
    // A box drawn by the page over a hidden field is pressed by its label.
    for (const one of labelsOf(el)) if (one !== el) { const spot = spotOn(one); if (spot.hit) return spot; }
    return { cover };
  }
  function reach(el) {
    const spot = spotOn(el);
    if (spot.hit) return spot;
    if (spot.cover) throw new Refusal(`${say(el)} is covered by something else: ${cut(say(spot.cover), 120)}. Close that first, or read the page again.`);
    throw new Refusal(`${say(el)} has no place on the page now. Something may have to be opened first.`);
  }
  const KEYS = { control: "ctrlKey", ctrl: "ctrlKey", shift: "shiftKey", alt: "altKey", option: "altKey", meta: "metaKey", cmd: "metaKey", command: "metaKey" };
  const usable = (el) => { if (el.disabled || el.matches?.(":disabled") || el.getAttribute("aria-disabled") === "true") throw new Refusal(`${say(el)} is disabled.`); };

  function fire(el, kind, init) {
    const view = el.ownerDocument.defaultView;
    const Type = kind.startsWith("pointer") ? view.PointerEvent : view.MouseEvent;
    const still = /enter$|leave$/.test(kind);
    return el.dispatchEvent(new Type(kind, { bubbles: !still, cancelable: !still, composed: true, view, ...(kind.startsWith("pointer") ? { pointerId: 1, pointerType: "mouse", isPrimary: true } : {}), ...init }));
  }
  let over = null;
  function moveTo({ hit, x, y }) {
    const at = { clientX: x, clientY: y };
    if (over !== hit) {
      if (over?.isConnected) for (const kind of ["pointerout", "pointerleave", "mouseout", "mouseleave"]) fire(over, kind, { ...at, relatedTarget: hit });
      for (const kind of ["pointerover", "pointerenter", "mouseover", "mouseenter"]) fire(hit, kind, { ...at, relatedTarget: over });
      over = hit;
    }
    fire(hit, "pointermove", at);
    fire(hit, "mousemove", at);
    // Where it is in the whole page, when it is in a frame.
    let [left, top] = [x, y];
    for (let frame = hit.ownerDocument.defaultView.frameElement; frame; frame = frame.ownerDocument.defaultView.frameElement) {
      const box = frame.getBoundingClientRect();
      left += box.left + frame.clientLeft;
      top += box.top + frame.clientTop;
    }
    hand.to(left, top);
  }
  const FOCUSED = "a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable='']:not([contenteditable=false]), [contenteditable=true]";
  function press(spot, { button = 0, detail = 1 } = {}) {
    const { hit, x, y } = spot;
    const at = { clientX: x, clientY: y, button, detail };
    fire(hit, "pointerdown", { ...at, buttons: button === 2 ? 2 : 1, pressure: 0.5 });
    if (fire(hit, "mousedown", { ...at, buttons: button === 2 ? 2 : 1 })) {
      const to = hit.closest?.(FOCUSED);
      if (to) to.focus({ preventScroll: true });
      else hit.ownerDocument.activeElement?.blur?.();
    }
    fire(hit, "pointerup", at);
    fire(hit, "mouseup", at);
    // The page may have taken it away meanwhile.
    if (!hit.isConnected) return;
    if (button === 2) fire(hit, "contextmenu", at);
    else fire(hit, "click", at);
  }
  function click(el, { twice, right }) {
    usable(el);
    if (el.localName === "select") throw new Refusal(`${say(el)} is a list. Choose from it with browser_select_option.`);
    if (el.localName === "option") throw new Refusal("Choose it with browser_select_option on its list.");
    if (el.localName === "input" && el.type === "file") throw new Refusal(`${say(el)} asks for a file, which only the person can choose.`);
    const words = say(el);
    const spot = reach(el);
    moveTo(spot);
    press(spot, { button: right ? 2 : 0 });
    if (twice && !right && spot.hit.isConnected) {
      press(spot, { detail: 2 });
      fire(spot.hit, "dblclick", { clientX: spot.x, clientY: spot.y, detail: 2 });
    }
    return `Clicked ${words}.`;
  }

  /** The field in an element that takes text. */
  function fieldOf(el) {
    const takes = (one) => (one.localName === "textarea" || (one.localName === "input" && !["button", "submit", "reset", "checkbox", "radio", "file", "image", "hidden"].includes(one.type)) || one.isContentEditable);
    if (takes(el)) return el.isContentEditable ? el.closest("[contenteditable]:not([contenteditable=false])") || el : el;
    return [...el.querySelectorAll("input, textarea, [contenteditable]")].find(takes);
  }
  const tell = (el, text, inputType) => el.dispatchEvent(new (el.ownerDocument.defaultView.InputEvent)("input", { bubbles: true, composed: true, data: text, inputType }));
  function fill(el, text) {
    const field = fieldOf(el);
    if (!field) throw new Refusal(`${say(el)} does not take text.`);
    usable(field);
    if (field.readOnly) throw new Refusal(`${say(field)} can only be read.`);
    const doc = field.ownerDocument;
    const spot = spotOn(field);
    if (spot.hit) moveTo(spot);
    field.focus({ preventScroll: true });
    if (field.isContentEditable) {
      doc.defaultView.getSelection().selectAllChildren(field);
      if (!doc.execCommand(text ? "insertText" : "delete", false, text)) { field.textContent = text; tell(field, text, "insertText"); }
    } else {
      const most = field.maxLength >= 0 ? field.maxLength : Infinity;
      const want = text.slice(0, most);
      // React puts a `value` of its own on a field, and misses what goes through that.
      const { HTMLTextAreaElement: Area, HTMLInputElement: Input } = doc.defaultView;
      Object.getOwnPropertyDescriptor((field.localName === "textarea" ? Area : Input).prototype, "value").set.call(field, want);
      if (want && !field.value) throw new Refusal(`${say(field)} does not take this. ${{ date: "It wants a date such as 2026-12-24.", time: "It wants a time such as 14:30.", "datetime-local": "It wants 2026-12-24T14:30.", month: "It wants 2026-12.", week: "It wants 2026-W52.", number: "It wants a number.", color: "It wants a color such as #3366ff." }[field.type] || "It has a form of its own."}`);
      tell(field, want, "insertText");
      field.dispatchEvent(new (doc.defaultView.Event)("change", { bubbles: true }));
    }
    return field;
  }
  function choose(el, values) {
    usable(el);
    const list = el.localName === "select" ? el : el.querySelector?.("select");
    if (!list) throw new Refusal(`${say(el)} is not a plain list. Click it, and then click what it shows.`);
    const words = (one) => tidy(one.label || one.textContent).toLowerCase();
    const wanted = values.map((value) => {
      const text = tidy(String(value));
      const all = [...list.options];
      const one = all.find((option) => option.value === String(value)) || all.find((option) => words(option) === text.toLowerCase()) || all.find((option) => words(option).startsWith(text.toLowerCase()) && text);
      if (!one) throw new Refusal(`${quote(text)} is not among the options of ${say(list)}: ${cut(all.slice(0, MANY).map((option) => tidy(option.label || option.textContent)).join(", "), 600)}.`);
      if (one.disabled) throw new Refusal(`${quote(text)} cannot be chosen now.`);
      return one;
    });
    if (!list.multiple && wanted.length > 1) throw new Refusal(`${say(list)} takes one option.`);
    const spot = spotOn(list);
    if (spot.hit) moveTo(spot);
    list.focus({ preventScroll: true });
    if (list.multiple) for (const option of list.options) option.selected = wanted.includes(option);
    else list.value = wanted[0].value, wanted[0].selected = true;
    for (const kind of ["input", "change"]) list.dispatchEvent(new (list.ownerDocument.defaultView.Event)(kind, { bubbles: true, composed: true }));
    return `Chose ${wanted.map((option) => quote(tidy(option.label || option.textContent))).join(", ")} in ${say(list)}.`;
  }

  const CODES = { enter: ["Enter", 13], return: ["Enter", 13], escape: ["Escape", 27], esc: ["Escape", 27], tab: ["Tab", 9], backspace: ["Backspace", 8], delete: ["Delete", 46], space: [" ", 32], " ": [" ", 32], arrowleft: ["ArrowLeft", 37], left: ["ArrowLeft", 37], arrowup: ["ArrowUp", 38], up: ["ArrowUp", 38], arrowright: ["ArrowRight", 39], right: ["ArrowRight", 39], arrowdown: ["ArrowDown", 40], down: ["ArrowDown", 40], pageup: ["PageUp", 33], pagedown: ["PageDown", 34], end: ["End", 35], home: ["Home", 36], insert: ["Insert", 45] };
  function cursorAt() {
    let at = document.activeElement || document.body;
    for (;;) {
      const inner = at.shadowRoot?.activeElement || (() => { try { return at.localName === "iframe" ? at.contentDocument?.activeElement : null; } catch { return null; } })();
      if (!inner) return at;
      at = inner;
    }
  }
  function scrolls(el) {
    for (let at = el; at && at !== document.body; at = at.parentElement) if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
    return document.scrollingElement || document.documentElement;
  }
  function submitFrom(field) {
    const form = field.form;
    if (!form) return;
    const main = [...form.elements].find((one) => (one.localName === "button" || one.localName === "input") && ["submit", "image"].includes(one.type));
    if (main) { if (!main.disabled) main.click(); }
    else form.requestSubmit();
  }
  /** Presses a key where the cursor is, and does what a browser does with it. */
  function key(name) {
    const parts = name === "+" ? ["+"] : String(name).split("+").map((part, index, all) => (part === "" && index === all.length - 1 ? "+" : part)).filter((part) => part !== "");
    const last = parts.pop() ?? "";
    const held = {};
    for (const part of parts) {
      const which = KEYS[part.toLowerCase()] || (part.toLowerCase() === "controlormeta" ? (/Mac/.test(navigator.platform) ? "metaKey" : "ctrlKey") : "");
      if (!which) throw new Refusal(`${quote(name)} is not a key.`);
      held[which] = true;
    }
    const [pressed, code] = CODES[last.toLowerCase()] || (/^f\d{1,2}$/i.test(last) ? [last.toUpperCase(), 111 + Number(last.slice(1))] : [...last].length === 1 ? [held.shiftKey ? last.toUpperCase() : last, last.toUpperCase().charCodeAt(0)] : []);
    if (!pressed) throw new Refusal(`${quote(name)} is not a key.`);
    const el = cursorAt();
    const doc = el.ownerDocument;
    const Type = doc.defaultView.KeyboardEvent;
    const init = { key: pressed, code: pressed === " " ? "Space" : /^[a-z]$/i.test(pressed) ? `Key${pressed.toUpperCase()}` : /^\d$/.test(pressed) ? `Digit${pressed}` : pressed, keyCode: code, which: code, bubbles: true, cancelable: true, composed: true, view: doc.defaultView, ...held };
    const goes = el.dispatchEvent(new Type("keydown", init));
    const field = fieldOf(el) === el ? el : null;
    const plain = !held.ctrlKey && !held.metaKey && !held.altKey;
    const types = plain && (pressed === "Enter" || [...pressed].length === 1);
    const takes = goes && types ? el.dispatchEvent(new Type("keypress", { ...init, charCode: pressed === "Enter" ? 13 : pressed.codePointAt(0) })) : goes;
    if (takes && el.isConnected) {
      const at = scrolls(el);
      const page = at.clientHeight * 0.9;
      const by = (top) => at.scrollBy({ top, behavior: "instant" });
      if ((held.ctrlKey || held.metaKey) && pressed.toLowerCase() === "a") { if (field && !field.isContentEditable) field.select?.(); else doc.execCommand("selectAll"); }
      else if (!plain) { /* the page's own shortcut, or none */ }
      else if (pressed === "Tab") {
        const all = [...doc.querySelectorAll(FOCUSED)].filter((one) => one.tabIndex >= 0 && !one.disabled && one.getClientRects().length && getComputedStyle(one).visibility === "visible");
        const next = all[(all.indexOf(el) + (held.shiftKey ? -1 : 1) + all.length) % all.length];
        next?.focus();
      } else if (pressed === "Escape") {
        const open = [...doc.querySelectorAll("dialog[open]")].pop();
        if (open && open.dispatchEvent(new (doc.defaultView.Event)("cancel", { cancelable: true }))) open.close();
      } else if (pressed === "Enter") {
        if (field && (field.localName === "textarea" || field.isContentEditable)) doc.execCommand(field.isContentEditable ? "insertParagraph" : "insertText", false, "\n");
        else if (field) submitFrom(field);
        else if (el.matches("a[href], button, summary, input[type=button], input[type=submit], input[type=reset]")) el.click();
      } else if (pressed === " " && !field) {
        if (el.matches("button, summary, input")) el.click();
        else by(page);
      } else if (pressed === "Backspace" || pressed === "Delete") { if (field) doc.execCommand(pressed === "Delete" ? "forwardDelete" : "delete"); }
      else if ([...pressed].length === 1) { if (field) doc.execCommand("insertText", false, pressed); }
      else if (/^(Arrow|Page|Home|End)/.test(pressed) && (!field || pressed.startsWith("Page"))) {
        if (el.localName === "select" && pressed.startsWith("Arrow")) {
          el.selectedIndex = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + (/Down|Right/.test(pressed) ? 1 : -1)));
          for (const kind of ["input", "change"]) el.dispatchEvent(new (doc.defaultView.Event)(kind, { bubbles: true, composed: true }));
        } else if (pressed === "Home") at.scrollTo({ top: 0, behavior: "instant" });
        else if (pressed === "End") at.scrollTo({ top: at.scrollHeight, behavior: "instant" });
        else by({ ArrowDown: 40, ArrowUp: -40, PageDown: page, PageUp: -page }[pressed] ?? 0);
      }
    }
    if (el.isConnected) el.dispatchEvent(new Type("keyup", init));
    return `Pressed ${name}.`;
  }

  // ---- The agent's hand, and the person's ------------------------------------------------
  /** A pointer drawn over the page, so the person sees where the agent is. */
  const hand = {
    el: null, name: "", x: 0, y: 0,
    show(name, color) {
      if (!this.el?.isConnected) {
        const el = document.createElement("div");
        const draw = (tag, given) => { const part = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [name, value] of Object.entries(given)) part.setAttribute(name, value); return part; };
        const set = (part, given) => { for (const [name, value] of Object.entries(given)) part.style.setProperty(name, value, "important"); };
        set(el, { all: "initial", position: "fixed", left: "0", top: "0", width: "0", height: "0", "z-index": "2147483647", "pointer-events": "none", transition: "transform 180ms ease-out", transform: `translate(${innerWidth / 2}px, ${innerHeight / 3}px)` });
        const arrow = draw("svg", { width: "18", height: "20", viewBox: "0 0 18 20" });
        const shape = draw("path", { d: "M2 2 L2 16 L6 12.4 L9 18.4 L11.8 17 L8.9 11.2 L14.4 11 Z", stroke: "#fff", "stroke-width": "1.4", "stroke-linejoin": "round" });
        const tag = document.createElement("span");
        set(arrow, { position: "absolute", left: "-2px", top: "-2px", display: "block", overflow: "visible" });
        set(tag, { all: "initial", position: "absolute", left: "14px", top: "16px", padding: "2px 7px", "border-radius": "6px", font: "600 11px/16px system-ui, sans-serif", "white-space": "nowrap" });
        arrow.append(shape);
        const root = el.attachShadow({ mode: "closed" });
        root.append(arrow, tag);
        this.paint = (text, tint) => { shape.setAttribute("fill", tint.on); set(tag, { background: tint.on, color: tint.ink }); tag.textContent = text; };
        this.el = el;
        (document.documentElement || document).append(el);
      }
      this.name = name;
      this.paint(name, color);
    },
    to(x, y) {
      this.x = x; this.y = y;
      this.el?.style.setProperty("transform", `translate(${x}px, ${y}px)`, "important");
    },
    hide() { this.el?.remove(); this.el = null; },
  };
  let watching = false;
  /** Set when the person clicked or typed in the page while the agent had it. */
  let taken = false;
  const theirs = (event) => {
    // Pointing something out to an agent takes nothing from it.
    if (!watching || pick.on || !event.isTrusted || ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(event.key)) return;
    taken = true;
  };
  addEventListener("pointerdown", theirs, true);
  addEventListener("keydown", theirs, true);

  // ---- Pointing something out --------------------------------------------------------------
  /** A way to an element that a person or an agent can look for in the page's code. */
  function pathTo(el) {
    const parts = [];
    for (let at = el; at && at.nodeType === 1 && parts.length < 5; at = at.parentElement) {
      if (at.id && at.id.length <= 80 && !/\d{3}|[:]/.test(at.id)) { parts.unshift(`#${CSS.escape(at.id)}`); break; }
      if (at === document.body || at === document.documentElement) break;
      const names = [...at.classList].filter((name) => /^[a-z][\w-]*$/i.test(name)).slice(0, 3).map((name) => `.${name}`).join("");
      const same = at.parentElement ? [...at.parentElement.children].filter((one) => one.localName === at.localName) : [];
      parts.unshift(`${at.localName}${names}${same.length > 1 ? `:nth-of-type(${same.indexOf(at) + 1})` : ""}`);
    }
    return cut(parts.join(" > "), 400);
  }
  const withAll = (el) => [el, ...el.querySelectorAll("*")];
  /** Its own tag and what is in it, without what was typed into its fields. */
  function codeOf(el) {
    const copy = el.cloneNode(true);
    const own = withAll(el);
    for (const [at, one] of withAll(copy).entries()) {
      // What Fibril draws over the page is not the page's.
      if (own[at] === pick.el || own[at] === hand.el) { one.remove(); continue; }
      if (["script", "style"].includes(one.localName) || own[at].isContentEditable) one.textContent = "";
      if (one.localName === "input" || one.localName === "textarea") { one.removeAttribute("value"); if (one.localName === "textarea") one.textContent = ""; }
      for (const name of ["src", "href", "srcset", "poster", "d"]) if ((one.getAttribute(name) || "").length > 120) one.setAttribute(name, "\u2026");
    }
    return cut(copy.outerHTML, 700);
  }
  const pick = {
    on: false, el: null, at: null, done: null,
    start() {
      this.stop();
      Object.assign(this, { on: true, done: null });
      const el = document.createElement("div");
      for (const [name, value] of Object.entries({ all: "initial", position: "fixed", "z-index": "2147483647", "pointer-events": "none", "box-sizing": "border-box", border: "2px solid #4c8dff", background: "rgba(76,141,255,.16)", "border-radius": "3px", display: "none" })) el.style.setProperty(name, value, "important");
      this.el = el;
      (document.documentElement || document).append(el);
    },
    stop() { this.on = false; this.el?.remove(); this.el = null; this.at = null; },
    show(el) {
      this.at = el;
      const box = el.getBoundingClientRect();
      for (const [name, value] of Object.entries({ display: "block", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })) this.el.style.setProperty(name, value, "important");
    },
    take(el) {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      this.done = { what: cut(say(el, withAll(el).some((one) => one.isContentEditable)), 90), path: pathTo(el), code: codeOf(el), look: `${Math.round(box.width)} by ${Math.round(box.height)}, color ${style.color}, background ${style.backgroundColor}, font ${style.fontSize} ${style.fontWeight}` };
      this.stop();
    },
  };
  const eat = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  addEventListener("pointermove", (event) => {
    if (!pick.on) return;
    const el = under(document, event.clientX, event.clientY);
    if (el && el !== pick.at) pick.show(el);
  }, true);
  for (const kind of ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick", "contextmenu"]) addEventListener(kind, (event) => { if (pick.on && event.isTrusted) eat(event); }, true);
  addEventListener("click", (event) => {
    if (!pick.on || !event.isTrusted) return;
    eat(event);
    const el = under(document, event.clientX, event.clientY);
    if (el) pick.take(el);
  }, true);
  addEventListener("keydown", (event) => { if (pick.on && event.isTrusted && event.key === "Escape") { eat(event); pick.stop(); pick.done = "stopped"; } }, true);
  addEventListener("scroll", () => { if (pick.on && pick.at?.isConnected) pick.show(pick.at); }, true);

  let changed = now();
  new MutationObserver(() => { changed = now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });

  const about = () => ({ mark: MARK, url: location.href, title: document.title, taken });
  const PARTS = {
    read: () => ({ lines: read() }),
    click: (ask) => ({ said: click(find(ask.target), ask) }),
    hover: ({ target }) => { const el = find(target); const spot = reach(el); moveTo(spot); return { said: `Pointing at ${say(el)}.` }; },
    type: ({ target, text, submit }) => {
      const el = find(target);
      const words = say(el);
      const field = fill(el, String(text ?? ""));
      if (submit) { field.focus({ preventScroll: true }); key("Enter"); }
      return { said: `Typed in ${words}${submit ? " and pressed Enter" : ""}.` };
    },
    select: ({ target, values }) => ({ said: choose(find(target), values) }),
    key: ({ key: name }) => ({ said: key(name) }),
    /** Whether some words are on the page. */
    has: ({ text }) => {
      const want = tidy(text).toLowerCase();
      return { has: tidy(document.body?.innerText).toLowerCase().includes(want) || read().join("\n").toLowerCase().includes(want) };
    },
    /** Where one element is, for a picture of it alone. */
    area: ({ target }) => {
      const el = find(target);
      bringIntoView(el);
      const { left, top, width, height } = el.getBoundingClientRect();
      return { area: { left, top, width, height }, said: say(el) };
    },
    view: () => { const at = document.scrollingElement || document.documentElement; return { view: { width: innerWidth, height: innerHeight, top: Math.round(at.scrollTop), all: at.scrollHeight } }; },
    quiet: () => ({ quiet: Math.round(now() - changed), ready: document.readyState !== "loading" }),
    /** The agent's hand comes, stays out of a picture, or goes. */
    hand: ({ name, color, watch }) => {
      if (name) hand.show(name, color); else hand.hide();
      watching = !!watch;
      if (watching) taken = false;
      return {};
    },
    look: () => ({}),
    /** The person points at something. `picked` says what, once they did. */
    pick: ({ stop }) => { if (stop) pick.stop(); else pick.start(); return {}; },
    picked: () => {
      const { done, on } = pick;
      if (done) pick.done = null;
      return done === "stopped" || (!done && !on) ? { stopped: true } : done ? { picked: done } : {};
    },
  };
  const ACTS = new Set(["click", "hover", "type", "select", "key"]);
  return function (ask) {
    try {
      // The person's click came first.
      if (taken && ACTS.has(ask.do)) return about();
      if (ask.mark && ask.mark !== MARK) return { ...about(), refused: "The page is another one than you read last. Read it again with browser_snapshot." };
      return { ...PARTS[ask.do](ask), ...about() };
    } catch (error) {
      if (error instanceof Refusal) return { ...about(), refused: error.message };
      return { ...about(), refused: `The page did not take it: ${error?.message || error}` };
    }
  };
})
