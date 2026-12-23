import type { SessionToolImage } from "../../tool-images/model/sessionToolImages";

const ADDRESS = /\b(?:https?:\/\/)?((?:localhost|127\.0\.0\.1|\[::1\]|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:\/[^\s"')]*)?)/;

/** What a picture shows, in words: the page's address, or the tool that took it. */
export function pictureName(title: string): { name: string; url?: string } {
  const web = /\bhttps?:\/\/[^\s"')]+/.exec(title)?.[0];
  if (web) return { name: web.replace(/^https?:\/\//, "").replace(/\/$/, ""), url: web };
  const local = ADDRESS.exec(title)?.[1];
  if (local && /^(localhost|127\.|\[::1\])/.test(local)) return { name: local.replace(/\/$/, ""), url: `http://${local}` };
  const words = title.replace(/^mcp__/, "").replace(/[_-]+/g, " ").trim();
  return { name: words ? words.charAt(0).toUpperCase() + words.slice(1) : "Picture" };
}

/** A later screenshot of the same page often names no address, so it takes the last one before it. */
export function pictureAt(images: readonly SessionToolImage[], index: number): { name: string; url?: string } {
  const own = pictureName(images[index].title);
  if (own.url) return own;
  if (!/browser|page|screenshot|navigate/i.test(images[index].title)) return own;
  for (let at = index - 1; at >= 0; at -= 1) {
    const before = pictureName(images[at].title);
    if (before.url) return before;
  }
  return own;
}

/** What to call a picture that is saved: as the file it was read from, or after what it shows. */
export function pictureFileName(name: string): string {
  const file = /([^/\\\s]+)\.(?:png|jpe?g|gif|webp|bmp)$/i.exec(name)?.[1] ?? name;
  return `${file.replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60) || "picture"}.png`;
}
