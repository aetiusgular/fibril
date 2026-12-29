import { loadShellSettings } from "../../chat-shell/model/shellSettings";
import { remoteRequest } from "./connections";
import type { RemoteMachine } from "./protocol";

/** What each machine was told last. */
const told = new Map<string, string>();

/**
 * Gives a machine the alert settings made here, so that it can tell the phone
 * while Fibril is away. Called whenever the machine has answered; it is told
 * only what changed.
 */
export async function tellMachineAboutPhone({ id, environmentId }: RemoteMachine): Promise<void> {
  const { phone, alerts, quiet } = loadShellSettings();
  const settings = { ...phone, alerts, quiet, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  const text = JSON.stringify(settings);
  const before = told.get(environmentId);
  if (before === text) return;
  told.set(environmentId, text);
  try {
    await remoteRequest(id, "phone.set", settings);
  } catch (reason) {
    // A program from an earlier Fibril does not know it. Anything else is tried again.
    if (/Unsupported host method/.test(String(reason))) return;
    if (before === undefined) told.delete(environmentId);
    else told.set(environmentId, before);
  }
}
