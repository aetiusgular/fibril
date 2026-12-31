// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  SessionPane,
  type SessionPaneProps,
} from "../../sessions/ui/SessionPane";
import type { Block, Session } from "../../sessions/model/session";
import type { AgentModel } from "../../sessions/model/models";
import { rememberRemoteProject } from "../model/remoteProjects";
import { preloadRemoteSession } from "./RemoteSession";
import { ShellContext, type ShellContextValue } from "../../chat-shell/ui/ShellContext";
import { rememberRemoteSession, remoteSessionFor, reportRemoteMachineStatus } from "../model/connections";
import { setKeptStore, type KeptChat } from "../model/keptChats";
import "../model/remoteCommands";
import type {
  HostCommand,
  HostDescriptor,
  HostModelCatalog,
  HostSession,
  RemoteMachine,
  SshSetup,
} from "../model/protocol";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const opened = vi.hoisted(() => vi.fn(async (_address: string) => undefined));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: opened }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("../../sessions/ui/AgentTranscript", () => ({
  CopyTurnButton: () => null,
  AgentTranscript: ({
    waitingMessages,
    blocks,
    busy,
    onSendDraft,
    onRemoveDraft,
    onOpenFile,
    onOpenDiff,
    onRetryLastTurn,
  }: {
    waitingMessages?: ReactNode;
    blocks: Block[];
    busy: boolean;
    onSendDraft?: (block: Block) => void;
    onRemoveDraft?: (block: Block) => void;
    onOpenFile?: (path: string) => void;
    onOpenDiff?: (path: string) => void;
    onRetryLastTurn?: () => void;
  }) =>
    createElement(
      "ol",
      { "aria-label": "Transcript", "data-busy": busy },
      createElement("button", { "aria-label": "Open transcript file", onClick: () => onOpenFile?.("src/app.ts") }),
      createElement("button", { "aria-label": "Open transcript diff", onClick: () => onOpenDiff?.("src/app.ts") }),
      onRetryLastTurn ? createElement("button", { "aria-label": "Send it again", onClick: onRetryLastTurn }) : null,
      blocks.map((block) =>
        createElement(
          "li",
          { key: block.id },
          block.text,
          block.draft && onSendDraft
            ? createElement(
                "button",
                {
                  "aria-label": "Send remote draft",
                  onClick: () => onSendDraft(block),
                },
                "Send draft",
              )
            : null,
          block.draft && onRemoveDraft
            ? createElement(
                "button",
                {
                  "aria-label": "Remove remote draft",
                  onClick: () => onRemoveDraft(block),
                },
                "Remove draft",
              )
            : null,
        ),
      ),
      waitingMessages,
    ),
}));

const machine: RemoteMachine = {
  id: "machine",
  name: "Home server",
  endpoint: "ssh://me@home",
  environmentId: "env",
  ssh: { target: "me@home", port: null, remotePort: 17374 },
};
const effort = (id: string, value: string) => ({
  id,
  label: "Reasoning",
  kind: "select" as const,
  value,
  options: ["low", "medium", "high"].map((option) => ({
    value: option,
    label: option[0].toUpperCase() + option.slice(1),
  })),
});
const gpt: AgentModel = {
  id: "codex:gpt-test",
  harness: "codex",
  name: "GPT Test",
  nativeId: "gpt-test",
  settings: [effort("reasoningEffort", "medium")],
};
const cursor: AgentModel = {
  id: "cursor:composer-test",
  harness: "cursor",
  name: "Composer Test",
  nativeId: "composer-test",
  settings: [],
};

