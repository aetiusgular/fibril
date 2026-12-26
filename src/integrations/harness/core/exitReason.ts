/** A line without a terminal's controls: links and titles, colors, and characters that hide or turn text. */
function plain(line: string): string {
  return (
    line
      // eslint-disable-next-line no-control-regex
      .replace(/(?:\u001b\]|\u009d)[^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)/g, "")
      // eslint-disable-next-line no-control-regex
      .replace(/(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g, "")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
  );
}

/** What to say when the process ends by itself: the error it printed, else its last line, so the reason is not only in a log. */
export function exitReason(label: string, printed: readonly string[]): string {
  const lines = printed.map((line) => plain(line).trimEnd()).filter(Boolean);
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
