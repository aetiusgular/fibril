import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GithubPrCheckState, GithubPrChecks } from "../src/features/inbox/model/githubPrChecks";
import type { GithubWorkItemComment } from "../src/features/inbox/model/githubTasks";
import type { PrRef } from "../src/features/pr-bar/model/prBar";
import { lookAtPr, MOST_LISTED, type PrWatch } from "../src/features/pr-watch/prNews";
import type { HostEngine } from "./engine";
import type { HostStore } from "./store";

const exec = promisify(execFile);
const EVERY_MS = 2 * 60_000;
const FIRST_MS = 20_000;
const MOST = 20;
const KEPT = "prWatches";
/** A pull request a chat here follows, and why GitHub could not be asked last time. */
export type HostPrWatch = PrWatch & { problem?: string };
type Gh = (args: readonly string[]) => Promise<string>;

/** Why gh gave no answer, in one plain sentence. */
export function ghProblem(reason: unknown): string {
  const { code, killed, stderr, message } = reason as { code?: unknown; killed?: boolean; stderr?: string; message?: string };
  if (code === "ENOENT") return "gh, GitHub's program for the command line, is not installed on this machine.";
  if (killed) return "GitHub did not answer in time.";
  const said = (stderr || message || "").trim();
  if (/^(to get started with github cli|you are not logged into any github hosts|http 401)/im.test(said)) return "gh is not signed in to GitHub on this machine. Run gh auth login there.";
  return said.split("\n")[0].slice(0, 300) || "GitHub did not answer.";
}

