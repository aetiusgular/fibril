import type { HarnessId } from "../../../features/sessions/model/session";

/**
 * Whether each program is signed in, as it said last. Undefined until it was
 * asked, and for the programs that cannot say.
 */
let known: Partial<Record<HarnessId, boolean>> = {};
const listeners = new Set<() => void>();

export function noteSignedIn(harness: HarnessId, signedIn: boolean | undefined): void {
  if (known[harness] === signedIn) return;
  known = { ...known, [harness]: signedIn };
  for (const listener of listeners) listener();
}

export const getSignedIn = () => known;

export function subscribeSignedIn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test seam. */
export function resetSignedIn(): void {
  known = {};
}
