import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { HostPreamble, HostProject, HostSession, RemoteAttachment, RemoteProvider } from "../src/features/connections/model/protocol";
import type { RuntimeMode } from "../src/features/sessions/model/session";
import { appNoteNotice, nativePreambleText, preambleBlock } from "../src/features/session-preamble/model/preamble";
import { harnessCapabilities } from "../src/integrations/harness/core/capabilities";
import { newNoteMark } from "../src/integrations/harness/core/noteFence";
import type { HostEngine } from "./engine";
import { createHostWorktree, dropUnusedWorktree, hostWorktrees } from "./git-worktrees";
import { preambleFile } from "./preamble";

type NewChat = {
  id: string;
  prompt: string;
  draft?: boolean;
  harness: RemoteProvider;
  model: string;
  modelSettings: Record<string, string>;
  runtimeMode: RuntimeMode;
  preamble?: HostPreamble;
  attachments?: RemoteAttachment[];
  worktreeCwd?: string;
  /** A new worktree for it, with this branch, from the checkout `from`. */
  tree?: { branch: string; base: string; from: string; /** The branch is this chat's alone: one that is there is from a try that was cut off. */ own?: boolean };
};

/** Git takes away only what nobody changed. Else the next step says that the branch has a working copy. */
async function dropCutOff(cwd: string, branch: string): Promise<void> {
  const left = (await hostWorktrees(cwd)).worktrees.find((one) => one.branch === branch);
  if (left) await dropUnusedWorktree(cwd, left.path, branch).catch((reason) => console.debug("[fibril] a cut off worktree", reason));
}

/** Starts a chat that no box of the app was open for. `wanted` is asked again once its worktree is there. */
export async function startChat(engine: HostEngine, project: HostProject, chat: NewChat, wanted: () => string | undefined, appRequestId?: string) {
  const { tree, id } = chat;
  if (!engine.store.has(id)) {
    if (tree?.own) await dropCutOff(project.cwd, tree.branch);
    const cwd = tree ? (await createHostWorktree(project.cwd, tree.branch, tree.base, false, tree.from)).path : chat.worktreeCwd;
    try {
      const why = wanted();
      if (why) throw new Error(why);
      if (tree && cwd) engine.onWorktree?.(project, cwd);
      engine.command({
        type: "create",
        commandId: randomUUID(),
        projectId: project.id,
        sessionId: id,
        harness: chat.harness,
        model: chat.model,
        modelSettings: chat.modelSettings,
        runtimeMode: chat.runtimeMode,
        ...(chat.preamble ? { preamble: chat.preamble } : {}),
        ...(cwd ? { worktreeCwd: cwd } : {}),
        ...(tree ? { autoWorktreeBranch: tree.branch } : {}),
      });
    } catch (error) {
      if (tree && cwd) await dropUnusedWorktree(project.cwd, cwd, tree.branch).catch((reason) => console.debug("[fibril] unused worktree", reason));
      throw error;
    }
  }
  return engine.command(
    { type: chat.draft ? "draft" : "send", commandId: randomUUID(), sessionId: id, text: chat.prompt, ...(chat.attachments ? { attachments: chat.attachments } : {}) },
    undefined,
    appRequestId,
  );
}

const NOTICE = "\n\n<fibril_notes>";
const MARK = /with the mark ([0-9a-f]{16}),/;
const fileText = (engine: HostEngine, id: string) => {
  const path = preambleFile(engine.store, id);
  return path ? readFileSync(path, "utf8") : undefined;
};

/** The mark that Fibril's notes to this chat carry, as its agent was told when it began. */
export const markOf = (engine: HostEngine, id: string) => MARK.exec(fileText(engine, id) ?? "")?.[1];

/**
 * The person's instructions for a chat that the agent of `lead` starts. Only the
 * app can read them where they are written, so they come from what the lead was
 * told, put the way the other agent takes it.
 */
export function preambleFrom(engine: HostEngine, { session, preamble }: HostSession, harness: RemoteProvider): HostPreamble | undefined {
  const native = fileText(engine, session.id)?.split(NOTICE)[0] ?? preamble?.developer;
  const block = preamble?.message;
  const text = native?.startsWith(nativePreambleText(""))
    ? native.slice(nativePreambleText("").length)
    : block?.slice(block.indexOf("\n\n") + 2, block.lastIndexOf("\n\n"));
  const channel = harnessCapabilities(harness).instructions;
  if (channel === "system") {
    const notice = appNoteNotice(newNoteMark());
    return { file: text ? `${nativePreambleText(text)}\n\n${notice}` : notice };
  }
  if (!text) return undefined;
  return channel === "session" ? { developer: nativePreambleText(text) } : { message: preambleBlock(text) };
}
