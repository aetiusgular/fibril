import { emit, listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";

/** Apart from openWork.ts, so that the quick composer's page does not load the workspace. */
export const ASK = "app-update-ask";
export const ANSWER = "app-update-answer";
/** Its window's label, as in window.rs. */
export const QUICK = "quick-composer";

export type Ask = { id: string; what: "work" | "save" | "go-on" };
export type Answer = { id: string; from: string; project?: string; work?: string[]; saved?: boolean };

/** Answers for the quick composer, which keeps no text over a restart. */
export function useQuickWork(holds: boolean) {
  const latest = useRef(holds);
  latest.current = holds;
  useEffect(() => {
    const off = listen<Ask>(ASK, async ({ payload: { id, what } }) => {
      if (what !== "work") return;
      const work = latest.current ? ["Your message in the quick composer"] : [];
      await emit(ANSWER, { id, from: QUICK, work } satisfies Answer);
    });
    return () => void off.then((stop) => stop());
  }, []);
}
