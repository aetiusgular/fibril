import { asRecord, stringField } from "./piProtocol";

const WIDGET = "PI_SUBAGENT_ASYNC_JSON:";
/** How long Pi may take to start its turn once a helper has ended (pi-subagents, docs/extension-api.md, "Host session lifetime"). */
export const WAKE_MS = 10_000;

type Helper = { label: string; state: string; endedAt?: number };

/**
 * What goes on when Pi has nothing more to say: helpers of `pi-subagents` that
 * run in processes of their own. Pi settles while they work and starts a turn
 * by itself when one has ended, so until then the turn is not over.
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
      if (id) shown.set(id, { label: stringField(run, "label") ?? "helper", state: stringField(run, "state") ?? "running" });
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
      if (!shown.has(id) && atWork(helper)) {
        changed.push({ id, state: "stopped" });
        this.helpers.set(id, { ...helper, state: "stopped", endedAt: now });
      }
    return changed;
  }

  /** Pi has been told how these ended. */
  told(message: unknown): void {
    const { customType, details } = asRecord(message) ?? {};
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
    const commands = this.running().map(([id]) => `/subagents-stop ${id}`);
    this.helpers.clear();
    return commands;
  }

  private running() {
    return [...this.helpers].filter(([, helper]) => atWork(helper));
  }
}

const atWork = ({ state }: Helper) => state === "queued" || state === "running";