type Row = { __typename?: string; name?: string; context?: string; status?: string; conclusion?: string | null; state?: string; workflowName?: string };
/** As `parse_github_pr_checks` in `fs.rs` reads them. */
function stateOf({ __typename, status, conclusion, state }: Row): GithubPrCheckState {
  const word = (__typename === "StatusContext" ? state : !status || status.toUpperCase() === "COMPLETED" ? conclusion : status)?.toUpperCase() ?? "";
  if (word === "SUCCESS") return "pass";
  if (["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(word)) return "fail";
  if (["QUEUED", "IN_PROGRESS", "PENDING", "WAITING", "REQUESTED"].includes(word)) return "pending";
  if (word === "NEUTRAL" || word === "SKIPPED") return "skipping";
  return word === "CANCELLED" ? "cancel" : "unknown";
}
function readChecks(text: string): GithubPrChecks {
  const pr = JSON.parse(text) as { state?: string; mergeable?: string; headRefOid?: string; statusCheckRollup?: Row[] | null };
  if (!pr.headRefOid) throw new Error("GitHub did not say which commit this pull request is at.");
  return {
    headOid: pr.headRefOid,
    state: pr.state,
    mergeable: pr.mergeable,
    checks: (pr.statusCheckRollup ?? []).map((row) => ({ name: row.name || row.context || "Check", workflow: row.workflowName ?? "", state: stateOf(row), url: null, startedAt: null, completedAt: null })),
  };
}

const THREAD = `query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    comments(last: ${MOST_LISTED}) { nodes { id author { login } url isMinimized } }
    reviews(last: ${MOST_LISTED}) { nodes { id author { login } url state body submittedAt } }
    reviewThreads(last: 50) { nodes { path comments(last: 50) { nodes { id author { login } url path isMinimized } } } }
  } }
}`;
type Said = { id: string; author?: { login?: string } | null; url?: string; path?: string; isMinimized?: boolean; state?: string; body?: string; submittedAt?: string | null };
type Nodes<T> = { nodes: T[] };
type Thread = { comments: Nodes<Said>; reviews: Nodes<Said>; reviewThreads: Nodes<{ path?: string; comments: Nodes<Said> }> };
function readThread(text: string): { comments: GithubWorkItemComment[]; viewer?: string } {
  const { data, errors } = JSON.parse(text) as { data?: { viewer?: { login?: string }; repository?: { pullRequest?: Thread | null } | null }; errors?: { message?: string }[] };
  const pr = data?.repository?.pullRequest;
  if (!pr) throw new Error(errors?.[0]?.message || "GitHub does not know this pull request.");
  const one = ({ id, author, url = "", path = "", state = "" }: Said) =>
    ({ id, kind: "comment", author: author?.login ?? "", body: "", createdAt: "", url, state, path, line: null, resolved: false, threadId: "", replies: [] }) satisfies GithubWorkItemComment;
  const review = (said: Said) => ({ ...one(said), kind: "review" as const });
  const seen = (comment: Said) => !comment.isMinimized;
  return {
    viewer: data?.viewer?.login,
    comments: [
      ...pr.comments.nodes.filter(seen).map(one),
      ...pr.reviews.nodes.filter(({ state, body, submittedAt }) => submittedAt && state && state !== "PENDING" && (state !== "COMMENTED" || body?.trim())).map(review),
      ...pr.reviewThreads.nodes.flatMap(({ path, comments }) => comments.nodes.filter(seen).map((comment) => ({ ...one({ ...comment, path: comment.path || path, state: "" }), kind: "review-comment" as const }))),
    ],
  };
}

const same = (a: PrRef) => (b: PrRef) => a.repo.toLowerCase() === b.repo.toLowerCase() && a.number === b.number;

/** Tells chats here what happens on their pull requests, whether or not an app is connected. */
export class HostPrWatches {
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;
  private closed = false;
  private readonly gh: Gh;

  constructor(private readonly store: HostStore, private readonly engine: HostEngine, gh?: Gh) {
    // Not in a project's folder: what an agent wrote there is not for this.
    this.gh = gh ?? (async (args) => (await exec("gh", [...args], { cwd: store.directory, timeout: 20_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } })).stdout);
  }

  list(): HostPrWatch[] {
    return JSON.parse(this.store.setting(KEPT) ?? "[]") as HostPrWatch[];
  }

  private keep(next: readonly HostPrWatch[]): void {
    this.store.setSetting(KEPT, JSON.stringify(next.slice(-MOST)));
  }

  private change(ref: PrRef, change: (watch: HostPrWatch) => HostPrWatch): void {
    this.keep(this.list().map((one) => (same(ref)(one) ? change(one) : one)));
  }

  private drop(ref: PrRef): void {
    this.keep(this.list().filter((one) => !same(ref)(one)));
  }

  async set({ sessionId, repo, number, on }: Record<string, unknown>): Promise<HostPrWatch[]> {
    if (typeof repo !== "string" || !/^[\w.][\w.-]*\/[\w.][\w.-]*$/.test(repo) || !Number.isSafeInteger(number) || Number(number) <= 0) throw new Error("Not a pull request");
    const ref = { repo, number: Number(number) };
    if (on !== true) {
      this.drop(ref);
      return this.list();
    }
    const { id, cwd } = this.store.session(String(sessionId)).session;
    const watch: HostPrWatch = { ...ref, chat: id, cwd, told: 0, since: Date.now() };
    // Asked before it is kept, so that the person hears at once when gh cannot be used here.
    const first = await this.read(watch).catch((reason) => { throw new Error(ghProblem(reason)); });
    this.keep([...this.list().filter((one) => !same(ref)(one)), watch]);
    await this.lookAt(watch, first);
    return this.list();
  }

  private async read({ repo, number }: PrRef) {
    const [owner, name] = repo.split("/");
    const [checks, thread] = await Promise.all([
      this.gh(["pr", "view", String(number), "--repo", repo, "--json", "number,state,mergeable,headRefOid,statusCheckRollup"]),
      this.gh(["api", "graphql", "-f", `query=${THREAD}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${number}`]),
    ]);
    return { checks: readChecks(checks), thread: readThread(thread) };
  }

  private lookAt(watch: HostPrWatch, first?: Awaited<ReturnType<HostPrWatches["read"]>>): Promise<void> {
    return lookAtPr(watch, {
      read: async () => first ?? this.read(watch),
      current: () => this.list().find(same(watch)),
      tell: (text) => this.tell(watch.chat, text),
      keep: (seen, told) => this.change(watch, ({ problem: _over, ...one }) => ({ ...one, seen, told: one.told + (told ? 1 : 0) })),
      drop: () => this.drop(watch),
    });
  }

  /** In line counts as told: the chat takes it when it can. */
  private tell(chat: string, text: string): boolean {
    const inLine = () => !!this.store.session(chat).session.queuedMessages?.some((one) => one.automatic && one.text === text);
    if (inLine()) return true;
    try {
      this.engine.sendAutomatic(chat, text);
      return true;
    } catch {
      return inLine();
    }
  }

  private over(chat: string): boolean {
    if (!this.store.has(chat)) return true;
    const { archived, session } = this.store.session(chat);
    return !!archived || !!session.worktreeRemoved;
  }

  async look(): Promise<void> {
    if (this.busy || this.closed) return;
    this.busy = true;
    for (const watch of this.list()) {
      if (this.closed) break;
      if (this.over(watch.chat)) this.drop(watch);
      else
        await this.lookAt(watch).catch((reason) => {
          if (!this.closed) this.change(watch, (one) => ({ ...one, problem: ghProblem(reason) }));
        });
    }
    this.busy = false;
  }

  start(after = FIRST_MS): void {
    this.timer = setTimeout(() => void this.look().finally(() => { if (!this.closed) this.start(EVERY_MS); }), after);
    this.timer.unref?.();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }
}
