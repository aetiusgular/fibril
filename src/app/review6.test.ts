// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { appsOwnRequest } from "../features/model-handoff/model/reports";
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
import { createEditedResendAttempt, lastTurnRecall, lastUserTurnBlock } from "../features/sessions/model/editLastTurn";
import { dequeueQueuedMessage, newSession, type Session } from "../features/sessions/model/session";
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

type Scope = Record<string, unknown>;
const NO_GIT = { gitBranches: async () => ({ current: null, detached: false, branches: [] }) };
const item = { provider: "linear", kind: "issue", number: 7, identifier: "APP-7", title: "Login fails", url: "https://linear.app/x/issue/APP-7", labels: [], repo: "", teamName: "App" } as unknown as InboxItem;
const inboxCard = inboxComposerCard(item, "Steps to repeat.\n\nGive all of it to @Opus-5.6");
const chat = (more: object = {}): Session => ({ ...newSession("claude", "/notes", "opus"), id: "s", ...more }) as unknown as Session;

/** Draws the pane of a chat with this submit, and gives its box. */
async function draw(session: Session, onSubmit: (...args: never[]) => unknown) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async (command: string) => (command === "list_project_files" ? [] : undefined) });
  const known: Scope = { session, visible: true, focused: true, inSplit: false, composerFocused: false, recents: [], onSubmit };
  const pane = new Proxy(known, { ownKeys: (t) => Reflect.ownKeys(t), get: (t, key) => t[key as string] }) as unknown as SessionPaneProps;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(createElement(SessionPane, pane)));
  const field = () => host.querySelector<HTMLTextAreaElement>("textarea.composer-field")!;
  return {
    field,
    enter: async () => {
      await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
      await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    },
    close: () => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); },
  };
}

/** What submitSession takes for models that the message names, up to where the turn would start. */
function namedBy(current: Session, more: Scope = {}) {
  const found: string[][] = [];
  const spy = (names?: string[]) => { const all = naming.modelsOf(names); found.push(all.map(({ handle }) => handle)); return all; };
  const { submit, sessionsRef } = submitter(current, { modelsOf: spy, createEditedResendAttempt, ...more });
  return { found, sessionsRef, submit: (...args: unknown[]) => { try { return submit(...args); } catch (error) { if (!/Not given/.test(String(error))) throw error; return true; } } };
}

it.each([
  ["held: a chat of its own gives the words back", false],
  ["gives the words back when /compare is refused on a project's page", true],
])("%s", async (_, page) => {
  const words = "/compare @Haiku-4.5 @Opus-5.6 rewrite notes.md so that it reads well";
  setComposerDraft("s", words);
  const { submit: submitSession, sessionsRef } = submitter(chat(), NO_GIT);
  const onSubmit = fromApp("onSubmit", { submitSession, workspaceNavigation: { isSwitching: () => false }, bringBackRef: { current: () => {} } });
  const view = await draw(chat(), page ? fromApp("submitProjectDraft", { sessionsRef, onSubmit, onProjectDraftSending: () => (ok: boolean) => ok, showProjectDraft: () => {} }) : onSubmit);
  await view.enter();
  view.close();
  expect(getComposerDraft("s")).toBe(words);
});

it("gives back only the person's words of a refused message about an issue, and names no model of it when sent again", async () => {
  setComposerDraft("s", "Fix it");
  const onSubmit = vi.fn(async (..._: unknown[]) => false);
  const session = chat({ inboxCard });
  const view = await draw(session, onSubmit as never);
  await view.enter();
  const box = view.field().value;
  await view.enter();
  view.close();
  const run = namedBy(session);
  expect(run.submit("s", onSubmit.mock.calls[1][1], [], onSubmit.mock.calls[1][3])).toBe(true);
  expect({ box, named: run.found.flat() }).toEqual({ box: "Fix it", named: [] });
});

