import { useSyncExternalStore } from "react";

/** The page each browser tab is on, by the tab's file id. Kept, so a restart opens the same page. */
export type PageState = {
  url: string;
  title: string;
  loading: boolean;
  /** Whether the page has one to go back or forward to, in its own words. */
  back: boolean;
  forward: boolean;
};
const KEY = "fibril.pages";
const EMPTY: PageState = { url: "", title: "", loading: false, back: false, forward: false };
const pages = new Map<string, PageState>();
const listeners = new Set<() => void>();
let version = 0;
let read = false;

function load() {
  if (read) return;
  read = true;
  try {
    for (const [id, page] of Object.entries(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, { url?: unknown; title?: unknown }>)) {
      if (typeof page?.url === "string") pages.set(id, { ...EMPTY, url: page.url, title: typeof page.title === "string" ? page.title : "" });
    }
  } catch {
    /* none kept */
  }
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...pages].slice(-60).map(([id, { url, title }]) => [id, { url, title }]))));
  } catch {
    /* for this window only */
  }
}
export function pageOf(id: string): PageState {
  load();
  return pages.get(id) ?? EMPTY;
}
export function setPage(id: string, patch: Partial<PageState>) {
  load();
  pages.set(id, { ...pageOf(id), ...patch });
  version += 1;
  save();
  for (const notify of listeners) notify();
}
export function forgetPage(id: string) {
  load();
  if (pages.delete(id)) save();
}
/** What a page says about itself: it is there, or its title or address changed. */
export type PageWord = { kind: "loading" | "loaded" | "title"; value: string; at?: { url: string; back: boolean; forward: boolean } | null };
export function pageSaid(id: string, { kind, value, at }: PageWord) {
  if (kind === "loading") return setPage(id, { loading: true, title: "" });
  const url = at?.url || (kind === "loaded" ? value : "");
  if (url === "about:blank") return;
  // Where the platform does not tell, both stay on; pressing one then may do nothing.
  const steps = at ? { back: at.back, forward: at.forward } : kind === "loaded" ? { back: true, forward: true } : {};
  setPage(id, { ...(url ? { url } : {}), ...steps, ...(kind === "loaded" ? { loading: false } : { title: value }) });
}
const subscribe = (change: () => void) => { listeners.add(change); return () => void listeners.delete(change); };
export const usePages = () => useSyncExternalStore(subscribe, () => version, () => 0);
export function usePage(id: string): PageState {
  usePages();
  return pageOf(id);
}
/** A tab's name: the page's own, or its address without the rest. */
export function pageName({ url }: PageState): string {
  try {
    return url ? new URL(url).host : "New page";
  } catch {
    return "Page";
  }
}