let root: Root;
let container: HTMLDivElement;
let host: HostSession | undefined;
let catalog: HostModelCatalog | Error;
let slowCatalog: Promise<HostModelCatalog> | undefined;
let providers: HostDescriptor["providers"];
let commands: HostCommand[];
let projectKey: string;
let syncDelay: Promise<void> | undefined;
let dispatchDelay: Promise<void> | undefined;
let branchFailure: string | undefined;
let branchActionFailure: string | undefined;
let createFailure: string | undefined;
let away: string | Promise<unknown> | undefined;
let setup: SshSetup | undefined;
let currentBranch: string;
let createdBranch: string | undefined;
let createdWorktree: string | undefined;
let deletedSessions: string[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  localStorage.setItem("fibril.modelControls", "beside");
  commands = [];
  host = undefined;
  syncDelay = undefined;
  dispatchDelay = undefined;
  branchFailure = undefined;
  branchActionFailure = undefined;
  createFailure = undefined;
  away = undefined;
  setup = undefined;
  reportRemoteMachineStatus("machine", true);
  currentBranch = "main";
  createdBranch = undefined;
  createdWorktree = undefined;
  deletedSessions = [];
  catalog = { models: { codex: [gpt] }, errors: {} };
  slowCatalog = undefined;
  providers = ["codex"];
  projectKey = rememberRemoteProject("env", {
    id: "project",
    name: "repo",
    cwd: "/home/me/repo",
  }).key;
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (command, input) => {
    if (command === "remote_machines") return [machine];
    if (command === "remote_ssh_reconnect") return "job";
    if (command === "remote_ssh_poll") return setup;
    if (command !== "remote_request") return undefined;
    const { method, params } = input as {
      method: string;
      params: HostCommand & { sessionId?: string };
    };
    if (typeof away === "string") throw away;
    if (away && method !== "commands.dispatch") await away;
    const workspace = method === "workspace.run"
      ? params as unknown as { command: string; args: Record<string, unknown> }
      : undefined;
    const operation = workspace?.command ?? method;
    const commandParams = workspace?.args ?? params;
    if (method === "environment.describe")
      return {
        protocolVersion: 1,
        environmentId: "env",
        name: "home",
        providers,
        capabilities: ["attachments.upload", "sessions.plan", "sessions.draft"],
      };
    if (method === "models.list") {
      if (slowCatalog) return slowCatalog;
      if (catalog instanceof Error) throw catalog.message;
      return catalog;
    }
    if (operation === "git.branches" || operation === "git_branches") {
      if (branchFailure) throw new Error(branchFailure);
      if (workspace) return {
        current: currentBranch,
        detached: false,
        branches: ["main", "dev", ...(createdBranch ? [createdBranch] : [])]
          .map((name) => ({ name, current: name === currentBranch, remote: null })),
      };
      return {
        current: currentBranch,
        branches: ["main", "dev", ...(createdBranch ? [createdBranch] : [])],
      };
    }
    if (operation === "git.worktrees" || operation === "git_worktrees")
      return {
        defaultRoot: "/home/me/repo-worktrees",
        worktrees: [
          {
            path: "/home/me/repo",
            branch: "main",
            head: "abc",
            isMain: true,
            missing: false,
          },
          {
            path: "/home/me/repo-worktrees/dev",
            branch: "dev",
            head: "def",
            isMain: false,
            missing: false,
          },
          ...(createdWorktree
            ? [
                {
                  path: createdWorktree,
                  branch: createdBranch,
                  head: "abc",
                  isMain: false,
                  missing: false,
                },
              ]
            : []),
        ],
      };
    if (method === "git.worktreeCreate") {
      createdBranch = params.branch;
      createdWorktree = `/home/me/repo-worktrees/wt-${params.branch.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
      return {
        path: createdWorktree,
        branch: createdBranch,
        head: "abc",
        isMain: false,
        missing: false,
      };
    }
    if (operation === "git.switch" || operation === "git.createBranch" ||
        operation === "git_checkout" || operation === "git_create_branch") {
      if (branchActionFailure) throw new Error(branchActionFailure);
      currentBranch = String(operation.startsWith("git_") ? commandParams.name : params.branch);
      if (operation === "git.createBranch" || operation === "git_create_branch") createdBranch = currentBranch;
      if (workspace) return currentBranch;
      return {
        current: params.branch,
        branches: ["main", "dev", ...(createdBranch ? [createdBranch] : [])],
      };
    }
    if (method === "sessions.sync") {
      if (syncDelay) await syncDelay;
      return { kind: "snapshot", value: host };
    }
    if (method === "attachments.upload")
      return { offset: (params as { size: number }).size };
    if (method === "commands.dispatch") {
      if (dispatchDelay) await dispatchDelay;
      if (createFailure && params.type === "create") throw createFailure;
      return dispatch(params);
    }
    if (method === "sessions.delete") {
      deletedSessions.push(params.sessionId!);
      host = undefined;
      return { deleted: true };
    }
    throw new Error(`Unexpected method ${method}`);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A minimal host engine: persists commands the way the real one does. */
function dispatch(command: HostCommand) {
  commands.push(command);
  if (command.type === "create") {
    host = {
      projectId: command.projectId,
      revision: 1,
      status: "idle",
      updatedAt: 0,
      session: {
        id: "host-session",
        cwd: command.worktreeCwd ?? "/home/me/repo",
        harness: command.harness,
        model: command.model,
        modelSettings: command.modelSettings ?? {},
        runtimeMode: command.runtimeMode,
        title: "New remote session",
        blocks: [],
      },
    };
  } else if (host && command.type === "configure") {
    host = {
      ...host,
      revision: host.revision + 1,
      session: {
        ...host.session,
        model: command.model,
        modelSettings: command.modelSettings,
        runtimeMode: command.runtimeMode,
      },
    };
  } else if (host && command.type === "send") {
    host = {
      ...host,
      revision: host.revision + 1,
      status: "idle",
      session: {
        ...host.session,
        blocks: [
          ...host.session.blocks.filter(
            (block) => block.id !== command.draftBlockId,
          ),
          { id: command.commandId, role: "user", text: command.text },
          { id: `${command.commandId}-reply`, role: "assistant", text: "Done" },
        ],
      },
    };
  } else if (host && command.type === "draft") {
    host = {
      ...host,
      revision: host.revision + 1,
      session: {
        ...host.session,
        blocks: [
          ...host.session.blocks,
          {
            id: command.commandId,
            role: "user",
            text: command.text,
            draft: true,
          },
        ],
      },
    };
  } else if (host && command.type === "removeDraft") {
    host = {
      ...host,
      revision: host.revision + 1,
      session: {
        ...host.session,
        blocks: host.session.blocks.filter(
          (block) => block.id !== command.draftBlockId,
        ),
      },
    };
  }
  return {
    commandId: command.commandId,
    sessionId: "host-session",
    revision: host?.revision ?? 1,
  };
}

const shell = (): Session => ({
  id: "shell",
  cwd: projectKey,
  harness: "claude",
  model: "claude:sonnet-5",
  modelSettings: { reasoningEffort: "high" },
  runtimeMode: "supervised",
  title: "New session",
  blocks: [],
});

async function render(
  session = shell(),
  extra: Partial<SessionPaneProps> = {},
) {
  const props = {
    session,
    visible: true,
    focused: true,
    inSplit: false,
    composerFocused: false,
    recents: [],
    onFocus: vi.fn(),
    onClose: vi.fn(),
    ...extra,
  } as unknown as SessionPaneProps;
  await act(async () => root.render(createElement(SessionPane, props)));
  await settle();
}
async function settle() {
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
}
const byLabel = (prefix: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label^="${prefix}"]`);
async function type(text: string) {
  const textarea = container.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function send(text: string) {
  await type(text);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
  await settle();
}
async function chooseEffort(label: string) {
  await act(async () => byLabel("Reasoning:")!.click());
  const option = [
    ...document.body.querySelectorAll<HTMLButtonElement>(
      '[role="menuitemradio"]',
    ),
  ].find((item) => item.textContent?.includes(label))!;
  await act(async () => option.click());
  await settle();
}

it("uses the normal composer with the host branch in its top row", async () => {
  await render();
  expect(container.querySelector("textarea")).not.toBeNull();
  // The machine is named in the sidebar, not the composer.
  expect(container.textContent).not.toContain("Home server");
  expect(byLabel("Branch main")).not.toBeNull();
  expect(
    [...container.querySelectorAll("button")].some(
      (button) => button.textContent === "Changes",
    ),
  ).toBe(false);
  // The host's model, keeping the tab's effort where the model supports it.
  expect(byLabel("Reasoning:")?.getAttribute("aria-label")).toBe(
    "Reasoning: High",
  );
  expect(container.textContent).toContain("GPT Test");
  // Nothing from the old standalone remote view or local-only tools.
  expect(container.textContent).not.toContain("New remote session");
  expect(container.textContent).not.toContain("Apply settings");
  expect(byLabel("Add files or choose a mode")?.closest(".hidden")).toBeNull();
  await act(async () => byLabel("Add files or choose a mode")!.click());
  expect(document.body.textContent).toContain("Upload file");
  expect(document.body.textContent).toContain("Plan mode");
  await openMore();
  expect(document.body.textContent).toContain("Draft");
  expect(document.body.textContent).not.toContain("Operator");
  expect(byLabel("Project ")).toBeNull();
});

it("opens transcript files and diffs through the shared remote tabs", async () => {
  const onOpenFile = vi.fn();
  const onOpenDiff = vi.fn();
  await render(shell(), { onOpenFile, onOpenDiff });
  await send("Inspect files");
  await act(async () => byLabel("Open transcript file")!.click());
  await act(async () => byLabel("Open transcript diff")!.click());
  expect(onOpenFile).toHaveBeenCalledWith("remote://env/home/me/repo/src/app.ts");
  expect(onOpenDiff).toHaveBeenCalledWith("remote://env/home/me/repo/src/app.ts", undefined);
});

it("opens a host conversation in an already mounted empty tab", async () => {
  await render();
  dispatch({
    type: "create",
    commandId: "existing-session",
    projectId: "project",
    harness: "codex",
    model: gpt.id,
    runtimeMode: "supervised",
  });
  host = {
    ...host!,
    session: {
      ...host!.session,
      title: "Codex · Existing conversation",
      blocks: [{ id: "old-message", role: "user", text: "Earlier message" }],
    },
  };
  commands = [];
  await act(async () => rememberRemoteSession("shell", "host-session"));
  await settle();
  expect(container.textContent).toContain("Earlier message");
  await send("Continue here");
  expect(commands.some((command) => command.type === "create")).toBe(false);
  expect(commands.some((command) => command.type === "send")).toBe(true);
});

it("keeps an unopened remote conversation docked while its transcript loads", async () => {
  dispatch({
    type: "create",
    commandId: "existing-session",
    projectId: "project",
    harness: "codex",
    model: gpt.id,
    runtimeMode: "supervised",
  });
  host = {
    ...host!,
    session: {
      ...host!.session,
      id: "unopened-session",
      blocks: [{ id: "old-message", role: "user", text: "Earlier message" }],
    },
  };
  rememberRemoteSession("shell", "unopened-session");
  let releaseSync = () => {};
  syncDelay = new Promise<void>((resolve) => {
    releaseSync = resolve;
  });

  await render();
  const composer = container.querySelector("[data-session-composer]");
  expect(composer?.classList.contains("max-w-4xl")).toBe(true);
  expect(container.textContent).not.toContain("Loading conversation…");
  expect(container.textContent).not.toContain("What should we work on?");

  await act(async () => {
    releaseSync();
    syncDelay = undefined;
  });
  await settle();
  expect(container.textContent).toContain("Earlier message");
  expect(container.querySelector("[data-session-composer]")).toBe(composer);
});

it("shows a preloaded conversation's transcript on its first render", async () => {
  dispatch({
    type: "create",
    commandId: "existing-session",
    projectId: "project",
    harness: "codex",
    model: gpt.id,
    runtimeMode: "supervised",
  });
  host = {
    ...host!,
    session: {
      ...host!.session,
      id: "preloaded-session",
      blocks: [{ id: "old-message", role: "user", text: "Earlier message" }],
    },
  };
  await preloadRemoteSession(machine.id, "preloaded-session");
  rememberRemoteSession("shell", "preloaded-session");
  // Hold every later sync: what shows must come from the preload alone.
  syncDelay = new Promise<void>(() => {});

  await act(async () =>
    root.render(
      createElement(SessionPane, {
        session: shell(),
        visible: true,
        focused: true,
        inSplit: false,
        composerFocused: false,
        recents: [],
        onFocus: vi.fn(),
        onClose: vi.fn(),
      } as unknown as SessionPaneProps),
    ),
  );
  expect(container.textContent).toContain("Earlier message");
  expect(container.textContent).not.toContain("What should we work on?");
});

it("shows an unavailable branch when Git lookup fails", async () => {
  branchFailure = "fatal: not a git repository";
  await render();
  const picker = byLabel("No git repository");
  expect(picker).not.toBeNull();
  expect((picker as HTMLButtonElement).disabled).toBe(true);
});

it("creates the host session with the chosen settings on the first message", async () => {
  await render();
  await chooseEffort("Medium");
  expect(commands).toHaveLength(0);
  await send("Fix the tests");
  expect(commands.map((command) => command.type)).toEqual(["create", "send"]);
  expect(commands[0]).toMatchObject({
    projectId: "project",
    harness: "codex",
    model: "codex:gpt-test",
    modelSettings: { reasoningEffort: "medium" },
  });
  expect(commands[1]).toMatchObject({
    sessionId: "host-session",
    text: "Fix the tests",
  });
  expect(remoteSessionFor("shell")).toBe("host-session");
  expect(container.textContent).toContain("Fix the tests");
});

it("keeps a new session on its selected remote provider", async () => {
  providers = ["codex", "cursor"];
  catalog = {
    models: { codex: [gpt], cursor: [cursor] },
    errors: {},
  };
  await render({
    ...shell(),
    harness: "cursor",
    model: cursor.id,
    modelSettings: {},
  });
  await send("Use Cursor remotely");
  expect(commands[0]).toMatchObject({
    type: "create",
    harness: "cursor",
    model: cursor.id,
  });
});

it("drops settings from the tab that the host's model does not offer", async () => {
  await render({
    ...shell(),
    harness: "codex",
    model: "codex:gpt-test",
    modelSettings: { reasoningEffort: "high", serviceTier: "fast" },
  });
  await send("Fix the tests");
  expect(commands[0]).toMatchObject({ type: "create", model: "codex:gpt-test" });
  expect(commands[0]).toHaveProperty("modelSettings", {
    reasoningEffort: "high",
  });
});

it("sends a remote plan turn from the plus menu", async () => {
  await render();
  await act(async () => byLabel("Add files or choose a mode")!.click());
  const plan = [
    ...document.body.querySelectorAll<HTMLButtonElement>("button"),
  ].find((button) => button.textContent?.includes("Plan mode"))!;
  await act(async () => plan.click());
  await send("Plan the migration");
  expect(commands.at(-1)).toMatchObject({
    type: "send",
    text: "Plan the migration",
    intent: "plan",
  });
});

const openMore = () =>
  act(async () =>
    document.body.querySelector<HTMLElement>('[data-plus-group="more"]')!.click(),
  );

async function saveDraft(text: string) {
  await act(async () => byLabel("Add files or choose a mode")!.click());
  await openMore();
  const draft = [
    ...document.body.querySelectorAll<HTMLButtonElement>("button"),
  ].find((button) =>
    button.title.includes("Save this message without starting"),
  )!;
  await act(async () => draft.click());
  await type(text);
  await act(async () => byLabel("Save draft")!.click());
  await settle();
}
const transcriptItems = (text: string) =>
  [...container.querySelectorAll("ol[aria-label='Transcript'] li")].filter(
    (item) => item.textContent?.includes(text),
  );

it("saves and sends a remote draft", async () => {
  await render();
  await saveDraft("Review this later");
  expect(commands.map((command) => command.type)).toEqual(["create", "draft"]);
  expect(commands.at(-1)).toMatchObject({
    type: "draft",
    text: "Review this later",
  });
  expect(byLabel("Send remote draft")).not.toBeNull();
  await act(async () => byLabel("Send remote draft")!.click());
  await settle();
  expect(commands.at(-1)).toMatchObject({
    type: "send",
    text: "Review this later",
    draftBlockId: commands[1].commandId,
  });
});

it("keeps a new draft on screen while the host confirms it", async () => {
  await render();
  let releaseSync = () => {};
  syncDelay = new Promise<void>((resolve) => {
    releaseSync = resolve;
  });
  await saveDraft("Review this later");
  expect(commands.map((command) => command.type)).toEqual(["create", "draft"]);
  expect(transcriptItems("Review this later")).toHaveLength(1);
  expect(container.textContent).not.toContain("What should we work on");
  expect(container.querySelector('[aria-label="Transcript"]')?.getAttribute("data-busy")).toBe("false");
  expect(byLabel("Send remote draft")).not.toBeNull();
  expect(byLabel("Remove remote draft")).not.toBeNull();
  await act(async () => {
    releaseSync();
    syncDelay = undefined;
  });
  await settle();
  expect(transcriptItems("Review this later")).toHaveLength(1);
});

it("replaces a sent draft with its message at once", async () => {
  await render();
  await saveDraft("Review this later");
  syncDelay = new Promise<void>(() => {});
  await act(async () => byLabel("Send remote draft")!.click());
  expect(commands.at(-1)).toMatchObject({ type: "send" });
  expect(transcriptItems("Review this later")).toHaveLength(1);
  expect(byLabel("Send remote draft")).toBeNull();
});

it("removes a draft-only conversation with its draft, as a local one", async () => {
  await render();
  await saveDraft("Review this later");
  const sessionId = remoteSessionFor("shell");
  expect(sessionId).toBe("host-session");
  await act(async () => byLabel("Remove remote draft")!.click());
  expect(transcriptItems("Review this later")).toHaveLength(0);
  await settle();
  expect(deletedSessions).toEqual([sessionId]);
  expect(commands.some((command) => command.type === "removeDraft")).toBe(
    false,
  );
  expect(remoteSessionFor("shell")).toBeUndefined();
  expect(container.textContent).toContain("What should we work on");
});

it("keeps a sent message visible until the host sync confirms it", async () => {
  await render();
  await send("First");
  let releaseSync = () => {};
  syncDelay = new Promise<void>((resolve) => {
    releaseSync = resolve;
  });
  await type("Second");
  await act(async () => byLabel("Send")!.click());
  expect(commands.at(-1)).toMatchObject({ type: "send", text: "Second" });
  const secondMessages = () =>
    [...container.querySelectorAll("ol[aria-label='Transcript'] li")].filter(
      (item) => item.textContent === "Second",
    );
  expect(secondMessages()).toHaveLength(1);
  expect(
    container
      .querySelector("ol[aria-label='Transcript']")
      ?.getAttribute("data-busy"),
  ).toBe("true");
  await act(async () => {
    releaseSync();
    syncDelay = undefined;
  });
  await settle();
  expect(secondMessages()).toHaveLength(1);
});

it("does not flash a status banner while an ordinary message is in flight", async () => {
  await render();
  await send("First");
  let releaseDispatch = () => {};
  dispatchDelay = new Promise<void>((resolve) => {
    releaseDispatch = resolve;
  });

  await type("Second");
  await act(async () => byLabel("Send")!.click());
  expect(container.textContent).toContain("Second");
  expect(container.textContent).not.toContain("Waiting for the host to confirm");

  await act(async () => {
    releaseDispatch();
    dispatchDelay = undefined;
  });
  await settle();
  expect(commands.at(-1)).toMatchObject({ type: "send", text: "Second" });
});

it("keeps the first turn active while its accepted message awaits host sync", async () => {
  await render();
  let releaseSync = () => {};
  syncDelay = new Promise<void>((resolve) => {
    releaseSync = resolve;
  });
  await send("First remote turn");
  expect(commands.map((command) => command.type)).toEqual(["create", "send"]);
  const transcript = () =>
    container.querySelector("ol[aria-label='Transcript']");
  expect(transcript()?.textContent).toContain("First remote turn");
  expect(transcript()?.getAttribute("data-busy")).toBe("true");
  await act(async () => {
    releaseSync();
    syncDelay = undefined;
  });
  await settle();
  expect(transcript()?.querySelectorAll("li")).toHaveLength(2);
  expect(transcript()?.getAttribute("data-busy")).toBe("false");
});

it("starts a remote session in the worktree chosen before its first message", async () => {
  await render();
  await act(async () => byLabel("Workspace Current checkout")!.click());
  const existing = [
    ...document.body.querySelectorAll<HTMLButtonElement>("button"),
  ].find((button) => button.textContent?.trim() === "Existing worktree…");
  await act(async () => existing!.click());
  await settle();
  const worktree = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ].find((button) => button.title === "remote://env/home/me/repo-worktrees/dev");
  expect(worktree).toBeDefined();
  await act(async () => worktree!.click());
  await send("Work in dev");
  expect(commands[0]).toMatchObject({
    type: "create",
    worktreeCwd: "/home/me/repo-worktrees/dev",
  });
  expect(host?.session.cwd).toBe("/home/me/repo-worktrees/dev");
  expect(container.querySelector('[aria-label="Workspace Worktree"]')?.tagName)
    .toBe("DIV");
  expect(byLabel("Workspace Worktree")).toBeNull();
});

it("starts in the folder a chat was moved to, not in the one it was opened in", async () => {
  await render();
  const other = rememberRemoteProject("env", { id: "alone", name: "c1", cwd: "/home/me/.fibril-host/chats/c1", chat: true }).key;
  await render({ ...shell(), cwd: other });
  await send("Just a question");
  expect(commands[0]).toMatchObject({ type: "create", projectId: "alone" });
  expect(commands[0]).not.toHaveProperty("worktreeCwd");
});

it("keeps a first message the machine refused in view, with the machine's reason", async () => {
  createFailure = "Host rejected request: This folder is gone.";
  await render();
  await send("Build the kit");
  const note = container.querySelector("[role=alert]")!;
  expect(note.textContent).toContain("Couldn’t send the message on Home server.");
  expect(note.textContent).toContain("This folder is gone.");
  expect(note.textContent).not.toContain("Host rejected");
  expect(container.querySelector('[aria-label="Transcript"]')?.textContent).toContain("Build the kit");
  expect(container.querySelector('[aria-label="Transcript"]')?.getAttribute("data-busy")).toBe("false");

  createFailure = undefined;
  await act(async () => [...note.querySelectorAll("button")].find((button) => button.textContent === "Try again")!.click());
  await settle();
  expect(commands.map((command) => command.type)).toEqual(["create", "send"]);
  expect(container.querySelector("[role=alert]")).toBeNull();
  expect(container.querySelector('[aria-label="Transcript"]')!.textContent!.match(/Build the kit/g)).toHaveLength(1);
});

const line = () => container.querySelector<HTMLElement>("[data-machine-line]");
async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(check()).toBe(true);
}
const pressIn = async (within: HTMLElement, name: string) => {
  await act(async () => [...within.querySelectorAll("button")].find((button) => button.textContent === name)!.click());
  await settle();
};

it("says above the box that the machine is away, keeps the message and reconnects in place", async () => {
  await render();
  await send("Build the kit");
  expect(line()).toBeNull();

  away = "SSH connection failed: ssh: connect to host home port 22: Connection refused. Open Settings, Machines and press Reconnect.";
  await act(async () => reportRemoteMachineStatus("machine", false, away));
  // One lost answer is no news yet.
  expect(line()).toBeNull();
  await until(() => !!line());
  expect(line()!.closest("[data-composer]")).not.toBeNull();
  expect(line()!.textContent).toContain("Home server can’t be reached right now. This chat catches up when it is back.");
  expect(line()!.textContent).toContain("ssh: connect to host home port 22: Connection refused");

  commands = [];
  await send("And test it");
  expect(commands).toEqual([]);
  expect(container.querySelector("textarea")!.value).toBe("And test it");
  expect(line()!.textContent).toContain("Your message is still in the box.");

  setup = { id: "job", message: "Starting the program on the machine…", done: false };
  await pressIn(line()!, "Reconnect");
  expect(vi.mocked(invoke)).toHaveBeenCalledWith("remote_ssh_reconnect", { machineId: "machine" });
  expect(line()!.textContent).toContain("Starting the program on the machine…");

  away = undefined;
  setup = { id: "job", message: "Connected", done: true, machine };
  await until(() => !line());
  await act(async () => byLabel("Send")!.click());
  await until(() => commands.length > 0);
  expect(commands.map(({ type }) => type)).toEqual(["send"]);
});

it("shows a chat as it was last while its machine is away", async () => {
  const kept = new Map<string, KeptChat>();
  setKeptStore({
    get: async (key) => kept.get(key),
    put: async (entry) => void kept.set(entry.key, entry),
    remove: async (keys) => keys.forEach((key) => kept.delete(key)),
    keys: async () => [...kept.keys()],
  });
  // A machine of its own, so nothing in memory helps.
  const other = { ...machine, id: "other", environmentId: "far", name: "Far away" };
  const cwd = rememberRemoteProject("far", { id: "project", name: "repo", cwd: "/home/me/repo" }).key;
  kept.set("far/kept-session", { key: "far/kept-session", at: 1, text: JSON.stringify({
    projectId: "project", revision: 7, status: "idle", updatedAt: 0,
    session: {
      id: "kept-session", cwd: "/home/me/repo", harness: "codex", model: "codex:gpt-test", modelSettings: {}, runtimeMode: "full-access", title: "Kept",
      blocks: [{ id: "one", role: "user", text: "What did we decide?" }, { id: "two", role: "assistant", text: "The small one." }],
    },
  }) });
  const before = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, input) => command === "remote_machines" ? [other] : before(command, input));
  away = "SSH connection failed: ssh: connect to host far port 22: Operation timed out. Open Settings, Machines and press Reconnect.";
  rememberRemoteSession("shell", "kept-session");
  await render({ ...shell(), cwd });
  await until(() => !!container.querySelector('[aria-label="Transcript"]')?.textContent?.includes("The small one."));
  expect(container.textContent).not.toContain("Loading");
  await until(() => !!line());
  expect(line()!.textContent).toContain("Far away can’t be reached right now.");
  setKeptStore(undefined);
});

