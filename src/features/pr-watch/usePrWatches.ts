import { useEffect, useRef } from "react";
import { fetchGithubPrChecks } from "../inbox/model/githubPrChecks";
import { githubWorkItemThread } from "../inbox/model/githubTasks";
import { sha256Hex } from "../app-preview/model/sha256";
import { MAX_FIX_ATTEMPTS, prBarSettings } from "../pr-bar/model/prBar";
import { outboundCallAllowed } from "../settings/model/outboundCalls";
import { lookAtPr } from "./prNews";
import { keepSeen, prWatches, type PrWatch, unwatchPr } from "./prWatch";

const EVERY_MS = 2 * 60_000;
type Tell = (chat: string, text: string, requestId: string) => Promise<boolean>;

/** Looks at one pull request a chat on this computer follows. */
export const lookAt = (watch: PrWatch, tell: Tell): Promise<void> =>
  lookAtPr(watch, {
    read: async () => {
      const [checks, thread] = await Promise.all([
        fetchGithubPrChecks(watch.cwd, watch.repo, watch.number),
        githubWorkItemThread(watch.cwd, watch.repo, "pr", watch.number, { force: true }),
      ]);
      return { checks, thread };
    },
    current: () => prWatches().find((one) => one.repo === watch.repo && one.number === watch.number),
    fixes: (head) => {
      const { autoFix, fixAttempts, lastFixedHead } = prBarSettings(watch);
      return autoFix && (fixAttempts < MAX_FIX_ATTEMPTS || lastFixedHead === head);
    },
    // The same news has the same ID in every window, so the chat takes it once.
    tell: (text, { lines }, { since, told }) => tell(watch.chat, text, `pr-${watch.number}-${sha256Hex(JSON.stringify([watch.repo, since, told, lines])).slice(0, 16)}`),
    keep: (seen, told) => keepSeen(watch, seen, told),
    drop: () => unwatchPr(watch),
  });

export function usePrWatches(tell: Tell) {
  const now = useRef(tell);
  now.current = tell;
  useEffect(() => {
    let busy = false;
    const look = async () => {
      if (busy || !outboundCallAllowed("github-lookups")) return;
      busy = true;
      for (const watch of prWatches()) await lookAt(watch, (...args) => now.current(...args)).catch((error) => console.debug("[fibril] pull request", error));
      busy = false;
    };
    const first = window.setTimeout(look, 20_000);
    const timer = window.setInterval(look, EVERY_MS);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
}
