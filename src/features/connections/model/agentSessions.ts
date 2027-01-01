import type { Session } from "../../sessions/model/session";
import type { MachineChat } from "./machineChats";

/**
 * The chats that the Agents page goes by. A chat on another machine is a mere
 * shell here, also while it is open in a tab, and knows nothing of what runs
 * there or what it asks. So its machine's word stands in for it.
 */
export function agentSessions(sessions: readonly Session[], machineChats: ReadonlyMap<string, MachineChat>): Session[] {
  return [
    ...sessions.filter(({ id }) => !machineChats.has(id)),
    ...[...machineChats.values()].flatMap(({ row, state, session }) => (state === "idle" || row.archived ? [] : [session])),
  ];
}
