import { useEffect, useMemo, useState } from "react";
import { liveAgentsFromSessions } from "../../sessions/model/liveAgents";
import { HARNESS_TITLE, sessionDisplayTitle, type HarnessId, type Session } from "../../sessions/model/session";
import { sessionModelLabel } from "../../sessions/model/models";
import type { ApprovalOptions } from "../../tool-access/model/networkApproval";
import { shortAge, type ChatState } from "../model/chatGroups";
import { ShellIcon } from "./ShellIcon";
import { HeadButton, type ShellProject } from "./ChatSidebar";
import { StateDot } from "./StateDot";
import { AskBrief } from "./AskBrief";

type Column = { id: "needs" | "working" | "done"; label: string; state: ChatState };
const COLUMNS: Column[] = [
  { id: "needs", label: "Needs you", state: "needs" },
  { id: "working", label: "Working", state: "working" },
  { id: "done", label: "Done", state: "done" },
];

/** Every running agent in every project. A question can be answered from its card. */
export function AgentsPage({ sessions, stateOf, projectOf, projects, lineOf, full, onFill, onOpen, onApproval }: {
  sessions: readonly Session[];
  stateOf: (id: string) => ChatState;
  projectOf: (cwd: string) => ShellProject | null;
  projects: readonly ShellProject[];
  /** What a chat's last reply said, in a line. */
  lineOf: (id: string) => string;
  /** The page has the whole window. */
  full: boolean;
  onFill: () => void;
  onOpen: (id: string) => void;
  onApproval: (sessionId: string, requestId: number, decision: "allow" | "deny", options?: ApprovalOptions) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [project, setProject] = useState("");
  const [harness, setHarness] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const agents = useMemo(() => {
    const done = new Set(sessions.filter((entry) => ["done", "failed", "needs"].includes(stateOf(entry.id))).map((entry) => entry.id));
    return liveAgentsFromSessions([...sessions], done);
  }, [sessions, stateOf]);
  /** A chat can rest while one of its workers waits for the person. */
  const needs = (agent: (typeof agents)[number]) => agent.needsApproval || stateOf(agent.id) === "needs";
  const lineFor = (agent: (typeof agents)[number]) => (needs(agent) && !agent.needsApproval ? "Waits for your answer" : !agent.done ? agent.activity : stateOf(agent.id) === "failed" ? "Stopped with an error" : lineOf(agent.id) || agent.activity);
  const shown = agents.filter((agent) => {
    const own = projectOf(agent.cwd);
    return (
      (!project || own?.key === project) &&
      (!harness || agent.harness === harness) &&
      (!query || `${agent.title} ${lineFor(agent)} ${own?.name ?? ""}`.toLowerCase().includes(query.toLowerCase()))
    );
  });
  const harnesses = [...new Set(agents.map((agent) => agent.harness))];
  return (
    <div data-agents-page className="cs-canvas cs-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-12 pb-10 pt-4 text-cs-text">
      <header className="flex shrink-0 items-center gap-4 pb-6">
        <h1 className="flex-1 text-[22px] font-medium tracking-[-0.01em]">Agents</h1>
        <Filter label="Project" value={project} all="All projects" options={projects.map((entry) => [entry.key, entry.name])} onChange={setProject} />
        <Filter label="Harness" value={harness} all="All harnesses" options={harnesses.map((id) => [id, HARNESS_TITLE[id]])} onChange={setHarness} />
        {query === null ? (
          <HeadButton icon="search" label="Find an agent" onClick={() => setQuery("")} />
        ) : (
          <input
            autoFocus value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Find an agent" placeholder="Find an agent"
            onKeyDown={(event) => event.key === "Escape" && setQuery(null)}
            onBlur={() => query === "" && setQuery(null)}
            className="h-7 w-44 rounded-md bg-cs-raised px-2.5 text-[13px] outline-none placeholder:text-cs-faint"
          />
        )}
        <HeadButton icon="expand" label={full ? "Show the sidebar" : "Fill the window"} active={full} onClick={onFill} />
      </header>
      <div className="grid min-w-[720px] grid-cols-3 gap-6">
        {COLUMNS.map((column) => {
          const cards = shown.filter((agent) => (column.id === "needs" ? needs(agent) : column.id === "done" ? agent.done && !needs(agent) : !needs(agent) && !agent.done));
          return (
            <section key={column.id} aria-label={column.label} data-agents-column={column.id} className="flex min-w-0 flex-col gap-3">
              <h2 className="flex h-8 items-center gap-2 border-b border-cs-line text-[13px] font-medium">
                <StateDot state={column.state} />
                <span className="flex-1">{column.label}</span>
                <span className="font-normal text-cs-faint">{cards.length}</span>
              </h2>
              {cards.map((agent) => {
                const own = projectOf(agent.cwd);
                const session = sessions.find((entry) => entry.id === agent.id);
                const ask = session?.blocks.find((block) => block.approval && !block.approval.decided);
                const model = session ? sessionModelLabel(session.harness, session.model) : "";
                const age = agent.done && session ? shortAge((agent.startedAt ?? now) + (agent.durationMs ?? 0), now) : agent.startedAt ? shortAge(agent.startedAt, now) : "";
                return (
                  <article
                    key={agent.id} data-agent-card={agent.id}
                    className={`relative flex flex-col gap-1 rounded-[10px] border p-3.5 ${
                      column.id === "needs" ? "border-cs-wait/45 bg-[color-mix(in_srgb,var(--color-cs-wait)_9%,var(--cs-under,var(--color-cs-canvas)))]" : "border-cs-line bg-cs-side hover:bg-cs-raised"
                    }`}
                  >
                    <button type="button" onClick={() => onOpen(agent.id)} className="cursor-default text-left text-sm font-medium leading-[22px] outline-none after:absolute after:inset-0 after:rounded-[10px] focus-visible:after:ring-1 focus-visible:after:ring-cs-local">
                      {sessionDisplayTitle(agent.title, agent.harness)}
                    </button>
                    {ask && session ? (
                      <AskBrief block={ask} session={session} onApproval={onApproval} onOpen={() => onOpen(agent.id)} />
                    ) : (
                      <p className="line-clamp-2 break-words text-[13px] leading-5 text-cs-muted">{lineFor(agent)}</p>
                    )}
                    <footer className="flex min-w-0 items-center gap-2 pt-1 text-xs text-cs-faint">
                      {own ? (
                        <>
                          <span aria-hidden className="cs-project-mark h-3 w-[3px] shrink-0 rounded-sm" style={{ background: own.color }} />
                          <span className="truncate text-cs-muted">{own.name}</span>
                        </>
                      ) : null}
                      <span className="min-w-0 flex-1 truncate">{[HARNESS_TITLE[agent.harness as HarnessId], model].filter(Boolean).join(", ")}</span>
                      <span className="tabular-nums">{age}</span>
                    </footer>
                  </article>
                );
              })}
              {cards.length === 0 ? <p className="py-2 text-[13px] text-cs-faint">{column.id === "needs" ? "Nothing is waiting on you." : column.id === "working" ? "No agent is working." : "Nothing new has finished."}</p> : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function Filter({ label, value, all, options, onChange }: {
  label: string; value: string; /** The choice that filters nothing, where there is one. */ all?: string; options: readonly (readonly [string, string])[]; onChange: (value: string) => void;
}) {
  return (
    <span className="relative inline-flex shrink-0 items-center text-cs-muted hover:text-cs-text">
      <select
        aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}
        className="max-w-44 cursor-default appearance-none truncate rounded-md bg-transparent py-1 pl-1 pr-5 text-[13px] text-inherit outline-none focus-visible:ring-1 focus-visible:ring-cs-local"
      >
        {all ? <option value="">{all}</option> : null}
        {options.map(([id, name]) => (
          <option key={id} value={id}>{name}</option>
        ))}
      </select>
      <ShellIcon name="down" size={12} className="pointer-events-none absolute right-1 text-cs-faint" />
    </span>
  );
}
