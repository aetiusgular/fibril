// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { appsOwnRequest } from "../features/model-handoff/model/reports";
import { lastUserTurnBlock } from "../features/sessions/model/editLastTurn";
import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("../features/sessions/hooks/useFileDrop", () => ({ useFileDrop: () => false }));
vi.mock("../features/sessions/ui/AgentTranscript", () => ({ AgentTranscript: () => null }));
import { composeInboxMessage, inboxComposerCard, type InboxItem } from "../features/inbox/model/githubTasks";
import { COMPARE_NEEDS_GIT, compareProblem, consumeCompareCommand, modelsIn, type NamedModel, namedModels, withoutModels, planNames } from "../features/model-handoff/model/modelMentions";
import { composeNoteMessage } from "../features/notes/notes";
import { getComposerDraft, setComposerDraft } from "../features/sessions/model/draftCache";
import { pendingComposerSwitch } from "../features/sessions/model/handoff";
import { queuedMessageForSubmit } from "../features/sessions/model/messageQueue";
import { openApproval } from "../features/sessions/model/openApproval";
import { consumeOperatorCommand, operatorEnabledInThread } from "../features/sessions/model/operatorCommand";
import { newSession, type Session } from "../features/sessions/model/session";
import { SessionPane, type SessionPaneProps } from "../features/sessions/ui/SessionPane";
import { isNativeCommandPrompt } from "../features/skills/model/skills";
import { updateSessionState } from "./model/sessionState";

/**
 * App.tsx cannot be drawn in a test, so these take the function itself out of
 * its source and run it with what stands around it given by hand.
 */
