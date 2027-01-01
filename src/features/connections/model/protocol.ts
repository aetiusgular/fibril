import type {
  Block,
  ByItself,
  Session,
  RuntimeMode,
  ToolAccess,
} from "../../sessions/model/session";
import type {
  AutomationRun,
  AutomationTrigger,
  IfBusy,
} from "../../automations/model/automations";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { AgentModel } from "../../sessions/model/models";
import type { LinkedWorkItem } from "../../sessions/model/session";
import type { NamedModel } from "../../model-handoff/model/modelMentions";

export const HOST_PROTOCOL_VERSION = 1;
/** What a chat box offers for a chat on another machine. */
export type RemoteFeatures = {
  attachments: boolean;
  plan: boolean;
  draft: boolean;
  /** The chat keeps what it may do without asking. */
  rules?: boolean;
  orchestrate?: boolean;
  /** What a chat there may do with nobody there. */
  byItself?: readonly (keyof ByItself)[];
  /** The models there that a message can name with `@`. Without it, that host takes no names. */
  names?: readonly NamedModel[];
  /** It takes `/compare`. */
  compare?: boolean;
};
export const REMOTE_PROVIDERS = [
  "codex",
  "claude",
  "cursor",
  "grok",
  "opencode",
  "pi",
  "omp",
  "fx",
  "hermes",
  "antigravity",
  "devin",
] as const;
export type RemoteProvider = (typeof REMOTE_PROVIDERS)[number];
export type HostDescriptor = {
  protocolVersion: number;
  environmentId: string;
  name: string;
  providers: RemoteProvider[];
  capabilities: string[];
  platform?: "win32" | "darwin" | "linux";
  /** Which build of the host program answers. */
  program?: string;
};
export type HostProject = {
  id: string;
  cwd: string;
  name: string;
  /** The folder of one chat that has no project. */
  chat?: boolean;
  /** Holds a git repository. */
  repo?: boolean;
};
/** Every chat on a machine. `tag` stands for exactly this answer. */
export type HostOverview =
  | { tag: string; same: true }
  | {
      tag: string;
      same?: undefined;
      projects: HostProject[];
      sessions: HostSessionSummary[];
    };
export type HostDirectory = {
  path: string;
  parent: string | null;
  entries: { name: string; path: string }[];
};
export type HostModelCatalog = {
  models: Partial<Record<RemoteProvider, AgentModel[]>>;
  errors: Partial<Record<RemoteProvider, string>>;
  /** What the programs say that can tell whether someone is signed in. */
  signedIn?: Partial<Record<RemoteProvider, boolean>>;
};
export type HostWorktree = {
  path: string;
  branch: string | null;
  head: string;
  isMain: boolean;
  missing: boolean;
};
export type HostSession = {
  session: Session;
  projectId: string;
  revision: number;
  runId?: string;
  status: "idle" | "running" | "interrupted";
  /** Missing from snapshots written before creation time was stored. */
  createdAt?: number;
  updatedAt: number;
  archived?: boolean;
  pinned?: boolean;
  /** The last turn ended because the machine or its program did. */
  cutOff?: boolean;
  /** How often it went on by itself since a turn was finished. */
  unattended?: number;
  /** Temporary branch created by the composer for automatic first-turn naming. */
  autoWorktreeBranch?: string;
  /** Host-only: the revision at which each block last changed. */
  blockRevisions?: Record<string, number>;
  /** Host-only: a system prompt file is kept beside the database. */
  preamble?: Omit<HostPreamble, "file">;
  /** Host-only: the conversation that was told of its app access. */
  appTold?: string;
};
export type HostSessionSummary = Omit<
  HostSession,
  "session" | "blockRevisions"
> & {
  id: string;
  title: string;
  harness: RemoteProvider;
  cwd?: string;
  model?: string;
  runtimeMode?: RuntimeMode;
  providerSessionId?: string | null;
  createdAt?: number;
  linkedWorkItem?: LinkedWorkItem;
  needsInput?: boolean;
  /** A worker of this chat waits for the person. The chat itself may rest. */
  workerAsks?: boolean;
  /** What the last turn ended with, when it failed. */
  error?: string;
  /** When the machine itself told the phone about it, because Fibril was away. */
  phonedAt?: number;
  /** The first line of the last reply. */
  lastLine?: string;
  /** The last reply says that there is nothing to report. The one before it that did ended then. */
  quiet?: { newsAt: number };
  /** The blocks a card about this chat needs: its turn, the step it is on and what it asks. */
  brief?: Block[];
  question?: Session["pendingQuestion"];
  branch?: string;
  worktreeCwd?: string;
  repo?: string;
  draft?: boolean;
};

