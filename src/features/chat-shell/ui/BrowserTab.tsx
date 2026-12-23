import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { copyText } from "../../../platform/tauri/clipboard";
import { LAYER } from "../../../shared/lib/layers";
import { ExplorerMenu } from "../../files/ui/ExplorerMenu";
import { pageName, pageSaid, setPage, usePage, type PageWord } from "../model/pageTabs";
import { typedUrl } from "./NewTabMenu";
import { HeadButton } from "./ChatSidebar";
import { Markup } from "./PictureViewer";
import { ShellIcon } from "./ShellIcon";
import { useShell } from "./ShellContext";

type Place = { x: number; y: number; width: number; height: number; viewport: number };
type Said = { id: string } & (PageWord | { kind: "open"; value: string } | { kind: "download"; value: string });
const closing = new Map<string, number>();
/** Tabs whose page has been opened and not closed again. */
const openPages = new Set<string>();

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
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [picture, setPicture] = useState<{ url: string; mark: boolean } | null>(null);
  const [note, setNote] = useState("");
  const here = page.url || start;
  const url = useRef(here);
  url.current = here;
  // A quick page can finish before the app listens for it, and would look like it still loads.
  const heard = useRef<{ ready: Promise<void>; done: () => void }>(null!);
  heard.current ??= (() => { let done = () => {}; const ready = new Promise<void>((next) => { done = next; }); return { ready, done }; })();
  /** The place last sent, so only a change is sent again. */
  const last = useRef("");
  const go = useCallback((address: string) => {
    setError("");
    setPage(id, { loading: true });
    openPages.add(id);
    heard.current.ready.then(() => invoke("browser_tab_open", { id, url: address }))
      // A place sent while the page was still being made went nowhere.
      .then(() => { last.current = ""; })
      .catch((reason) => { openPages.delete(id); setError(String(reason)); setPage(id, { loading: false }); });
  }, [id]);
  // Open it once the tab has been looked at, and close it with the tab. A tab
  // that only moves to another pane is drawn anew a moment later.
  useEffect(() => {
    window.clearTimeout(closing.get(id));
    closing.delete(id);
    return () => {
      void invoke("browser_tab_place", { id, place: null }).catch(() => undefined);
      closing.set(id, window.setTimeout(() => { closing.delete(id); openPages.delete(id); void invoke("browser_tab_close", { id }).catch(() => undefined); }, 1_500));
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
      if (payload.kind === "open") shell.current?.openPage(payload.value);
      else if (payload.kind === "download") setNote("Downloads open in your own browser. Use More, Open in your browser.");
      else pageSaid(id, payload);
    }).then((off) => { if (gone) off(); else { stop = off; heard.current.done(); } }, () => heard.current.done());
    return () => { gone = true; stop?.(); };
  }, [id]);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(""), 7_000);
    return () => window.clearTimeout(timer);
  }, [note]);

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
    if (!visible || picture || error || !here) { send(null); setStill(""); return; }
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
        const box = target.getBoundingClientRect();
        send({ x: box.left, y: box.top, width: box.width, height: box.height, viewport: window.innerWidth });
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
    return () => { gone = true; cancelAnimationFrame(frame); };
  }, [id, visible, picture, error, here]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = (draft ?? "").trim();
    if (!text) return;
    const address = typedUrl(text) ?? `https://duckduckgo.com/?q=${encodeURIComponent(text)}`;
    setDraft(null);
    input.current?.blur();
    setPage(id, { url: address, title: "" });
    go(address);
  };
  const act = (action: string) => void (action === "stop" && setPage(id, { loading: false }), invoke("browser_tab_go", { id, action })).catch((reason) => setNote(String(reason)));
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
  const drop = () => setPicture(null);
  return (
    <div data-browser-tab={id} className="flex h-full min-h-0 flex-col bg-cs-side font-sans text-cs-text">
      <form onSubmit={submit} className="@container flex h-11 shrink-0 items-center gap-1 border-b border-cs-line pl-2.5 pr-2.5">
        <HeadButton icon="back" label="Back" disabled={!page.back} onClick={() => act("back")} />
        <HeadButton icon="fwd" label="Forward" disabled={!page.forward} onClick={() => act("forward")} />
        <HeadButton icon={page.loading ? "x" : "refresh"} label={page.loading ? "Stop" : "Reload"} disabled={!here} onClick={() => act(page.loading ? "stop" : "reload")} />
        <label className="mx-1.5 flex h-[30px] min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-cs-line bg-cs-canvas px-3 focus-within:border-cs-local">
          <ShellIcon name="globe" size={13} className="text-cs-muted" />
          <input
            ref={input} value={draft ?? here} aria-label="Address" placeholder="Type an address or search" spellCheck={false} autoComplete="off"
            onFocus={(event) => { setDraft(here); const target = event.currentTarget; requestAnimationFrame(() => target.select()); }}
            onChange={(event) => setDraft(event.target.value)} onBlur={() => setDraft(null)}
            onKeyDown={(event) => { if (event.key === "Escape") { setDraft(null); event.currentTarget.blur(); } }}
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-cs-faint"
          />
          {page.loading ? <span role="status" className="shrink-0 text-xs text-cs-faint">Loading</span> : null}
        </label>
        <button type="button" disabled={!page.url || !!picture} onClick={() => void annotate()} className="flex h-[30px] shrink-0 cursor-default items-center gap-2 rounded-lg border border-cs-line px-3 text-[13px] outline-none enabled:hover:bg-cs-selected/55 focus-visible:border-cs-local disabled:opacity-50" aria-label="Annotate" title="Annotate this page"><ShellIcon name="pointer" size={13} /><span className="hidden @[640px]:inline">Annotate</span></button>
        <HeadButton icon="more" label="More" onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ x: box.right - 210, y: box.bottom + 4 }); }} />
      </form>
      {note ? <p role="status" className="shrink-0 border-b border-cs-line px-4 py-2 text-[13px] text-cs-muted">{note}</p> : null}
      <div ref={space} data-page-space tabIndex={-1} onFocus={() => focused && act("focus")} className="min-h-0 flex-1 overflow-hidden bg-cs-canvas outline-none">
        {error ? <div className="grid h-full place-items-center p-6"><div className="max-w-sm text-center text-[13px] leading-5 text-cs-muted"><p role="alert">{error}</p><button type="button" onClick={() => go(here)} className="mt-3 h-8 cursor-default rounded-lg bg-cs-selected px-3.5 font-medium text-cs-text">Try again</button></div></div>
          : !here ? <div className="grid h-full place-items-center text-[13px] text-cs-faint">A page you open here keeps its own sign-ins. Nothing on it can reach your chats or files.</div>
          : still ? <img src={still} alt="" draggable={false} className="pointer-events-none block w-full" /> : null}
      </div>
      {menu ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={210} ariaLabel="Page" onClose={() => setMenu(null)}
          items={[{ kind: "item", id: "browser", label: "Open in your browser", disabled: !here }, { kind: "item", id: "copy", label: "Copy address", disabled: !here }, { kind: "sep" }, { kind: "item", id: "forget", label: "Sign out of every page here" }]}
          onPick={(pick) => { setMenu(null); if (pick === "browser") void openUrl(here); else if (pick === "copy") void copyText(here); else { act("forget"); setNote("Cookies and sign-ins are gone. Reload to see it."); } }}
        />
      ) : null}
      {picture ? createPortal(
        <div role="dialog" aria-modal="true" aria-label={`Annotate ${pageName(page)}`} className="fixed inset-0 flex flex-col bg-black/80 pt-10 font-sans text-cs-text" style={{ zIndex: LAYER.dialog }}>
          <Markup url={picture.url} onCancel={drop} onDone={(file) => { shell.current?.handToChat({ files: [file], text: `This is ${here} now. ` }); drop(); }} />
        </div>, document.body) : null}
    </div>
  );
}