it.each([
  ["held: takes the model that the person names when the message is sent again", "Give it to @Opus-5.6", false, ["Opus-5.6"]],
  ["takes no model from an issue when its message is sent again with Retry", composeInboxMessage(inboxCard, "Fix it"), true, []],
])("%s", (_, text, othersWords, expected) => {
  const session = chat({ blocks: [{ id: "u", role: "user", text, providerTurnId: "t", ...(othersWords ? {} : { names: ["Opus-5.6"] }) }, { id: "a", role: "assistant", text: "Done." }] });
  const recall = lastTurnRecall(session)!;
  const run = namedBy(session);
  // As useRetryLastTurn sends it.
  expect(run.submit("s", recall.text, recall.attachments, { intent: "default", resendEdited: true, onResendRejected: () => {} })).toBe(true);
  expect(run.found.flat()).toEqual(expected);
});

it("takes no model from an issue whose message waited in line", () => {
  const first = submitter(chat({ busy: true, inboxCard }));
  expect(first.submit("s", composeInboxMessage(inboxCard, "Fix it"), [], { intent: "default" })).toBe(true);
  const waiting = { ...first.sessionsRef.current[0], busy: false, queueStatus: "paused" } as Session;
  expect(waiting.queuedMessages).toHaveLength(1);
  const run = namedBy(waiting, { queuedMessageForSubmit });
  fromApp("onSteerQueuedMessage", { sessionsRef: run.sessionsRef, queuedMessageForSubmit, onSubmit: run.submit })("s", waiting.queuedMessages![0].id);
  expect(run.found.flat()).toEqual([]);
});

it("hands the words back when an edited message is refused as /compare", async () => {
  // SessionPane leaves an edited message to onResendRejected.
  const back = vi.fn();
  const session = chat({ blocks: [{ id: "u", role: "user", text: "Fix it", providerTurnId: "t" }, { id: "a", role: "assistant", text: "Done." }] });
  const { submit } = submitter(session, { ...NO_GIT, createEditedResendAttempt });
  expect(await submit("s", "/compare @Haiku-4.5 @Opus-5.6 fix it", [], { names: [], intent: "default", resendEdited: true, onResendRejected: back })).toBe(false);
  expect(back).toHaveBeenCalled();
});

it("does not count /compare as sent when no model could start", async () => {
  const { submit } = submitter(chat(), { launchQuickSessionRef: { current: async () => { throw new Error("The file is gone"); } } });
  expect(await submit("s", "/compare @Haiku-4.5 @Opus-5.6 a long message", [], { names: [] })).toBe(false);
});

it("leaves the note at the box alone when a key answer that waited goes out", () => {
  const noteCard = { id: "n", slug: "n", title: "My note", body: "For later" };
  const first = submitter(chat({ busy: true, noteCard }));
  expect(first.submit("s", "The key is in /keys/a", [], { keyAnswer: true })).toBe(true);
  expect(first.sessionsRef.current[0].noteCard).toEqual(noteCard);
  const waiting = { ...first.sessionsRef.current[0], busy: false, queueStatus: "paused" } as Session;
  let shown: Session[] = [waiting];
  const { submit, sessionsRef } = submitter(waiting, {
    queuedMessageForSubmit, dequeueQueuedMessage, projectLocationSyncs: { current: new Map() }, looksLikeProject: () => false, turnGen: { current: new Map() }, resolveModel: () => ({ name: "Opus" }),
    canReplaceSessionTitle: () => false, HARNESS_LABEL: {}, displayAttachments: () => [], userTurnCards: () => ({}), handoffTurnCard: () => undefined, isLiveHarness: () => true, pendingHandoff: () => null,
    setSessions: (change: (all: Session[]) => Session[]) => { shown = change(shown); }, gatewayOnAtFirstTurn: () => undefined, flushSync: (work: () => void) => { work(); throw new Error("Not given: a turn"); },
    appendUser: (session: Session, text: string) => ({ ...session, blocks: [...session.blocks, { id: "k", role: "user", text }] }),
  });
  const send = fromApp("onSteerQueuedMessage", { sessionsRef, queuedMessageForSubmit, onSubmit: submit });
  try { send("s", waiting.queuedMessages![0].id); } catch (error) { if (!/Not given/.test(String(error))) throw error; }
  expect(shown[0].blocks).toHaveLength(1);
  expect(shown[0].noteCard).toEqual(noteCard);
});
