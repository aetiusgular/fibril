// The texts and names of `src-tauri/src/control_cli.rs`, for `fibril-host app` and
// `fibril-host control`. A copy, because the host cannot read the Rust program.
// `app-access.test.ts` fails when the two are not the same.
export const ACTIONS: readonly string[] = [
  "list", "delegate", "get", "steer", "message", "retry", "cancel", "wait", "review", "finish",
  "respond", "answer",
];
export const APP_ACTIONS: readonly string[] = [
  "models.list", "sessions.list", "sessions.read", "sessions.send", "sessions.draft",
  "sessions.start", "sessions.stop", "sessions.archive", "sessions.delete", "worktrees.list",
  "worktrees.create", "folders.list", "folders.move", "notes.list", "notes.read", "notes.write",
  "artifacts.list", "artifacts.read", "artifacts.write", "memory.read", "memory.search",
  "memory.add", "memory.replace", "memory.remove", "automations.list", "automations.create",
  "automations.update", "automations.run", "automations.remove", "preview.status", "preview.logs",
  "preview.restart",
];
export const USAGE = `Fibril local control — supervise this orchestration run from the lead agent.

Usage: {exe} control ACTION [--json JSON | --input FILE|-] [--request-id ID]

Actions, with the JSON object each one takes:
  list      {}
            The run, every task with its status and latest result, and the
            harness/model IDs you may assign.
  delegate  {"title":"Short title","harness":"<id from list>",
             "model":"<id from list>","prompt":"Self-contained instructions",
             "files":["src/feature"],"dependsOn":["<taskId>"]}
            Queue a worker and return its taskId. "model" is optional and
            defaults to the first model list allows for that harness.
            "files" is the write scope: project-relative paths, where a
            directory covers its descendants and ["."] reserves the whole
            checkout. "dependsOn" holds taskIds that must be reviewed first.
  get       {"taskId":"..."}
            One task, including its latest result.
  wait      {"timeoutSeconds":20}
            Block until a task changes state, or until the timeout (0-25).
            Returns at once when paused, stopped, or nothing is running or queued.
  respond   {"taskId":"...","requestId":7,"decision":"allow"|"deny"}
            Answer an approval an agent is blocked on. Agents never prompt the
            user; list, get and wait report the prompt as that task's
            "needsInput", and it stays stopped until you decide.
  answer    {"taskId":"...","requestId":9,"answers":{"<questionId>":["<optionId>"]}}
            Answer a question an agent asked, or pass "skip":true instead of
            "answers". The question and its options come from needsInput.
  steer     {"taskId":"...","text":"..."}
            Redirect an agent that is still running, without discarding the
            work it has already done. Use this the moment you see it going
            the wrong way; message only lands once it has stopped.
  message   {"taskId":"...","text":"..."}
            Send a stopped worker another turn within its existing scope; it
            keeps its session, checkout and history.
  retry     {"taskId":"...","text":"...","files":["src/feature"]}
            Retry a stopped worker with corrected project-relative write
            scopes. Use this only when the additional files are required.
  cancel    {"taskId":"..."}
            Cancel a task, whether it is running or still queued.
  review    {"taskId":"..."}
            Accept a completed task's result.
  finish    {}
            End the run, once every task is accepted or cancelled.

Usual loop: list -> delegate ... -> wait or get -> steer an agent that drifts,
unblock one with respond or answer -> inspect the changes yourself -> message
for corrections -> review each task -> finish.

When paused, list, get and wait still return the reason and recovery steps.
Do not keep polling or retry mutations. Explain the pause and ask the user to
click Resume in Fibril. Resume continues interrupted workers in their
retained checkouts. A policy-blocked worker remains stopped until message,
retry or cancel explicitly resolves it.

Output is one JSON line: {"ok":true,"result":...} or {"ok":false,"error":"..."}.
The exit code is 0 only when "ok" is true.

Input must be a JSON object; unknown fields are rejected rather than ignored.
--json takes it inline, --input FILE reads a file, --input - reads stdin.

Every call carries a request ID, and the run applies each ID at most once. A
failed response reports the ID it used whenever the outcome is unknown — a
timeout, say. Retry that exact call with --request-id ID; retrying a delegate
under a fresh ID instead would queue a second worker.

Tasks run inside the Fibril app, not in this process. Exiting this CLI, or a
failure here, never cancels a task that was already accepted.

Fibril sets FIBRIL_CONTROL_ENDPOINT and FIBRIL_CONTROL_TOKEN for the lead
agent's process only. They are already in your environment; never print them.
`;
export const APP_USAGE = `Fibril app access — use in a thread enabled by /operator.

Usage: {exe} app ACTION [--json JSON | --input FILE|-] [--request-id ID]

Actions:
  models.list    {}  Available providers, models, settings and permission modes.
  sessions.list  {}  Project sessions with IDs, busy status, hasDraft and archived.
  sessions.read  {"sessionId":"...","before":"<turnId>","limit":3,"maxChars":1200}
                  Read up to 3 recent user/assistant exchanges. Tools and
                  reasoning are omitted. Omit before for the newest page;
                  pass nextBefore from a result for older exchanges. maxChars
                  caps each message (200-6000, default 1200).
  sessions.send  {"sessionId":"...","prompt":"..."}
                  Submit a follow-up to an idle session in this project.
                  A busy session is rejected. Reuse --request-id on retries.
  sessions.draft {"sessionId":"...","prompt":"..."}
                  Save an unsent draft in an idle project session. Existing
                  drafts are preserved; send or remove one in Fibril first.
                  Reuse --request-id on retries.
  sessions.start {"prompt":"...","harness":"codex","model":"codex:...",
                  "effort":"high","reveal":false,
                  "workspaceMode":"current","worktreeCwd":"<path>","draft":false,
                  "placement":"right",
                  "besideSessionId":"<visible session ID>","report":true}
                  Start a session with the prompt. It waits in the sidebar,
                  under the calling session, until the user opens it. Set
                  reveal:true or placement right or down only when the user
                  asks to see it open; a split puts it beside a visible
                  session pane. A split defaults to the
                  calling session; besideSessionId chooses another visible
                  session in this project, including one just created. Set
                  draft:true to save the prompt unsent; no agent turn runs.
                  Otherwise the turn is submitted.
                  With report:true you get the session's last message as a
                  new message when its turn ends, also after each later
                  sessions.send to it. End your turn then, do not poll.
                  Returns after creation/acceptance, not agent completion;
                  use its ID with folders.move immediately. Optional model,
                  effort, modelSettings, permission mode and workspace choice
                  use composer values. Set worktreeCwd to a path from
                  worktrees.list to choose a specific existing checkout, or
                  workspaceMode:"worktree" and optional worktreeBase to make
                  a new worktree with an automatic branch name. Omit
                  runtimeMode to inherit this
                  session's permission mode; set it to override. Run
                  models.list for allowed IDs. cwd is your project; no attachments.
  sessions.stop {"sessionId":"..."}
                  Stop a session's current turn and pause its queued messages.
                  The conversation and checkout are kept. Idle sessions are
                  unchanged. Reuse --request-id on retries.
  sessions.archive {"sessionId":"..."}
                  Stop the session if running, save its conversation, and
                  archive it. It can be restored from Fibril's archive.
                  Open files, terminals and worktrees are kept.
                  Reuse --request-id on retries.
  sessions.delete {"sessionId":"..."}
                  Stop the session if running and permanently delete its
                  saved conversation. Open files, terminals and worktrees
                  are kept. Reuse --request-id on retries.
                  stop, archive and delete cannot target the calling session,
                  or orchestration workers. Sessions must belong to this
                  project.
  worktrees.list {}  Working copies in this project, with paths and branches.
  worktrees.create {"branch":"feature/name","base":"HEAD","existing":false}
                  Create a worktree on a named new branch from base (a branch
                  or ref). Set existing:true and omit base to use an existing
                  local branch. Pass the returned path as sessions.start's
                  worktreeCwd to start there.
  folders.list   {}  Folders in your current project.
  folders.move   {"sessionId":"...","folderId":"..."}
                  Or use "newFolderName":"Research" to create a folder.
  notes.list     {"limit":30,"offset":0}  Titles and short previews only.
  notes.read     {"id":"..."}  Full body of one note.
  notes.write    {"title":"Plan","body":"Markdown","tags":["work"]}
                  Create a note linked to this session and project. Omit title
                  to derive it from the body. Use {"id":"...","body":"..."}
                  to edit an existing note; title and tags are also optional.
                  Omitted fields stay unchanged. Reuse --request-id on retries.
  artifacts.list {"limit":30,"offset":0}  Saved artifact titles.
  artifacts.read {"id":"..."}  Full content of one artifact.
  artifacts.write {"kind":"document","title":"PR review",
                   "summary":"Merge queue and blockers",
                   "body":"<complete Markdown>"}
                  Save a document and attach its card below your chat reply.
                  Artifacts are separate from Notes. kind "document" is
                  Markdown, "html" is one self-contained page. Reply briefly;
                  do not repeat the body in chat. Returns metadata only.
                  To revise, pass {"id":"...","body":"<updated Markdown>"};
                  omitted title stays unchanged. Reuse --request-id on retries.
  memory.read    {}  The project's memory: dated entries that chats here share.
  memory.search  {"query":"release tags","since":"7d"}
                  Entries that share words with query, best first. since is a
                  date or a span (24h, 7d, 2w) and keeps dated entries from
                  then on.
  memory.add     {"fact":"...","until":"2026-11-01"}
                  Propose one dated entry; the user accepts it in Fibril.
                  until is optional, for facts that expire.
  memory.replace {"find":"text of the old entry","fact":"..."}
                  Propose to replace the one entry containing find.
  memory.remove  {"find":"text of the entry"}  The user's to do, in Fibril.
  automations.list    {}  This project's automations: id, name, schedule,
                  whether it is on, and how its last run went.
  automations.create  {"name":"Nightly tests","prompt":"Run the tests...",
                  "schedule":"weekdays 09:00"}  Optional: "runtimeMode",
                  "workspaceMode" ("worktree" or "current"), "keepAwake".
                  schedule: "hourly :15", "daily 09:00", "weekdays 09:00",
                  "weekly monday 09:00", "once 2026-10-14 09:00",
                  "every 30m" or "every 2h"; local time. Nothing is saved:
                  the user accepts it on the Automations page.
  automations.update  {"id":"...","schedule":"daily 18:00","enabled":false}
                  Any of name, prompt, schedule, runtimeMode, workspaceMode,
                  keepAwake, enabled. Waits for the user, like create.
  automations.run     {"id":"..."}  Start a saved automation now, once. Only one
                  saved in supervised or auto-accept-edits, no wider than
                  this chat's mode; the user starts any other.
  automations.remove  {"id":"..."}  Waits for the user to confirm.
  preview.status  {}  This chat's preview server: its address, its command,
                  and whether it answers. Fibril runs it; never start another.
  preview.logs    {"lines":40}  The newest lines of its output. Add
                  "errorsOnly":true for error lines only. At most 200 lines.
  preview.restart {}  Restart the running server, same command the user
                  confirmed. Never a changed command, never a stopped server.
`;
