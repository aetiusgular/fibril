import { CONTINUE_PROMPT } from "../../sessions/model/inFlight";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SessionPaneProps } from "../../sessions/ui/SessionPane";
import type {
  Attachment,
  Block,
  ComposerTurnOptions,
  HarnessId,
  RuntimeMode,
  Session,
  TurnIntent,
  WorkspaceMode,
  PlanBuildTarget,
  QueuedMessage,
} from "../../sessions/model/session";
import { loadFollowUpBehavior } from "../../settings/model/settings";
import { machinePreamble } from "../../session-preamble/model/sessionPreamble";
import { storeCatalog, storedCatalog } from "../model/machineModels";
import { uploadRemoteAttachments } from "../model/remoteAttachments";
import { temporaryWorktreeBranchName } from "../../source-control/model/worktrees";
import type { AgentModel } from "../../sessions/model/models";
import { HARNESSES } from "../../sessions/model/session";
import { consumeOperatorCommand } from "../../sessions/model/operatorCommand";
import { compareProblem, consumeCompareCommand, editedNames, modelsIn, type NamedModel, namedModels, withoutModels } from "../../model-handoff/model/modelMentions";
import { failedMessage } from "../../sessions/model/sessionDone";
import {
  ModelSourceContext,
  type ModelSource,
} from "../../sessions/ui/modelSource";
import { OrchestrationActions } from "../../orchestration/ui/OrchestrationActions";
import { useMachineOrchestration } from "../../orchestration/ui/useMachineOrchestration";
import { notifyGitChanged } from "../../../platform/tauri/fs";
import type { Worktree } from "../../source-control/model/worktrees";
import { useProjectBranchesState } from "../../source-control/hooks/useProjectBranches";
import { registerRemoteSessionActions } from "../model/remoteSessionActions";
import { forgetKeptChat, keepChat, recallChat } from "../model/keptChats";
import { LineAboveBox, MachineLine } from "./MachineLine";
import {
  clearPendingRemoteCommand,
  loadRemoteSession,
  OPEN_CONNECTIONS_EVENT,
  pendingRemoteCommand,
  pendingRemoteFollowup,
  rememberRemotePendingWorktree,
  rememberRemoteSession,
  refreshRemoteProjectSessions,
  REMOTE_HISTORY_CHANGE,
  remoteRequest,
  remoteMachineTrouble,
  reportRemoteMachineStatus,
  remotePendingWorktree,
  remoteSessionFor,
  savePendingRemoteCommand,
  useRemoteMachineOnline,
  useRemoteMachines,
} from "../model/connections";
import { parseRemotePath, remotePath, remoteProjectFor, type RemoteProject } from "../model/remoteProjects";
import {
  carryModelSettings,
  findRemoteModel,
  remoteModelControls,
  sameModelSettings,
  savePickedThere,
  startingModel,
} from "../model/remoteModels";
import {
  isRemoteProvider,
  REMOTE_PROVIDERS,
  requireHostDescriptor,
  type CommandReceipt,
  type HostCommand,
  type HostCompare,
  type HostDescriptor,
  type HostModelCatalog,
  type HostPreamble,
  type HostSession,
  type HostWorktree,
  type RemoteAttachment,
  type RemoteFeatures,
  type RemoteMachine,
  type RemoteProvider,
} from "../model/protocol";

/** What a chat on a machine may do with nobody there. */
const BY_ITSELF_THERE = ["limit", "restart"] as const;
const AND_LATER_THERE = [...BY_ITSELF_THERE, "later"] as const;

export type RemoteSessionOverrides = Partial<SessionPaneProps> & {
  remoteSession: boolean;
  remoteFeatures: RemoteFeatures;
  remoteSessionLoading: boolean;
  remoteSessionStarted: boolean;
  onSendAgain?: () => void;
  aboveComposer: ReactNode;
  allowedModelHarnesses: readonly HarnessId[];
};

type Configuration = {
  harness: RemoteProvider;
  model: string;
  settings: Record<string, string>;
  mode: RuntimeMode;
};

type OptimisticTurn = {
  commandId: string;
  text: string;
  attachments: Attachment[];
  intent: TurnIntent;
  draft?: boolean;
  draftBlockId?: string;
  planBlockId?: string;
  names?: string[];
  startedAt: number;
  turnModel: NonNullable<Block["turnModel"]>;
};

const noop = () => {};
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;
const DESCRIBE_AGAIN_MS = 60_000;
/** The machine goes on with `/compare` when its answer gets lost, so it is asked again. */
const COMPARE_TRIES = 4;
const COMPARE_AGAIN_MS = 2_000;
const plainReason = (reason: unknown) =>
  String(reason).replace(/^(Error: )?(Host rejected request: )?/, "");
const cachedSessionSnapshots = new Map<string, HostSession>();
const cachedDescriptors = new Map<string, HostDescriptor>();
const cachedCatalogs = new Map<string, HostModelCatalog>();
const snapshotKey = (machineId: string, sessionId: string) =>
  `${machineId}:${sessionId}`;
const catalogKey = (machineId: string, projectId: string) =>
  JSON.stringify([machineId, projectId]);
function rememberSessionSnapshot(key: string, snapshot: HostSession) {
  cachedSessionSnapshots.delete(key);
  cachedSessionSnapshots.set(key, snapshot);
  if (cachedSessionSnapshots.size > 8)
    cachedSessionSnapshots.delete(cachedSessionSnapshots.keys().next().value!);
}

/** Fetches a host conversation into the snapshot cache, so its tab opens with
 * the transcript already laid out, as a local session read from disk does. */
export async function preloadRemoteSession(
  machineId: string,
  sessionId: string,
): Promise<void> {
  const key = snapshotKey(machineId, sessionId);
  if (cachedSessionSnapshots.has(key)) return;
  rememberSessionSnapshot(key, await loadRemoteSession(machineId, sessionId));
}

/** A tab in a project on another machine. The host owns the session; this
 * renders the normal session pane with actions routed to the host. */
export function RemoteSession({
  shell,
  visible,
  onSnapshot,
  onStarted,
  onOpenFile,
  onOpenDiff,
  onOpenPlan,
  render,
}: {
  /** The tab's local session, which provides its ID and new-session defaults. */
  shell: Session;
  visible: boolean;
  onSnapshot?: (shellId: string, snapshot?: HostSession) => void;
  /** The machine has the first message, so the chat can move to its own tab. */
  onStarted?: (shellId: string) => void;
  onOpenFile: SessionPaneProps["onOpenFile"];
  onOpenDiff: SessionPaneProps["onOpenDiff"];
  onOpenPlan: SessionPaneProps["onOpenPlan"];
  render: (overrides: RemoteSessionOverrides) => ReactNode;
}) {
  const project = remoteProjectFor(shell.cwd);
  const { machines, loaded } = useRemoteMachines(!!project);
  const machine = project
    ? machines.find((entry) => entry.environmentId === project.environmentId)
    : undefined;
  if (!project || !machine)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-[13px] text-content/60">
          {!project
            ? "This project’s machine details are missing. Add the project again in the sidebar."
            : loaded
              ? "The machine for this project isn’t connected on this computer."
              : "Connecting to the machine…"}
        </p>
        {project && loaded ? (
          <button
            type="button"
            className="rounded-lg bg-selection px-3 py-1.5 text-[12px] hover:bg-selection-hover"
            onClick={() =>
              window.dispatchEvent(new Event(OPEN_CONNECTIONS_EVENT))
            }
          >
            Manage machines
          </button>
        ) : null}
      </div>
    );
  return (
    <ConnectedRemoteSession
      key={`${machine.id}:${shell.id}`}
      shell={shell}
      visible={visible}
      onSnapshot={onSnapshot}
      onStarted={onStarted}
      onOpenFile={onOpenFile}
      onOpenDiff={onOpenDiff}
      onOpenPlan={onOpenPlan}
      machine={machine}
      project={project}
      render={render}
    />
  );
}

