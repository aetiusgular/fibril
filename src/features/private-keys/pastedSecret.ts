// Copied from T3 Code 0.1.18, packages/client-runtime/src/secretRequest.ts, the part on pasted keys (MIT, see NOTICE).
// Whole-token matches on documented prefixes and lengths only: a false positive interrupts an
// ordinary paste, so an unlisted key shape is left alone.
interface PastedKeyShape {
  readonly name: string;
  readonly pattern: RegExp;
  readonly body: "alnum" | "letters" | null;
}

const PASTED_KEY_SHAPES: ReadonlyArray<PastedKeyShape> = [
  { name: "OPENROUTER_API_KEY", pattern: /^(sk-or-v1-)[0-9a-f]{64}$/, body: null },
  {
    name: "ANTHROPIC_API_KEY",
    pattern: /^(sk-ant-(?:api03|admin01)-)([A-Za-z0-9_-]{93})AA$/,
    body: "alnum",
  },
  {
    name: "CLAUDE_CODE_OAUTH_TOKEN",
    pattern: /^(sk-ant-oat01-)[A-Za-z0-9_-]{80,120}$/,
    body: "alnum",
  },
  {
    name: "OPENAI_API_KEY",
    pattern:
      /^(sk-(?:proj|svcacct|admin)-)(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})T3BlbkFJ(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})$/,
    body: "alnum",
  },
  {
    name: "OPENAI_API_KEY",
    pattern: /^(sk-)[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}$/,
    body: "alnum",
  },
  { name: "GITHUB_TOKEN", pattern: /^(gh[pousr]_)[A-Za-z0-9]{36}$/, body: "alnum" },
  {
    name: "GITHUB_TOKEN",
    pattern: /^(github_pat_)[A-Za-z0-9]{22}_[A-Za-z0-9]{59}$/,
    body: "alnum",
  },
  { name: "GOOGLE_API_KEY", pattern: /^(AIza)[0-9A-Za-z_-]{35}$/, body: "alnum" },
  { name: "GROQ_API_KEY", pattern: /^(gsk_)[A-Za-z0-9]{52}$/, body: "alnum" },
  { name: "XAI_API_KEY", pattern: /^(xai-)[A-Za-z0-9]{80}$/, body: "alnum" },
  { name: "HF_TOKEN", pattern: /^(hf_)[A-Za-z]{34}$/, body: "letters" },
  { name: "PERPLEXITY_API_KEY", pattern: /^(pplx-)[A-Za-z0-9]{48}$/, body: "alnum" },
  { name: "REPLICATE_API_TOKEN", pattern: /^(r8_)[A-Za-z0-9]{37}$/, body: "alnum" },
  {
    name: "STRIPE_SECRET_KEY",
    pattern: /^((?:sk|rk)_(?:live|test)_)[A-Za-z0-9]{24,247}$/,
    body: "alnum",
  },
  { name: "NPM_TOKEN", pattern: /^(npm_)[A-Za-z0-9]{36}$/, body: "alnum" },
  { name: "LINEAR_API_KEY", pattern: /^(lin_api_)[A-Za-z0-9]{40}$/, body: "alnum" },
  {
    name: "SENDGRID_API_KEY",
    pattern: /^(SG\.)[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/,
    body: "alnum",
  },
  {
    name: "SLACK_TOKEN",
    pattern: /^(xox[bp]-)\d{6,}-\d{6,}(?:-\d{6,})?-[A-Za-z0-9]{24,64}$/,
    body: null,
  },
];

// Build tools ship variables with these prefixes to the browser, so a NAME=value line using one
// holds a value its owner already publishes.
const PUBLIC_ENV_PREFIXES = [
  "NEXT_PUBLIC_",
  "NUXT_PUBLIC_",
  "EXPO_PUBLIC_",
  "PUBLIC_",
  "VITE_",
  "REACT_APP_",
  "VUE_APP_",
  "GATSBY_",
  "STORYBOOK_",
];

const PASTED_ASSIGNMENT =
  /^(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]{0,63})[ \t]*=[ \t]*(["']?)([^\s"'#]+)\2(?:[ \t]*#.*)?$/;

export interface PastedSecret {
  /** The key alone, without a `NAME=` the paste carried. */
  readonly value: string;
  /** The paste's own name, or one guessed from the key's shape. */
  readonly name: string;
}

// Random bodies have both cases with two capitals in a row somewhere (and a digit, when the
// alphabet has digits); camelCase names and Title-Case slugs almost never do.
function looksRandom(body: string, alphabet: "alnum" | "letters") {
  return /[a-z]/.test(body) && /[A-Z]{2}/.test(body) && (alphabet === "letters" || /\d/.test(body));
}

function matchPastedKey(value: string) {
  for (const shape of PASTED_KEY_SHAPES) {
    const match = shape.pattern.exec(value);
    if (match === null) continue;
    const prefix = match[1] ?? "";
    const body = match[2] ?? value.slice(prefix.length);
    if (shape.body !== null && !looksRandom(body, shape.body)) return null;
    return shape.name;
  }
  return null;
}

/** The key when the whole paste is one known API key shape, optionally as a single `NAME=value`. */
export function detectPastedSecret(text: string): PastedSecret | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return null;
  const assignment = PASTED_ASSIGNMENT.exec(trimmed);
  const assigned = assignment?.[1]?.toUpperCase();
  if (assigned !== undefined && PUBLIC_ENV_PREFIXES.some((prefix) => assigned.startsWith(prefix))) {
    return null;
  }
  const value = assignment?.[3] ?? trimmed;
  const name = matchPastedKey(value);
  if (name === null) return null;
  return { value, name: assignment?.[1] ?? name };
}

/** Keep detected lines out of draft text, retaining each original for an explicit plain paste. */
export function detectPastedSecrets(text: string, formatted = text) {
  // Link restoration preserves line breaks. Detect on plain labels and retain formatting only on other lines.
  const lines = formatted === text ? null : formatted.split(/\r\n?|\n/);
  let index = 0;
  const secrets: Array<PastedSecret & { text: string }> = [];
  const remaining = text.replace(
    /([^\r\n]*)(\r\n?|\n|$)/g,
    (whole, line: string, ending: string) => {
      const restored = lines?.[index++];
      const secret = detectPastedSecret(line);
      if (!secret) return restored === undefined ? whole : restored + ending;
      secrets.push({ ...secret, text: line });
      return "";
    },
  );
  return secrets.length === 0 ? null : { secrets, text: remaining.trim() ? remaining : "" };
}

/** A key name must work as an env var and must not itself look like a key. */
export function pastedSecretNameProblem(name: string, taken: readonly string[]) {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) || detectPastedSecret(name)) return "invalid";
  return taken.includes(name) ? "taken" : null;
}

/** `name`, or `name_2`, `name_3`… trimmed to stay within the 64 characters a reference allows. */
export function uniquePastedSecretName(name: string, taken: ReadonlySet<string>) {
  let candidate = name;
  for (let index = 2; taken.has(candidate); index += 1) {
    const suffix = `_${index}`;
    candidate = name.slice(0, 64 - suffix.length) + suffix;
  }
  return candidate;
}

/** What the message carries in place of a stored key; the file path is all the agent needs. */
export const pastedSecretReference = (name: string, file: string) =>
  `${name} (saved in \`${file}\`; read it inside commands and never print it)`;
