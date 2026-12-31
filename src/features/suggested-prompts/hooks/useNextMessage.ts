import { useEffect, useRef, useState } from "react";
import { canRunHelper, helperRouteForSession, runHelperPrompt } from "../../../integrations/harness/core/helperPrompt";
import type { Session } from "../../sessions/model/session";
import { mayGuessNext, NEXT_TIMEOUT_MS, nextMessagePrompt, readNextMessage } from "../model/nextMessage";

/**
 * What the person may write next, for the empty message box. Asked for once,
 * when a turn ends in a chat on screen, from the chat's own agent and account.
 */
export function useNextMessage({ session, cwd, on }: { session: Session; cwd: string; on: boolean }): string | null {
  const [guess, setGuess] = useState<{ chat: string; text: string } | null>(null);
  const busy = !!session.busy;
  const was = useRef({ chat: session.id, busy });
  const now = useRef(session);
  now.current = session;
  useEffect(() => {
    const ended = was.current.chat === session.id && was.current.busy && !busy;
    was.current = { chat: session.id, busy };
    setGuess(null);
    if (!ended || !on) return;
    const stop = new AbortController();
    // The last words of a turn may still be on their way.
    const timer = window.setTimeout(() => {
      const { blocks } = now.current;
      const route = helperRouteForSession({ ...now.current, cwd });
      if (!mayGuessNext(now.current) || !canRunHelper(route)) return;
      runHelperPrompt(route, { cwd, prompt: nextMessagePrompt(blocks), baseTimeoutMs: NEXT_TIMEOUT_MS, short: true, signal: stop.signal }).then(
        (raw) => {
          const text = readNextMessage(raw, blocks);
          if (text && !stop.signal.aborted) setGuess({ chat: session.id, text });
        },
        (error) => { if (!stop.signal.aborted) console.debug("[fibril] next message", error); },
      );
    }, 300);
    return () => { window.clearTimeout(timer); stop.abort(); };
  }, [session.id, busy, on, cwd]);
  return guess?.chat === session.id ? guess.text : null;
}