it("shows the page SSH waits for and opens it only when asked to", async () => {
  await render();
  await send("Build the kit");
  away = "SSH waits until you open a page. Open Settings, Machines and press Reconnect.";
  await act(async () => reportRemoteMachineStatus("machine", false, away));
  await until(() => !!line());
  expect(line()!.textContent).toContain("SSH on Home server lets this computer in once you have opened a page.");

  setup = {
    id: "job", message: "Checking the remote machine…", done: false,
    page: "Tailscale SSH requires an additional check.\nTo authenticate, visit: https://login.tailscale.com/a/1234567",
  };
  await pressIn(line()!, "Reconnect");
  expect(line()!.textContent).toContain("https://login.tailscale.com/a/1234567");
  expect(opened).not.toHaveBeenCalled();
  await pressIn(line()!, "Open the page");
  expect(opened).toHaveBeenCalledWith("https://login.tailscale.com/a/1234567");
});

it("sends a message typed while the machine is still being connected", async () => {
  await render();
  await send("Build the kit");
  const block = host!;
  let answer!: () => void;
  away = new Promise<void>((resolve) => { answer = resolve; });
  await act(async () => root.unmount());
  root = createRoot(container);
  host = { ...block, busy: false };
  commands = [];
  await render();
  await send("And test it");
  expect(commands.map(({ type }) => type)).toEqual(["send"]);
  expect(container.querySelector('[aria-label="Transcript"]')!.textContent).toContain("And test it");
  away = undefined;
  await act(async () => answer());
});

