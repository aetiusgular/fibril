import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { copyText } from "../../../platform/tauri/clipboard";
import { LAYER } from "../../../shared/lib/layers";
import { leavePage, offeredFile, openedElsewhere, pageHandBack, takePage } from "../../page-agent/model/pageAgent";
import { callPage, type Picked } from "../../page-agent/model/pageCalls";
import { pointedText } from "../../page-agent/model/pointed";
import { ExplorerMenu } from "../../files/ui/ExplorerMenu";
import { SEARCHES, searchUrl, typedAddress } from "../model/address";
import { askPage, drivePage, leaveProblem, pageName, pageOf, pageSaid, problemWords, setPage, stopPage, usePage, type PageAgent, type PageDialog, type PageState, type PageWord } from "../model/pageTabs";
import { useShellSettings } from "../model/shellSettings";
import { HeadButton } from "./ChatSidebar";
import { Markup } from "./PictureViewer";
import { ShellIcon } from "./ShellIcon";
import { useShell } from "./ShellContext";

type Place = { x: number; y: number; width: number; height: number; viewport: number; zoom?: number };
type Said = { id: string } & (PageWord | { kind: "open"; value: string } | { kind: "download"; value: string });
const closing = new Map<string, number>();
/** Tabs whose page has been opened and not closed again. */
const openPages = new Set<string>();

/** How long the page before stays on show while a site does not answer. */
const PATIENCE = 5_000;
/** How far a pane's divider reaches over its edge. That is not something lying over the page. */
const EDGE = 8;
/** True when nothing of the app lies over the space the page would cover. */
function clear(space: HTMLElement): boolean {
  const { left, top, width, height } = space.getBoundingClientRect();
  if (width < 8 || height < 8) return false;
  // A tab on its way to a new place: the page would hide where it can go.
  if (document.querySelector("[data-drag-ghost]")) return false;
  const at = (share: number, size: number) => Math.min(Math.max(size * share, EDGE), Math.max(size - EDGE, size / 2));
  for (const across of [0.03, 0.5, 0.97])
    for (const down of [0.03, 0.35, 0.65, 0.97]) {
      const hit = document.elementFromPoint(left + at(across, width), top + at(down, height));
      if (hit && hit !== space && !space.contains(hit)) return false;
    }
  // A small menu can sit between those points.
  return ![...document.querySelectorAll<HTMLElement>("[role=menu],[role=dialog],[role=listbox],[data-popover]")].some((over) => {
    if (over.contains(space)) return false;
    const box = over.getBoundingClientRect();
    return box.width > 0 && box.left < left + width && box.right > left && box.top < top + height && box.bottom > top;
  });
}

/** Stands where the page would be. */
function Notice({ title, note, wrong, children }: { title: string; note: string; wrong?: boolean; children: ReactNode }) {
  return (
    <div className="grid h-full place-items-center overflow-auto p-6">
      <div role={wrong ? "alert" : "status"} className="w-full max-w-sm text-center text-[13px] leading-5 text-cs-muted">
        <p className="cs-selectable break-words text-[15px] font-medium text-cs-text">{title}</p>
        {note ? <p className="cs-selectable mt-1 break-words">{note}</p> : null}
        <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>
      </div>
    </div>
  );
}
const FIRST = "h-8 max-w-full cursor-default truncate rounded-lg bg-cs-selected px-3.5 font-medium text-cs-text outline-none hover:bg-cs-line focus-visible:ring-2 focus-visible:ring-cs-local";
const OTHER = "h-8 max-w-full cursor-default truncate rounded-lg border border-cs-line px-3.5 text-cs-text outline-none hover:bg-cs-selected/55 focus-visible:ring-2 focus-visible:ring-cs-local";

