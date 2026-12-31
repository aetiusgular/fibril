import { invoke } from "@tauri-apps/api/core";
import source from "../page/pageScript.js?raw";

/** One request to the script that runs in a page. */
export type PageAsk =
  | { do: "read" | "view" | "quiet" | "look" | "picked" }
  /** The person points at something in the page. */
  | { do: "pick"; stop?: boolean }
  | { do: "click"; target: string; mark?: string; twice?: boolean; right?: boolean }
  | { do: "hover" | "area"; target: string; mark?: string }
  | { do: "type"; target: string; mark?: string; text: string; submit?: boolean }
  | { do: "select"; target: string; mark?: string; values: string[] }
  | { do: "key"; key: string }
  | { do: "has"; text: string }
  /** Shows the agent's pointer under this name, or takes it away. `watch`: listen for the person. */
  | { do: "hand"; name?: string; color?: HandColor; watch?: boolean };
export type HandColor = { on: string; ink: string };
export type PageTold = {
  /** Another one for every document. */
  mark: string;
  url: string;
  title: string;
  /** The person clicked or typed in the page since the agent had it. */
  taken: boolean;
  said?: string;
  /** Why it was not done, in words for the agent. */
  refused?: string;
  lines?: string[];
  has?: boolean;
  area?: { left: number; top: number; width: number; height: number };
  view?: { width: number; height: number; top: number; all: number };
  quiet?: number;
  ready?: boolean;
  picked?: Picked;
  /** The person let it be. */
  stopped?: boolean;
};
/** Something in a page, as an agent can look for it in the code. */
export type Picked = { what: string; path: string; code: string; look: string };

/** Where a page keeps the script. No page can know the name, not even where it could look. */
const KEPT = `globalThis[${JSON.stringify(`fibril-${crypto.randomUUID()}`)}]`;

/** Asks the page in a browser tab. The script goes along only when the page does not have it yet. */
export async function callPage(tab: string, ask: PageAsk): Promise<PageTold> {
  const one = JSON.stringify(ask);
  const run = (script: string) => invoke<string>("browser_tab_ask", { id: tab, script });
  const text = (await run(`${KEPT} ? JSON.stringify(${KEPT}(${one})) : ""`)) || (await run(`JSON.stringify((${KEPT} ??= (${source})())(${one}))`));
  return JSON.parse(text) as PageTold;
}
