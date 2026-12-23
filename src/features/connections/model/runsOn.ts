import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { knownRemoteMachine, remoteMachineFor, remoteRequest } from "./connections";
import type { HostProject } from "./protocol";
import { rememberRemoteProject } from "./remoteProjects";

/**
 * Where new projects and new chats run unless the person says otherwise: a
 * connected machine by its environment ID, or this computer as "".
 */
const KEY = "fibril.runsOn";
const EVENT = "fibril:runs-on";

export function loadRunsOn(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveRunsOn(environmentId: string) {
  try {
    if (environmentId) localStorage.setItem(KEY, environmentId);
    else localStorage.removeItem(KEY);
  } catch {
    /* asked again next time */
  }
  window.dispatchEvent(new Event(EVENT));
}

const subscribe = (changed: () => void) => {
  window.addEventListener(EVENT, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener("storage", changed);
  };
};
export const useRunsOn = () => useSyncExternalStore(subscribe, loadRunsOn);

export const machineName = (environmentId: string) => knownRemoteMachine(environmentId)?.name ?? "the machine";

async function machineOf(environmentId: string) {
  const machine = await remoteMachineFor(environmentId);
  if (!machine) throw new Error("This machine is not connected any more.");
  return machine;
}
const plain = (reason: unknown) => new Error(String(reason).replace(/^(Error: )?(Host rejected request: )?/, ""));

/** A project on a machine, as the app names it: `remote://<machine>/<folder>`. */
export async function projectOn(
  environmentId: string,
  start: { folder: string } | { url: string; parent: string } | { name: string; parent: string },
): Promise<string> {
  const machine = await machineOf(environmentId);
  try {
    const project =
      "folder" in start
        ? await remoteRequest<HostProject>(machine.id, "projects.open", { cwd: start.folder })
        : "url" in start
          ? await remoteRequest<HostProject>(machine.id, "projects.clone", start)
          : await remoteRequest<HostProject>(machine.id, "projects.create", start);
    return rememberRemoteProject(environmentId, project).key;
  } catch (reason) {
    throw plain(reason);
  }
}

/** The folder on a machine for a chat without a project. */
export async function newMachineChatHome(environmentId: string): Promise<string> {
  const machine = await machineOf(environmentId);
  try {
    return rememberRemoteProject(environmentId, await remoteRequest<HostProject>(machine.id, "projects.chat")).key;
  } catch (reason) {
    throw plain(reason);
  }
}

/** The build of the host program this app brings. One that differs can be updated. */
let program: Promise<string> | undefined;
export const hostProgram = () => (program ??= invoke<string>("remote_program").catch(() => ""));