function ConnectedRemoteSession({
  shell,
  visible,
  onSnapshot,
  onStarted,
  onOpenFile,
  onOpenDiff,
  onOpenPlan,
  machine,
  project,
  render,
}: {
  shell: Session;
  visible: boolean;
  onSnapshot?: (shellId: string, snapshot?: HostSession) => void;
  onStarted?: (shellId: string) => void;
  onOpenFile: SessionPaneProps["onOpenFile"];
  onOpenDiff: SessionPaneProps["onOpenDiff"];
  onOpenPlan: SessionPaneProps["onOpenPlan"];
  machine: RemoteMachine;
  project: RemoteProject;
  render: (overrides: RemoteSessionOverrides) => ReactNode;
}) {
  const [descriptor, setDescriptor] = useState<HostDescriptor | undefined>(() =>
    cachedDescriptors.get(machine.id),
  );
  const [online, setOnline] = useState(false);
  const reachable = useRemoteMachineOnline(machine.id);
  // Something was to be sent while the machine gave no answer.
  const [tried, setTried] = useState(false);
  const [error, setError] = useState("");
  const [sessionId, setSessionId] = useState(() => remoteSessionFor(shell.id));
  const boundSession = useRef(sessionId);
  const bindingVersion = useRef(0);
  const deletingSession = useRef<string | undefined>(undefined);
  useEffect(() => {
    const changed = () => {
      const next = remoteSessionFor(shell.id);
      if (next !== boundSession.current) {
        bindingVersion.current++;
        boundSession.current = next;
        setStarting(undefined);
        setUnseenSend(undefined);
        setChanges(undefined);
        applied.current = undefined;
        setError("");
        setRemovingDraft(undefined);
        preparingRef.current = false;
        setSnapshot(next ? cachedSessionSnapshots.get(snapshotKey(machine.id, next)) : undefined);
      }
      setPending(pendingRemoteCommand(project.key, machine.environmentId, next ?? null, shell.id));
      setSessionId(next);
    };
    window.addEventListener(REMOTE_HISTORY_CHANGE, changed);
    changed();
    return () => window.removeEventListener(REMOTE_HISTORY_CHANGE, changed);
  }, [shell.id, machine.id]);
  const [snapshot, setSnapshot] = useState<HostSession | undefined>(() =>
    sessionId
      ? cachedSessionSnapshots.get(snapshotKey(machine.id, sessionId))
      : undefined,
  );
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [refresh, setRefresh] = useState(0);
  const [recovered, setRecovered] = useState(0);
  const [catalog, setCatalog] = useState<HostModelCatalog | undefined>(() =>
    cachedCatalogs.get(catalogKey(machine.id, project.projectId)) ??
      storedCatalog(machine.environmentId),
  );
  const [catalogError, setCatalogError] = useState("");
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const [selectedCwd, setSelectedCwd] = useState(
    () => remotePendingWorktree(shell.id) ?? project.cwd,
  );
  const [draftWorkspaceMode, setDraftWorkspaceMode] =
    useState<WorkspaceMode>("current");
  const [draftWorktreeBase, setDraftWorktreeBase] = useState("HEAD");
  // A chat that has not started can move to another folder of the machine.
  const [place, setPlace] = useState(project.key);
  if (place !== project.key) {
    setPlace(project.key);
    setSelectedCwd(remotePendingWorktree(shell.id) ?? project.cwd);
    setDraftWorkspaceMode("current");
    setDraftWorktreeBase("HEAD");
  }
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const preparingRef = useRef(false);
  const [unseenSend, setUnseenSend] = useState<
    Pick<
      OptimisticTurn,
      | "commandId"
      | "text"
      | "startedAt"
      | "turnModel"
      | "attachments"
      | "draftBlockId"
    > & {
      sessionId: string;
    }
  >();
  // A first message waits here while its session is created on the host.
  const [starting, setStarting] = useState<
    OptimisticTurn & { failed?: boolean }
  >();
  // Messages for later that the host has not confirmed yet.
  const [queuing, setQueuing] = useState<QueuedMessage[]>([]);
  const [pending, setPending] = useState(() =>
    pendingRemoteCommand(project.key, machine.environmentId, sessionId ?? null, shell.id),
  );
  const [draft, setDraft] = useState<Configuration>(() => ({
    harness: isRemoteProvider(shell.harness) ? shell.harness : "codex",
    model: shell.model,
    settings: shell.modelSettings ?? {},
    mode: shell.runtimeMode,
  }));
  // Changes to a started session, applied when it is idle.
  const [changes, setChanges] = useState<Configuration>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    setPending(
      pendingRemoteCommand(
        project.key,
        machine.environmentId,
        sessionId ?? null,
        shell.id,
      ),
    );
  }, [project.key, machine.environmentId, sessionId]);

  const hostSession =
    snapshot && snapshot.session.id === sessionId
      ? snapshot.session
      : undefined;
  useEffect(() => {
    if (hostSession) rememberRemotePendingWorktree(shell.id);
  }, [hostSession?.id, shell.id]);
  const executionCwd = hostSession?.cwd ?? selectedCwd;
  const { branches } = useProjectBranchesState(
    remotePath(machine.environmentId, executionCwd),
    online,
  );
  const activeSessionId = hostSession?.id ?? sessionId;
  const hasHostBlock = (commandId: string) =>
    !!hostSession?.blocks.some((block) => block.id === commandId);
  const unseenActive =
    !!unseenSend &&
    unseenSend.sessionId === activeSessionId &&
    !hasHostBlock(unseenSend.commandId);
  const startingActive =
    !!starting && !starting.failed && !hasHostBlock(starting.commandId);
  const pendingSendActive =
    (pending?.type === "send" || pending?.type === "compact") &&
    pending.sessionId === activeSessionId &&
    !hasHostBlock(pending.commandId);
  const busy =
    !!hostSession?.busy || unseenActive || (startingActive && !starting?.draft) || pendingSendActive;
  // An accepted turn stays on screen until a sync shows the host's copy, so
  // the transcript never drops it for a moment in between.
  useEffect(() => {
    if (starting && !starting.failed && hasHostBlock(starting.commandId))
      setStarting(undefined);
  }, [hostSession, starting]);
  // A draft being removed leaves the transcript at once, as it does locally,
  // and returns if the host turns the removal down.
  const [removingDraft, setRemovingDraft] = useState<string>();
  useEffect(() => {
    if (
      removingDraft &&
      !hostSession?.blocks.some((block) => block.id === removingDraft)
    )
      setRemovingDraft(undefined);
  }, [hostSession, removingDraft]);
  useEffect(() => {
    if (
      unseenSend &&
      hostSession?.id === unseenSend.sessionId &&
      hostSession.blocks.some((block) => block.id === unseenSend.commandId)
    )
      setUnseenSend((current) =>
        current?.commandId === unseenSend.commandId ? undefined : current,
      );
  }, [hostSession, unseenSend]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let failed = 0;
    const version = bindingVersion.current;
    const stale = () => disposed || version !== bindingVersion.current ||
      (!!sessionId && deletingSession.current === sessionId);
    // Every request carries the expected host identity. Describe again after a
    // failure, when the host may have been replaced, and now and then: it can
    // be updated, or get another agent, while a chat is open.
    let described = 0;
    const poll = async () => {
      let active = false;
      try {
        if (Date.now() - described > DESCRIBE_AGAIN_MS) {
          const host = requireHostDescriptor(
            await remoteRequest<HostDescriptor>(
              machine.id,
              "environment.describe",
              { supportedProviders: REMOTE_PROVIDERS },
            ),
          );
          if (host.environmentId !== machine.environmentId)
            throw new Error(
              "Host identity changed. Reconnect this machine before continuing.",
            );
          if (stale()) return;
          cachedDescriptors.set(machine.id, host);
          setDescriptor((known) =>
            JSON.stringify(known) === JSON.stringify(host) ? known : host,
          );
          described = Date.now();
        }
        const known =
          snapshotRef.current?.session.id === sessionId
            ? snapshotRef.current
            : undefined;
        const next = sessionId
          ? await loadRemoteSession(machine.id, sessionId, known)
          : undefined;
        if (stale()) return;
        if (next && next.projectId !== project.projectId)
          throw new Error("This session belongs to a different host project");
        setOnline(true);
        setTried(false);
        reportRemoteMachineStatus(machine.id, true);
        // A catalog request that failed while offline is retried on recovery,
        // and so is what the person sent last.
        if (failed) {
          setCatalogRefresh((value) => value + 1);
          setRecovered((value) => value + 1);
        }
        failed = 0;
        if (next && sessionId) {
          rememberSessionSnapshot(snapshotKey(machine.id, sessionId), next);
          keepChat(machine.environmentId, sessionId, next);
        }
        setSnapshot(next);
        if (next) onSnapshot?.(shell.id, next);
        active = !!next?.session.busy;
      } catch (reason) {
        if (stale()) return;
        setOnline(false);
        // One that turns this chat down is there.
        if (!String(reason).includes("Host rejected request:"))
          reportRemoteMachineStatus(machine.id, false, reason);
        described = 0;
        failed++;
      }
      if (!disposed)
        timer = setTimeout(
          () => void poll(),
          failed
            ? Math.min(10_000, 750 * 2 ** Math.min(failed, 4))
            : active
              ? 750
              : visible
                ? 3_000
                : 10_000,
        );
    };
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [
    machine.id,
    machine.environmentId,
    project.projectId,
    sessionId,
    refresh,
    visible,
    onSnapshot,
  ]);

  useEffect(() => {
    if (!descriptor) return;
    let disposed = false;
    void remoteRequest<HostModelCatalog>(machine.id, "models.list", {
      projectId: project.projectId,
    })
      .then((value) => {
        if (disposed) return;
        cachedCatalogs.set(catalogKey(machine.id, project.projectId), value);
        storeCatalog(machine.environmentId, value);
        setCatalog(value);
        setCatalogError("");
      })
      .catch((reason) => {
        if (!disposed) setCatalogError(String(reason));
      });
    return () => {
      disposed = true;
    };
  }, [
    machine.id,
    descriptor?.environmentId,
    project.projectId,
    catalogRefresh,
  ]);

  // Until the machine answers, and while it is away, the chat as it was last.
  useEffect(() => {
    if (!sessionId || snapshotRef.current?.session.id === sessionId) return;
    let live = true;
    void recallChat(machine.environmentId, sessionId).then((kept) => {
      if (live && kept && snapshotRef.current?.session.id !== sessionId)
        setSnapshot(kept);
    });
    return () => {
      live = false;
    };
  }, [machine.environmentId, sessionId]);

  // Another view heard from the machine first, or it was brought back here.
  const wasReachable = useRef(reachable);
  useEffect(() => {
    if (reachable && wasReachable.current === false)
      setRefresh((value) => value + 1);
    wasReachable.current = reachable;
  }, [reachable]);

  const providers = useMemo(
    () => (descriptor?.providers ?? []).filter(isRemoteProvider),
    [descriptor],
  );
  /** The models there by name, in the order the machine has them. Undefined where it takes no names. */
  const named = useMemo(
    () =>
      descriptor?.capabilities.includes("sessions.names")
        ? namedModels(
            HARNESSES.filter((harness) => providers.includes(harness as RemoteProvider)),
            (harness) => catalog?.models[harness as RemoteProvider] ?? [],
          )
        : undefined,
    [descriptor, providers, catalog],
  );
  // A new session starts with a model that the machine has. Settings follow the
  // host's entry: the same id can differ between machines, such as
  // `claude:opus` offering a 1M context only on an account that has it.
  const picked = useRef(false);
  const fitted = (current: Configuration, list: HostModelCatalog): Configuration => {
    const there = providers.length
      ? providers
      : Object.keys(list.models).filter(isRemoteProvider);
    const harness = there.includes(current.harness)
      ? current.harness
      : there.includes("pi")
        ? "pi"
        : there[0];
    const models = list.models[harness] ?? [];
    const model =
      (picked.current ? findRemoteModel(models, current.model) : undefined) ??
      startingModel(machine.environmentId, harness, models, current.model);
    if (!model) return current;
    const settings = carryModelSettings(model.settings ?? [], current.settings);
    return current.harness === harness &&
      current.model === model.id &&
      sameModelSettings(settings, current.settings)
      ? current
      : { ...current, harness, model: model.id, settings };
  };
  useEffect(() => {
    if (!online || sessionId || !catalog || !providers.length) return;
    setDraft((current) => fitted(current, catalog));
  }, [online, catalog, providers, sessionId, draft.harness, draft.model]);

  const saved: Configuration | undefined = hostSession && {
    harness: hostSession.harness as RemoteProvider,
    model: hostSession.model,
    settings: hostSession.modelSettings ?? {},
    mode: hostSession.runtimeMode,
  };
  const configuration = saved ? (changes ?? saved) : draft;
  const updateConfiguration = (
    update: (current: Configuration) => Configuration,
  ) => {
    if (saved) setChanges(update(changes ?? saved));
    else setDraft(update);
  };

  const turnModelOf = (
    { harness, model }: Configuration,
    list = catalog,
  ): NonNullable<Block["turnModel"]> => ({
    harness,
    id: model,
    name:
      findRemoteModel(list?.models[harness] ?? [], model)?.name ??
      model.replace(/^[^:]+:/, ""),
  });
  const selectedTurnModel = () => turnModelOf(configuration);
  const optimisticTurn = (
    text: string,
    attachments: Attachment[] = [],
    intent: TurnIntent = "default",
    draft = false,
    draftBlockId?: string,
    planBlockId?: string,
    names?: string[],
  ): OptimisticTurn => ({
    commandId: crypto.randomUUID(),
    text,
    attachments,
    intent,
    draft,
    draftBlockId,
    planBlockId,
    names,
    startedAt: Date.now(),
    turnModel: selectedTurnModel(),
  });

  const run = async (
    command: HostCommand,
    optimistic?: OptimisticTurn,
    followup?: HostCommand,
  ): Promise<CommandReceipt | undefined> => {
    if (sendingRef.current) return undefined;
    const version = bindingVersion.current;
    sendingRef.current = true;
    setSending(true);
    setError("");
    if (command.type === "send" || command.type === "compact")
      setUnseenSend((current) =>
        current?.commandId === command.commandId
          ? current
          : {
              sessionId: command.sessionId,
              commandId: command.commandId,
              text: command.type === "send" ? command.text : "/compact",
              attachments: optimistic?.attachments ?? [],
              startedAt: optimistic?.startedAt ?? Date.now(),
              turnModel: optimistic?.turnModel ?? selectedTurnModel(),
              draftBlockId:
                command.type === "send" ? command.draftBlockId : undefined,
            },
      );
    // Keep the original ID across disconnects and app restarts. An ambiguous
    // response is retried explicitly instead of silently sending a new prompt.
    try {
      savePendingRemoteCommand(project.key, machine.environmentId, command, shell.id, followup);
      setPending(command);
      const receipt = await remoteRequest<CommandReceipt>(
        machine.id,
        "commands.dispatch",
        command,
      );
      if (command.type === "create") {
        const next = pendingRemoteFollowup(project.key, machine.environmentId, command.commandId);
        if (next && next.type !== "create")
          savePendingRemoteCommand(project.key, machine.environmentId,
            { ...next, sessionId: receipt.sessionId }, shell.id);
        if (version === bindingVersion.current) openSession(receipt.sessionId);
      }
      clearPendingRemoteCommand(
        project.key,
        machine.environmentId,
        command.commandId,
      );
      if (!alive.current || version !== bindingVersion.current) return receipt;
      if (command.type === "draft") {
        // Accepted drafts are actionable before the next snapshot arrives.
        setSnapshot((current) => ({
          ...(current?.session.id === command.sessionId ? current : {
            projectId: project.projectId, revision: 0, updatedAt: Date.now(),
          }),
          status: "idle",
          session: {
            ...(current?.session.id === command.sessionId ? current.session : shell),
            id: command.sessionId, cwd: selectedCwd,
            harness: configuration.harness, model: configuration.model,
            modelSettings: configuration.settings, runtimeMode: configuration.mode,
            busy: false,
            blocks: [
              ...(current?.session.id === command.sessionId ? current.session.blocks : [])
                .filter((block) => !block.draft && block.id !== command.commandId),
              { id: command.commandId, role: "user", text: command.text,
                draft: true, attachments: optimistic?.attachments ?? [] },
            ],
          },
        }));
        setStarting(undefined);
      }
      setPending(
        pendingRemoteCommand(
          project.key,
          machine.environmentId,
          command.type === "create" ? receipt.sessionId : (sessionId ?? null),
          shell.id,
        ),
      );
      setRefresh((value) => value + 1);
      return receipt;
    } catch (reason) {
      if (!alive.current || version !== bindingVersion.current) return undefined;
      const message = String(reason);
      if (message.includes("Host rejected request:")) {
        if (command.type === "send" || command.type === "compact")
          setUnseenSend((current) =>
            current?.commandId === command.commandId ? undefined : current,
          );
        clearPendingRemoteCommand(
          project.key,
          machine.environmentId,
          command.commandId,
        );
        setPending(
          pendingRemoteCommand(
            project.key,
            machine.environmentId,
            sessionId ?? null,
            shell.id,
          ),
        );
      }
      setError(plainReason(message));
      return undefined;
    } finally {
      sendingRef.current = false;
      if (alive.current) setSending(false);
    }
  };

  // A conversation that was only a draft goes with it, as a local one does,
  // and the tab starts over as a new conversation.
  const discardSession = async (id: string) => {
    const version = bindingVersion.current;
    deletingSession.current = id;
    try {
      await remoteRequest(machine.id, "sessions.delete", {
        projectId: project.projectId,
        sessionId: id,
      });
      cachedSessionSnapshots.delete(snapshotKey(machine.id, id));
      forgetKeptChat(machine.environmentId, id);
      if (!alive.current || version !== bindingVersion.current) return;
      setSnapshot(undefined);
      rememberRemoteSession(shell.id);
      onSnapshot?.(shell.id, undefined);
    } catch (reason) {
      if (!alive.current || version !== bindingVersion.current) return;
      deletingSession.current = undefined;
      setRefresh((value) => value + 1);
      setRemovingDraft(undefined);
      setError(plainReason(reason));
    }
  };

  const openSession = (id: string) => {
    boundSession.current = id;
    rememberRemoteSession(shell.id, id);
    setSessionId(id);
  };

  // Model, effort and permission changes apply directly, as locally. A
  // running turn keeps its settings; the change is sent once it finishes.
  const applying = useRef(false);
  // The last change the host accepted, until a sync reflects it.
  const applied = useRef<Configuration>(undefined);
  useEffect(() => {
    if (!changes || !saved || !hostSession) return;
    const same = (a: Configuration, b: Configuration) =>
      a.model === b.model &&
      a.mode === b.mode &&
      sameModelSettings(a.settings, b.settings);
    if (same(changes, saved)) {
      applied.current = undefined;
      setChanges(undefined);
      return;
    }
    if (applied.current && same(changes, applied.current)) return;
    if (busy || !online || pending || applying.current) return;
    applying.current = true;
    const sent = changes;
    void run({
      type: "configure",
      commandId: crypto.randomUUID(),
      sessionId: hostSession.id,
      model: changes.model,
      modelSettings: changes.settings,
      runtimeMode: changes.mode,
    })
      .then((receipt) => {
        if (receipt) applied.current = sent;
      })
      .finally(() => {
        applying.current = false;
      });
  });

  const dispatchTurn = async (
    id: string,
    turn: OptimisticTurn,
    uploaded?: RemoteAttachment[],
  ) => {
    const version = bindingVersion.current;
    const refs = turn.draftBlockId
      ? []
      : (uploaded ??
        (await uploadRemoteAttachments(machine.id, turn.attachments)));
    if (!alive.current || version !== bindingVersion.current) return undefined;
    return run(
      turn.draft
        ? {
            type: "draft",
            commandId: turn.commandId,
            sessionId: id,
            text: turn.text,
            attachments: refs,
          }
        : message(
            id,
            turn.text,
            turn.commandId,
            refs,
            turn.intent,
            turn.draftBlockId,
            turn.planBlockId,
            turn.names,
          ),
      turn,
    );
  };

  const startSession = async (turn: OptimisticTurn) => {
    const version = bindingVersion.current;
    let begin = draft;
    try {
      // Until the machine has said what it has, the draft may name a model that
      // only this computer knows.
      if (!catalog) {
        const list = await remoteRequest<HostModelCatalog>(
          machine.id,
          "models.list",
          { projectId: project.projectId },
        ).catch(() => undefined);
        if (version !== bindingVersion.current) return;
        if (list) {
          begin = fitted(draft, list);
          turn = { ...turn, turnModel: turnModelOf(begin, list) };
          if (alive.current) setStarting(turn);
        }
      }
      const uploaded = await uploadRemoteAttachments(
        machine.id,
        turn.attachments,
      );
      if (version !== bindingVersion.current) return;
      let worktreeCwd = selectedCwd;
      let autoWorktreeBranch: string | undefined;
      if (draftWorkspaceMode === "worktree") {
        try {
          const tree = await remoteRequest<HostWorktree>(
            machine.id,
            "git.worktreeCreate",
            {
              projectId: project.projectId,
              cwd: selectedCwd,
              branch: temporaryWorktreeBranchName(),
              base: draftWorktreeBase,
              existing: false,
            },
          );
          if (version !== bindingVersion.current) return;
          worktreeCwd = tree.path;
          autoWorktreeBranch = tree.branch ?? undefined;
          rememberRemotePendingWorktree(shell.id, tree.path);
          if (alive.current) {
            setSelectedCwd(tree.path);
            setDraftWorkspaceMode("current");
          }
        } catch (reason) {
          if (alive.current && version === bindingVersion.current) {
            setError(plainReason(reason));
            setStarting({ ...turn, failed: true });
          }
          return;
        }
      }
      const followup: Exclude<HostCommand, { type: "create" }> = turn.draft
        ? { type: "draft", commandId: turn.commandId, sessionId: "", text: turn.text, attachments: uploaded }
        : message("", turn.text, turn.commandId, uploaded, turn.intent, turn.draftBlockId, turn.planBlockId, turn.names);
      const told = await machinePreamble(
        { ...shell, harness: begin.harness, model: begin.model },
        project.key,
      ).catch(() => undefined);
      if (version !== bindingVersion.current) return;
      const receipt = await run({
        type: "create",
        commandId: crypto.randomUUID(),
        projectId: project.projectId,
        sessionId: shell.id,
        ...(worktreeCwd !== project.cwd ? { worktreeCwd } : {}),
        ...(autoWorktreeBranch ? { autoWorktreeBranch } : {}),
        harness: begin.harness,
        model: begin.model,
        modelSettings: begin.settings,
        runtimeMode: begin.mode,
        ...(told ? { preamble: told } : {}),
      }, turn, followup);
      if (version !== bindingVersion.current) return;
      if (!receipt) {
        if (alive.current) setStarting({ ...turn, failed: true });
        return;
      }
      if (version !== bindingVersion.current) return;
      const sent = await run({ ...followup, sessionId: receipt.sessionId }, turn);
      if (sent) onStarted?.(shell.id);
      if (alive.current && version === bindingVersion.current)
        if (!sent) setStarting({ ...turn, failed: true });
    } catch (reason) {
      if (alive.current && version === bindingVersion.current) {
        setError(plainReason(reason));
        setStarting({ ...turn, failed: true });
      }
    } finally {
      preparingRef.current = false;
    }
  };

  const message = (
    id: string,
    text: string,
    commandId: string = crypto.randomUUID(),
    attachments: RemoteAttachment[] = [],
    intent: TurnIntent = "default",
    draftBlockId?: string,
    planBlockId?: string,
    names?: string[],
  ): Extract<HostCommand, { type: "send" | "compact" }> =>
    text.trim().toLowerCase() === "/compact" &&
    !attachments.length &&
    !draftBlockId &&
    intent === "default"
      ? { type: "compact", commandId, sessionId: id }
      : {
          type: "send",
          commandId,
          sessionId: id,
          text,
          attachments,
          intent,
          ...(draftBlockId ? { draftBlockId } : {}),
          ...(planBlockId ? { planBlockId } : {}),
          ...(names?.length ? { names } : {}),
        };

  /** A message while a turn runs waits on the machine, or joins that turn. */
  const queue = (
    text: string,
    attachments: Attachment[],
    options: ComposerTurnOptions | undefined,
    id: string,
    names?: string[],
    again?: string,
  ): boolean => {
    const message: QueuedMessage = {
      id: again ?? crypto.randomUUID(),
      text,
      attachments,
      ...(options?.intent === "plan" ? { intent: "plan" as const } : {}),
      ...(names?.length ? { names } : {}),
    };
    const show = (error?: string) =>
      alive.current &&
      setQueuing((list) => [
        ...list.filter((entry) => entry.id !== message.id),
        { ...message, ...(error ? { error } : {}) },
      ]);
    show();
    void uploadRemoteAttachments(machine.id, attachments)
      .then((uploaded) =>
        remoteRequest<CommandReceipt>(machine.id, "commands.dispatch", {
          type: "queue",
          commandId: message.id,
          sessionId: id,
          text,
          attachments: uploaded,
          ...(message.intent ? { intent: "plan" } : {}),
          ...(message.names ? { names: message.names } : {}),
          ...(loadFollowUpBehavior() === "steer" ? { steer: true } : {}),
        } satisfies HostCommand),
      )
      .then(
        () => alive.current && setRefresh((value) => value + 1),
        (reason) => show(plainReason(reason)),
      );
    return true;
  };
  /** Not through `run`: it holds at once, also while something else is on its way. */
  const onQueue = (
    command: DistributiveOmit<
      Extract<HostCommand, { type: `queue${string}` | "rules" | "byItself" }>,
      "commandId" | "sessionId"
    >,
  ) => {
    if (!hostSession) return;
    void remoteRequest(machine.id, "commands.dispatch", {
      ...command,
      commandId: crypto.randomUUID(),
      sessionId: hostSession.id,
    }).then(
      () => alive.current && setRefresh((value) => value + 1),
      (reason) => alive.current && setError(plainReason(reason)),
    );
  };

  /** One whose answer never came, to send it with the same ID again. */
  const lostCompare = useRef<{ key: string; command: HostCompare }>(undefined);
  const compare = async (text: string, attachments: Attachment[], models: readonly NamedModel[]): Promise<boolean> => {
    const key = JSON.stringify([text, configuration.mode, attachments.map(({ id }) => id)]);
    try {
      let command = lostCompare.current?.key === key ? lostCompare.current.command : undefined;
      if (!command) {
        const uploaded = await uploadRemoteAttachments(machine.id, attachments);
        const preambles: Partial<Record<RemoteProvider, HostPreamble>> = {};
        for (const { harness, id } of models) {
          if (!isRemoteProvider(harness) || preambles[harness]) continue;
          const told = await machinePreamble({ ...shell, harness, model: id }, project.key).catch(() => undefined);
          if (told) preambles[harness] = told;
        }
        command = { type: "compare", commandId: crypto.randomUUID(), projectId: project.projectId, text, names: models.map(({ handle }) => handle), attachments: uploaded, runtimeMode: configuration.mode, preambles };
      }
      lostCompare.current = { key, command };
      for (let tries = 1; ; tries += 1) {
        try {
          const { failed } = await remoteRequest<CommandReceipt>(machine.id, "commands.dispatch", command);
          lostCompare.current = undefined;
          setError(failed?.join("\n") ?? "");
          refreshRemoteProjectSessions();
          return true;
        } catch (reason) {
          const refused = String(reason).includes("Host rejected request:");
          if (refused) lostCompare.current = undefined;
          if (refused || tries >= COMPARE_TRIES) throw reason;
          await new Promise((resolve) => setTimeout(resolve, COMPARE_AGAIN_MS));
        }
      }
    } catch (reason) {
      setError(plainReason(reason));
      return false;
    }
  };

  const submit = (
    text: string,
    attachments: Attachment[] = [],
    options?: ComposerTurnOptions,
    asDraft = false,
    planBlockId?: string,
  ): boolean | Promise<boolean> => {
    if (!text.trim() && !attachments.length) return false;
    // While the first answer is on its way a message simply waits for it.
    if (remoteMachineTrouble(machine.id) || (!online && sessionId && !hostSession)) {
      setTried(true);
      return false;
    }
    const refuse = (why: string) => {
      setError(why);
      return false;
    };
    const comparing = !asDraft && options?.names && (options.intent ?? "default") === "default" ? consumeCompareCommand(text) : undefined;
    const operator = !asDraft && !planBlockId && consumeOperatorCommand(text).matched;
    if (comparing?.matched || operator) {
      if (!descriptor) {
        setTried(true);
        return false;
      }
      const known = descriptor.capabilities.includes(operator ? "sessions.names" : "sessions.compare");
      if (!known) return refuse(`The program on ${machine.name} is from an earlier Fibril and does not know ${operator ? "/operator" : "/compare"} yet. Update it under Settings, Machines.`);
      if (operator && options?.intent && options.intent !== "default") return refuse("Use /operator in a normal message, not for a plan.");
    }
    if (comparing?.matched) {
      // One that only stands in words put into the box is not the person's.
      const models = modelsIn(comparing.text, named ?? []).filter(({ handle }) => options?.names?.includes(handle));
      const problem = compareProblem(models, withoutModels(comparing.text, models));
      if (problem) return refuse(problem);
      return compare(comparing.text, attachments, models);
    }
    // The box says which of the models in it the person named. An older host does not know them.
    const names = named ? options?.names : undefined;
    if (
      online &&
      hostSession?.busy &&
      !asDraft &&
      !planBlockId &&
      options?.intent !== "build"
    ) {
      if (options?.intent === "orchestrate") return refuse("A plan for several agents begins with a turn of its own. Wait until this one has ended.");
      return queue(text, attachments, options, hostSession.id, names);
    }
    if (
      sending ||
      preparingRef.current ||
      pending ||
      busy
    )
      return false;
    const intent = options?.intent ?? "default";
    const turn = optimisticTurn(
      text,
      attachments,
      intent,
      asDraft,
      options?.draftBlockId,
      planBlockId,
      names,
    );
    preparingRef.current = true;
    setStarting(turn);
    if (!hostSession) {
      if (sessionId || (catalog && !draft.model)) {
        preparingRef.current = false;
        setStarting(undefined);
        return false;
      }
      void startSession(turn);
      return true;
    }
    if (changes) {
      preparingRef.current = false;
      setStarting(undefined);
      return false;
    }
    const version = bindingVersion.current;
    void dispatchTurn(hostSession.id, turn)
      .then((receipt) => {
        if (alive.current && version === bindingVersion.current)
          if (!receipt) setStarting({ ...turn, failed: true });
      })
      .catch((reason) => {
        if (alive.current && version === bindingVersion.current) {
          setError(plainReason(reason));
          setStarting({ ...turn, failed: true });
        }
      })
      .finally(() => {
        preparingRef.current = false;
      });
    return true;
  };

  const orchestrates = !!descriptor?.capabilities.includes("orchestration");
  const orchestration = useMachineOrchestration(
    orchestrates ? (params) => remoteRequest(machine.id, "orchestration.run", params) : null,
    sessionId ?? shell.id,
    !!descriptor?.capabilities.includes("orchestration.answers"),
  );
  const modelSource = useMemo<ModelSource>(() => {
    const models = (harness: HarnessId) =>
      catalog?.models[harness as RemoteProvider] ?? [];
    const savedModel = hostSession?.model;
    const savedSettings = hostSession?.modelSettings ?? {};
    return {
      id: `remote:${machine.environmentId}`,
      machine: machine.name,
      signedIn: (harness) => catalog?.signedIn?.[harness as RemoteProvider],
      modelsFor: models,
      resolve: (harness, id = "") => {
        const provider = harness as RemoteProvider;
        // Keep the saved model's effort visible even when the host catalog is
        // loading, failed, or no longer lists it.
        const controls = remoteModelControls(
          catalog,
          provider,
          id,
          id === savedModel ? savedSettings : {},
          savedModel,
        );
        const listed = controls.model;
        return {
          ...(listed ?? {
            id,
            harness,
            name:
              id && (sessionId || catalog || catalogError)
                ? id.replace(/^[a-z]+:/, "")
                : "Loading models…",
            nativeId: id.replace(/^[a-z]+:/, ""),
          }),
          settings: controls.settings,
        } satisfies AgentModel;
      },
      find: (id) =>
        providers
          .flatMap((harness) => models(harness))
          .find((m) => m.id === id),
      available: (harness) =>
        providers.includes(harness as RemoteProvider) &&
        (!hostSession || hostSession.harness === harness),
      probed: () => !!descriptor,
      // The host re-probes when a provider CLI changes or its catalog ages,
      // so each picker opening asks again.
      refresh: () => setCatalogRefresh((value) => value + 1),
    };
  }, [
    catalog,
    catalogError,
    descriptor,
    providers,
    machine.environmentId,
    machine.name,
    hostSession?.harness,
    hostSession?.model,
    hostSession?.modelSettings,
  ]);

  // Show a message the host has not confirmed yet in the transcript.
  // A draft being sent is replaced by its message at once, as locally.
  const leavingDrafts = new Set(
    [
      removingDraft,
      startingActive ? starting?.draftBlockId : undefined,
      pendingSendActive && pending?.type === "send"
        ? pending.draftBlockId
        : undefined,
      unseenActive ? unseenSend?.draftBlockId : undefined,
    ].filter(Boolean),
  );
  const blocks: Block[] = (hostSession?.blocks ?? []).filter(
    (block) => !leavingDrafts.has(block.id),
  );
  const unconfirmed: Block | undefined =
    unseenActive && unseenSend
      ? {
          id: unseenSend.commandId,
          role: "user",
          text: unseenSend.text,
          attachments: unseenSend.attachments,
          startedAt: unseenSend.startedAt,
          turnModel: unseenSend.turnModel,
        }
      : pendingSendActive && pending
        ? {
            id: pending.commandId,
            role: "user",
            text: pending.type === "send" ? pending.text : "/compact",
          }
        : // One that did not get through stays in view until it does.
          starting && !hasHostBlock(starting.commandId)
          ? {
              id: starting.commandId,
              role: "user",
              text: starting.text,
              attachments: starting.attachments,
              draft: starting.draft,
              startedAt: starting.startedAt,
              turnModel: starting.turnModel,
            }
          : undefined;
  // The host's copy takes over as soon as it has a message, waiting or sent.
  const waiting: QueuedMessage[] = [
    ...(hostSession?.queuedMessages ?? []),
    ...queuing.filter(
      ({ id }) =>
        !hostSession?.queuedMessages?.some((entry) => entry.id === id) &&
        !hasHostBlock(id),
    ),
  ];
  const session: Session = {
    ...(hostSession ?? {
      title: shell.title,
      blocks: [],
    }),
    id: shell.id,
    cwd: remotePath(machine.environmentId, project.cwd),
    worktreeCwd:
      executionCwd === project.cwd
        ? undefined
        : remotePath(machine.environmentId, executionCwd),
    workspaceMode: hostSession ? undefined : draftWorkspaceMode,
    worktreeBase: hostSession ? undefined : draftWorktreeBase,
    branch: branches?.current ?? hostSession?.branch,
    harness: configuration.harness,
    model: configuration.model,
    modelSettings: configuration.settings,
    runtimeMode: configuration.mode,
    busy,
    blocks: unconfirmed ? [...blocks, unconfirmed] : blocks,
    ...(waiting.length
      ? {
          queuedMessages: waiting,
          queueStatus: waiting.some((entry) => entry.error)
            ? ("paused" as const)
            : (hostSession?.queueStatus ?? ("active" as const)),
        }
      : {}),
  };

  const catalogProblem = catalog?.errors[configuration.harness] ?? catalogError;
  const retryPending = async () => {
    if (!pending || sendingRef.current) return;
    const version = bindingVersion.current;
    setStarting((current) => current ? { ...current, failed: false } : current);
    const receipt = await run(pending);
    if (receipt && pending.type === "create" && version === bindingVersion.current) {
      const next = pendingRemoteCommand(project.key, machine.environmentId, receipt.sessionId, shell.id);
      if (next) await run(next);
    }
  };
  // It has the same ID as before, so the machine does it once at most.
  const retry = useRef(retryPending);
  retry.current = retryPending;
  useEffect(() => {
    if (recovered) void retry.current();
  }, [recovered]);
  const notice = pending && !sending
    ? { text: `Waiting for ${machine.name} to confirm what you sent.`, detail: error,
        action: { label: "Try again", run: () => void retryPending() } }
    : starting?.failed
      ? {
          text: `Couldn’t ${starting.draft ? "save the draft" : "send the message"} on ${machine.name}.`,
          detail: error,
          action: {
            label: "Try again",
            run: () => {
              const turn = { ...starting, failed: false };
              setStarting(turn);
              preparingRef.current = true;
              if (!sessionId) void startSession(turn);
              else
                void dispatchTurn(sessionId, turn)
                  .then((sent) => {
                    if (alive.current)
                      if (!sent) setStarting({ ...turn, failed: true });
                  })
                  .catch((reason) => {
                    if (alive.current) {
                      setError(plainReason(reason));
                      setStarting({ ...turn, failed: true });
                    }
                  })
                  .finally(() => {
                    preparingRef.current = false;
                  });
            },
          },
        }
      : error
          ? {
              text: error,
              action: { label: "Dismiss", run: () => setError("") },
            }
          : catalogProblem
            ? {
                text: `Couldn’t load models from ${machine.name}.`,
                detail: catalogProblem,
                action: {
                  label: "Try again",
                  run: () => setCatalogRefresh((value) => value + 1),
                },
              }
            : undefined;

  const selectWorktree = async (tree: Pick<Worktree, "path">) => {
    const parsed = parseRemotePath(tree.path);
    if (!parsed || parsed.environmentId !== machine.environmentId)
      throw new Error("Choose a worktree on this machine");
    if (sessionId)
      throw new Error(
        "This session’s worktree is fixed. Start a new session to use another.",
      );
    if (parsed.hostPath === executionCwd) return;
    rememberRemotePendingWorktree(shell.id, parsed.hostPath);
    setSelectedCwd(parsed.hostPath);
  };

  const buildPlan = (blockId: string, target?: PlanBuildTarget) => {
    const block = hostSession?.blocks.find(
      (entry) => entry.id === blockId && entry.role === "plan",
    );
    if (!block || !block.text.trim() || block.streaming || busy) return;
    if (
      target &&
      (target.harness !== configuration.harness ||
        target.model !== configuration.model ||
        !sameModelSettings(target.modelSettings, configuration.settings))
    ) {
      setError("Select that model in the composer before building this remote plan.");
      return;
    }
    submit(`Build the approved plan:\n\n${block.text}`, [], { intent: "build" }, false, blockId);
  };

  const stopTurn = () => {
    if (hostSession?.busy && snapshot?.runId)
      void run({
        type: "cancel",
        commandId: crypto.randomUUID(),
        sessionId: hostSession.id,
        runId: snapshot.runId,
      });
  };
  const approve = (
    requestId: number,
    decision: Parameters<SessionPaneProps["onApproval"]>[2],
  ) => {
    if (!hostSession || !snapshot?.runId) return;
    void run({
      type: "approve",
      commandId: crypto.randomUUID(),
      sessionId: hostSession.id,
      runId: snapshot.runId,
      requestId,
      decision,
    });
  };
  const answer = (
    requestId: number,
    reply: Parameters<SessionPaneProps["onQuestionReply"]>[2],
  ) => {
    if (!hostSession || !snapshot?.runId) return;
    void run({
      type: "answer",
      commandId: crypto.randomUUID(),
      sessionId: hostSession.id,
      runId: snapshot.runId,
      requestId,
      reply,
    });
  };
  const compact = () => {
    if (!hostSession || busy || pending || changes || !online) return false;
    void run(message(hostSession.id, "/compact"));
    return true;
  };
  const again =
    hostSession && !busy && !pending && !changes && online && descriptor?.capabilities.includes("sessions.retry")
      ? failedMessage(hostSession.blocks)
      : undefined;
  const sendAgain = () => {
    if (hostSession && again)
      void run({
        type: "send",
        commandId: crypto.randomUUID(),
        sessionId: hostSession.id,
        text: again.text,
        retryBlockId: again.id,
      });
  };
  const saveDraft = (text: string, attachments: Attachment[]) =>
    submit(text, attachments, undefined, true) !== false;
  useEffect(
    () => registerRemoteSessionActions(shell.id, {
      buildPlan,
      submit: (text, attachments, options) => submit(text, attachments, options),
      saveDraft,
      stop: stopTurn,
      compact,
      approve,
      answer,
      workIn: selectWorktree,
    }),
    [shell.id, buildPlan, saveDraft, stopTurn, compact, approve, answer, selectWorktree],
  );

  const hostFilePath = (path: string) => {
    const existing = parseRemotePath(path);
    if (existing) return path;
    const absolute = path.startsWith("/") || path.startsWith("\\\\") || /^[A-Za-z]:[\\/]/.test(path)
      ? path
      : `${executionCwd.replace(/[\\/]+$/, "")}/${path.replace(/^\.\//, "")}`;
    return remotePath(machine.environmentId, absolute);
  };

  const overrides: RemoteSessionOverrides = {
    session,
    aboveComposer: (
      <>
        <MachineLine
          machine={machine}
          tried={tried}
          onBack={() => setRefresh((value) => value + 1)}
        />
        {notice && !remoteMachineTrouble(machine.id) ? (
          <LineAboveBox
            alert={!!error}
            text={notice.text}
            detail={notice.detail}
            action={notice.action}
          />
        ) : null}
      </>
    ),
    remoteSession: true,
    remoteFeatures: {
      attachments: !!descriptor?.capabilities.includes("attachments.upload"),
      plan: !!descriptor?.capabilities.includes("sessions.plan"),
      orchestrate: orchestrates,
      draft: !!descriptor?.capabilities.includes("sessions.draft"),
      rules:
        !!sessionId && !!descriptor?.capabilities.includes("sessions.rules"),
      byItself: descriptor?.capabilities.includes("sessions.lookAgain") ? AND_LATER_THERE : descriptor?.capabilities.includes("sessions.byItself") ? BY_ITSELF_THERE : undefined,
      names: named,
      compare: !!descriptor?.capabilities.includes("sessions.compare"),
    },
    remoteSessionLoading: !!sessionId && !hostSession && !session.blocks.length,
    remoteSessionStarted: !!sessionId,
    onSendAgain: again ? sendAgain : undefined,
    allowedModelHarnesses: hostSession
      ? [hostSession.harness]
      : providers.length
        ? providers
        : ["codex", "claude"],
    onSubmit: (_, text, attachments, options) =>
      submit(text, attachments, options),
    onStop: stopTurn,
    onApproval: (_, requestId, decision) => approve(requestId, decision),
    onQuestionReply: (_, requestId, reply) => answer(requestId, reply),
    onCompactContext: compact,
    onModelChange: (_, harness, model) => {
      if (!isRemoteProvider(harness)) return;
      picked.current = true;
      savePickedThere(machine.environmentId, harness, model);
      updateConfiguration((current) => ({
        ...current,
        harness,
        model,
        settings: carryModelSettings(
          modelSource.resolve(harness, model).settings ?? [],
          current.settings,
        ),
      }));
    },
    onModelSettingsChange: (_, settings) =>
      updateConfiguration((current) => ({ ...current, settings })),
    onRuntimeModeChange: (_, mode) =>
      updateConfiguration((current) => ({ ...current, mode })),
    // Not through `run`: the answer to the request comes right behind it.
    onSessionToolsChange: (_, { toolAccess, byItself, dismissLook }) => {
      if (toolAccess) onQueue({ type: "rules", toolAccess });
      if (byItself || dismissLook) onQueue({ type: "byItself", ...byItself, ...(dismissLook ? { dismissLook } : {}) });
    },
    onOpenFile: (path) => onOpenFile(hostFilePath(path)),
    onOpenDiff: (path, chat) =>
      onOpenDiff(path ? hostFilePath(path) : undefined, chat),
    // This computer's features do not apply to a host session.
    onCwdChange: noop,
    onBranchChange: () => {
      notifyGitChanged();
    },
    onWorktreeChange: (_, tree) => selectWorktree(tree),
    onWorkspaceModeChange: (_, mode, base) => {
      setDraftWorkspaceMode(mode);
      if (base) setDraftWorktreeBase(base);
    },
    onWorktreeBaseChange: (_, base) => setDraftWorktreeBase(base),
    onManageWorktrees: undefined,
    onSaveDraft: (_, text, attachments) => saveDraft(text, attachments),
    onRemoveDraft: (_, draftBlockId) => {
      if (!hostSession || busy || pending || !online || removingDraft)
        return false;
      setRemovingDraft(draftBlockId);
      if (hostSession.blocks.every((block) => block.id === draftBlockId))
        void discardSession(hostSession.id);
      else
        void run({
          type: "removeDraft",
          commandId: crypto.randomUUID(),
          sessionId: hostSession.id,
          draftBlockId,
        }).then((receipt) => {
          if (!receipt && alive.current) setRemovingDraft(undefined);
        });
      return true;
    },
    onPlaceSessionInFolder: noop,
    onDeleteQueuedMessage: (_, messageId) => {
      setQueuing((list) => list.filter((entry) => entry.id !== messageId));
      if (hostSession?.queuedMessages?.some(({ id }) => id === messageId))
        onQueue({ type: "queueEdit", messageId });
    },
    onEditQueuedMessage: (_, messageId, text) => {
      const namesNow = (was: QueuedMessage) => (named ? editedNames(text, was, named) : []);
      const there = hostSession?.queuedMessages?.find(({ id }) => id === messageId);
      if (there) {
        const names = namesNow(there);
        return onQueue({ type: "queueEdit", messageId, text, ...(names.length ? { names } : {}) });
      }
      // It never reached the machine, so it is sent again as it now reads.
      const failed = queuing.find(({ id }) => id === messageId);
      if (failed && hostSession)
        queue(text, failed.attachments, undefined, hostSession.id, namesNow(failed), messageId);
    },
    onQueuedMessageEditingChange: (_, messageId, editing) => {
      const message = hostSession?.queuedMessages?.find(({ id }) => id === messageId);
      if (message)
        onQueue({ type: "queueEdit", messageId, text: message.text, ...(editing ? { hold: true } : {}) });
    },
    onSteerQueuedMessage: (_, messageId) =>
      onQueue({ type: "queueSteer", messageId }),
    onResumeQueue: () => {
      if (hostSession)
        for (const { id, text, attachments, error, names } of queuing)
          if (error) queue(text, attachments, undefined, hostSession.id, names, id);
      if (hostSession?.queuedMessages?.length)
        onQueue({ type: "queueResume" });
    },
    onUsageLimitResume: () => void submit(CONTINUE_PROMPT, []),
    onUsageLimitResumeAtReset: (_, atReset) => onQueue({ type: "byItself", atReset }),
    onUsageLimitDismiss: () => onQueue({ type: "byItself", dismissLimit: true }),
    onOpenPlan: (_, blockId) => onOpenPlan(shell.id, blockId),
    onBuildPlan: (_, blockId, target) => buildPlan(blockId, target),
    onSecondOpinion: undefined,
    onHandoff: undefined,
    onBtwSubmit: undefined,
    onBtwRetry: undefined,
    onBtwDelete: undefined,
    onBtwModelChange: undefined,
    onNewTerminal: noop,
    onArchiveSession: undefined,
    onDeleteSession: undefined,
  };

  return (
    <ModelSourceContext.Provider value={modelSource}>
      <OrchestrationActions.Provider value={orchestration}>
        {render(overrides)}
      </OrchestrationActions.Provider>
    </ModelSourceContext.Provider>
  );
}
