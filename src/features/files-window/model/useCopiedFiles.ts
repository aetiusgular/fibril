import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useRef, useState } from "react";
import { slash } from "../../../shared/lib/paths";

/** Files dropped on the window from outside the app. True while they are over it. */
export function useCopiedFiles(ready: boolean, take: (paths: string[]) => void): boolean {
  const [over, setOver] = useState(false);
  const live = useRef({ ready, take });
  live.current = { ready, take };
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    const listening = (() => {
      try {
        return getCurrentWebview().onDragDropEvent(({ payload }) => {
          setOver(live.current.ready && (payload.type === "enter" || payload.type === "over"));
          if (payload.type === "drop" && live.current.ready && payload.paths.length) live.current.take(payload.paths.map(slash));
        });
      } catch {
        return null; // a browser, in tests
      }
    })();
    void listening?.then((stop) => { if (gone) stop(); else off = stop; }, () => undefined);
    return () => { gone = true; off?.(); };
  }, []);
  return over;
}
