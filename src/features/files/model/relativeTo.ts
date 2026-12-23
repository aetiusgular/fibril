/** The path a Markdown file uses for another file: from its own folder, with spaces written so that they still read as one address. */
export function relativeTo(document: string, target: string): string {
  const from = document.replace(/\\/g, "/").split("/").slice(0, -1);
  const to = target.replace(/\\/g, "/").split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same += 1;
  if (same < 2 && from.length) return target;
  return [...from.slice(same).map(() => ".."), ...to.slice(same)].join("/").replace(/ /g, "%20");
}
