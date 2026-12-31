import { invoke } from "@tauri-apps/api/core";
import type { AutomationTrigger, IfBusy } from "../../automations/model/automations";
import { homeDir } from "../../../platform/tauri/fs";
import { projectKey } from "../../../shared/lib/paths";
import { machineChat } from "../../connections/model/machineChats";
import { refreshRemoteProjectSessions, remoteMachineFor, remoteRequest } from "../../connections/model/connections";
import { enableMachineTask, moveMachineTasks, refreshMachineTasks, machineTasksIn, saveMachineTask } from "../../connections/model/machineTasks";
import { parseRemotePath, remoteProjectFor } from "../../connections/model/remoteProjects";
import { projectOn } from "../../connections/model/runsOn";
import type { CommandReceipt, HostDescriptor } from "../../connections/model/protocol";
import { saveProjectContext } from "../../project-context/model/projectContext";
import { machinePreamble } from "../../session-preamble/model/sessionPreamble";
import { botInstructions, botTaskPrompt, changeBot, loadBots, saveBots, wear, type Bot } from "./bots";

const slug = (name: string) => name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "bot";

export type BotDraft = Pick<Bot, "name" | "color" | "harness" | "model" | "settings" | "access"> & { job: string };
/** Makes a bot on this computer, or on a machine by its environment ID. */
export async function createBot({ job, ...draft }: BotDraft, on = ""): Promise<Bot> {
  const name = draft.name.trim();
  if (!name) throw new Error("Give it a name.");
  if (on) await knowsBots(on);
  const parent = on ? "~/Fibril/Bots" : `${(await homeDir()).replace(/[\\/]+$/, "")}/Fibril/Bots`;
  const taken = new Set(loadBots().map((bot) => projectKey(bot.home)));
  let home = "";
  let refused: unknown;
  for (let n = 1; n <= 20 && !home; n++) {
    const folder = n === 1 ? slug(name) : `${slug(name)}-${n}`;
    // An empty folder of another bot would be handed out again.
    if (on ? [...taken].some((home) => parseRemotePath(home)?.environmentId === on && home.endsWith(`/Fibril/Bots/${folder}`)) : taken.has(projectKey(`${parent}/${folder}`))) continue;
    try {
      home = on ? await projectOn(on, { parent, name: folder }) : await invoke<string>("project_folder_create", { parent, name: folder });
    } catch (reason) {
      refused = reason;
      if (!/already has files/.test(String(reason))) break;
    }
  }
  if (!home) throw refused instanceof Error ? refused : new Error(String(refused ?? "Its folder could not be made."));
  await saveProjectContext(home, "notes.md", botInstructions(name, job));
  const bot: Bot = { ...draft, name, id: crypto.randomUUID(), home, createdAt: Date.now() };
  saveBots([...loadBots(), bot]);
  wear(bot);
  return bot;
}

/** An older program there would make a new chat for every run. */
async function knowsBots(environmentId: string) {
  const machine = await remoteMachineFor(environmentId);
  if (!machine) throw new Error("This machine is not connected any more.");
  const { capabilities } = await remoteRequest<HostDescriptor>(machine.id, "environment.describe", {}).catch((reason) => { throw plain(reason); });
  if (!capabilities.includes("tasks.chat")) throw new Error(`The program on ${machine.name} is from an earlier Fibril and does not know bots yet. Update it under Settings, Machines.`);
}

const plain = (reason: unknown) => new Error(String(reason).replace(/^(Error: )?(Host rejected request: )?/, ""));

/**
 * The lasting chat of a bot on a machine. It is made there at once, so that a
 * task can go on in it before anybody has written a word.
 */
export async function startMachineChat(bot: Bot): Promise<string> {
  const project = remoteProjectFor(bot.home);
  const machine = project && (await remoteMachineFor(project.environmentId));
  if (!project || !machine) throw new Error("This bot’s machine is not connected.");
  const sessionId = crypto.randomUUID();
  const preamble = await machinePreamble({ id: sessionId, cwd: bot.home, harness: bot.harness, model: bot.model, blocks: [] }, project.key);
  try {
    await remoteRequest<CommandReceipt>(machine.id, "commands.dispatch", {
      type: "create", commandId: crypto.randomUUID(), projectId: project.projectId, sessionId,
      harness: bot.harness, model: bot.model, modelSettings: bot.settings ?? {}, runtimeMode: bot.access, ...(preamble ? { preamble } : {}),
    });
    await remoteRequest(machine.id, "sessions.update", { projectId: project.projectId, sessionId, title: bot.name });
  } catch (reason) {
    throw plain(reason);
  }
  changeBot(bot.id, { chatId: sessionId });
  await moveMachineTasks(bot.home, sessionId);
  refreshRemoteProjectSessions();
  return sessionId;
}

/** A task of a bot on a machine, done there in the bot's chat. */
export async function saveMachineBotTask(bot: Bot, line: string, read: { name: string; prompt: string; triggers: AutomationTrigger[] }, id?: string, ifBusy?: IfBusy, onlyIf?: string): Promise<void> {
  const sessionId = loadBots().find((entry) => entry.id === bot.id)?.chatId ?? (await startMachineChat(bot));
  await saveMachineTask({
    id, cwd: bot.home, name: read.name, prompt: botTaskPrompt(read, read.prompt), line: line.trim(), triggers: read.triggers, sessionId,
    harness: bot.harness, model: bot.model, modelSettings: bot.settings ?? {}, runtimeMode: bot.access, ownWorktree: false, ...(ifBusy ? { ifBusy } : {}), ...(onlyIf ? { onlyIf } : {}),
  });
}

/** False only when the machine itself says that the chat is gone. */
export async function machineChatIsThere(bot: Bot, id: string): Promise<boolean> {
  if (machineChat(id)) return true;
  const at = parseRemotePath(bot.home);
  const machine = at && (await remoteMachineFor(at.environmentId));
  if (!machine) return true;
  return remoteRequest(machine.id, "sessions.get", { sessionId: id }).then(() => true, (reason) => !/Session not found/.test(String(reason)));
}

/** Pauses what a bot on a machine does by itself. */
export async function stopMachineTasks(bot: Bot): Promise<void> {
  const at = parseRemotePath(bot.home);
  if (!at) return;
  await refreshMachineTasks(at.environmentId);
  for (const task of machineTasksIn(bot.home)) if (task.enabled) await enableMachineTask(task.id, false);
}
