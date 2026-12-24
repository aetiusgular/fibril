import { useEffect, useRef, useState } from "react";
import { statFiles } from "../../../platform/tauri/fs";

/** Why a file did not open: it is not there, a program still writes it, or neither. */
export type Unfinished = "missing" | "writing" | "still";

const EVERY = 1_500;
/** A file nobody touched for this long is taken to be done. */
const REST = 3_000;

/** Whether a program may still be writing a file. Some half videos open, and end too soon. */
export async function beingWritten(path: string): Promise<boolean> {
  const time = (await statFiles([path]).catch(() => undefined))?.[0]?.mtimeMs;
  return typeof time === "number" && Math.abs(Date.now() - time) < REST;
}

/**
 * Follows a file that could not be shown, such as a video an agent is still
 * making, and calls `again` once it has come and come to rest. `null` until the
 * first look, and while nothing failed.
 */
export function useUnfinishedFile(path: string, failed: boolean, again: () => void): Unfinished | null {
  const [state, setState] = useState<Unfinished | null>(null);
  const retry = useRef(again);
  retry.current = again;
  useEffect(() => {
    if (!failed) return setState(null);
    let timer = 0;
    let gone = false;
    let first = true;
    let last: number | null = null;
    /** Since when it is as it is now, on this clock: another machine's may be off. */
    let since = 0;
    let waited = false;
    const look = async () => {
      const found = document.hidden && !first ? undefined : (await statFiles([path]).catch(() => undefined))?.[0]?.mtimeMs;
      if (gone) return;
      const now = Date.now();
      if (found === null) {
        waited = true;
        last = null;
        setState("missing");
      } else if (found !== undefined) {
        const fresh = first && now - found < REST;
        if ((!first && found !== last) || fresh) { since = now; waited = true; }
        last = found;
        if (!waited) setState("still");
        else if (now - since < REST) setState("writing");
        else { retry.current(); return; }
      }
      first = false;
      timer = window.setTimeout(look, EVERY);
    };
    void look();
    return () => { gone = true; window.clearTimeout(timer); };
  }, [path, failed]);
  return failed ? state : null;
}
