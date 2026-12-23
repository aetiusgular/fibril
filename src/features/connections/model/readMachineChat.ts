import type { ExportableSession } from "../../conversation-export/model/exportMarkdown";
import { knownRemoteMachine, loadRemoteSession, remoteMachineTrouble } from "./connections";
import { recallChat } from "./keptChats";

/** A chat on another machine for a file: as it is there, or the copy kept here while the machine is away. */
export async function readMachineChat(environmentId: string, sessionId: string): Promise<ExportableSession> {
  const machine = knownRemoteMachine(environmentId);
  const name = machine?.name ?? "The machine";
  if (machine && !remoteMachineTrouble(machine.id))
    try {
      return { ...(await loadRemoteSession(machine.id, sessionId)).session, machine: name };
    } catch {
      /* it went away just now */
    }
  const copy = await recallChat(environmentId, sessionId);
  if (!copy) throw new Error(`${name} can’t be reached right now, and no copy of this chat is kept here.`);
  return {
    ...copy.session,
    machine: `${name}, which couldn’t be reached. This is the copy from ${new Date(copy.updatedAt).toISOString()}`,
  };
}
