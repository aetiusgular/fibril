import type { Picked } from "./pageCalls";

/** One line of code marks, whatever is in it. */
const inCode = (text: string) => `\`${text.replace(/\s+/g, " ").replace(/`/g, "'").trim()}\``;

/** A fence that nothing inside can close. */
function fenced(text: string, kind: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${kind}\n${text}\n${fence}`;
}

/**
 * What the person said about something they pointed at, for the chat box. The
 * page's own words stay in code marks, so nothing in them reads as the person's
 * or names a file.
 */
export function pointedText(address: string, { what, path, code, look }: Picked, wish: string): string {
  const said = wish.trim();
  return `${said ? `${said}\n\n` : ""}This is about ${inCode(what)} at ${inCode(path)} on ${inCode(address)} (${inCode(look)}):\n\n${fenced(code, "html")}\n`;
}