it("creates a host worktree through the composer and selects it", async () => {
  await render();
  await act(async () => byLabel("Workspace Current checkout")!.click());
  expect(
    document.body.querySelector('[aria-label="Workspace"]'),
  ).not.toBeNull();
  expect(document.body.textContent).toContain("Existing worktree…");
  expect(document.body.textContent).not.toContain("Worktree settings");
  expect(
    document.body.querySelector('[aria-label="Existing worktrees"]'),
  ).toBeNull();
  expect(
    document.body.querySelector('input[placeholder="Search working copies…"]'),
  ).toBeNull();
  const create = [
    ...document.body.querySelectorAll<HTMLButtonElement>("button"),
  ].find((button) => button.textContent?.trim() === "New worktree");
  await act(async () => create!.click());
  expect(byLabel("Workspace New worktree")).not.toBeNull();
  expect(byLabel("Create worktree from main")).not.toBeNull();
  expect(byLabel("Branch main")).toBeNull();
  await act(async () => byLabel("Create worktree from main")!.click());
  const devBase = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'),
  ].find((button) => button.textContent?.trim() === "dev");
  await act(async () => devBase!.click());
  expect(byLabel("Create worktree from dev")).not.toBeNull();
  expect(invoke).not.toHaveBeenCalledWith(
    "remote_request",
    expect.objectContaining({ method: "git.worktreeCreate" }),
  );
  await send("Work in new tree");
  expect(invoke).toHaveBeenCalledWith(
    "remote_request",
    expect.objectContaining({
      method: "git.worktreeCreate",
      params: expect.objectContaining({
        projectId: "project",
        cwd: "/home/me/repo",
        branch: expect.stringMatching(/^fibril\/[a-z0-9]+$/),
        base: "dev",
        existing: false,
      }),
    }),
  );
  expect(commands[0]).toMatchObject({
    type: "create",
    worktreeCwd: createdWorktree,
    autoWorktreeBranch: createdBranch,
  });
});

