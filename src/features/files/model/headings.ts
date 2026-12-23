/** The headings of a Markdown text with the line each is on, for an outline. */
export function headingsOf(text: string): { text: string; level: number; line: number }[] {
  const found: { text: string; level: number; line: number }[] = [];
  let fence = "";
  text.split("\n").forEach((line, at) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) {
      fence = fence ? "" : mark;
      return;
    }
    const heading = fence ? null : /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading?.[2]) found.push({ text: heading[2].replace(/[*_`]/g, ""), level: heading[1].length, line: at + 1 });
  });
  return found;
}
