import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { shellPath } from "../src/features/orchestration/model/orchestration";
import { ACTIONS, APP_ACTIONS, APP_USAGE, USAGE } from "./app-access-usage";

// `fibril-host app` and `fibril-host control`, for the agent of a running turn.
// What it takes and answers is that of `src-tauri/src/control_cli.rs`.

const MOST_INPUT = 262_144;
const HOW = "ACTION [--json JSON | --input FILE|-] [--request-id ID]";

/** For the standing instructions of a chat: an agent elsewhere has a tool of the app for this. */
export const keysNote = () =>
  `If you need a secret, such as an API key, never ask for it in the chat. Run \`${hostCli()} app keys.ask --json '{"name":"STRIPE_SECRET_KEY","reason":"one sentence on what it is for"}'\`. The person gets a private card, and a message with the path of a file comes back once they fill it in.`;

/** How an agent calls this program: by its launcher where one is installed. */
export function hostCli(): string {
  const launcher = fileURLToPath(new URL("../../bin/fibril-host", import.meta.url));
  if (process.platform !== "win32" && existsSync(launcher)) return shellPath(launcher);
  return `${shellPath(process.execPath)} ${shellPath(fileURLToPath(new URL("./host.mjs", import.meta.url)))}`;
}

const usage = (text: string) => text.replaceAll("{exe}", hostCli);

function appHelp(): string {
  const groups = [...new Set(APP_ACTIONS.map((action) => action.split(".")[0]))].join(", ");
  // On top, because an agent may cut a long output.
  return usage(APP_USAGE).replace("\n\n", () => `\n\nAction groups: ${groups}. Run app help GROUP for one group's actions and fields.\n`);
}

/** One action or group, taken from the whole text: its line, and the deeper lines after it. */
function actionHelp(topic: string): string {
  const names = APP_ACTIONS.filter((name) => name === topic || (topic && name.startsWith(`${topic}.`)));
  if (!names.length) throw new Error(`No help for ${topic}. Use one of: ${APP_ACTIONS.join(", ")}. Run app --help for everything.`);
  const blocks = APP_USAGE.slice(APP_USAGE.indexOf("\nActions:\n")).split(/\n(?= {2}\S)/);
  const help = names.map((name) => blocks.find((block) => block.trim().split(/\s/)[0] === name)?.trimEnd() ?? `  ${name}`);
  return `Usage: ${hostCli()} app ${HOW}\n\n${help.join("\n")}\n\nThe output is one JSON line: {"ok":true,"result":...} or {"ok":false,"error":"..."}.\nKeep the same --request-id when retrying a call after an uncertain result.\n`;
}

const isHelp = (word: string) => word === "help" || word === "--help" || word === "-h";
type Call = { action: string; input: Record<string, unknown>; requestId: string };

/** A text is the help that was asked for. */
function parse(args: string[], app: boolean): Call | string {
  const [action, ...rest] = args;
  if (!action || isHelp(action)) {
    if (!app) return usage(USAGE);
    if (action && rest.length > 1) throw new Error("Use app help ACTION, with one action or group.");
    return action && rest.length ? actionHelp(rest[0].trim()) : appHelp();
  }
  const known = app ? [...APP_ACTIONS, "keys.ask"] : ACTIONS;
  if (!known.includes(action)) throw new Error(`Unknown action: ${action}. Use one of: ${known.join(", ")}. Run ${app ? "app" : "control"} --help.`);
  let input: Call["input"] | undefined;
  let requestId: string = randomUUID();
  for (let at = 0; at < rest.length; at += 2) {
    const flag = rest[at];
    const value = rest[at + 1];
    if (isHelp(flag)) return app ? actionHelp(action) : usage(USAGE);
    if (!flag.startsWith("--")) throw new Error(`Unexpected argument: ${flag}. Pass the JSON object as --json '<JSON>'.`);
    if (value === undefined) throw new Error(`Missing value for ${flag}. Run control --help for the argument list.`);
    if (flag === "--request-id") requestId = value;
    else if (flag === "--json" || flag === "--input") {
      if (input) throw new Error("Supply only one input");
      const raw = flag === "--json" ? value : readFileSync(value === "-" ? 0 : value, "utf8");
      if (Buffer.byteLength(raw) > MOST_INPUT) throw new Error("Input exceeds 256 KiB");
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        throw new Error(`Invalid JSON: ${(error as Error).message}. Pass one JSON object, e.g. --json '{"taskId":"..."}'.`);
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Input must be a JSON object");
      input = parsed as Call["input"];
    } else throw new Error(`Unknown option: ${flag}. Supported: --json, --input, --request-id.`);
  }
  if (!requestId || requestId.length > 128) throw new Error("Invalid request ID");
  if (app && !/^[A-Za-z0-9_-]+$/.test(requestId)) throw new Error("App request IDs may contain only letters, digits, - and _");
  return { action, input: input ?? {}, requestId };
}

type Answer = { ok: boolean; error?: string; retryable?: boolean; requestId?: string; retryWith?: string };

async function send({ action, input, requestId }: Call, app: boolean): Promise<Answer> {
  const kind = app ? "APP" : "CONTROL";
  const endpoint = process.env[`FIBRIL_${kind}_ENDPOINT`];
  const token = process.env[`FIBRIL_${kind}_TOKEN`];
  if (!endpoint) throw new Error(app ? "No Fibril app connection. Start this agent turn in Fibril." : "No Fibril connection. Confirm the Orchestrator proposal in Fibril first.");
  if (!token) throw new Error("No Fibril session credential. Start the agent from Fibril.");
  if (!/^127\.0\.0\.1:\d{1,5}$/.test(endpoint)) throw new Error("Fibril control only connects to localhost");
  // It may have got there although its answer did not come. The ID keeps a retry from doing it twice.
  const again = (answer: Answer): Answer => ({ requestId, retryWith: `--request-id ${requestId}`, ...answer });
  try {
    const response = await fetch(`http://${endpoint}/app`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ namespace: app ? "app" : "control", action, input, requestId }),
      redirect: "error",
      signal: AbortSignal.timeout(40_000),
    });
    const answer = (await response.json()) as Answer;
    return answer.ok === true || answer.retryable === false ? answer : again({ ...answer, ok: false });
  } catch (error) {
    const { message, cause } = error as Error & { cause?: { code?: string; message?: string } };
    if (["ECONNREFUSED", "EPERM", "EACCES", "ENETUNREACH"].includes(cause?.code ?? ""))
      throw new Error(`Cannot connect to Fibril at ${endpoint}: ${cause?.message}. The host program may have restarted, or this agent's sandbox may be blocking localhost.`);
    return again({ ok: false, error: `No reply from Fibril: ${cause?.message ?? message}` });
  }
}

/** Prints the answer and gives the exit code. */
export async function runAppCli(args: string[], app: boolean): Promise<number> {
  let answer: Answer;
  try {
    const call = parse(args, app);
    if (typeof call === "string") {
      console.log(call);
      return 0;
    }
    answer = await send(call, app);
  } catch (error) {
    answer = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  console.log(JSON.stringify(answer));
  return answer.ok ? 0 : 1;
}
