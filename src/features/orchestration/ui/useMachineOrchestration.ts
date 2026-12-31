import { useMemo, useRef } from "react";
import {
  machineOrchestration,
  type AskMachine,
} from "../model/machineOrchestration";

/** The `OrchestrationActions` of a chat on a machine. Without `ask` its program is too old. */
export function useMachineOrchestration(
  ask: AskMachine | null,
  sessionId: string,
) {
  const latest = useRef(ask);
  latest.current = ask;
  const able = !!ask;
  return useMemo(
    () =>
      able
        ? machineOrchestration(
            (params) =>
              latest.current?.(params) ??
              Promise.reject(new Error("This machine is not connected")),
          )
        : null,
    // Another chat has other runs and other cards.
    [able, sessionId],
  );
}