/** Where the page goes in its tab. One for a larger screen is drawn smaller, so all of it shows. */
function placeIn({ left, top, width, height }: DOMRect, size: PageState["size"]): Omit<Place, "viewport"> {
  if (!size) return { x: left, y: top, width, height };
  const zoom = Math.min(1, width / size.width, height / size.height);
  const [w, h] = [size.width * zoom, size.height * zoom];
  return { x: left + (width - w) / 2, y: top, width: w, height: h, zoom };
}

const SMALL = "flex h-[26px] shrink-0 cursor-default items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-cs-text outline-none focus-visible:ring-2 focus-visible:ring-cs-local";
/** Who works in the page, above it: nothing of the app can be drawn over a page. */
const SIZES: readonly [string, number, number][] = [["Fill the tab", 0, 0], ["Phone, 390 by 844", 390, 844], ["Phone on its side, 844 by 390", 844, 390], ["Tablet, 820 by 1180", 820, 1180], ["Laptop, 1280 by 800", 1280, 800]];

function AgentLine({ agent, size, onStop, onFill }: { agent: PageAgent | null; size: PageState["size"]; onStop: () => void; onFill: () => void }) {
  const yours = agent?.phase === "yours";
  return (
    <div data-page-agent={agent?.phase ?? "none"} className="@container flex min-h-9 shrink-0 items-center gap-2 border-b border-cs-line py-1 pl-4 pr-2.5 text-[13px]">
      {agent ? <span aria-hidden className={`mr-0.5 size-2 shrink-0 rounded-full ${yours ? "bg-cs-wait" : "bg-cs-local"}`} /> : null}
      <p role="status" className="flex min-w-0 flex-1 items-baseline gap-2.5">
        {agent ? <span className="max-w-[70%] shrink-0 truncate font-medium">{yours ? "You have the page" : <>{agent.who}<span className="hidden @[420px]:inline"> is using this page</span></>}</span> : null}
        {agent ? <span className="min-w-0 truncate text-cs-muted">{yours ? `${agent.who} waits` : agent.last}</span> : null}
        {size && !agent ? <span className="min-w-0 truncate text-cs-muted">Shown as {size.width} by {size.height}</span> : null}
      </p>
      {size ? <button type="button" title={`Shown as ${size.width} by ${size.height}`} onClick={onFill} className={`${SMALL} hover:bg-cs-selected/55`}>{agent ? <span className="text-cs-muted">{size.width} by {size.height}</span> : null}Fill the tab</button> : null}
      {!agent ? null : yours ? <button type="button" onClick={() => pageHandBack(agent.chat)} className={`${SMALL} bg-cs-text !text-cs-canvas hover:opacity-90`}>Give it back</button> : (
        <>
          <button type="button" onClick={() => takePage(agent.chat)} className={`${SMALL} bg-cs-selected hover:bg-cs-line`}>Take over</button>
          <button type="button" aria-label="Stop the agent" title={`Stop ${agent.who}`} onClick={onStop} className={`${SMALL} bg-cs-selected hover:bg-cs-line`}><ShellIcon name="stop" size={12} />Stop</button>
        </>
      )}
    </div>
  );
}

/** A page's own question. The page stands still until it has the answer. */
function PageAsks({ dialog, onAnswer }: { dialog: PageDialog; onAnswer: (yes: boolean, text: string) => void }) {
  const [text, setText] = useState(dialog.preset);
  const asks = dialog.kind !== "alert";
  return (
    <form
      role="alertdialog" aria-label={`${dialog.host || "This page"} says`} className="grid h-full place-items-center overflow-auto p-6"
      onSubmit={(event) => { event.preventDefault(); onAnswer(true, dialog.kind === "prompt" ? text : ""); }}
      onKeyDown={(event) => { if (event.key !== "Escape") return; event.preventDefault(); event.stopPropagation(); onAnswer(!asks, ""); }}
    >
      <div className="w-full max-w-sm rounded-xl border border-cs-line bg-cs-side p-4 text-[13px] leading-5 text-cs-text">
        <p className="truncate font-medium">{dialog.host || "This page"} says</p>
        {dialog.text ? <p className="cs-selectable cs-scroll mt-1.5 max-h-60 overflow-y-auto whitespace-pre-wrap break-words text-cs-muted">{dialog.text}</p> : null}
        {dialog.kind === "prompt" ? <input autoFocus aria-label="Answer" value={text} onChange={(event) => setText(event.target.value)} className="mt-3 h-8 w-full rounded-lg border border-cs-line bg-cs-canvas px-3 outline-none focus:border-cs-local" /> : null}
        <div className="mt-4 flex justify-end gap-2">
          {asks ? <button type="button" onClick={() => onAnswer(false, "")} className={OTHER}>Cancel</button> : null}
          <button autoFocus={dialog.kind !== "prompt"} className={FIRST}>OK</button>
        </div>
      </div>
    </form>
  );
}

