import { useEffect, useRef, useState } from "react";
import { canRunHelper, helperRouteForSession, runHelperPrompt } from "../../../integrations/harness/core/helperPrompt";
import { remoteSessionFor } from "../../connections/model/connections";
import { parseRemotePath } from "../../connections/model/remoteProjects";
import type { Session } from "../../sessions/model/session";
import { askMachine } from "../../source-control/model/askMachine";
import { mayGuessNext, NEXT_TIMEOUT_MS, nextMessagePrompt, readNextMessage } from "../model/nextMessage";

/** The guess of a chat on a machine, from its own agent there. It says "waits" when it needs longer than one request. */
async function guessThere(environmentId: string, chat: string, stop: AbortSignal): Promise<string | null> {
  const sessionId = remoteSessionFor(chat);
  while (sessionId && !stop.aborted) {
    const answer = await askMachine<{ text?: string | null; waits?: boolean }>(environmentId, "sessions.guess", "sessions.guess", { sessionId });
    if (!answer.waits) return answer.text ?? null;
  }
  return null;
}

/**
 * What the person may write next, for the empty message box. Asked for once,
 * when a turn ends in a chat on screen, from the chat's own agent and account.
 */
export function useNextMessage({ session, cwd, on, written }: { session: Session; cwd: string; on: boolean; /** Whether the message box holds something, so that no guess would show. */ written?: () => boolean }): string | null {
  const [guess, setGuess] = useState<{ chat: string; text: string } | null>(null);
  const busy = !!session.busy;
  const was = useRef({ chat: session.id, busy });
  const now = useRef(session);
  now.current = session;
  const holds = useRef(written);
  holds.current = written;
  useEffect(() => {
    const ended = was.current.chat === session.id && was.current.busy && !busy;
    was.current = { chat: session.id, busy };
    setGuess(null);
    if (!ended || !on) return;
    const stop = new AbortController();
    // The last words of a turn may still be on their way.
    const timer = window.setTimeout(() => {
      if (document.hidden || holds.current?.()) return;
      const { blocks } = now.current;
      if (!mayGuessNext(now.current)) return;
      const there = parseRemotePath(cwd);
      const route = there ? null : helperRouteForSession({ ...now.current, cwd });
      if (route && !canRunHelper(route)) return;
      const guess = there
        ? guessThere(there.environmentId, session.id, stop.signal)
        : runHelperPrompt(route!, { cwd, prompt: nextMessagePrompt(blocks), baseTimeoutMs: NEXT_TIMEOUT_MS, short: true, signal: stop.signal }).then((raw) => readNextMessage(raw, blocks));
      guess.then(
        (text) => {
          if (text && !stop.signal.aborted) setGuess({ chat: session.id, text });
        },
        (error) => { if (!stop.signal.aborted) console.debug("[fibril] next message", error); },
      );
    }, 300);
    return () => { window.clearTimeout(timer); stop.abort(); };
  }, [session.id, busy, on, cwd]);
  return guess?.chat === session.id ? guess.text : null;
}
