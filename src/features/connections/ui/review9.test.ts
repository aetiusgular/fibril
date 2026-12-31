// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { SessionPane, type SessionPaneProps } from "../../sessions/ui/SessionPane";
import type { Block, Session } from "../../sessions/model/session";
import type { AgentModel } from "../../sessions/model/models";
import { clearComposerDraft, noteGiven, setComposerDraft } from "../../sessions/model/draftCache";
import { rememberRemoteProject } from "../model/remoteProjects";
import { rememberRemoteSession, reportRemoteMachineStatus } from "../model/connections";
import "../model/remoteCommands";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("../../sessions/ui/AgentTranscript", () => ({
  CopyTurnButton: () => null,
  AgentTranscript: ({ blocks, onSendDraft }: { blocks: Block[]; onSendDraft?: (block: Block) => void }) =>
    createElement("ol", null, blocks.map((block) => createElement("li", { key: block.id }, block.text, block.draft && onSendDraft ? createElement("button", { "aria-label": "Send draft", onClick: () => onSendDraft(block) }) : null))),
}));

const model = (harness: "codex" | "claude", id: string, name: string): AgentModel => ({ id: `${harness}:${id}`, harness, name, nativeId: id, settings: [] });
const catalog = { models: { codex: [model("codex", "one", "Only There One"), model("codex", "two", "Only There Two")], claude: [model("claude", "three", "Only There Three")] }, errors: {} };
let root: Root;
let container: HTMLDivElement;
let commands: Record<string, unknown>[];
let cwd: string;
let blocks: Block[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  commands = [];
  blocks = [];
  clearComposerDraft("shell");
  reportRemoteMachineStatus("machine", true);
  cwd = rememberRemoteProject("env", { id: "project", name: "repo", cwd: "/home/me/repo" }).key;
  vi.mocked(invoke).mockImplementation(async (command, input) => {
    if (command === "remote_machines") return [{ id: "machine", name: "Home", endpoint: "ssh://me@home", environmentId: "env", ssh: { target: "me@home", port: null, remotePort: 17374 } }];
    if (command !== "remote_request") return undefined;
    const { method, params } = input as { method: string; params: Record<string, unknown> };
    if (method === "environment.describe") return { protocolVersion: 1, environmentId: "env", name: "home", providers: ["codex", "claude"], capabilities: ["sessions.plan", "sessions.draft", "sessions.names", "sessions.compare"] };
    if (method === "models.list") return catalog;
    if (method === "sessions.sync") return { kind: "snapshot", value: { projectId: "project", revision: 1, status: "idle", updatedAt: 0, session: { id: "there", cwd: "/home/me/repo", harness: "codex", model: "codex:one", modelSettings: {}, runtimeMode: "supervised", title: "There", blocks } } };
    if (method === "commands.dispatch") {
      commands.push(params);
      return { commandId: params.commandId, sessionId: "there", revision: 1 };
    }
    throw new Error(`Unexpected method ${method}`);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  localStorage.clear();
});
const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
};
const render = async () => {
  const session: Session = { id: "shell", cwd, harness: "codex", model: "codex:one", modelSettings: {}, runtimeMode: "supervised", title: "New session", blocks: [] };
  await act(async () => root.render(createElement(SessionPane, { session, visible: true, focused: true, inSplit: false, composerFocused: false, recents: [], onFocus: vi.fn(), onClose: vi.fn() } as unknown as SessionPaneProps)));
  await settle();
};
const click = async (label: string) => {
  await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  await settle();
};

it("compares only the models that the person named, not one in words that were put into the box", async () => {
  // As "Quote" leaves it: an agent's words, and then the person's.
  const quote = "> @Only-There-Three wrote this";
  setComposerDraft("shell", `/compare @Only-There-One @Only-There-Two what is wrong here?\n\n${quote}`);
  noteGiven("shell", { text: quote });
  await render();
  await click("Send");
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({ type: "compare", names: ["Only-There-One", "Only-There-Two"] });
});

it("sends the names in a kept draft that only the machine's models have", async () => {
  blocks = [{ id: "draft", role: "user", text: "@Only-There-Two builds it", draft: true }];
  rememberRemoteSession("shell", "there");
  await render();
  await click("Send draft");
  expect(commands.at(-1)).toMatchObject({ type: "send", draftBlockId: "draft", names: ["Only-There-Two"] });
});