/** A web page in a tab. The page is a window of its own that is kept exactly over the empty space here. */
export function BrowserTab({ id, start, visible, focused }: { id: string; start: string; visible: boolean; focused: boolean }) {
  const page = usePage(id);
  // Read through a ref: it changes with every chat, and a listener that came
  // and went with it would miss what the page says in between.
  const shell = useRef<ReturnType<typeof useShell>>(null);
  shell.current = useShell();
  const space = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [late, setLate] = useState(false);
  const { search } = useShellSettings();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [picture, setPicture] = useState<{ url: string; mark: boolean } | null>(null);
  /** What to say above the page, and the address of a file that only the person's own browser can save. */
  const [said, setSaid] = useState({ note: "", file: "" });
  const setNote = useCallback((note: string, file = "") => setSaid({ note, file }), []);
  const { note, file } = said;
  const { problem, shown, dialog, agent, size } = page;
  const here = page.url || start;
  const url = useRef(here);
  url.current = here;
  // A quick page can finish before the app listens for it, and would look like it still loads.
  const heard = useRef<{ ready: Promise<void>; done: () => void }>(null!);
  heard.current ??= (() => { let done = () => {}; const ready = new Promise<void>((next) => { done = next; }); return { ready, done }; })();
  /** The place last sent, so only a change is sent again. */
  const last = useRef("");
  /** The address over http, while the typed one is tried over https, or the other way round. */
  const orElse = useRef("");
  const go = useCallback((address: string, other = "") => {
    orElse.current = other;
    askPage(id, address);
    openPages.add(id);
    heard.current.ready.then(() => invoke("browser_tab_open", { id, url: address }))
      .catch((reason) => { openPages.delete(id); pageSaid(id, { kind: "failed", value: address, why: { cause: "other", text: String(reason) } }); });
  }, [id]);
  useEffect(() => drivePage(id, { go, isOpen: () => openPages.has(id) }), [id, go]);
  // Open it once the tab has been looked at, and close it with the tab. A tab
  // that only moves to another pane is drawn anew a moment later.
  useEffect(() => {
    window.clearTimeout(closing.get(id));
    closing.delete(id);
    return () => {
      void invoke("browser_tab_place", { id, place: null }).catch(() => undefined);
      closing.set(id, window.setTimeout(() => {
        closing.delete(id);
        openPages.delete(id);
        leavePage(id);
        if (pageOf(id).url) setPage(id, { shown: "", loading: false, asked: false, problem: null, dialog: null, agent: null, size: null });
        void invoke("browser_tab_close", { id }).catch(() => undefined);
      }, 1_500));
    };
  }, [id]);
  useEffect(() => {
    if (!visible || openPages.has(id)) return;
    if (!url.current) { input.current?.focus(); return; }
    go(url.current);
  }, [id, visible, go]);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void getCurrentWebviewWindow().listen<Said>("browser-tab", ({ payload }) => {
      if (payload.id !== id) return;
      if (payload.kind === "open") {
        // What an agent's click opens stays in the page the agent has.
        if (!openedElsewhere(id, payload.value)) shell.current?.openPage(payload.value);
        return;
      }
      if (payload.kind === "download") {
        offeredFile(id);
        if (!pageOf(id).shown) pageSaid(id, { kind: "failed", value: payload.value, why: { cause: "download", text: "" } });
        // A file the page made itself has an address that means nothing elsewhere.
        else if (/^https?:/i.test(payload.value)) setNote("Your own browser can save this file.", payload.value);
        else setNote("This page made the file itself. To save it, open the page in your own browser, under More.");
        return;
      }
      // Some servers know only one of http and https.
      if (payload.kind === "failed" && orElse.current && ["refused", "lost", "other"].includes(payload.why.cause)) return go(orElse.current);
      if (payload.kind === "loading" || payload.kind === "failed") orElse.current = "";
      pageSaid(id, payload);
    }).then((off) => { if (gone) off(); else { stop = off; heard.current.done(); } }, () => heard.current.done());
    return () => { gone = true; stop?.(); };
  }, [id, go, setNote]);
  useEffect(() => {
    setLate(false);
    if (!page.asked) return;
    const timer = window.setTimeout(setLate, PATIENCE, true);
    return () => window.clearTimeout(timer);
  }, [page.asked, page.url]);
  useEffect(() => {
    if (!note) return;
    // One with something to press stays a little longer.
    const timer = window.setTimeout(setNote, file ? 20_000 : 7_000, "");
    return () => window.clearTimeout(timer);
  }, [note, file, setNote]);

  /** The page's picture, in its place while a menu or a notice of the app lies over it. */
  const [still, setStill] = useState("");
  useEffect(() => (still ? () => URL.revokeObjectURL(still) : undefined), [still]);
  // Keep the page over its space: every frame is cheap, since only a change is sent.
  useLayoutEffect(() => {
    let frame = 0;
    let gone = false;
    let covered = false;
    const send = (place: Place | null) => {
      const next = JSON.stringify(place);
      if (next === last.current) return;
      last.current = next;
      void invoke("browser_tab_place", { id, place }).catch(() => { last.current = ""; });
    };
    // A page that has not answered yet is a white sheet.
    if (!visible || picture || late || problem || dialog || !shown) { send(null); setStill(""); return; }
    // The picture comes first: a hidden page has none to give. The menu does not wait long for it.
    const cover = async () => {
      const bytes = await Promise.race([
        invoke<ArrayBuffer>("browser_tab_picture", { id }).catch(() => null),
        new Promise<null>((next) => window.setTimeout(next, 250, null)),
      ]);
      if (gone || !covered) return;
      if (bytes) setStill(URL.createObjectURL(new Blob([bytes], { type: "image/png" })));
      send(null);
    };
    const tick = () => {
      const target = space.current;
      if (target && clear(target)) {
        send({ ...placeIn(target.getBoundingClientRect(), size), viewport: window.innerWidth });
        // Once the page itself is back over it.
        if (covered) window.setTimeout(() => { if (!gone && !covered) setStill(""); }, 200);
        covered = false;
      } else if (target && !covered) {
        covered = true;
        if (last.current && last.current !== "null") void cover();
        else send(null);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    // The next run does not know of this picture, and it may be of another size.
    return () => { gone = true; cancelAnimationFrame(frame); setStill(""); };
  }, [id, visible, picture, late, problem, dialog, shown, size]);

  /** Sending the page somewhere yourself takes it from the agent. */
  const mine = () => { if (agent?.phase === "working") takePage(agent.chat); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = (draft ?? "").trim();
    if (!text) return;
    mine();
    const { url: address, orElse: other } = typedAddress(text) ?? { url: searchUrl(text, search) };
    setDraft(null);
    input.current?.blur();
    go(address, other);
  };
  const act = (action: string) => void invoke("browser_tab_go", { id, action }).catch((reason) => setNote(String(reason)));
  const halt = () => { stopPage(id); act("stop"); };
  const answer = (yes: boolean, text: string) => {
    setPage(id, { dialog: null });
    void invoke("browser_tab_answer", { id, yes, text }).catch((reason) => setNote(String(reason)));
  };
  /** The notice covers a page that is still there. */
  const behind = !!problem && !!shown && shown !== page.url;
  const words = problem ? problemWords(problem) : null;
  const waiting = late && !problem ? problemWords({ url: here, cause: "slow", text: "" }) : null;
  const lookUp = (text: string) => <button type="button" onClick={() => go(searchUrl(text, search))} className={OTHER}>Search {SEARCHES[search].name} for {"\u201c"}{text}{"\u201d"}</button>;
  const annotate = async () => {
    try {
      const bytes = await invoke<ArrayBuffer>("browser_tab_picture", { id });
      setPicture({ url: URL.createObjectURL(new Blob([bytes], { type: "image/png" })), mark: true });
    } catch (reason) {
      setNote(`A picture could not be taken. ${String(reason)}`);
    }
  };
  useEffect(() => {
    if (!picture) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (event.target as HTMLElement).tagName === "INPUT") return;
      event.preventDefault();
      event.stopPropagation();
      setPicture(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); URL.revokeObjectURL(picture.url); };
  }, [picture]);
  /** `true` while the person looks for what to point at, and then what it was. */
  const [point, setPoint] = useState<true | (Picked & { url: string }) | null>(null);
  const [wish, setWish] = useState("");
  const [sizes, setSizes] = useState<{ x: number; y: number } | null>(null);
  const pointing = point === true;
  useEffect(() => {
    if (!pointing) return;
    let gone = false;
    let timer = 0;
    let mark = "";
    const look = async () => {
      try {
        if (!mark) mark = (await callPage(id, { do: "pick" })).mark;
        const told = await callPage(id, { do: "picked" });
        if (gone) return;
        if (told.picked) {
          const { what, path, code, look: looks } = told.picked;
          // On Windows the script shares the page's world, so a page can answer for it.
          if ([what, path, code, looks, told.url].some((part) => typeof part !== "string")) throw new Error("The page gave an answer that makes no sense.");
          return setPoint({ what, path, code, look: looks, url: told.url });
        }
        // Another page has come meanwhile, which knows nothing of it.
        if (told.mark !== mark) mark = "";
        else if (told.stopped) return setPoint(null);
      } catch (reason) {
        if (gone) return;
        setPoint(null);
        return setNote(`Nothing can be pointed at here. ${reason instanceof Error ? reason.message : String(reason)}`);
      }
      timer = window.setTimeout(look, 150);
    };
    void look();
    act("focus");
    return () => { gone = true; window.clearTimeout(timer); void callPage(id, { do: "pick", stop: true }).catch(() => undefined); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointing, id]);
  useEffect(() => { if (!visible) setPoint(null); }, [visible]);
  const hand = (event: FormEvent) => {
    event.preventDefault();
    if (!point || point === true) return;
    shell.current?.handToChat({ files: [], text: pointedText(point.url || here, point, wish) });
    setPoint(null);
    setWish("");
  };
  const drop = () => setPicture(null);
  return (
    <div data-browser-tab={id} className="flex h-full min-h-0 flex-col bg-cs-side font-sans text-cs-text">
      <form onSubmit={submit} className="@container flex h-11 shrink-0 items-center gap-1 border-b border-cs-line pl-2.5 pr-2.5">
        <HeadButton icon="back" label="Back" disabled={!page.back && !behind} onClick={() => { mine(); if (behind) leaveProblem(id); else act("back"); }} />
        <HeadButton icon="fwd" label="Forward" disabled={!page.forward} onClick={() => { mine(); act("forward"); }} />
        <HeadButton icon={page.loading ? "x" : "refresh"} label={page.loading ? "Stop" : "Reload"} disabled={!here} onClick={() => { mine(); if (page.loading) halt(); else if (problem) go(here); else act("reload"); }} />
        <label className="mx-1.5 flex h-[30px] min-w-0 flex-1 items-center gap-2.5 cs-well rounded-lg border border-cs-line px-3 focus-within:border-cs-local">
          <ShellIcon name="globe" size={13} className="text-cs-muted" />
          <input
            ref={input} value={draft ?? here} aria-label="Address" placeholder={`Search ${SEARCHES[search].name} or type an address`} spellCheck={false} autoComplete="off"
            onFocus={(event) => { setDraft(here); const target = event.currentTarget; requestAnimationFrame(() => target.select()); }}
            onChange={(event) => setDraft(event.target.value)} onBlur={() => setDraft(null)}
            onKeyDown={(event) => { if (event.key === "Escape") { setDraft(null); event.currentTarget.blur(); } }}
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-cs-faint"
          />
          {page.loading ? <span role="status" className="shrink-0 text-xs text-cs-faint">Loading</span> : null}
        </label>
        <HeadButton icon="phone" label="Screen size" disabled={!shown || late} active={!!size} onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setSizes({ x: box.right - 200, y: box.bottom + 4 }); }} />
        {sizes ? <ExplorerMenu x={sizes.x} y={sizes.y} width={200} ariaLabel="Screen size" onClose={() => setSizes(null)} items={SIZES.map(([label, width, height]) => ({ kind: "item" as const, id: label, label, checked: (size?.width ?? 0) === width && (size?.height ?? 0) === height }))} onPick={(label) => { const [, width, height] = SIZES.find(([name]) => name === label)!; setSizes(null); mine(); setPage(id, { size: width ? { width, height } : null }); }} /> : null}
        <button type="button" aria-pressed={!!point} disabled={!shown || !!problem || !!dialog || late || !!picture} onClick={() => setPoint(point ? null : true)} className={`flex h-[30px] shrink-0 cursor-default items-center gap-2 rounded-lg border px-3 text-[13px] outline-none enabled:hover:bg-cs-selected/55 focus-visible:border-cs-local disabled:opacity-50 ${point ? "border-cs-local bg-cs-selected" : "border-cs-line"}`} aria-label="Point" title="Point at something in this page and say what to change"><ShellIcon name="pointer" size={13} /><span className="hidden @[640px]:inline">Point</span></button>
        <button type="button" disabled={!shown || !!problem || !!dialog || late || !!picture} onClick={() => void annotate()} className="flex h-[30px] shrink-0 cursor-default items-center gap-2 rounded-lg border border-cs-line px-3 text-[13px] outline-none enabled:hover:bg-cs-selected/55 focus-visible:border-cs-local disabled:opacity-50" aria-label="Annotate" title="Draw on a picture of this page"><ShellIcon name="pencil" size={13} /><span className="hidden @[640px]:inline">Annotate</span></button>
        <HeadButton icon="more" label="More" onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ x: box.right - 210, y: box.bottom + 4 }); }} />
      </form>
      {note ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-cs-line px-4 py-2 text-[13px] text-cs-muted">
          <p role="status">{note}</p>
          {file ? <button type="button" onClick={() => { void openUrl(file); setNote(""); }} className="h-7 shrink-0 cursor-default rounded-lg border border-cs-line px-3 text-cs-text outline-none hover:bg-cs-selected/55 focus-visible:ring-2 focus-visible:ring-cs-local">Open it there</button> : null}
        </div>
      ) : null}
      {pointing ? (
        <div className="flex min-h-9 shrink-0 items-center gap-3 border-b border-cs-line px-4 py-1 text-[13px]">
          <p role="status" className="min-w-0 flex-1 truncate text-cs-muted">Click what you mean. Esc stops.</p>
          <button type="button" onClick={() => setPoint(null)} className={`${SMALL} hover:bg-cs-selected/55`}>Stop</button>
        </div>
      ) : point ? (
        <form onSubmit={hand} className="flex min-h-11 shrink-0 items-center gap-2.5 border-b border-cs-line py-1 pl-4 pr-2.5 text-[13px]">
          <span title={point.path} className="max-w-[40%] shrink-0 truncate font-medium">{point.what}</span>
          <input autoFocus value={wish} onChange={(event) => setWish(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setPoint(null); } }} aria-label="What should change" placeholder="What should change?" className="h-8 min-w-0 flex-1 rounded-lg border border-cs-line bg-cs-canvas px-3 outline-none placeholder:text-cs-faint focus:border-cs-local" />
          <button type="button" onClick={() => setPoint(true)} className={`${SMALL} hover:bg-cs-selected/55`}>Another</button>
          <button className={`${SMALL} bg-cs-selected hover:bg-cs-line`}>To the chat</button>
        </form>
      ) : null}
      {agent || size ? <AgentLine agent={agent} size={size} onStop={() => agent && shell.current?.stop(agent.chat)} onFill={() => setPage(id, { size: null })} /> : null}
      {/* The line around the page says from afar that an agent has it. */}
      <div className={`flex min-h-0 flex-1 flex-col ${agent?.phase === "working" ? "border-2 border-cs-local" : ""}`}>
      <div ref={space} data-page-space tabIndex={-1} onFocus={() => focused && act("focus")} className="cs-canvas min-h-0 flex-1 overflow-hidden outline-none">
        {dialog ? <PageAsks key={dialog.text} dialog={dialog} onAnswer={answer} /> : words ? (
          <Notice wrong title={words.title} note={words.note}>
            <button type="button" onClick={() => go(here)} className={FIRST}>Try again</button>
            {words.search ? lookUp(words.search) : null}
            {words.outside ? <button type="button" onClick={() => void openUrl(here)} className={OTHER}>Open in your browser</button> : null}
          </Notice>
        ) : waiting ? (
          <Notice title={`Waiting for ${pageName(page)}`} note="It has not answered yet.">
            <button type="button" onClick={halt} className={FIRST}>Stop waiting</button>
            {waiting.search ? lookUp(waiting.search) : null}
          </Notice>
        )
          : !here ? <div className="grid h-full place-items-center p-6 text-center text-[13px] leading-5 text-cs-faint">A page you open here keeps its own sign-ins. Nothing on it can reach your chats or files.</div>
          : still ? <img src={still} alt="" draggable={false} className={`pointer-events-none block ${size ? "mx-auto h-full w-auto" : "w-full"}`} /> : null}
      </div>
      </div>
      {menu ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={210} ariaLabel="Page" onClose={() => setMenu(null)}
          items={[{ kind: "item", id: "browser", label: "Open in your browser", disabled: !here }, { kind: "item", id: "copy", label: "Copy address", disabled: !here }, { kind: "sep" }, { kind: "item", id: "forget", label: "Sign out of every page here", disabled: !shown }]}
          onPick={(pick) => { setMenu(null); if (pick === "browser") void openUrl(here); else if (pick === "copy") void copyText(here); else void invoke("browser_tab_go", { id, action: "forget" }).then(() => setNote("Cookies and sign-ins are gone. Reload to see it."), (reason) => setNote(String(reason))); }}
        />
      ) : null}
      {picture ? createPortal(
        <div role="dialog" aria-modal="true" aria-label={`Annotate ${pageName(page)}`} className="fixed inset-0 flex flex-col bg-black/80 pt-10 font-sans text-cs-text" style={{ zIndex: LAYER.dialog }}>
          <Markup url={picture.url} onCancel={drop} onDone={(file) => { shell.current?.handToChat({ files: [file], text: `This is ${here} now. ` }); drop(); }} />
        </div>, document.body) : null}
    </div>
  );
}
