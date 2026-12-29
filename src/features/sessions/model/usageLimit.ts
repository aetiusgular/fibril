import { formatResetDuration } from "../../providers/model/rateLimits";
import type { Session, UsageLimit } from "./session";

/** A fallback for adapters that report exhausted accounts as plain errors. */
export function usageLimitFromError(message: string, now = Date.now()): UsageLimit | undefined {
  if (
    !/(?:usage|spending|monthly|weekly|daily) limit (?:reached|exceeded)|(?:quota|credits?) (?:exceeded|exhausted|depleted)|insufficient[_ ](?:quota|credits)|hit your (?:[\w-]+ ){0,3}limit|out of (?:extra )?usage|credit balance is too low/i.test(
      message,
    )
  )
    return undefined;
  const resetsAt = resetFromText(message, now);
  return resetsAt === undefined ? {} : { resetsAt };
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const RESET = /\bresets?(?: at)? (?:([a-z]{3}) (\d{1,2}), )?(\d{1,2})(?::(\d{2}))?(?::\d{2})?(?:\s?([ap]m)\b|(?!\w|:\d|\s?[ap]m\b))(?: \(([\w+-]+(?:\/[\w+-]+)*)\))?/gi;

/** "resets 3pm (America/Los_Angeles)" and "resets Jan 3, 9am (UTC)", as Claude Code writes them. */
function resetFromText(message: string, now: number): number | undefined {
  // The last one is the agent's own. What passes it on may have put its words before.
  const all = [...message.matchAll(RESET)];
  const found = all[all.length - 1];
  if (!found) return undefined;
  const [, month, day, hour, minute = "0", half, zone] = found;
  let h = Number(hour);
  if (half) h = h < 1 || h > 12 ? NaN : (h % 12) + (/p/i.test(half) ? 12 : 0);
  const m = month ? MONTHS.indexOf(month.toLowerCase()) : 0;
  if (!(h <= 23) || Number(minute) > 59 || m < 0) return undefined;
  try {
    const here = clockIn(zone, now);
    const at = (year: number, monthIndex: number, dayOfMonth: number) => {
      const meant = Date.UTC(year, monthIndex, dayOfMonth, h, Number(minute));
      // Its offset at that time, looked up twice for the days when the clocks change.
      const guess = meant - (clockIn(zone, meant) - meant);
      return meant - (clockIn(zone, guess) - guess);
    };
    const today = new Date(here);
    const time = month ? at(today.getUTCFullYear(), m, Number(day)) : at(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    if (time > now) return time;
    return month ? at(today.getUTCFullYear() + 1, m, Number(day)) : at(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1);
  } catch {
    return undefined;
  }
}

/** What a clock in that zone shows, written as if it were UTC. Throws for a zone that does not exist. */
function clockIn(timeZone: string | undefined, at: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** Release the stopped outbox only when the user chooses to recover. */
export function resumeUsageLimitedSession(session: Session): Session {
  if (!session.usageLimit || session.busy) return session;
  return {
    ...session,
    usageLimit: undefined,
    queueStatus: session.queuedMessages?.length ? "active" : undefined,
    queuedMessages: session.queuedMessages?.map((message) => ({
      ...message,
      error: undefined,
    })),
  };
}

/**
 * Point a usage-limited session at another account of its provider. When its
 * native transcript was carried to that account, the same provider session
 * resumes there. Otherwise the next turn starts a new provider thread from a
 * handoff brief; the limited account cannot be asked for a recap.
 */
export function withUsageLimitAccount(
  session: Session,
  accountId: string,
  carried: boolean,
): Session {
  if (carried) return { ...session, providerAccountId: accountId };
  return {
    ...session,
    providerAccountId: accountId,
    providerSessionId: undefined,
    pendingSwitch: {
      ...(session.pendingSwitch ?? {
        from: session.harness,
        fromModel: session.model,
        fromSettings: session.modelSettings,
        fromProviderSessionId: session.providerSessionId,
        fromProviderAccountId: session.providerAccountId,
      }),
      skipOutgoingRecap: true,
    },
  };
}

/** Providers can still refuse right at the reset; give them a moment. */
export const USAGE_LIMIT_RESUME_GRACE_MS = 30_000;

/** "3:16 AM · in 4h 42m" today, "Sep 26, 3:16 AM · in 1d 4h" later. */
export function formatUsageLimitReset(resetsAt: number, now: number): string {
  const reset = new Date(resetsAt);
  const sameDay = reset.toDateString() === new Date(now).toDateString();
  const when = reset.toLocaleString(undefined, {
    ...(sameDay ? {} : { month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
  return `${when} · in ${formatResetDuration(resetsAt - now)}`;
}

/** Idle, armed, and past its reset: time to send the continue turn. */
export function usageLimitResumeDue(session: Session, now: number): boolean {
  const limit = session.usageLimit;
  if (!limit?.resumeAtReset || limit.resetsAt == null || session.busy) {
    return false;
  }
  return now >= limit.resetsAt + USAGE_LIMIT_RESUME_GRACE_MS;
}

/** Desktop-owned contract for the paired phone. Never infer reset windows on the phone. */
export type MobileUsageLimit = {
  token: string;
  resetsAt?: number;
  resumeAtReset: boolean;
  canResume: boolean;
  canAutoResume: boolean;
  resetLabel: string;
  limitation: string;
};

export function usageLimitWaiting(limit: UsageLimit, now: number): boolean {
  return limit.resetsAt != null && limit.resetsAt > now;
}

export function mobileUsageLimit(
  session: Session,
  now = Date.now(),
): MobileUsageLimit | null {
  const limit = session.usageLimit;
  if (!limit) return null;
  const supported =
    !session.cwd.startsWith("remote://") && !session.worktreeRemoved;
  const waiting = usageLimitWaiting(limit, now);
  return {
    token: JSON.stringify([
      session.id,
      session.harness,
      session.model,
      session.providerAccountId,
      session.providerSessionId,
      session.blocks.length,
      session.blocks[session.blocks.length - 1]?.id,
      limit,
    ]),
    resetsAt: limit.resetsAt,
    resumeAtReset: !!limit.resumeAtReset,
    canResume: supported && !session.busy && !waiting,
    canAutoResume: supported && !session.busy && waiting,
    resetLabel:
      limit.resetsAt == null
        ? "Reset time unknown"
        : waiting
          ? `Resets ${formatUsageLimitReset(limit.resetsAt, now)}`
          : "Limit has reset",
    limitation: supported
      ? "Automatic continuation requires Fibril running with this session loaded. This preference is kept only until the session closes or the app restarts."
      : session.worktreeRemoved
        ? "This session’s working copy was removed. Open it on desktop to recover."
        : "Continue this session on its remote desktop. Mobile usage-limit recovery is unavailable for this session.",
  };
}

export function validateMobileUsageLimit(
  session: Session,
  token: unknown,
  automatic: boolean,
): MobileUsageLimit {
  const state = mobileUsageLimit(session);
  if (!state)
    throw new Error("This session is no longer paused by a usage limit");
  if (state.token !== token)
    throw new Error(
      "This session changed. Wait for it to refresh and try again.",
    );
  if (!(automatic ? state.canAutoResume : state.canResume))
    throw new Error(
      state.resetsAt != null && state.resetsAt > Date.now() && !automatic
        ? `${state.resetLabel}. Enable Resume at reset or try again after the allowance resets.`
        : "This session cannot continue right now. Check it on desktop and try again.",
    );
  return state;
}
