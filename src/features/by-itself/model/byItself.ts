import type { ByItself, LookAgain, Session, UsageLimit } from "../../sessions/model/session";

const SWITCHES = ["limit", "restart", "later"] as const satisfies readonly (keyof ByItself)[];

/** Only what is switched on is kept. Everything else a store or a request may hold is left out. */
export function sanitizeByItself(value: unknown): ByItself | undefined {
  if (!value || typeof value !== "object") return undefined;
  const on = SWITCHES.filter((key) => (value as Record<string, unknown>)[key] === true);
  return on.length ? Object.fromEntries(on.map((key) => [key, true])) : undefined;
}

export function sanitizeLookAgain(value: unknown): LookAgain | undefined {
  const { at, what } = (value ?? {}) as Record<string, unknown>;
  return typeof at === "number" && Number.isFinite(at) && typeof what === "string" ? { at, what: what.slice(0, 500) } : undefined;
}

/** A limit the chat has run into, waited out by itself where that is switched on. */
export const withLimit = (session: Session, usageLimit: UsageLimit | undefined): UsageLimit | undefined =>
  usageLimit && session.byItself?.limit ? { ...usageLimit, resumeAtReset: true } : usageLimit;
