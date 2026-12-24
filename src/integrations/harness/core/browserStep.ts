/**
 * Steps in a browser, as the chat words them. Playwright's server and the
 * app's own name their tools alike, and each harness puts something of its own
 * around it: `mcp__playwright__browser_click`, `playwright_browser_click`,
 * `browser_click (playwright MCP Server)`.
 */
const TOOL = /(?:^|[_:/. ])browser_(navigate|navigate_back|navigate_forward|reload|snapshot|find|click|drag|hover|type|press_sequentially|fill_form|select_option|check|uncheck|press_key|take_screenshot|wait_for|resize|close|tabs|console_messages|network_requests|evaluate|run_code|run_code_unsafe|file_upload|handle_dialog|pdf_save)(?: \([\w -]+\))?$/;

export const isBrowserStep = (tool: string): boolean => TOOL.test(tool);

/** The app's own computer use, whatever a harness puts around the name. */
const ON_SCREEN = /(?:^|[^a-z_]|__)fibril_computer_use(?:__|_|\/|\.|: ?| )([a-z_]+)$|^([a-z_]+) \(fibril_computer_use(?: MCP Server)?\)$/;
const onScreen = (tool: string): string | null => {
  const found = ON_SCREEN.exec(tool);
  return found?.[1] ?? found?.[2] ?? null;
};

/** The kind of a step on a page or in an app, or null for any other tool. */
export const screenKind = (tool: string): "browser" | "computer-use" | null => (onScreen(tool) ? "computer-use" : isBrowserStep(tool) ? "browser" : null);

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
const said = (value: unknown, most = 60) => (typeof value === "string" || typeof value === "number" ? cut(String(value).replace(/\s+/g, " ").trim(), most) : "");

/** What a step did, or null for a tool that is not a browser's. */
export function browserStep(tool: string, input: unknown): string | null {
  const app = onScreen(tool);
  if (app) return appStep(app, (input && typeof input === "object" ? input : {}) as Record<string, unknown>);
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

/** "com.apple.calculator" says little; its last word names the app. */
const appName = (given: Record<string, unknown>) => {
  const name = said(given.name ?? given.app ?? given.bundle_id);
  const last = name.split(/[./]/).filter(Boolean).pop() ?? "";
  return /[./]/.test(name) ? last.charAt(0).toUpperCase() + last.slice(1) : name;
};

function appStep(name: string, given: Record<string, unknown>): string {
  switch (name) {
    case "request_app_access":
      return `Asked to use ${appName(given) || "an app"}`;
    case "computer_use_status":
    case "list_apps":
      return "Looked at which apps it may use";
    case "launch_app":
      return `Opened ${appName(given) || "an app"}`;
    case "kill_app":
      return "Closed the app";
    case "bring_to_front":
      return "Brought the window to the front";
    case "list_windows":
      return "Looked for the app's windows";
    case "get_window_state":
      return "Looked at the window";
    case "verify_state":
      return "Checked the window";
    case "zoom":
      return "Looked closer";
    case "click":
      return Number(given.count) === 2 ? "Double-clicked in the window" : "Clicked in the window";
    case "double_click":
      return "Double-clicked in the window";
    case "right_click":
      return "Right-clicked in the window";
    case "drag":
      return "Dragged something";
    case "scroll":
      return `Scrolled${said(given.direction) ? ` ${said(given.direction)}` : ""}`;
    case "type_text":
      return `Typed ${said(given.text, 40) ? `“${said(given.text, 40)}”` : "something"}`;
    case "set_value":
      return `Filled in ${said(given.value, 40) ? `“${said(given.value, 40)}”` : "a field"}`;
    case "press_key":
      return `Pressed ${[...(Array.isArray(given.modifiers) ? given.modifiers : []), given.key].map((key) => said(key)).filter(Boolean).join(" ") || "a key"}`;
    case "hotkey":
      return `Pressed ${(Array.isArray(given.keys) ? given.keys : [given.keys]).map((key) => said(key)).filter(Boolean).join(" ") || "a key"}`;
    case "invoke_menu":
      return `Chose ${(Array.isArray(given.path) ? given.path : []).map((part) => said(part)).filter(Boolean).join(", ") || "something in the menu"}`;
    case "set_window_frame":
      return "Moved the window";
    case "move_cursor":
      return "Moved the pointer";
    default:
      return "Worked in the app";
  }
}
