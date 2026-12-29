import { asRecord, stringField } from "./piProtocol";

const WIDGET = "PI_SUBAGENT_ASYNC_JSON:";
/** How long Pi may take to start its turn once a helper has ended (pi-subagents, docs/extension-api.md, "Host session lifetime"). */
export const WAKE_MS = 10_000;

/** pi-background 0.4: how it names a command that a report is about, and how a slow one says that it moved there. */
const JOB_ENDED = /^(\S+) (?:exited|stopped|failed)\b/;
const JOB_MATCHED = /^(\S+) matched\b/;
const JOB_MOVED = /^Still running after [^,\n]+, so it moved to the background as (\w+)\./;

type Helper = { label: string; state: string; endedAt?: number; stop: string };

/**
 * What goes on when Pi has nothing more to say: helpers of `pi-subagents` that
 * run in processes of their own, and commands of `pi-background`. Pi settles
 * while they work and starts a turn by itself when one has ended, so until then
 * the turn is not over.
 */
export class PiBackground {
  private helpers = new Map<string, Helper>();

  /** Takes in the plugin's list. Returns the helpers whose state has changed. */
  list(lines: unknown, now = Date.now()): { id: string; state: string }[] {
    const shown = new Map<string, Helper>();
    const line = Array.isArray(lines) ? lines.find((part) => typeof part === "string" && part.startsWith(WIDGET)) : undefined;
    let runs: unknown;
    try {
      runs = line && asRecord(JSON.parse(line.slice(WIDGET.length)))?.runs;
    } catch {
      return [];
    }
    for (const entry of Array.isArray(runs) ? runs : []) {
      const run = asRecord(entry);
      const id = stringField(run, "id");
      if (id) shown.set(id, { label: stringField(run, "label") ?? "helper", state: stringField(run, "state") ?? "running", stop: `/subagents-stop ${id}` });
    }
    const changed: { id: string; state: string }[] = [];
    for (const [id, helper] of shown) {
      const before = this.helpers.get(id);
      if (before?.state === helper.state) continue;
      changed.push({ id, state: helper.state });
      this.helpers.set(id, atWork(helper) ? helper : { ...helper, endedAt: before && atWork(before) ? now : (before?.endedAt ?? 0) });
    }
    // One that left the list without an end has none to wait for.
    for (const [id, helper] of this.helpers)
      if (!shown.has(id) && atWork(helper) && !isJob(id)) {
        changed.push({ id, state: "stopped" });
        this.helpers.set(id, { ...helper, state: "stopped", endedAt: now });
      }
    return changed;
  }

  /** Takes in a command that Pi sent to the background, or that went there by itself after two minutes. */
  tool(name: string, input: Record<string, unknown>, result: unknown): void {
    const { content, details } = asRecord(result) ?? {};
    let id: string | undefined;
    if (name === "bg_run") id = stringField(asRecord(details), "id");
    if (name === "bash") id = JOB_MOVED.exec(stringField(asRecord(Array.isArray(content) ? content[0] : undefined), "text") ?? "")?.[1];
    if (id) this.helpers.set(JOB + id, { label: stringField(input, "name") ?? stringField(input, "command") ?? id, state: "running", stop: `/bg kill ${id}` });
  }

  /** Pi has been told how these ended. */
  told(message: unknown): void {
    const { customType, details } = asRecord(message) ?? {};
    if (customType === "background-job") {
      const report = asRecord(details);
      for (const part of [report, ...(Array.isArray(report?.earlier) ? report.earlier : [])]) {
        const headline = stringField(asRecord(part), "headline") ?? "";
        // One that Pi watched for a line, such as a server, may never end. It is waited for until that line.
        const helper = this.helpers.get(JOB + (JOB_ENDED.exec(headline) ?? JOB_MATCHED.exec(headline))?.[1]);
        if (helper) Object.assign(helper, { state: "ended", endedAt: 0 });
      }
    }
    if (customType !== "subagent-notify") return;
    const runs = asRecord(details)?.runs;
    for (const run of Array.isArray(runs) ? runs : []) {
      const helper = this.helpers.get(stringField(asRecord(run), "runId") ?? "");
      if (helper) helper.endedAt = 0;
    }
  }

  state(id: string): string | undefined {
    return this.helpers.get(id)?.state;
  }

  /** Who is at work, as the chat names them. */
  names(): string[] {
    return this.running().map(([, { label }]) => label);
  }

  /** How long to keep the turn open: for good while one works, a moment for the turn its end starts. */
  wait(now = Date.now()): number {
    if (this.running().length) return Infinity;
    return Math.max(0, ...[...this.helpers.values()].map(({ endedAt }) => (endedAt ? endedAt + WAKE_MS - now : 0)));
  }

  /** The commands that end what still works, for Stop. */
  stop(): string[] {
    const commands = this.running().map(([, { stop }]) => stop);
    this.helpers.clear();
    return commands;
  }

  private running() {
    return [...this.helpers].filter(([, helper]) => atWork(helper));
  }
}

/** In front of a command's ID, which could be a helper's too. */
const JOB = "job:";
const isJob = (id: string) => id.startsWith(JOB);
const atWork = ({ state }: Helper) => state === "queued" || state === "running";