it("searches and creates a host branch from the composer picker", async () => {
  await render();
  await act(async () => byLabel("Branch main")!.click());
  const search = document.body.querySelector<HTMLInputElement>(
    'input[aria-label="Search or create a branch"]',
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(search, "feature/test");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const create = [
    ...document.body.querySelectorAll<HTMLButtonElement>("button"),
  ].find((button) =>
    button.textContent?.includes("Create and checkout feature/test"),
  );
  await act(async () => create!.click());
  await settle();
  expect(invoke).toHaveBeenCalledWith(
    "remote_request",
    expect.objectContaining({
      method: "workspace.run",
      params: expect.objectContaining({
        command: "git_create_branch",
        args: expect.objectContaining({
          name: "feature/test",
          cwd: "/home/me/repo",
        }),
      }),
    }),
  );
  expect(byLabel("Branch feature/test")).not.toBeNull();
});

it("keeps a failed host branch action in the picker", async () => {
  branchActionFailure =
    "Commit or stash changes on the host before switching branches";
  await render();
  await act(async () => byLabel("Branch main")!.click());
  const dev = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'),
  ].find((button) => button.textContent?.includes("dev"));
  await act(async () => dev!.click());
  await settle();
  expect(
    document.body.querySelector('[aria-label="Branch picker"]'),
  ).not.toBeNull();
  expect(document.body.textContent).toContain(branchActionFailure);
});

it("locks a started remote session to its worktree like a local session", async () => {
  host = {
    projectId: "project",
    revision: 1,
    status: "idle",
    updatedAt: 0,
    session: {
      id: "host-session",
      cwd: "/home/me/repo",
      harness: "codex",
      model: "codex:gpt-test",
      modelSettings: {},
      runtimeMode: "supervised",
      title: "Existing conversation",
      blocks: [{ id: "first", role: "user", text: "Earlier work" }],
    },
  };
  rememberRemoteSession("shell", "host-session");
  await render();
  expect(container.querySelector('[aria-label="Workspace Current checkout"]')?.tagName)
    .toBe("DIV");
  expect(byLabel("Workspace Current checkout")).toBeNull();
  expect(byLabel("Branch main")).not.toBeNull();
  expect(commands).toHaveLength(0);
});

it("applies effort changes directly and uses them on the next turn", async () => {
  await render();
  await send("First");
  await chooseEffort("Low");
  expect(commands.at(-1)).toMatchObject({
    type: "configure",
    model: "codex:gpt-test",
    modelSettings: { reasoningEffort: "low" },
  });
  expect(host?.session.modelSettings).toEqual({ reasoningEffort: "low" });
  await settle();
  expect(
    commands.filter((command) => command.type === "configure"),
  ).toHaveLength(1);
  await send("Second");
  expect(commands.at(-1)).toMatchObject({ type: "send", text: "Second" });

  // Reopening the tab shows the saved setting.
  await act(async () => root.unmount());
  root = createRoot(container);
  await render();
  expect(byLabel("Reasoning:")?.getAttribute("aria-label")).toBe(
    "Reasoning: Low",
  );
});

