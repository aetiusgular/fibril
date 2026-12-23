/** What a command is called in a header: the program and its own verb, "cargo test" for "cd gate && cargo test -p derm-gate". */
export function commandName(command: string): string {
  const line = command.trim().split("\n")[0].replace(/^(?:cd\s+\S+\s*(?:&&|;)\s*)+/, "");
  const words = line.split(/\s+/).filter((word) => word && !/^[A-Za-z_]\w*=/.test(word));
  while (/^(sudo|env|time|nohup|exec|command)$/.test(words[0] ?? "")) words.shift();
  const program = words[0]?.split("/").pop()?.replace(/^["']|["']$/g, "") ?? "";
  if (!program) return "command";
  const verb = words[1] && /^[a-z][a-z0-9:-]*$/i.test(words[1]) && words[1].length <= 18 ? words[1] : "";
  return verb ? `${program} ${verb}` : program;
}

export type Colored = { text: string; color?: string; bold?: boolean; dim?: boolean };
const COLORS = ["var(--color-cs-faint)", "#e5776f", "#8fd3a8", "#e2bd6b", "#7ea6f2", "#c39af0", "#74c7d4", "var(--color-cs-text)"];

/** Output as a terminal shows it: colors kept, cursor moves dropped, a line rewritten with a carriage return shown once. */
export function coloredText(output: string): Colored[] {
  const lines = output.replace(/\r\n/g, "\n").split("\n").map((line) => (line.includes("\r") ? (line.split("\r").filter(Boolean).pop() ?? "") : line));
  const parts: Colored[] = [];
  let style: Omit<Colored, "text"> = {};
  // eslint-disable-next-line no-control-regex
  for (const piece of lines.join("\n").split(/(\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b.)/)) {
    if (!piece.startsWith("\x1b")) {
      if (piece) parts.push({ text: piece, ...style });
      continue;
    }
    const codes = /^\x1b\[([0-9;]*)m$/.exec(piece)?.[1];
    if (codes === undefined) continue;
    const list = codes.split(";").map(Number);
    for (let at = 0; at < list.length; at += 1) {
      const code = list[at];
      if (code === 0) style = {};
      else if (code === 1) style = { ...style, bold: true };
      else if (code === 2) style = { ...style, dim: true };
      else if (code === 22) style = { color: style.color };
      else if (code === 39) style = { bold: style.bold, dim: style.dim };
      else if (code >= 30 && code <= 37) style = { ...style, color: COLORS[code - 30] };
      else if (code >= 90 && code <= 97) style = { ...style, color: COLORS[code - 90] };
      else if (code === 38 || code === 48) at += list[at + 1] === 5 ? 2 : 4;
    }
  }
  return parts;
}
