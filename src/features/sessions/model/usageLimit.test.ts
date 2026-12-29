import { describe, expect, it } from "vitest";
import { newSession, type Session } from "./session";
import {
  formatUsageLimitReset,
  USAGE_LIMIT_RESUME_GRACE_MS,
  usageLimitResumeDue,
  usageLimitFromError,
  resumeUsageLimitedSession,
  withUsageLimitAccount,
} from "./usageLimit";

function limited(patch: Partial<Session> = {}): Session {
  return {
    ...newSession("codex", "/tmp/project"),
    usageLimit: { resetsAt: 10_000, resumeAtReset: true },
    ...patch,
  };
}

describe("usageLimitResumeDue", () => {
  it("waits for the reset plus a grace period", () => {
    expect(usageLimitResumeDue(limited(), 10_000)).toBe(false);
    expect(
      usageLimitResumeDue(limited(), 10_000 + USAGE_LIMIT_RESUME_GRACE_MS),
    ).toBe(true);
  });

  it("only resumes idle sessions the user armed", () => {
    const later = 10_000 + USAGE_LIMIT_RESUME_GRACE_MS;
    expect(usageLimitResumeDue(limited({ busy: true }), later)).toBe(false);
    expect(
      usageLimitResumeDue(limited({ usageLimit: { resetsAt: 10_000 } }), later),
    ).toBe(false);
    expect(
      usageLimitResumeDue(
        limited({ usageLimit: { resumeAtReset: true } }),
        later,
      ),
    ).toBe(false);
  });
});

describe("the reset in a limit's own words", () => {
  // 29 Dec 2026, 10:00 in Los Angeles.
  const now = Date.UTC(2026, 11, 29, 18, 0);
  it.each([
    ["You've hit your session limit · resets 3pm (America/Los_Angeles)", Date.UTC(2026, 11, 29, 23, 0)],
    ["You've hit your 5-hour limit · resets 3:30am (UTC)", Date.UTC(2026, 11, 30, 3, 30)],
    ["You've hit your weekly limit · resets Jan 3, 9am (America/Los_Angeles)", Date.UTC(2027, 0, 3, 17, 0)],
    ["You're out of extra usage · resets 12am (UTC)", Date.UTC(2026, 11, 30, 0, 0)],
    // pi-claude-bridge puts its own words, with the machine's clock, before Claude Code's.
    ["Claude quota exceeded — rate limit (five_hour) — resets 11:05:00 PM: You've hit your session limit · resets 11:05pm (UTC)", Date.UTC(2026, 11, 29, 23, 5)],
  ])("%s", (message, resetsAt) => {
    expect(usageLimitFromError(message, now)).toEqual({ resetsAt });
  });

  it("reads the machine's own clock where no zone is named", () => {
    // Every hour of the day: morning alone would hide a lost PM.
    for (let hours = 1; hours <= 23; hours++) {
      const at = new Date(now);
      at.setHours(at.getHours() + hours, 0, 0, 0);
      for (const clock of [at.toLocaleTimeString("en-US"), at.toLocaleTimeString("en-GB")])
        expect(usageLimitFromError(`Claude quota exceeded — rate limit (five_hour) — resets ${clock}: failed`, now), clock).toEqual({ resetsAt: at.getTime() });
    }
  });

  it("does not guess at what is no time", () => {
    for (const message of ["You've hit your usage limit · resets soon", "You've hit your usage limit · resets 27:00", "You've hit your usage limit · resets 3pm (Mars/Olympus)"])
      expect(usageLimitFromError(message, now)).toEqual({});
  });
});

describe("provider error fallback", () => {
  it.each([
    "You've hit your usage limit.",
    "Quota exceeded for this account",
    "insufficient_quota",
    "Credit balance is too low",
    "Monthly limit exceeded",
  ])("recognizes an exhausted account: %s", (message) => {
    expect(usageLimitFromError(message)).toEqual({});
  });

  it.each([
    "429: rate limit exceeded, retry in 3 seconds",
    "Server overloaded",
    "Context window exceeded",
    "Invalid API key",
    "Network timeout",
  ])("keeps other failures out of usage recovery: %s", (message) => {
    expect(usageLimitFromError(message)).toBeUndefined();
  });
});

it("only releases the outbox of an idle usage-limited session", () => {
  const session = limited({
    queueStatus: "paused",
    queuedMessages: [
      {
        id: "head",
        text: "Check tests",
        attachments: [],
        error: "Quota exceeded",
      },
    ],
  });
  const resumed = resumeUsageLimitedSession(session);
  expect(resumed.usageLimit).toBeUndefined();
  expect(resumed.queueStatus).toBe("active");
  expect(resumed.queuedMessages).toEqual([
    { id: "head", text: "Check tests", attachments: [], error: undefined },
  ]);
  expect(resumeUsageLimitedSession({ ...session, busy: true }).usageLimit).toBe(
    session.usageLimit,
  );
  const ordinary = { ...session, usageLimit: undefined };
  expect(resumeUsageLimitedSession(ordinary)).toBe(ordinary);
});

describe("formatUsageLimitReset", () => {
  it("shows the time and what is left", () => {
    const now = new Date(2026, 8, 25, 22, 34).getTime();
    const today = new Date(2026, 8, 25, 23, 50).getTime();
    expect(formatUsageLimitReset(today, now)).toMatch(/ · in 1h 16m$/);
    const tomorrow = new Date(2026, 8, 26, 3, 16).getTime();
    expect(formatUsageLimitReset(tomorrow, now)).toMatch(/26.* · in 4h 42m$/);
  });
});

describe("withUsageLimitAccount", () => {
  it("keeps the provider session when the transcript was carried over", () => {
    const original = limited({
      providerSessionId: "thread-1",
      providerAccountId: "personal",
    });
    const next = withUsageLimitAccount(original, "work", true);
    expect(next.providerAccountId).toBe("work");
    expect(next.providerSessionId).toBe("thread-1");
    expect(next.pendingSwitch).toBeUndefined();
  });

  it("hands off to a new provider session without asking the limited account", () => {
    const original = limited({
      providerSessionId: "thread-1",
      providerAccountId: "personal",
    });
    const next = withUsageLimitAccount(original, "work", false);
    expect(next.providerAccountId).toBe("work");
    expect(next.providerSessionId).toBeUndefined();
    expect(next.pendingSwitch).toMatchObject({
      from: "codex",
      fromProviderSessionId: "thread-1",
      fromProviderAccountId: "personal",
      skipOutgoingRecap: true,
    });
  });
});