it("keeps a saved model's effort editable when the host catalog fails", async () => {
  await render();
  await send("First");
  catalog = new Error("Codex CLI is not authenticated");
  await act(async () => root.unmount());
  root = createRoot(container);
  await render();
  expect(container.textContent).toContain("Couldn’t load models");
  expect(byLabel("Reasoning:")?.getAttribute("aria-label")).toBe(
    "Reasoning: High",
  );
  await chooseEffort("Low");
  expect(commands.at(-1)).toMatchObject({
    type: "configure",
    model: "codex:gpt-test",
    modelSettings: { reasoningEffort: "low" },
  });
});

it("asks to connect the machine when it is not set up on this computer", async () => {
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === "remote_machines" ? [] : undefined,
  );
  await render();
  expect(container.textContent).toContain(
    "The machine for this project isn’t connected on this computer.",
  );
  expect(container.querySelector("textarea")).toBeNull();
});

it("holds a settings change during a running turn and applies it afterwards", async () => {
  await render();
  await send("First");
  host = {
    ...host!,
    revision: host!.revision + 1,
    status: "running",
    runId: "run",
    session: { ...host!.session, busy: true },
  };
  await vi.waitFor(() => expect(byLabel("Stop")).not.toBeNull(), {
    timeout: 4_000,
  });
  await chooseEffort("Low");
  expect(commands.some((command) => command.type === "configure")).toBe(false);

  await act(async () => byLabel("Stop")!.click());
  expect(commands.at(-1)).toMatchObject({ type: "cancel", runId: "run" });

  host = {
    ...host!,
    revision: host!.revision + 1,
    status: "idle",
    runId: undefined,
    session: { ...host!.session, busy: false },
  };
  await vi.waitFor(
    () =>
      expect(commands.at(-1)).toMatchObject({
        type: "configure",
        modelSettings: { reasoningEffort: "low" },
      }),
    { timeout: 4_000 },
  );
});

it.each([false, true])("retries a lost create response without duplicating the first turn (remount: %s)", async (remount) => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  let accepted: ReturnType<typeof dispatch> | undefined;
  const attempts: HostCommand[] = [];
  vi.mocked(invoke).mockImplementation(async (command, input) => {
    const request = input as { method?: string; params?: HostCommand } | undefined;
    if (request?.method === "commands.dispatch" && request.params?.type === "create") {
      attempts.push(request.params);
      if (accepted) return accepted;
      accepted = dispatch(request.params);
      throw new Error("Response lost after host accepted the request");
    }
    return original(command, input);
  });
  await render();
  await send("Keep this first message");
  expect(commands.map((command) => command.type)).toEqual(["create"]);
  if (remount) {
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
  }
  const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Try again")!;
  expect(retry).toBeTruthy();
  await act(async () => retry.click());
  await settle();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(commands.map((command) => command.type)).toEqual(["create", "send"]);
  expect(commands[1]).toMatchObject({ text: "Keep this first message", sessionId: "host-session" });
  expect(transcriptItems("Keep this first message")).toHaveLength(1);
});

it("ignores a late create response after its tab has switched conversations", async () => {
  await render();
  let release!: () => void;
  dispatchDelay = new Promise<void>((resolve) => { release = resolve; });
  await send("Pending first message");
  await act(async () => rememberRemoteSession("shell", "different-session"));
  await act(async () => { release(); dispatchDelay = undefined; });
  await settle();
  expect(remoteSessionFor("shell")).toBe("different-session");
  expect(commands.map((command) => command.type)).toEqual(["create"]);
  expect(container.textContent).not.toContain("Pending first message");
});

/** A chat on the machine, in the middle of a turn. */
async function working() {
  await render();
  await send("First");
  host = { ...host!, revision: host!.revision + 1, status: "running", runId: "run", session: { ...host!.session, busy: true } };
  await vi.waitFor(() => expect(byLabel("Stop")).not.toBeNull(), { timeout: 4_000 });
}
const queued = () => container.querySelector<HTMLElement>("[data-waiting-messages]");
const press = async (name: string) => {
  const button = [...queued()!.querySelectorAll("button")].find((one) => one.textContent === name || one.getAttribute("aria-label") === name)!;
  await act(async () => button.click());
  await settle();
};

it("lets a message sent during a turn wait on the machine, or hands it to the agent right away", async () => {
  localStorage.setItem("fibril.followUpBehavior", "queue");
  await working();
  await send("Second");
  expect(commands.at(-1)).toMatchObject({ type: "queue", text: "Second", sessionId: "host-session" });
  expect(commands.at(-1)).not.toHaveProperty("steer");
  // On screen at once, before the machine's own copy arrives.
  expect(queued()?.textContent).toContain("Second");
  localStorage.setItem("fibril.followUpBehavior", "steer");
  await send("Third");
  expect(commands.at(-1)).toMatchObject({ type: "queue", text: "Third", steer: true });
});

it("keeps a waiting message the machine refused, with its reason, and sends the same one again", async () => {
  await working();
  const before = vi.mocked(invoke).getMockImplementation()!;
  const tries: HostCommand[] = [];
  vi.mocked(invoke).mockImplementation(async (command, input) => {
    const request = input as { method?: string; params?: HostCommand } | undefined;
    if (request?.method === "commands.dispatch" && request.params?.type === "queue") {
      tries.push(request.params);
      if (tries.length === 1) throw "Host rejected request: The disk is full.";
    }
    return before(command, input);
  });
  await send("Second");
  expect(queued()?.textContent).toContain("A message couldn't be sent");
  expect(queued()?.querySelector("[role=alert]")?.textContent).toBe("The disk is full.");
  await press("Retry");
  expect(tries).toHaveLength(2);
  expect(tries[1]).toEqual(tries[0]);
  expect(queued()?.querySelector("[role=alert]") ?? null).toBeNull();
});

it("changes, hands over and removes a message that waits on the machine", async () => {
  await working();
  host = { ...host!, revision: host!.revision + 1, session: { ...host!.session, queuedMessages: [{ id: "q1", text: "Later", attachments: [] }] } };
  await vi.waitFor(() => expect(queued()?.textContent).toContain("Later"), { timeout: 4_000 });
  await press("Edit waiting message");
  // The machine keeps it back from the agent meanwhile. An older one takes this for an edit that changes nothing.
  expect(commands.at(-1)).toMatchObject({ type: "queueEdit", messageId: "q1", text: "Later", hold: true });
  const box = queued()!.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Much later");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Save");
  expect(commands.at(-1)).toMatchObject({ type: "queueEdit", messageId: "q1", text: "Much later" });
  await press("Send now");
  expect(commands.at(-1)).toMatchObject({ type: "queueSteer", messageId: "q1" });
  await press("Discard waiting message");
  expect(commands.at(-1)).toMatchObject({ type: "queueEdit", messageId: "q1" });
  expect(commands.at(-1)).not.toHaveProperty("text");
});

/** A host program that can also do this. */
function hostCan(capability: string) {
  const before = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, input) => {
    const answer = await before(command, input);
    return (input as { method?: string } | undefined)?.method === "environment.describe"
      ? { ...(answer as HostDescriptor), capabilities: [...(answer as HostDescriptor).capabilities, capability] }
      : answer;
  });
}

