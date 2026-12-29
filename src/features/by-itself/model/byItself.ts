import type { ByItself, Session, UsageLimit } from "../../sessions/model/session";

const SWITCHES = ["limit", "restart"] as const satisfies readonly (keyof ByItself)[];

/** Only what is switched on is kept. Everything else a store or a request may hold is left out. */
export function sanitizeByItself(value: unknown): ByItself | undefined {
  if (!value || typeof value !== "object") return undefined;
  const on = SWITCHES.filter((key) => (value as Record<string, unknown>)[key] === true);
  return on.length ? Object.fromEntries(on.map((key) => [key, true])) : undefined;
}

/** A limit the chat has run into, waited out by itself where that is switched on. */
export const withLimit = (session: Session, usageLimit: UsageLimit | undefined): UsageLimit | undefined =>
  usageLimit && session.byItself?.limit ? { ...usageLimit, resumeAtReset: true } : usageLimit;
