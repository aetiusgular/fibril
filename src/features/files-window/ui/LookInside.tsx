import { useEffect, useState } from "react";
import { readBinaryFile } from "../../../platform/tauri/fs";
import { sniffImageMime } from "../../files/model/filePreview";
import { dateOf, fileHead, kindOf, opens, sizeOf, type FileEntry } from "../model/listing";
import type { Look } from "../model/looks";

/** Larger pictures are named and not drawn. */
const MOST_BYTES = 25_000_000;
type Inside = { path: string; picture?: string; text?: string };

/** What a chosen file looks like, and the facts about it. A `title` stands in for a name and a date that say nothing yet. */
export function LookInside({ entry, look, title }: { entry: FileEntry; look: Look; title?: string }) {
  const [inside, setInside] = useState<Inside | null>(null);
  const [pixels, setPixels] = useState("");
  useEffect(() => {
    let on = true;
    let url: string | undefined;
    setPixels("");
    const read = async (): Promise<Inside> => {
      if (opens(entry) || entry.package || !entry.size) return { path: entry.path };
      const text = /\.svg$/i.test(entry.name) ? null : await fileHead(entry.path);
      if (text !== null) return { path: entry.path, text };
      if (entry.size > MOST_BYTES) return { path: entry.path };
      const bytes = await readBinaryFile(entry.path);
      const type = /\.svg$/i.test(entry.name) ? "image/svg+xml" : sniffImageMime(bytes);
      if (!type || !on) return { path: entry.path };
      url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type }));
      return { path: entry.path, picture: url };
    };
    // A file that cannot be read has its name and facts, and no picture.
    read().catch((): Inside => ({ path: entry.path })).then((next) => on && setInside(next));
    return () => { on = false; if (url) URL.revokeObjectURL(url); };
  }, [entry.path, entry.modified, entry.size]);
  const now = inside?.path === entry.path ? inside : null;
  return (
    <aside aria-label={title ?? `About ${entry.name}`} data-look-inside className="cs-scroll hidden w-[230px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-cs-line p-3.5 @min-[760px]:flex">
      {now?.picture ? (
        // An SVG drawn as a picture runs none of its scripts.
        <img src={now.picture} alt="" onLoad={(event) => setPixels(`, ${event.currentTarget.naturalWidth} x ${event.currentTarget.naturalHeight}`)} className="max-h-[190px] w-full rounded-md bg-cs-canvas object-contain" />
      ) : now?.text !== undefined ? (
        <pre className="max-h-[190px] shrink-0 overflow-hidden rounded-md bg-cs-canvas p-2.5 font-mono text-[10px] leading-[14px] text-cs-muted">{now.text.slice(0, 2_000) || "Empty"}</pre>
      ) : null}
      <div className="min-w-0 text-[13px] leading-[19px] text-cs-muted">
        <p className="cs-selectable break-words font-medium text-cs-text">{title ?? entry.name}</p>
        <p>{kindOf(entry, look)}{pixels}</p>
        {sizeOf(entry, look).replace("--", "") ? <p>{sizeOf(entry, look)}</p> : null}
        {entry.modified && !title ? <p>Changed {dateOf(entry, look).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}</p> : null}
      </div>
    </aside>
  );
}