it.each([true, false])("sends a message again that only got an error, when the host can: %s", async (can) => {
  if (can) hostCan("sessions.retry");
  await render();
  await send("First");
  const blocks: Block[] = [{ id: "said", role: "user", text: "First" }, { id: "error", role: "system", notice: "error", text: "Not logged in" }];
  const answered = async (next: Block[]) => {
    host = { ...host!, revision: host!.revision + 1, status: "idle", session: { ...host!.session, busy: false, blocks: next } };
    await vi.waitFor(() => expect(container.textContent).toContain(next.at(-1)!.text), { timeout: 4_000 });
  };
  await answered(blocks);
  if (!can) return expect(byLabel("Send it again")).toBeNull();
  await act(async () => byLabel("Send it again")!.click());
  await settle();
  expect(commands.at(-1)).toMatchObject({ type: "send", sessionId: "host-session", retryBlockId: "said" });
  // Once the agent has begun, sending it again would repeat its work.
  await answered([blocks[0], { id: "tool", role: "tool", text: "Read a.ts" }, { ...blocks[1], id: "later", text: "Connection lost" }]);
  expect(byLabel("Send it again")).toBeNull();
}, 15_000);

it("hears of a host program that was updated while its chat was open", async () => {
  await render();
  await send("First");
  host = { ...host!, revision: host!.revision + 1, status: "idle", session: { ...host!.session, busy: false, blocks: [{ id: "said", role: "user", text: "First" }, { id: "error", role: "system", notice: "error", text: "Not logged in" }] } };
  await vi.waitFor(() => expect(container.textContent).toContain("Not logged in"), { timeout: 4_000 });
  expect(byLabel("Send it again")).toBeNull();
  hostCan("sessions.retry");
  const now = Date.now.bind(Date);
  const later = vi.spyOn(Date, "now").mockImplementation(() => now() + 61_000);
  await vi.waitFor(() => expect(byLabel("Send it again")).not.toBeNull(), { timeout: 5_000 });
  later.mockRestore();
}, 15_000);

it("takes back what a chat on a machine may do without asking", async () => {
  hostCan("sessions.rules");
  const props = { session: shell(), visible: true, focused: true, inSplit: false, composerFocused: false, recents: [], onFocus: vi.fn(), onClose: vi.fn() } as unknown as SessionPaneProps;
  await act(async () => root.render(createElement(ShellContext.Provider, { value: { projectOf: () => null } as unknown as ShellContextValue }, createElement(SessionPane, props))));
  await settle();
  await send("First");
  host = { ...host!, revision: host!.revision + 1, session: { ...host!.session, toolAccess: { "codex:file-change": "always" } } };
  await vi.waitFor(() => expect(byLabel("Ask first, 1 rule")).not.toBeNull(), { timeout: 4_000 });
  await act(async () => byLabel("Ask first, 1 rule")!.click());
  await act(async () => document.querySelector<HTMLButtonElement>("[data-access-rules]")!.click());
  const ask = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="File edits access"] [role=radio]')].find((choice) => choice.textContent === "Ask")!;
  await act(async () => ask.click());
  await settle();
  expect(commands.at(-1)).toMatchObject({ type: "rules", sessionId: "host-session", toolAccess: {} });
});

it("switches what a chat on a machine does by itself, and its wait at a usage limit", async () => {
  hostCan("sessions.byItself");
  const props = { session: shell(), visible: true, focused: true, inSplit: false, composerFocused: false, recents: [], onFocus: vi.fn(), onClose: vi.fn() } as unknown as SessionPaneProps;
  await act(async () => root.render(createElement(ShellContext.Provider, { value: { projectOf: () => null } as unknown as ShellContextValue }, createElement(SessionPane, props))));
  await settle();
  await send("First");
  host = { ...host!, revision: host!.revision + 1, status: "idle", session: { ...host!.session, busy: false, usageLimit: { resetsAt: Date.now() + 3_600_000 } } };
  await vi.waitFor(() => expect(container.querySelector("[data-usage-limit]")).not.toBeNull(), { timeout: 4_000 });
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>("[data-usage-limit] button")].find(({ textContent }) => textContent === "Resume at reset")!.click());
  await settle();
  expect(commands.at(-1)).toMatchObject({ type: "byItself", sessionId: "host-session", atReset: true });
  await act(async () => container.querySelector<HTMLButtonElement>("[aria-label='Dismiss usage limit notice']")!.click());
  await settle();
  expect(commands.at(-1)).toMatchObject({ type: "byItself", dismissLimit: true });
  host = { ...host!, revision: host!.revision + 1, session: { ...host!.session, usageLimit: undefined, lookAgain: { at: Date.now() + 3_600_000, what: "check run 7" } } };
  await vi.waitFor(() => expect(container.querySelector("[data-look-again]")?.textContent).toMatch(/Looks again at .*check run 7/), { timeout: 4_000 });
  await act(async () => container.querySelector<HTMLButtonElement>("[aria-label='Cancel the later look']")!.click());
  await settle();
  expect(commands.at(-1)).toMatchObject({ type: "byItself", dismissLook: true });
}, 15_000);

it("knows a machine's models from last time while the machine is away", async () => {
  await render();
  expect(JSON.parse(localStorage.getItem("fibril.machineModels.v1:env")!)).toEqual(catalog);
  // One that nothing in memory knows, as after a restart of the app.
  const other = { ...machine, id: "resting", environmentId: "resting", name: "Attic" };
  localStorage.setItem("fibril.machineModels.v1:resting", JSON.stringify(catalog));
  const cwd = rememberRemoteProject("resting", { id: "project", name: "repo", cwd: "/home/me/repo" }).key;
  const before = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, input) => (command === "remote_machines" ? [other] : before(command, input)));
  away = "SSH connection failed: ssh: connect to host attic port 22: Operation timed out.";
  act(() => root.unmount());
  root = createRoot(container);
  await render({ ...shell(), harness: "codex", model: "codex:gpt-test", modelSettings: {}, cwd });
  expect(container.querySelector("[data-composer-box]")?.textContent).toContain("GPT Test");
});

const piModel = (id: string, name: string, more: Partial<AgentModel> = {}): AgentModel => ({
  id: `pi:${id}`, harness: "pi", name, nativeId: id, settings: [], ...more,
});
const paid = piModel("openrouter/aion", "Aion", { place: "hosted" });
const mistral = piModel("rig/mistral", "Mistral", { place: "local" });
const qwen = piModel("rig/qwen", "Qwen4", { place: "local" });
const piShell = () => ({ ...shell(), harness: "pi" as const, model: "pi:mac/gone", modelSettings: {} });
const created = () => commands.find((command) => command.type === "create") as Extract<HostCommand, { type: "create" }>;

it("starts with the model that the agent uses on its machine, not with the first of a long list", async () => {
  providers = ["pi"];
  catalog = { models: { pi: [paid, qwen, { ...mistral, isDefault: true }] }, errors: {} };
  await render(piShell());
  await send("Hello");
  expect(created().model).toBe("pi:rig/mistral");
});

it("starts with a model of that machine when the agent names none", async () => {
  providers = ["pi"];
  catalog = { models: { pi: [paid, qwen] }, errors: {} };
  await render(piShell());
  await send("Hello");
  expect(created().model).toBe("pi:rig/qwen");
});

