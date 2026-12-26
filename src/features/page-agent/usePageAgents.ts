import { useEffect, useLayoutEffect, type MutableRefObject } from "react";
import { HARNESS_TITLE, sessionWorkCwd, type Session } from "../sessions/model/session";
import { harnessReloadTurn, observeHarnessTurns } from "../../integrations/harness/core/registry";
import { bindPages, releaseChat, type PageHost } from "./model/pageAgent";
import { findHistoryServer } from "../handoff/model/lookup";
import { findPageServer } from "./model/pageServer";

/** The accent, and what can be read on it. */
function handColor(): { on: string; ink: string } {
  const on = getComputedStyle(document.documentElement).getPropertyValue("--color-cs-local").trim() || "#6e9bf0";
  const [r, g, b] = /^#[\da-f]{6}$/i.test(on) ? [1, 3, 5].map((at) => Number.parseInt(on.slice(at, at + 2), 16)) : [0, 0, 0];
  return { on, ink: 0.299 * r + 0.587 * g + 0.114 * b > 140 ? "#000000" : "#ffffff" };
}

/** Lets the agents of this window's chats work in its browser tabs. */
export function usePageAgents({ sessionsRef, ...app }: { sessionsRef: MutableRefObject<Session[]> } & Pick<PageHost, "openTab" | "hasTab" | "tell">): void {
  useLayoutEffect(() => {
    bindPages({
      ...app,
      chat: (id) => {
        const session = sessionsRef.current.find((entry) => entry.id === id);
        if (!session || session.worktreeRemoved) return undefined;
        return {
          cwd: sessionWorkCwd(session),
          who: HARNESS_TITLE[session.harness],
          runtimeMode: session.runtimeMode,
          planning: harnessReloadTurn(id)?.intent === "plan",
        };
      },
      color: handColor,
    });
  });
  useEffect(() => { void findPageServer(); void findHistoryServer(); }, []);
  useEffect(() => observeHarnessTurns((id, event) => { if (event.type === "turn.completed") releaseChat(id); }), []);
}
