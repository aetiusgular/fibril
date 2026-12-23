/** The first thing a reply says, without its formatting, for lists. */
export function firstSentence(text: string): string {
  const line = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .split("\n")
    .map((entry) => entry.replace(/^\s*(?:#{1,6}|[-*+>]|\d+[.)])\s+/, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim())
    .find((entry) => /[\p{L}\p{N}]/u.test(entry) && !/^\|/.test(entry));
  if (!line) return "";
  const sentence = /^.{12,}?[.!?](?=\s|$)/u.exec(line)?.[0] ?? line;
  return sentence.replace(/\.$/, "").slice(0, 160);
}
