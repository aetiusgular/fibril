import type { UsageTurn } from "../chat-shell/model/usage";
import { modelPlace, isYours } from "../chat-shell/model/modelPlace";
import { storedCatalog } from "../connections/model/machineModels";
import type { RemoteMachine } from "../connections/model/protocol";
import { remotePath } from "../connections/model/remoteProjects";
import { askMachine, OldProgram } from "../source-control/model/askMachine";

/** A turn of a chat on a machine. Its model may not be on this computer's list, so what is known of it comes along. */
export type MachineTurn = UsageTurn & { local: boolean; name?: string };
export type MachineUsage = { turns: MachineTurn[]; names: string[]; /** They do not answer. */ asleep: string[]; /** Their program does not know this. */ outdated: string[] };

/** The turns of the chats on these machines, as each of them counted its own. */
export async function loadMachineUsage(machines: readonly RemoteMachine[], since: number): Promise<MachineUsage> {
  const found: MachineUsage = { turns: [], names: [], asleep: [], outdated: [] };
  // One machine can be connected by two addresses.
  const each = machines.filter((machine, at) => machines.findIndex((other) => other.environmentId === machine.environmentId) === at);
  await Promise.all(each.map(async ({ environmentId, name }) => {
    try {
      const turns = await askMachine<UsageTurn[]>(environmentId, "usage.turns", "usage.turns", { since });
      const models = new Map(Object.values(storedCatalog(environmentId)?.models ?? {}).flat().map((model) => [model.id, model]));
      found.names.push(name);
      for (const turn of turns) {
        const model = models.get(turn.model);
        found.turns.push({ ...turn, cwd: remotePath(environmentId, turn.cwd), local: isYours(modelPlace(model ?? { harness: turn.harness })), ...(model ? { name: model.name } : {}) });
      }
    } catch (reason) {
      (reason instanceof OldProgram ? found.outdated : found.asleep).push(name);
    }
  }));
  found.names.sort();
  return found;
}

const printOf = ({ at, harness, model, input, output, cacheRead, cacheWrite }: UsageTurn) => JSON.stringify([at, harness, model, input, output, cacheRead, cacheWrite]);
/** A chat can have been taken to another machine with the turns it had. Each counts once, first where this computer has it. */
export function onceEach<T extends UsageTurn>(...lists: readonly (readonly T[])[]): T[] {
  const all = new Map<string, T>();
  for (const turn of lists.flat()) if (!all.has(printOf(turn))) all.set(printOf(turn), turn);
  return [...all.values()];
}
