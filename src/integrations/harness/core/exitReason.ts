/** What to say when the process ends by itself: the error it printed, else its last line, so the reason is not only in a log. */
export function exitReason(label: string, printed: readonly string[]): string {
  // eslint-disable-next-line no-control-regex
  const lines = printed.map((line) => line.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").trimEnd()).filter(Boolean);
  // An indented line belongs to the one above it, like the list of docs after "See:".
  const pick = (from: string[]) => from[from.length - 1];
  const why = pick(lines.filter((line) => /^(error|fatal)\b/i.test(line))) ?? pick(lines.filter((line) => !/^\s/.test(line))) ?? pick(lines)?.trim();
  if (!why) return `${label} exited`;
  const text = why.replace(/^error:\s*/i, "");
  return `${label} exited: ${text.length > 300 ? `${text.slice(0, 299)}…` : text}`;
}

/** Keeps a line that a program printed, and only the last few. */
export function keepPrinted(printed: string[], line: string): void {
  printed.push(line);
  if (printed.length > 20) printed.shift();
}
