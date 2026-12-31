import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { type CommandReceipt, type HostCompare, isRemoteProvider, type RemoteProvider } from "../src/features/connections/model/protocol";
import { COMPARE_NEEDS_GIT, compareProblem, modelsIn, type NamedModel, withoutModels } from "../src/features/model-handoff/model/modelMentions";
import { RUNTIME_MODES } from "../src/features/sessions/model/session";
import { startChat } from "./app-access-chats";
import { parseRemoteAttachments } from "./attachments";
import { type HostEngine, LONGEST_MESSAGE, parseNames, parsePreamble } from "./engine";

const exec = promisify(execFile);

export function parseCompare(v: Record<string, unknown>): HostCompare {
  const text = (value: unknown, label: string, most: number): string => {
    if (typeof value !== "string" || !value.trim() || value.length > most || value.includes("\0")) throw new Error(`Invalid ${label}`);
    return value;
  };
  if (!RUNTIME_MODES.includes(v.runtimeMode as never)) throw new Error("Invalid permission mode");
  const attachments = parseRemoteAttachments(v.attachments);
  const preambles = v.preambles === undefined ? undefined : Object.entries((v.preambles ?? {}) as object);
  if (preambles?.some(([harness]) => !isRemoteProvider(harness))) throw new Error("Invalid instructions");
  return {
    type: "compare",
    commandId: text(v.commandId, "command ID", 128),
    projectId: text(v.projectId, "project ID", 128),
    text: text(v.text, "prompt", LONGEST_MESSAGE),
    names: parseNames(v.names).names ?? [],
    ...(attachments.length ? { attachments } : {}),
    runtimeMode: v.runtimeMode as HostCompare["runtimeMode"],
    ...(preambles ? { preambles: Object.fromEntries(preambles.map(([harness, told]) => [harness, parsePreamble(told)])) } : {}),
  };
}

/** The same ID for the same chat of the same command, so that asked again after a lost answer nothing starts twice. */
const chatId = (commandId: string, model: NamedModel) =>
  createHash("sha256").update(`${commandId} ${model.harness} ${model.id}`).digest("hex")
    .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");

/** One message to several models, each in a chat and a worktree of its own. */
export class HostCompares {
  private readonly running = new Map<string, { signature: string; done: Promise<CommandReceipt> }>();

  constructor(private readonly engine: HostEngine, private readonly models: (projectId: string) => Promise<NamedModel[]>, private readonly treesChanged: () => void) {}

  async run(raw: Record<string, unknown>): Promise<CommandReceipt> {
    const command = parseCompare(raw);
    const signature = createHash("sha256").update(JSON.stringify(command)).digest("hex");
    const before = this.engine.store.receipt(command.commandId, signature);
    if (before) return before;
    const now = this.running.get(command.commandId);
    if (now && now.signature !== signature) throw new Error("Command ID was already used with a different payload");
    if (now) return now.done;
    const done = this.start(command, signature).finally(() => this.running.delete(command.commandId));
    this.running.set(command.commandId, { signature, done });
    return done;
  }

  private async start(command: HostCompare, signature: string): Promise<CommandReceipt> {
    const { engine } = this;
    const { store } = engine;
    const project = store.project(command.projectId);
    const known = await this.models(project.id);
    const models = modelsIn(command.text, known).filter(({ handle }) => command.names.includes(handle));
    const prompt = withoutModels(command.text, models);
    const problem = compareProblem(models, prompt);
    if (problem) throw new Error(problem);
    // Side by side in one folder they would undo each other's work.
    if (!(await exec("git", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: project.cwd, timeout: 10_000 }).then(() => true, () => false))) throw new Error(COMPARE_NEEDS_GIT);
    const failed: string[] = [];
    let first: CommandReceipt | undefined;
    for (const model of models) {
      const id = chatId(command.commandId, model);
      try {
        const there = store.has(id) && store.session(id).session.blocks.length ? store.session(id) : undefined;
        const receipt = there
          ? { commandId: command.commandId, sessionId: id, revision: there.revision }
          : await startChat(engine, project, {
              id,
              prompt,
              harness: model.harness as RemoteProvider,
              model: model.id,
              modelSettings: {},
              runtimeMode: command.runtimeMode,
              preamble: command.preambles?.[model.harness as RemoteProvider],
              attachments: command.attachments,
              tree: { branch: `fibril/${id.slice(0, 8)}`, base: "HEAD", from: project.cwd, own: true },
            }, () => undefined);
        first ??= { ...receipt, commandId: command.commandId };
      } catch (error) {
        failed.push(`${model.name} could not start: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    this.treesChanged();
    if (!first) throw new Error(failed.join("\n"));
    const receipt = { ...first, ...(failed.length ? { failed } : {}) };
    store.recordReceipt(signature, receipt);
    return receipt;
  }
}
