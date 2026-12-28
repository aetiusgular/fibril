import type { Block, HarnessId } from "../../../features/sessions/model/session";

/**
 * Account-level login commands that can run without an interactive provider
 * picker. OpenCode, Pi, and omp authenticate individual upstream providers,
 * so a single generic browser button would be misleading for them.
 */
const LOGIN_ARGS: Partial<Record<HarnessId, readonly string[]>> = {
  claude: ["auth", "login"],
  codex: ["login"],
  cursor: ["login"],
  grok: ["login", "--oauth"],
  // Fibril uses fx through Vercel AI Gateway. Choosing it explicitly avoids
  // leaving `fx login` waiting on a TTY-only provider picker.
  fx: ["login", "vercel"],
  devin: ["auth", "login"],
};

export function supportsHarnessLogin(harness: HarnessId): boolean {
  return LOGIN_ARGS[harness] != null;
}

/**
 * The programs that take a code from the sign-in page on their input, for a
 * browser that cannot reach them. Claude Code says so in its own prompt.
 */
export function harnessLoginTakesCode(harness: HarnessId): boolean {
  return harness === "claude";
}

/** The page to sign in on, from a line a program prints. */
export function harnessLoginLink(line: string): string | undefined {
  const found = /https:\/\/[^\s"'<>]+/.exec(line)?.[0];
  return found && URL.canParse(found) ? found : undefined;
}

/** Exposed for login execution, settings copy, and regression tests. */
export function harnessLoginArgs(harness: HarnessId): readonly string[] | null {
  return LOGIN_ARGS[harness] ?? null;
}

/**
 * The sign-in to run in a shell of a computer whose browser is not at hand:
 * Codex then gives a code to type on its page, Claude Code asks for the code
 * its page shows. Only for the programs whose own help says so.
 */
export function harnessLoginCommand(harness: HarnessId): string | null {
  if (harness === "claude") return "claude auth login";
  return harness === "codex" ? "codex login --device-auth" : null;
}

/** True for a sign-in that was there and stopped working. */
export function harnessAuthEnded(message: string): boolean {
  return /\b(?:expired|revoked|invalidated|already used|refresh failed|could not be refreshed)\b/i.test(message);
}

/**
 * What the programs print when no sign-in is there or it ended. Claude Code's
 * lines are in its error reference (code.claude.com/docs/en/errors); Codex
 * without a sign-in passes on the refusal of OpenAI's own server, so a refusal
 * by another model server does not count.
 */
const AUTH_ERRORS = [
  /\bauthentication required\b/i,
  /\bnot (?:authenticated|signed in|logged in)\b/i,
  /\b(?:sign-in|login|session) (?:has )?expired\b/i,
  /\boauth token (?:has )?(?:been )?(?:expired|revoked|refresh failed)\b/i,
  /\bplease (?:sign|log) in\b/i,
  /\blog out and sign in again\b/i,
  /\brun [`'"]?\S+ (?:auth )?login\b/i,
  /\brun [`'"]?\/login\b/i,
  /\bstatus 401\b.*\burl: https:\/\/(?:api\.openai|chatgpt)\.com\//is,
];

/** True when a provider error is asking the user to authenticate again. */
export function isHarnessAuthError(message: string): boolean {
  return AUTH_ERRORS.some((pattern) => pattern.test(message));
}

/** Whether the active turn ended on a provider authentication failure. */
export function latestTurnNeedsHarnessLogin(
  blocks: readonly Pick<Block, "role" | "text" | "notice">[],
): boolean {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (!block || block.role === "user") return false;
    if (
      block.role === "system" &&
      block.notice === "error" &&
      isHarnessAuthError(block.text)
    ) {
      return true;
    }
  }
  return false;
}
