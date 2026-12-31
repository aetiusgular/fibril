import { remoteMachineFor, remoteRequest } from "../../connections/model/connections";
import type { HostDescriptor } from "../../connections/model/protocol";

/** The program on a machine is from before this. */
export class OldProgram extends Error {}

/** What a machine said that it can do. A no is asked again: its program can be updated meanwhile. */
const knows = new Set<string>();

/** Asks a machine for something that not every version of its program knows. */
export async function askMachine<T>(environmentId: string, capability: string, method: string, params: object = {}): Promise<T> {
  const machine = await remoteMachineFor(environmentId);
  if (!machine) throw new Error("This machine is not connected any more.");
  const known = `${environmentId} ${capability}`;
  const old = () => new OldProgram(`The program on ${machine.name} is from an earlier Fibril and does not know this yet. Update it under Settings, Machines.`);
  try {
    if (!knows.has(known)) {
      const { capabilities } = await remoteRequest<HostDescriptor>(machine.id, "environment.describe");
      if (!capabilities.includes(capability)) throw old();
      knows.add(known);
    }
    return await remoteRequest<T>(machine.id, method, params);
  } catch (reason) {
    if (reason instanceof OldProgram) throw reason;
    if (/Unsupported (host method|remote operation)/.test(String(reason))) {
      knows.delete(known);
      throw old();
    }
    throw new Error(String(reason).replace(/^(Error: )?(Host rejected request: )?/, ""));
  }
}
