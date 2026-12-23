import type { SessionSummary } from "../../sessions/data/sessionStore";

/** What a chat's dot says. Amber needs you, a ring is working, green is done and unseen. */
export type ChatState = "needs" | "failed" | "working" | "done" | "idle";
export type ChatGroupBy = "date" | "project" | "state";
export type ChatGroup = {
  id: string;
  label: string;
  needs?: boolean;
  rows: SessionSummary[];
};

const DAY = 86_400_000;

export function chatState(
  id: string,
  sets: {
    needs: ReadonlySet<string>;
    working: ReadonlySet<string>;
    done?: ReadonlySet<string>;
    failed?: { has(id: string): boolean };
  },
): ChatState {
  if (sets.needs.has(id)) return "needs";
  if (sets.working.has(id)) return "working";
  if (sets.failed?.has(id)) return "failed";
  return sets.done?.has(id) ? "done" : "idle";
}

function startOfDay(time: number): number {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** Calendar days, so a chat from 23:50 is "Yesterday" ten minutes later. */
function dateGroup(updatedAt: number, now: number): [string, string] {
  // Rounded: a day the clocks change is 23 or 25 hours long.
  const days = Math.round((startOfDay(now) - startOfDay(updatedAt)) / DAY);
  if (days <= 0) return ["today", "Today"];
  if (days === 1) return ["yesterday", "Yesterday"];
  if (days < 7) return ["week", "Previous 7 days"];
  if (days < 30) return ["month", "Previous 30 days"];
  return ["older", "Older"];
}

const STATE_LABEL: Record<ChatState, string> = {
  needs: "Needs you",
  failed: "Stopped with an error",
  working: "Working",
  done: "Done",
  idle: "Seen",
};
const STATE_ORDER: ChatState[] = ["needs", "failed", "working", "done", "idle"];

/**
 * The sidebar's one chat list, across every project. Chats that need you lead
 * whatever the grouping; pinned chats come next.
 */
export function groupChats(
  sessions: readonly SessionSummary[],
  by: ChatGroupBy,
  options: {
    now: number;
    stateOf: (id: string) => ChatState;
    projectOf: (cwd: string) => { key: string; name: string };
  },
): ChatGroup[] {
  const rows = sessions
    .filter((row) => !row.archived && !row.sidebarHidden)
    .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
  const groups = new Map<string, ChatGroup>();
  const add = (id: string, label: string, row: SessionSummary) => {
    const group = groups.get(id);
    if (group) group.rows.push(row);
    else groups.set(id, { id, label, rows: [row] });
  };
  const needs: ChatGroup = { id: "needs", label: "Needs you", needs: true, rows: [] };
  const pinned: ChatGroup = { id: "pinned", label: "Pinned", rows: [] };
  for (const row of rows) {
    const state = options.stateOf(row.id);
    if (state === "needs") {
      needs.rows.push(row);
      continue;
    }
    if (row.pinned) {
      pinned.rows.push(row);
      continue;
    }
    if (by === "date") {
      const [id, label] = dateGroup(row.updatedAt, options.now);
      add(id, label, row);
    } else if (by === "project") {
      const project = options.projectOf(row.cwd);
      add(`project:${project.key}`, project.name, row);
    } else {
      add(`state:${state}`, STATE_LABEL[state], row);
    }
  }
  const rest = [...groups.values()];
  if (by === "state")
    rest.sort(
      (a, b) =>
        STATE_ORDER.indexOf(a.id.slice(6) as ChatState) -
        STATE_ORDER.indexOf(b.id.slice(6) as ChatState),
    );
  return [needs, pinned, ...rest].filter((group) => group.rows.length > 0);
}

/** `now`, `4m`, `5h`, `3d`, `6w`, the way the list's right column reads. */
export function shortAge(updatedAt: number, now: number): string {
  const minutes = Math.floor((now - updatedAt) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 365)}y`;
}