/** A task that a machine starts by itself at set times. */
export type HostTask = {
  id: string;
  projectId: string;
  name: string;
  prompt: string;
  /** What was typed to make it, to change it by. */
  line: string;
  harness: RemoteProvider;
  model: string;
  modelSettings: Record<string, string>;
  runtimeMode: RuntimeMode;
  /** What the agent is told when a chat begins, as it was when the task was saved. */
  preamble?: HostPreamble;
  /** Each run works in a worktree of its own. */
  ownWorktree: boolean;
  /** A bot's lasting chat: runs go on in it, unless it is busy or gone. */
  sessionId?: string;
  /** The task began that chat itself, and begins it again when it is gone. */
  ownChat?: boolean;
  /** What a run does then. Without it, it starts another chat. */
  ifBusy?: IfBusy;
  /** A command. A run by the clock starts its agent only when this exits with 0. */
  onlyIf?: string;
  /** What the chats its runs make may do with nobody there. A lasting chat has its own. */
  byItself?: ByItself;
  trigger: AutomationTrigger;
  /** All of its times, when there are several. `trigger` is the first of them. */
  triggers?: AutomationTrigger[];
  /** The clock its times are meant on. */
  timeZone: string;
  enabled: boolean;
  nextRunAt: number;
  createdAt: number;
  updatedAt: number;
};
export type HostTaskRun = Pick<
  AutomationRun,
  | "id"
  | "scheduledFor"
  | "createdAt"
  | "startedAt"
  | "completedAt"
  | "status"
  | "sessionId"
  | "error"
> & { taskId: string; trigger: "scheduled" | "manual" };
export type HostTaskList = {
  /** With the folder of the project each is in. */
  tasks: Array<HostTask & { cwd: string }>;
  runs: HostTaskRun[];
};

export type RemoteAttachment = {
  id: string;
  name: string;
  mimeType: string;
  kind: "image" | "audio" | "file";
  size: number;
};

/** `sessions.sync` sends only the blocks that changed after the client's
 * revision, so a long transcript is not re-downloaded on every poll. */
export type SessionSync =
  | { kind: "unchanged"; revision: number }
  | { kind: "snapshot"; value: HostSession }
  | {
      kind: "delta";
      base: number;
      value: Omit<HostSession, "session" | "blockRevisions"> & {
        session: Omit<Session, "blocks">;
      };
      blockIds: string[];
      blocks: Block[];
    };

/** A sync too large for one response. Its serialized JSON is read in bounded
 * pieces with `sessions.syncChunk`, so every piece describes one revision. */
export type SessionSyncTransfer = {
  kind: "chunked";
  transfer: string;
  /** UTF-16 length of the serialized `SessionSync`. */
  length: number;
};
export type SessionSyncChunk = { data: string };
export type SessionSyncResponse = SessionSync | SessionSyncTransfer;

/** Throws when the delta does not apply to `known`; request a snapshot then. */
export function applySessionSync(
  known: HostSession | undefined,
  sync: SessionSync,
): HostSession {
  if (sync.kind === "snapshot") return sync.value;
  if (
    !known ||
    known.revision !== (sync.kind === "delta" ? sync.base : sync.revision)
  )
    throw new Error("Session sync base does not match");
  if (sync.kind === "unchanged") return known;
  const blocks = new Map(
    known.session.blocks.map((block) => [block.id, block]),
  );
  for (const block of sync.blocks) blocks.set(block.id, block);
  return {
    ...sync.value,
    session: {
      ...sync.value.session,
      blocks: sync.blockIds.map((id) => {
        const block = blocks.get(id);
        if (!block) throw new Error("Session sync is missing a block");
        return block;
      }),
    },
  };
}
/**
 * What a chat is told at its start, the way its agent takes it: as a file for
 * its system prompt, as developer instructions, or ahead of the first message.
 */
