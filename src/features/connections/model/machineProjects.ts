import { refreshRemoteProjectSessions, remoteMachineFor, remoteRequest } from "./connections";
import { deleteChatOn } from "./machineChats";
import { machineTrouble } from "./machineTrouble";
import type { HostSessionSummary, HostTaskList } from "./protocol";
import { remoteProjectFor } from "./remoteProjects";

/**
 * Deletes what a machine keeps of a project: its scheduled tasks and its
 * chats, archived ones too. The folder stays. A project on this computer, or
 * on a machine that was taken out of the app, has nothing to delete there.
 */
export async function deleteMachineProject(path: string): Promise<void> {
  const project = remoteProjectFor(path);
  const machine = project && (await remoteMachineFor(project.environmentId));
  if (!project || !machine) return;
  const { projectId } = project;
  try {
    // The tasks first: one that comes due in between would start a chat that stays.
    const list = await remoteRequest<HostTaskList>(machine.id, "tasks.list", {}).catch((reason) => {
      if (/Unsupported host method/.test(String(reason))) return { tasks: [] };
      throw reason;
    });
    for (const task of list.tasks)
      if (task.projectId === projectId) await remoteRequest(machine.id, "tasks.delete", { id: task.id });
    for (const chat of await remoteRequest<HostSessionSummary[]>(machine.id, "sessions.list", { projectId }))
      await deleteChatOn(machine, { id: chat.id, projectId, runId: chat.runId, busy: chat.status === "running" });
  } catch (reason) {
    const { kind, said } = machineTrouble(reason);
    throw new Error(kind === "other" ? said : `${machine.name} does not answer, so nothing was deleted. Try again when it is back, or archive the project.`);
  } finally {
    refreshRemoteProjectSessions();
  }
}
