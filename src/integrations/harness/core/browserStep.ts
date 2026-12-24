/**
 * Steps in a browser, as the chat words them. Playwright's server and the
 * app's own name their tools alike, and each harness puts something of its own
 * around it: `mcp__playwright__browser_click`, `playwright_browser_click`,
 * `browser_click (playwright MCP Server)`.
 */
const TOOL = /(?:^|[_:/. ])browser_(navigate|navigate_back|navigate_forward|reload|snapshot|find|click|drag|hover|type|press_sequentially|fill_form|select_option|check|uncheck|press_key|take_screenshot|wait_for|resize|close|tabs|console_messages|network_requests|evaluate|run_code|run_code_unsafe|file_upload|handle_dialog|pdf_save)(?: \([\w -]+\))?$/;

export const isBrowserStep = (tool: string): boolean => TOOL.test(tool);

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
const said = (value: unknown, most = 60) => (typeof value === "string" || typeof value === "number" ? cut(String(value).replace(/\s+/g, " ").trim(), most) : "");

/** What a step did, or null for a tool that is not a browser's. */
export function browserStep(tool: string, input: unknown): string | null {
  const name = TOOL.exec(tool)?.[1];
  if (!name) return null;
  const given = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const what = said(given.element);
  switch (name) {
    case "navigate": {
      const to = said(given.url, 80).replace(/^https?:\/\//i, "").replace(/\/$/, "");
      return to ? `Opened ${to}` : "Opened a page";
    }
    case "navigate_back":
      return "Went back";
    case "navigate_forward":
      return "Went forward";
    case "reload":
      return "Loaded the page again";
    case "snapshot":
      return "Read the page";
    case "find":
      return "Looked for something on the page";
    case "click":
      return `${given.button === "right" ? "Right-clicked" : given.doubleClick === true ? "Double-clicked" : "Clicked"} ${what || "on the page"}`;
    case "hover":
      return `Pointed at ${what || "something"}`;
    case "drag":
      return "Dragged something";
    case "type":
    case "press_sequentially": {
      const text = said(given.text, 40);
      // What goes into a password field stays out of the chat.
      const secret = /pass(word|code|phrase)|secret|token|\bpin\b/i.test(what);
      return `Typed ${text && !secret ? `“${text}”` : "something"}${what ? ` in ${what}` : ""}`;
    }
    case "fill_form":
      return Array.isArray(given.fields) ? `Filled in ${given.fields.length} ${given.fields.length === 1 ? "field" : "fields"}` : "Filled in a form";
    case "select_option":
      return `Chose ${(Array.isArray(given.values) ? given.values.map((value) => said(value)).filter(Boolean).join(", ") : "") || "an option"}${what ? ` in ${what}` : ""}`;
    case "check":
    case "uncheck":
      return `${name === "check" ? "Ticked" : "Cleared"} ${what || "a box"}`;
    case "press_key":
      return `Pressed ${said(given.key) || "a key"}`;
    case "take_screenshot":
      return `Took a picture${what ? ` of ${what}` : ""}`;
    case "wait_for":
      return said(given.text) ? `Waited for “${said(given.text)}”` : said(given.textGone) ? `Waited until “${said(given.textGone)}” was gone` : `Waited${said(given.time) ? ` ${said(given.time)} s` : ""}`;
    case "resize":
      return said(given.width) ? `Made the page ${said(given.width)} wide` : "Made the page fill the tab";
    case "close":
      return "Closed the page";
    case "tabs":
      return ({ new: "Opened a tab", close: "Closed a tab", select: "Went to another tab" } as Record<string, string>)[said(given.action)] ?? "Looked at the tabs";
    case "console_messages":
      return "Read the console";
    case "network_requests":
      return "Read what the page loaded";
    case "file_upload":
      return "Gave the page a file";
    case "handle_dialog":
      return `Answered the page with ${given.accept === true ? "yes" : "no"}`;
    case "pdf_save":
      return "Saved the page as a PDF";
    default:
      return "Ran code in the page";
  }
}
