/** Why a machine gives no answer. */
export type MachineTrouble = {
  /** Not there, there without Fibril's program, waiting for a page to be opened, or something else. */
  kind: "away" | "stopped" | "page" | "other";
  /** In SSH's or the machine's own words, when they add something. */
  said: string;
};

/** Reads what `remote_request` in src-tauri/src/remote.rs gave as the reason. */
export function machineTrouble(reason: unknown): MachineTrouble {
  const text = String(reason)
    .replace(/^(Error: )?(Host rejected request: )?/, "")
    .replace(/\s*Open Settings, Machines and press Reconnect\.?\s*$/, "")
    .trim();
  if (/^The program on .+ is not running\.?$/.test(text)) return { kind: "stopped", said: "" };
  if (text.startsWith("SSH waits until you open a page")) return { kind: "page", said: "" };
  const ssh = /^SSH connection failed: ?([\s\S]*?)\.?$/.exec(text);
  if (ssh) return { kind: "away", said: ssh[1].trim() };
  if (/^(SSH did not answer in time|Machine is unreachable|The host request did not complete)/.test(text)) return { kind: "away", said: "" };
  return { kind: "other", said: text };
}

/** The same for a person, in a chat on that machine. */
export const troubleText = (name: string, { kind }: MachineTrouble): string =>
  ({
    away: `${name} can’t be reached right now. This chat catches up when it is back.`,
    stopped: `Fibril’s program on ${name} isn’t running, so its chats stand still.`,
    page: `SSH on ${name} lets this computer in once you have opened a page.`,
    other: `${name} doesn’t answer as it should.`,
  })[kind];
