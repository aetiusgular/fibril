import { useSyncExternalStore } from "react";
import { isNear } from "./address";

/** Why an address is not on show. `text` is the system's own account of it. */
export type PageProblem = { url: string; cause: string; text: string };
/** What a page asks with `alert`, `confirm` or `prompt`. It waits for the answer. */
export type PageDialog = { kind: "alert" | "confirm" | "prompt"; host: string; text: string; preset: string };
/** The chat whose agent works in a page. `yours`: the person has it, and the agent waits. */
export type PageAgent = { chat: string; who: string; phase: "working" | "yours"; last: string };
/** The page each browser tab is on, by the tab's file id. Its address is kept, so a restart opens the same page. */
export type PageState = {
  /** What the address field says: the page on show, or the one that was asked for. */
  url: string;
  title: string;
  loading: boolean;
  /** Whether the page has one to go back or forward to, in its own words. */
  back: boolean;
  forward: boolean;
  /** The page the web view holds. It stays there while another address loads, or fails to. */
  shown: string;
  /** Whether an address someone gave has yet to answer. */
  asked: boolean;
  problem: PageProblem | null;
  dialog: PageDialog | null;
  agent: PageAgent | null;
  /** The screen the page is shown for, when that is not the tab itself. */
  size: { width: number; height: number } | null;
};
const KEY = "fibril.pages";
const EMPTY: PageState = { url: "", title: "", loading: false, back: false, forward: false, shown: "", asked: false, problem: null, dialog: null, agent: null, size: null };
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
/** Someone gave an address: the field shows it, and the old page stays until this one answers. */
export const askPage = (id: string, url: string) => setPage(id, { url, title: "", loading: true, asked: true, problem: null, dialog: null });
/** Back to the page that is still there behind the notice. */
export const leaveProblem = (id: string) => setPage(id, { url: pageOf(id).shown, loading: false, asked: false, problem: null });
export function stopPage(id: string) {
  const { url, shown, problem } = pageOf(id);
  if (shown || problem) setPage(id, { url: problem ? url : shown, loading: false, asked: false });
  else setPage(id, { loading: false, asked: false, problem: { url, cause: "stopped", text: "" } });
}

type At = { url: string; back: boolean; forward: boolean } | null;
/** What a page says about itself: it was asked for, it answered, it is all there, or it did not come. */
export type PageWord =
  | { kind: "asked"; value: string }
  | { kind: "stopped"; value: string }
  | { kind: "loading" | "loaded" | "title"; value: string; at?: At }
  | { kind: "dialog"; value: string; ask: Omit<PageDialog, "text"> }
  | { kind: "failed"; value: string; why: { cause: string; text: string } };
export function pageSaid(id: string, word: PageWord) {
  const page = pageOf(id);
  if (word.kind === "asked") return setPage(id, { loading: true });
  if (word.kind === "stopped") return stopPage(id);
  if (word.kind === "dialog") return setPage(id, { dialog: { ...word.ask, text: word.value } });
  if (word.kind === "failed") {
    const url = word.value || page.url;
    return setPage(id, { url, loading: false, asked: false, problem: { url, ...word.why } });
  }
  const { kind, value, at } = word;
  if (kind === "loading") {
    if (value === "about:blank") return;
    return setPage(id, { loading: true, asked: false, title: "", shown: value, problem: null, dialog: null, ...(at ?? {}) });
  }
  // The page before may still finish, or change its title.
  if (page.asked || page.problem) return;
  const url = at?.url || (kind === "loaded" ? value : "");
  if (url === "about:blank") return;
  // Where the platform does not tell, both stay on; pressing one then may do nothing.
  const steps = at ? { back: at.back, forward: at.forward } : kind === "loaded" ? { back: true, forward: true } : {};
  setPage(id, { ...(url ? { url, shown: url } : {}), ...steps, ...(kind === "loaded" ? { loading: false } : { title: value }) });
}

/** What went wrong, and what helps. `search` is what to look up instead; `outside`, whether the system's browser can do more. */
export function problemWords({ url, cause, text }: PageProblem): { title: string; note: string; search: string; outside: boolean } {
  let host = "";
  let name = "";
  try {
    const parsed = new URL(url);
    if (/^https?:$/.test(parsed.protocol)) [host, name] = [parsed.host, parsed.hostname];
  } catch {
    /* no address at all */
  }
  const near = !!name && isNear(name);
  const search = name && !near ? name.replace(/^www\./, "") : "";
  const say = (title: string, note: string, more: { search?: string; outside?: boolean } = {}) => ({ title, note, search: "", outside: false, ...more });
  switch (host && cause) {
    case "unknown":
      return near ? say(`${host} was not found.`, "Check the name, and that this computer is on the same network.") : say(`${host} was not found.`, "Check the spelling.", { search });
    case "slow":
      return near ? say(`${host} did not answer.`, "Check that it runs, and that this computer can reach it.") : say(`${host} did not answer.`, "Check the spelling, or try again later.", { search });
    case "refused":
      return near ? say(`Nothing answers at ${host}.`, "If it is your own server, start it and try again.") : say(`${host} refused the connection.`, "It may be down. Try again later.", { search });
    case "lost":
      return say(`${host} broke off the connection.`, near ? "Check that it runs, and whether it wants http or https." : "Try again, or check the spelling.", { search });
    case "offline":
      return say("You are offline.", `${host} opens once this computer is connected again.`);
    case "unsafe":
      return say(`The certificate of ${host} is not valid.`, "Someone could be posing as this site, so it was not opened.", { outside: true });
    case "download":
      return say("This address is a download.", "Your own browser can save it.", { outside: true });
    case "stopped":
      return say(`${host} was stopped before it answered.`, "");
    case "crashed":
      return say("This page stopped working.", "Try again to load it anew.");
    default:
      return say(`${host || "This address"} did not open.`, text);
  }
}
const subscribe = (change: () => void) => { listeners.add(change); return () => void listeners.delete(change); };

/** How others send a browser tab somewhere, without its address field. */
export type PageDriver = { go: (url: string, orElse?: string) => void; isOpen: () => boolean };
const drivers = new Map<string, PageDriver>();
export function drivePage(id: string, driver: PageDriver): () => void {
  drivers.set(id, driver);
  for (const notify of listeners) notify();
  return () => { if (drivers.get(id) === driver) drivers.delete(id); };
}
export const pageDriver = (id: string): PageDriver | undefined => drivers.get(id);

/** Waits until a page is in a state, or for as long as `patience`. False when it never was. */
export function whenPage(id: string, is: (page: PageState) => boolean, patience: number): Promise<boolean> {
  if (is(pageOf(id))) return Promise.resolve(true);
  return new Promise((done) => {
    const end = (yes: boolean) => { clearTimeout(timer); stop(); done(yes); };
    const timer = setTimeout(end, Math.max(0, patience), false);
    const stop = subscribe(() => { if (is(pageOf(id))) end(true); });
  });
}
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
