import { useRef, useState, useSyncExternalStore } from "react";
import { cancelHarnessLogin, harnessLoginProgress, loginHarness, subscribeHarnessLogin } from "../../../integrations/harness/core/auth";
import type { RateLimitProvider } from "../../providers/model/rateLimits";
import { loadRateLimits } from "../../providers/model/rateLimitsCache";
import type { HarnessId } from "../../sessions/model/session";

/** The plans whose use the app shows, which a sign-in brings back. */
const WITH_USAGE: readonly HarnessId[] = ["claude", "codex", "devin"];

/**
 * A program's own sign-in, started from the app. The program opens the browser
 * and keeps what comes back; the app only learns whether it worked.
 */
export function useSignIn(harness: HarnessId, accountId?: string) {
  const [step, setStep] = useState<"idle" | "browser" | "done">("idle");
  const [trouble, setTrouble] = useState("");
  const givenUp = useRef(false);
  // Started from another place in the app, it is the same sign-in.
  const elsewhere = useSyncExternalStore(subscribeHarnessLogin, () => harnessLoginProgress(harness, accountId), () => undefined);
  const start = () => {
    givenUp.current = false;
    setTrouble("");
    setStep("browser");
    loginHarness(harness, accountId).then(
      () => {
        setStep("done");
        if (WITH_USAGE.includes(harness)) void loadRateLimits(harness as RateLimitProvider, accountId ?? "default", true);
      },
      (reason: unknown) => {
        setStep("idle");
        if (!givenUp.current) setTrouble(reason instanceof Error ? reason.message : String(reason));
      },
    );
  };
  const cancel = () => {
    givenUp.current = true;
    void cancelHarnessLogin(harness, accountId);
  };
  return { step: elsewhere ? "browser" as const : step, trouble, start, cancel };
}
