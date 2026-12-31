import { lstatSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Storage } from "../src/features/orchestration/model/orchestrationStorage";
import { scopesOverlap } from "../src/features/orchestration/model/orchestration";
import {
  readOrchestrationRun,
  type OrchestrationRun,
} from "../src/features/orchestration/model/orchestrationState";
import { isEqualOrInside } from "../src/shared/lib/paths";
import type { HostStore } from "./store";

const MAX_STATE = 8_000_000;

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The real path of the nearest part that is there, with the rest behind it. */
function follow(path: string, invalid: string): string {
  const missing: string[] = [];
  for (let current = path; ; ) {
    try {
      // The system's own: `link/..` is where the link leads, not where it stands.
      return join(realpathSync.native(current), ...missing);
    } catch {
      if (isLink(current)) throw new Error("Reported write path contains a dangling symlink");
    }
    const name = basename(current);
    const parent = dirname(current);
    if (!name || name === "." || name === ".." || parent === current) throw new Error(invalid);
    missing.unshift(name);
    current = parent;
  }
}

function scope(root: string, value: string): string {
  if (!value || value.includes("\0") || isAbsolute(value) || /^[a-z]:/i.test(value) || value.split(/[\\/]/).includes(".."))
    throw new Error("Write scopes must be project-relative paths without '..'");
  const path = follow(join(root, value), "Invalid scope");
  if (!isEqualOrInside(path, root)) throw new Error("Write scope points outside the project");
  return path;
}

export function writePath(path: string): string {
  if (!isAbsolute(path)) throw new Error("Reported write paths must be absolute");
  return follow(path, "Invalid write path");
}

/**
 * Runs and write scopes on a machine, with the refusals of
 * `src-tauri/src/control.rs`. That is Rust inside the app, so it cannot run here.
 */
export class RunStorage implements Storage {
  /** Who has which checkout. In memory only: after a restart a run waits for its person. */
  private grants = new Map<string, string>();
  private leads: Map<string, string>;

  /** What fails while the program ends is not written down: the next start pauses the run as it was. */
  closed = false;

  constructor(
    private readonly store: HostStore,
    private readonly cli: string,
  ) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS orchestration_runs (lead_id TEXT PRIMARY KEY, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orchestration_workers (session_id TEXT PRIMARY KEY, lead_id TEXT NOT NULL);`);
    this.leads = new Map(
      store.db
        .prepare("SELECT * FROM orchestration_workers")
        .all()
        .map((row) => [String(row.session_id), String(row.lead_id)]),
    );
  }

  /** Whose worker a chat is, also after its run is over. */
  leadOf(id: string): string | undefined {
    return this.leads.get(id);
  }

  workersOf(leadId: string): string[] {
    return [...this.leads].flatMap(([worker, lead]) => (lead === leadId ? [worker] : []));
  }

  granted(leadId: string): boolean {
    return this.grants.has(leadId);
  }

  /** The lead that has this checkout, or one around it or in it. */
  holder(cwd: string): string | undefined {
    return [...this.grants].find(([, root]) => scopesOverlap([root], [cwd]))?.[0];
  }

  /** Leads whose run was still going when it was last written down. */
  open(): string[] {
    return this.store.db
      .prepare("SELECT lead_id, state FROM orchestration_runs")
      .all()
      .filter(({ state }) => {
        const { status, tasks } = JSON.parse(String(state)) as OrchestrationRun;
        return status === "active" || status === "paused" || tasks?.some((task) => task.status === "running" || task.status === "cancelling");
      })
      .map((row) => String(row.lead_id));
  }

  async save(run: OrchestrationRun): Promise<void> {
    if (this.closed) return;
    const state = JSON.stringify(run);
    if (state.length > MAX_STATE) throw new Error("Orchestration history is too large");
    this.store.transaction(() => {
      this.store.db
        .prepare("INSERT INTO orchestration_runs VALUES (?, ?) ON CONFLICT(lead_id) DO UPDATE SET state=excluded.state")
        .run(run.leadId, state);
      for (const { sessionId } of run.tasks)
        if (!this.leads.has(sessionId))
          this.store.db.prepare("INSERT OR IGNORE INTO orchestration_workers VALUES (?, ?)").run(sessionId, run.leadId);
    });
    for (const { sessionId } of run.tasks) this.leads.set(sessionId, run.leadId);
  }

  async load(id: string): Promise<OrchestrationRun | null> {
    const row = this.store.db.prepare("SELECT state FROM orchestration_runs WHERE lead_id=?").get(id);
    return row ? readOrchestrationRun(String(row.state), id) : null;
  }

  async enable(id: string, cwd: string): Promise<string> {
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error("Choose a project folder first");
    const root = realpathSync.native(cwd);
    const holder = this.holder(root);
    if (holder && holder !== id) throw new Error("This checkout already has an orchestrator in another session");
    this.grants.set(id, root);
    return this.cli;
  }

  async disable(id: string): Promise<void> {
    this.grants.delete(id);
  }

  async scopes(cwd: string, files: string[]): Promise<string[]> {
    if (files.length > 64) throw new Error("At most 64 write scopes per task");
    const root = realpathSync.native(cwd);
    return files.map((file) => {
      try {
        return scope(root, file);
      } catch (error) {
        throw new Error(`Invalid write scope "${file}": ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  async resolvePath(path: string): Promise<string> {
    return writePath(path);
  }

  /** A deleted chat leaves its run: a lead with the run, a worker with its task. */
  forget(id: string): void {
    const lead = this.leads.get(id);
    this.store.transaction(() => {
      this.store.db.prepare("DELETE FROM orchestration_runs WHERE lead_id=?").run(id);
      this.store.db.prepare("DELETE FROM orchestration_workers WHERE lead_id=? OR session_id=?").run(id, id);
      const row = lead && this.store.db.prepare("SELECT state FROM orchestration_runs WHERE lead_id=?").get(lead);
      if (!row) return;
      const run = JSON.parse(String(row.state)) as OrchestrationRun;
      const gone = new Set(run.tasks.filter((task) => task.sessionId === id).map((task) => task.id));
      if (!gone.size) return;
      const going = run.status === "active" || run.status === "paused";
      const next: OrchestrationRun = {
        ...run,
        ...(going ? { status: "stopped", error: "A worker conversation was deleted. Start a new run to continue." } : {}),
        requests: {},
        tasks: run.tasks
          .filter((task) => !gone.has(task.id))
          .map((task) => ({
            ...task,
            dependsOn: task.dependsOn.filter((other) => !gone.has(other)),
            ...(["queued", "running", "cancelling"].includes(task.status)
              ? { status: "cancelled" as const, accepted: false, delivered: true }
              : {}),
          })),
      };
      this.store.db.prepare("UPDATE orchestration_runs SET state=? WHERE lead_id=?").run(JSON.stringify(next), run.leadId);
    });
    for (const [worker, of] of this.leads) if (worker === id || of === id) this.leads.delete(worker);
    this.grants.delete(id);
  }
}