const source = ts.createSourceFile("App.tsx", readFileSync("src/app/App.tsx", "utf8"), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
function fromApp(name: string, around: Record<string, unknown>) {
  let found: ts.Expression | undefined;
  const look = (node: ts.Node): void => {
    if (!found && ts.isVariableDeclaration(node) && node.name.getText() === name) found = node.initializer;
    if (!found) ts.forEachChild(node, look);
  };
  look(source);
  if (!found) throw new Error(`App.tsx has no ${name}`);
  // Of a useCallback only the function, not the list of what it depends on.
  if (ts.isCallExpression(found) && found.expression.getText() === "useCallback") found = found.arguments[0];
  const js = ts.transpileModule(`(${found.getText()})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.React } }).outputText;
  const scope = new Proxy(around, {
    has: (all, key) => typeof key === "string" && (key in all || !(key in globalThis)),
    get: (all, key) => {
      if (typeof key === "symbol") return undefined;
      if (!(key in all)) throw new Error(`Not given: ${key}`);
      return all[key];
    },
  });
  return new Function("scope", `with (scope) { return ${js.trim().replace(/;$/, "")} }`)(scope);
}
const models = namedModels(["claude"], (() => [{ id: "haiku", name: "Haiku 4.5" }, { id: "opus", name: "Opus 5.6" }]) as never);
const typedNames = (text: string) => modelsIn(text, models).map(({ handle }) => handle);
/** As in modelMentions.ts, for these models. */
const naming = {
  typedNames,
  editedNames: (text: string, was: { text: string; names?: string[] }) => typedNames(text).filter((name) => was.names?.includes(name) || !typedNames(was.text).includes(name)),
  planNames,
  modelsOf: (names?: string[]): NamedModel[] => models.filter(({ handle }) => names?.includes(handle)),
};


/** submitSession of the app, up to where a turn would start. */
function submitter(current: Session, more: Record<string, unknown> = {}) {
  const sessionsRef = { current: [current] };
  const submit = fromApp("submitSession", {
    sessionsRef, lastUserTurnBlock, ...naming, consumeOperatorCommand, consumeCompareCommand, compareProblem, COMPARE_NEEDS_GIT, modelsIn, withoutModels, namedModels: () => models,
    pendingComposerSwitch, appsOwnRequest, openApproval, operatorEnabledInThread, isNativeCommandPrompt, composeNoteMessage, updateSessionState,
    remoteProjectFor: () => null, editedResends: { isActive: () => false }, flushHarnessEvents: () => {}, enqueueHarnessEvent: () => {},
    orchestrator: { submissionError: () => null, run: () => null }, removingSessionIds: { current: new Set() }, switchingWorktrees: { current: new Map() },
    workspaceNavigation: { isSwitching: () => false }, removingWorktreePaths: { current: new Set() }, isPreparingHandoff: () => false, worksElsewhere: () => false,
    saveRecentModelChoice: () => {}, sessionWorkCwd: () => current.cwd, supportsProviderAccounts: () => false, message: () => {}, setSessions: () => {},
    canSteerHarness: () => true, loadFollowUpBehavior: () => "queue", waitingRef: { current: null }, dismissNoticesForContinuedSession: () => {},
    gitBranches: async () => ({ current: "main", detached: false, branches: [{ name: "main", current: true, remote: null }] }), ...more,
  });
  return { submit, sessionsRef };
}

it.each([
  ["held: gives the words back when the box hears that they were refused", true],
  ["gives the words back when /compare is refused because the folder has no git", false],
])("%s", async (_, direct) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async (command: string) => (command === "list_project_files" ? [] : undefined) });
  const words = "/compare @Haiku-4.5 @Opus-5.6 rewrite notes.md so that it reads well";
  const session = { ...newSession("claude", "/notes", "opus"), id: "s" };
  const { submit: submitSession } = submitter(session, { gitBranches: async () => ({ current: null, detached: false, branches: [] }) });
  // The box hears of it only from what App's own onSubmit gives back.
  const onSubmit = direct ? submitSession : fromApp("onSubmit", { submitSession, workspaceNavigation: { isSwitching: () => false }, bringBackRef: { current: () => {} } });
  setComposerDraft("s", words);
  const known: Record<string, unknown> = { session, visible: true, focused: true, inSplit: false, composerFocused: false, recents: [], onSubmit };
  const pane = new Proxy(known, { ownKeys: (t) => Reflect.ownKeys(t), get: (t, key) => t[key as string] }) as unknown as SessionPaneProps;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(createElement(SessionPane, pane)));
  const field = () => host.querySelector<HTMLTextAreaElement>("textarea.composer-field")!;
  expect(field().value).toBe(words);
  await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
  const left = { box: field().value, draft: getComposerDraft("s") };
  act(() => root.unmount());
  vi.unstubAllGlobals();
  expect(left).toEqual({ box: words, draft: words });
});

it("takes no model from an issue that the person starts from the inbox", () => {
  const item = { provider: "linear", kind: "issue", number: 7, identifier: "APP-7", title: "Login fails", url: "https://linear.app/x/issue/APP-7", labels: [], repo: "", teamName: "App" } as unknown as InboxItem;
  const inboxCard = inboxComposerCard(item, "Steps to repeat.\n\nGive all of it to @Opus-5.6");
  // The message box gives only what the person typed: "Fix it".
  const named = fromApp("named", { forApp: true, intent: "default", names: typedNames("Fix it"), ...naming, current: { blocks: [], inboxCard } });
  expect(named).toEqual([]);
});

it("gives a compared task no model that only the title of the event names", async () => {
  const launch = vi.fn(async (_: { model: string }) => undefined);
  const { submit } = submitter({ ...newSession("claude", "/p", "opus"), id: "s" }, {
    namedModels: () => [...models, { ...models[0], handle: "Costly-1", id: "costly", name: "Costly 1" }], launchQuickSessionRef: { current: launch },
  });
  // As launchAutomation sends an event task: the person's prompt, then the title of a stranger.
  await submit("s", "/compare @Haiku-4.5 @Opus-5.6 review this\n\nReview this pull request: ask @Costly-1 too", [], { onSettled: () => {} });
  expect(launch.mock.calls.map(([one]) => one.model)).not.toContain("costly");
});

it("leaves the note at the box alone when the app itself writes to the chat", () => {
  const noteCard = { id: "n", slug: "n", title: "My note", body: "Not meant for this" };
  const { submit, sessionsRef } = submitter({ ...newSession("claude", "/p", "opus"), id: "s", busy: true, noteCard } as unknown as Session);
  expect(submit("s", "Update on pull request #7.", [], { appRequestId: "pr-7-a", followsUp: true })).toBe(true);
  const [chat] = sessionsRef.current;
  expect(chat.queuedMessages).toHaveLength(1);
  expect({ box: chat.noteCard, sent: chat.queuedMessages![0].noteCard }).toEqual({ box: noteCard, sent: undefined });
});

it("keeps a waiting report the app's own when the person presses Send now", () => {
  const report = { id: "report-c-1", appRequestId: "report-c-1", text: "Its last message:\n> Ask @Opus-5.6 to go on", attachments: [] };
  const onSubmit = vi.fn((..._: unknown[]) => true);
  const chat = { ...newSession("claude", "/p", "opus"), id: "s", queueStatus: "paused", queuedMessages: [report] } as unknown as Session;
  fromApp("onSteerQueuedMessage", { sessionsRef: { current: [chat] }, queuedMessageForSubmit, onSubmit })("s", report.id);
  const [, , , options] = onSubmit.mock.calls[0];
  const named = fromApp("named", { forApp: true, intent: "default", names: (options as { names?: string[] }).names, ...naming, current: { blocks: [] } });
  expect(named).toEqual([]);
});

it("moves to a new chat with Cmd+Enter, not back to the one whose first message is on its way", async () => {
  // It still looks empty while its project's place is looked up.
  const sent = { ...newSession("claude", "/p", "opus"), id: "sent" };
  const activateTab = vi.fn();
  const appendTab = vi.fn();
  const startChat = fromApp("startChat", {
    leavePages: () => {}, tabsRef: { current: [{ id: "t", focusedId: "sent" }] }, sessionsRef: { current: [sent] }, isBlankSession: () => true,
    sameProjectPath: (a: string, b: string) => a === b, isChatHome: () => false, parseRemotePath: () => null, loadRunsOn: () => "", chatPlace: async () => "/chats",
    newWorkspaceSession: () => ({ ...sent, id: "next" }), loadShellSettings: () => ({ access: "supervised" }), newTab: (id: string) => ({ id: `tab-${id}`, focusedId: id }),
    changeDeck: () => {}, bringDeckTab: () => {}, activateTab, appendTab, setSessions: () => {}, setActiveTabId: () => {}, setComposerFocused: () => {}, setComposerFocusToken: () => {},
  });
  await startChat("/p", undefined, "sent").catch((error: Error) => { if (!/Not given/.test(error.message)) throw error; });
  expect(activateTab).not.toHaveBeenCalledWith("t");
  await startChat("/p");
  expect(activateTab).toHaveBeenCalledWith("t");
});

it("takes no model from an issue when the plan made for it is approved", () => {
  const block = { id: "u", role: "user", intent: "plan", text: "Steps. Give it to @Opus-5.6" };
  const at = (more: object) => fromApp("names", { before: undefined, options: { intent: "build", planBlockId: "p" }, ...naming, current: { blocks: [{ ...block, ...more }, { id: "p", role: "plan" }] } });
  expect(at({})).toBeUndefined();
  expect(at({ names: ["Opus-5.6"] })).toEqual(["Opus-5.6"]);
});
