import { useEffect, useRef } from "react";
import { fetchGithubPrChecks } from "../inbox/model/githubPrChecks";
import { githubWorkItemThread } from "../inbox/model/githubTasks";
import { sha256Hex } from "../app-preview/model/sha256";
import { MAX_FIX_ATTEMPTS, prBarSettings } from "../pr-bar/model/prBar";
import { outboundCallAllowed } from "../settings/model/outboundCalls";
import { keepSeen, MOST_TOLD, newsOf, newsText, prWatches, type PrWatch, unwatchPr } from "./prWatch";

const EVERY_MS = 2 * 60_000;
type Tell = (chat: string, text: string, requestId: string) => Promise<boolean>;

/**
 * Looks at one pull request, and tells its chat what is new. What the chat did
 * not take is told the next time. Without `me`, the login on GitHub, the
 * thread's own `viewer` counts, when it has one.
 */
export async function lookAt(watch: PrWatch, tell: Tell, me = ""): Promise<void> {
  const [checks, thread]: [Awaited<ReturnType<typeof fetchGithubPrChecks>>, Awaited<ReturnType<typeof githubWorkItemThread>> & { viewer?: string }] = await Promise.all([
    fetchGithubPrChecks(watch.cwd, watch.repo, watch.number),
    githubWorkItemThread(watch.cwd, watch.repo, "pr", watch.number, { force: true }),
  ]);
  // Switched off, or handed to another chat, while GitHub answered.
  const now = prWatches().find((one) => one.repo === watch.repo && one.number === watch.number);
  if (!now || now.chat !== watch.chat) return;
  const { autoFix, fixAttempts, lastFixedHead } = prBarSettings(watch);
  // Another window may have told since.
  const news = newsOf(checks, thread, now.seen, { me: me || thread.viewer, fixes: autoFix && (fixAttempts < MAX_FIX_ATTEMPTS || lastFixedHead === checks.headOid) });
  if (!news.lines.length) return keepSeen(watch, news.seen, false);
  const last = news.over || now.told + 1 >= MOST_TOLD;
  // The same news has the same ID in every window, so the chat takes it once.
  const id = sha256Hex(JSON.stringify([watch.repo, now.since, now.told, news.lines])).slice(0, 16);
  if (!(await tell(watch.chat, newsText(watch, news, last), `pr-${watch.number}-${id}`))) return;
  if (last) unwatchPr(watch);
  else keepSeen(watch, news.seen, true);
}

export function usePrWatches(tell: Tell, me?: string) {
  const now = useRef({ tell, me });
  now.current = { tell, me };
  useEffect(() => {
    let busy = false;
    const look = async () => {
      if (busy || !outboundCallAllowed("github-lookups")) return;
      busy = true;
      for (const watch of prWatches()) await lookAt(watch, (...args) => now.current.tell(...args), now.current.me).catch((error) => console.debug("[fibril] pull request", error));
      busy = false;
    };
    const first = window.setTimeout(look, 20_000);
    const timer = window.setInterval(look, EVERY_MS);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
}