export type HostPreamble = { file?: string; developer?: string; message?: string };
export type HostCommand =
  | {
      type: "create";
      commandId: string;
      projectId: string;
      /** The app's own ID for the chat, so it is the same chat on both sides. */
      sessionId?: string;
      worktreeCwd?: string;
      autoWorktreeBranch?: string;
      harness: RemoteProvider;
      model: string;
      modelSettings?: Record<string, string>;
      runtimeMode: RuntimeMode;
      preamble?: HostPreamble;
      byItself?: ByItself;
    }
  | {
      type: "configure";
      commandId: string;
      sessionId: string;
      model: string;
      modelSettings: Record<string, string>;
      runtimeMode: RuntimeMode;
    }
  | {
      /** What this chat may do without asking, or not at all. It holds at once. */
      type: "rules";
      commandId: string;
      sessionId: string;
      toolAccess: ToolAccess;
    }
  | {
      /** Switches what the chat may do with nobody there. What is left out stays. */
      type: "byItself";
      commandId: string;
      sessionId: string;
      limit?: boolean;
      restart?: boolean;
      later?: boolean;
      /** Forgets the later look that it waits for. */
      dismissLook?: boolean;
      /** For the usage limit it waits at now: go on at its reset, or not. */
      atReset?: boolean;
      /** Puts the notice about that limit away. */
      dismissLimit?: boolean;
    }
  | { type: "compact"; commandId: string; sessionId: string }
  | {
      type: "send";
      commandId: string;
      sessionId: string;
      text: string;
      attachments?: RemoteAttachment[];
      /** `orchestrate` only where the host has the capability `orchestration`. */
      intent?: "default" | "plan" | "build" | "orchestrate";
      draftBlockId?: string;
      planBlockId?: string;
      /** Sends the message that waits under this ID, whatever `text` says. */
      queuedMessageId?: string;
      /** Sends this message again in place of its failure, whatever `text` says. */
      retryBlockId?: string;
      /** The models the person named with `@` when they typed it. Only those get work. */
      names?: string[];
    }
  | {
      /** A message for when the running turn ends, or for that turn itself. */
      type: "queue";
      commandId: string;
      sessionId: string;
      text: string;
      attachments?: RemoteAttachment[];
      intent?: "default" | "plan";
      /** For the running turn, where the agent takes one mid-turn. */
      steer?: boolean;
      /** As on `send`. */
      names?: string[];
    }
  /** "Send now": the agent reads it at once. An older host gives it to the running turn. */
  | { type: "queueSteer"; commandId: string; sessionId: string; messageId: string }
  | {
      type: "queueEdit";
      commandId: string;
      sessionId: string;
      messageId: string;
      /** Without a text the message is taken out. */
      text?: string;
      /** As on `send`, for the text as it is now. */
      names?: string[];
      /** Keeps it back while the person edits it. An older host leaves this out. */
      hold?: boolean;
    }
  | { type: "queueResume"; commandId: string; sessionId: string }
  | {
      type: "draft";
      commandId: string;
      sessionId: string;
      text: string;
      attachments?: RemoteAttachment[];
    }
  | {
      type: "removeDraft";
      commandId: string;
      sessionId: string;
      draftBlockId: string;
    }
  | { type: "cancel"; commandId: string; sessionId: string; runId: string }
  | {
      type: "approve";
      commandId: string;
      sessionId: string;
      runId: string;
      requestId: number;
      decision: "allow" | "deny";
    }
  | {
      type: "answer";
      commandId: string;
      sessionId: string;
      runId: string;
      requestId: number;
      reply: UserQuestionReply;
    };
/** One message to several models, each in a chat and a worktree of its own. */
export type HostCompare = {
  type: "compare";
  commandId: string;
  projectId: string;
  /** What stands after `/compare`, with the names in it. */
  text: string;
  names: string[];
  attachments?: RemoteAttachment[];
  runtimeMode: RuntimeMode;
  /** What a new chat of each agent is told. */
  preambles?: Partial<Record<RemoteProvider, HostPreamble>>;
};
export type CommandReceipt = {
  commandId: string;
  sessionId: string;
  revision: number;
  /** The models of a `compare` that could not start, and why. */
  failed?: string[];
};

/** Credentials never leave the desktop's native connection store. */
export type RemoteMachine = {
  id: string;
  name: string;
  endpoint: string;
  environmentId: string;
  ssh?: { target: string; port?: number | null; remotePort: number } | null;
};

export type SshSetup = {
  id: string;
  message: string;
  prompt?: { id: string; message: string; confirm: boolean } | null;
  /** What the server says before it lets anyone in, when it names a page to open. */
  page?: string | null;
  done: boolean;
  error?: string | null;
  machine?: RemoteMachine | null;
};

/** Where a text was found in the chats on a machine. */
export type HostSearchHit = {
  kind: "conversation" | "message";
  sessionId: string;
  projectId: string;
  harness: string;
  title: string;
  updatedAt: number;
  archived?: boolean;
  blockId?: string;
  role?: string;
  preview: string;
};
export type HostSearch = { hits: HostSearchHit[]; truncated: boolean };

export function isRemoteProvider(value: unknown): value is RemoteProvider {
  return (
    typeof value === "string" &&
    REMOTE_PROVIDERS.some((provider) => provider === value)
  );
}

export function requireHostDescriptor(value: HostDescriptor): HostDescriptor {
  if (
    value?.protocolVersion !== HOST_PROTOCOL_VERSION ||
    typeof value.environmentId !== "string" ||
    !value.environmentId ||
    !Array.isArray(value.providers) ||
    !value.providers.every(isRemoteProvider)
  ) {
    throw new Error("This machine is running an incompatible host program");
  }
  return value;
}