it("goes on with the model picked last on that machine, whatever this computer used", async () => {
  providers = ["pi"];
  catalog = { models: { pi: [paid, qwen, { ...mistral, isDefault: true }] }, errors: {} };
  const inChatLayout = async (session: Session) => {
    const props = { session, visible: true, focused: true, inSplit: false, composerFocused: false, recents: [], onFocus: vi.fn(), onClose: vi.fn() } as unknown as SessionPaneProps;
    await act(async () => root.render(createElement(ShellContext.Provider, { value: { projectOf: () => null } as unknown as ShellContextValue }, createElement(SessionPane, props))));
    await settle();
  };
  await inChatLayout(piShell());
  await act(async () => container.querySelector<HTMLButtonElement>("[data-harness-menu]")!.click());
  await act(async () => document.body.querySelector<HTMLButtonElement>('[data-model-row="pi:rig/qwen"]')!.click());
  await settle();
  await send("Hello");
  expect(created().model).toBe("pi:rig/qwen");
  // The next chat there, although the machine has the model of this computer too.
  commands = [];
  host = undefined;
  await act(async () => root.unmount());
  root = createRoot(container);
  await inChatLayout({ ...piShell(), id: "second", model: "pi:openrouter/aion" });
  await send("Hello again");
  expect(created().model).toBe("pi:rig/qwen");
});

it("lets a first message wait until the machine has said which models it has", async () => {
  providers = ["pi"];
  let answer!: (value: HostModelCatalog) => void;
  slowCatalog = new Promise((resolve) => (answer = resolve));
  // A project whose machine was never asked, so nothing is known from before.
  localStorage.removeItem("fibril.machineModels.v1:env");
  const cwd = rememberRemoteProject("env", { id: "unasked", name: "repo", cwd: "/home/me/unasked" }).key;
  await render({ ...piShell(), cwd });
  expect(container.textContent).not.toContain("mac/gone");
  expect(container.textContent).toContain("Loading models");
  await send("Hello");
  expect(created()).toBeUndefined();
  expect(container.textContent).toContain("Hello");
  await act(async () => answer({ models: { pi: [paid, { ...mistral, isDefault: true }] }, errors: {} }));
  await settle();
  expect(created().model).toBe("pi:rig/mistral");
});

const haiku: AgentModel = { id: "claude:haiku", harness: "claude", name: "Haiku 4.5", nativeId: "haiku", settings: [] };
/** A machine with two agents, whose program knows names and /compare. */
function newer(...capabilities: string[]) {
  for (const one of capabilities) hostCan(one);
  providers = ["codex", "claude"];
  catalog = { models: { codex: [gpt], claude: [haiku] }, errors: {} };
}
/** What the machine answers to /compare, one after the other. */
function compares(...answers: (object | string)[]) {
  const before = vi.mocked(invoke).getMockImplementation()!;
  const sent: { commandId: string }[] = [];
  vi.mocked(invoke).mockImplementation(async (command, input) => {
    const params = (input as { params?: { type?: string; commandId: string } } | undefined)?.params;
    if (params?.type !== "compare") return before(command, input);
    sent.push(params);
    const answer = answers.shift()!;
    if (typeof answer === "string") throw answer;
    return answer;
  });
  return sent;
}
const box = () => container.querySelector("textarea")!.value;

it("lists the models of the machine at @ and sends the names that were typed", async () => {
  newer("sessions.names");
  await render();
  await type("@hai");
  await settle();
  expect(document.body.textContent).toContain("Haiku 4.5 · Claude");
  await send("@Haiku-4.5 builds it, @Nobody does not");
  expect(commands.at(-1)).toMatchObject({ type: "send", names: ["Haiku-4.5"] });
  await send("thanks");
  expect(commands.at(-1)).toMatchObject({ type: "send", text: "thanks" });
  expect(commands.at(-1)).not.toHaveProperty("names");
});

it("keeps the names of a message that waits, also when it is changed", async () => {
  newer("sessions.names");
  await working();
  await send("@Haiku-4.5 checks");
  expect(commands.at(-1)).toMatchObject({ type: "queue", names: ["Haiku-4.5"] });
  host = { ...host!, revision: host!.revision + 1, session: { ...host!.session, queuedMessages: [{ id: "q1", text: "Later", attachments: [] }] } };
  await vi.waitFor(() => expect(queued()?.textContent).toContain("Later"), { timeout: 4_000 });
  await press("Edit waiting message");
  const field = queued()!.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "@Haiku-4.5 later");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Save");
  expect(commands.at(-1)).toMatchObject({ type: "queueEdit", text: "@Haiku-4.5 later", names: ["Haiku-4.5"] });
}, 15_000);

it.each(["/compare @Haiku-4.5 @GPT-Test write", "/operator go"])("says that an older host does not know this, and keeps the words: %s", async (words) => {
  newer();
  await render();
  await type("@hai");
  await settle();
  expect(document.body.textContent).not.toContain("Haiku 4.5 · Claude");
  await send(words);
  expect(commands).toEqual([]);
  expect(box()).toBe(words);
  expect(container.textContent).toContain("Update it under Settings, Machines");
});

it("sends one message to several models of the machine", async () => {
  newer("sessions.names", "sessions.compare");
  const sent = compares({ commandId: "c", sessionId: "x", revision: 1 });
  await render();
  await send("/compare @Haiku-4.5 @GPT-Test write a poem");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ type: "compare", projectId: "project", text: "@Haiku-4.5 @GPT-Test write a poem", names: ["Haiku-4.5", "GPT-Test"], runtimeMode: "supervised" });
  expect(commands).toEqual([]);
  expect(box()).toBe("");
});

it("gives the words back when /compare is refused, here or by the machine", async () => {
  newer("sessions.names", "sessions.compare");
  const sent = compares("Host rejected request: This folder has no commit yet.");
  await render();
  await send("/compare @Haiku-4.5 write");
  expect(sent).toHaveLength(0);
  expect(box()).toBe("/compare @Haiku-4.5 write");
  expect(container.textContent).toContain("Name two or more models");
  await send("/compare @Haiku-4.5 @GPT-Test write");
  expect(sent).toHaveLength(1);
  await vi.waitFor(() => expect(box()).toBe("/compare @Haiku-4.5 @GPT-Test write"));
  expect(container.textContent).toContain("This folder has no commit yet.");
});

it("asks again with the same ID when the answer to /compare was lost", async () => {
  newer("sessions.names", "sessions.compare");
  const sent = compares("timed out", { commandId: "c", sessionId: "x", revision: 1, failed: ["GPT Test could not start: full"] });
  await render();
  await send("/compare @Haiku-4.5 @GPT-Test write");
  await vi.waitFor(() => expect(sent).toHaveLength(2), { timeout: 8_000 });
  expect(sent[1].commandId).toBe(sent[0].commandId);
  await vi.waitFor(() => expect(container.textContent).toContain("GPT Test could not start: full"));
  expect(box()).toBe("");
}, 15_000);

it("offers Operator and /compare where the machine knows them", async () => {
  newer("sessions.names", "sessions.compare");
  await render();
  await type("/");
  await settle();
  for (const name of ["operator", "compare"]) expect(document.body.textContent).toContain(name);
  await type("");
  await act(async () => byLabel("Add files or choose a mode")!.click());
  await openMore();
  expect(document.body.textContent).toContain("Operator");
  expect(document.body.textContent).not.toContain("Orchestrator");
  await type("/operator look around");
  await send("/operator look around");
  expect(commands.at(-1)).toMatchObject({ type: "send", text: "/operator look around" });
});
