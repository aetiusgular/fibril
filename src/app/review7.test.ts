// @vitest-environment happy-dom
// The numbers are those of the faults in result.md. The first half is as in review6.test.ts.
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { appsOwnRequest } from "../features/model-handoff/model/reports";
import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("../features/sessions/hooks/useFileDrop", () => ({ useFileDrop: () => false }));
const transcript = vi.hoisted(() => ({ props: {} as { onEditLastTurn?: () => void } }));
vi.mock("../features/sessions/ui/AgentTranscript", () => ({ AgentTranscript: (props: object) => { transcript.props = props; return null; } }));
import { composeInboxMessage, inboxComposerCard, type InboxItem } from "../features/inbox/model/githubTasks";
import { COMPARE_NEEDS_GIT, compareProblem, consumeCompareCommand, modelsIn, type NamedModel, namedModels, withoutModels, planNames } from "../features/model-handoff/model/modelMentions";
import { composeNoteMessage } from "../features/notes/notes";
import { getComposerDraft, setComposerDraft, setComposerMcpTags } from "../features/sessions/model/draftCache";
import { pendingComposerSwitch } from "../features/sessions/model/handoff";
import { queuedMessageForSubmit } from "../features/sessions/model/messageQueue";
import { openApproval } from "../features/sessions/model/openApproval";
import { consumeOperatorCommand, operatorEnabledInThread } from "../features/sessions/model/operatorCommand";
import { canEditLastTurn, createEditedResendAttempt, lastTurnRecall, lastUserTurnBlock } from "../features/sessions/model/editLastTurn";
import { dequeueQueuedMessage, newSession, type Block, type Session } from "../features/sessions/model/session";
import { SessionPane, type SessionPaneProps } from "../features/sessions/ui/SessionPane";
import { isNativeCommandPrompt } from "../features/skills/model/skills";
import { useProjectDraft } from "./hooks/useProjectDraft";
import { readSession, sanitizeSessionForPersist } from "../features/sessions/data/sessionStore";
import { asideMessages } from "../features/sessions/model/putAside";
import { WaitingMessages } from "../features/sessions/model/waiting";
import { appendUser, applyHarnessEvent } from "../integrations/harness/core/apply";
import { submitAfterProjectSync } from "./model/submissionAcceptance";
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
const item = { provider: "linear", kind: "issue", number: 7, identifier: "APP-7", title: "Login fails", url: "https://linear.app/x/issue/APP-7", labels: [], repo: "", teamName: "App" } as unknown as InboxItem;
const inboxCard = inboxComposerCard(item, "Steps to repeat.\n\nGive all of it to @Opus-5.6");
const chat = (more: object = {}): Session => ({ ...newSession("claude", "/notes", "opus"), id: "s", ...more }) as unknown as Session;

/** Draws the pane of a chat with this submit, and gives its box. */
async function draw(session: Session, onSubmit: (...args: never[]) => unknown) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async (command: string) => (command === "list_project_files" ? [] : undefined) });
  const known: Scope = { session, visible: true, focused: true, inSplit: false, composerFocused: false, recents: [], onSubmit, onFocus: () => {} };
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
  let reached = false;
  const spy = (names?: string[]) => { const all = naming.modelsOf(names); found.push(all.map(({ handle }) => handle)); return all; };
  // Asked after the models are taken, so a run that stops before it proves nothing.
  const next = (session: Session) => { reached = true; return pendingComposerSwitch(session); };
  const { submit, sessionsRef } = submitter(current, { modelsOf: spy, pendingComposerSwitch: next, createEditedResendAttempt, ...more });
  return { found, sessionsRef, submit: (...args: unknown[]) => { try { return submit(...args); } catch (error) { if (!/Not given/.test(String(error)) || !reached) throw error; return true; } } };
}


/** The chat as submitSession leaves it, with the turn's message in it. */
function sent(current: Session, ...args: unknown[]) {
  let shown: Session[] = [current];
  const { submit } = submitter(current, {
    queuedMessageForSubmit, dequeueQueuedMessage, projectLocationSyncs: { current: new Map() }, looksLikeProject: () => false, turnGen: { current: new Map() }, resolveModel: () => ({ name: "Opus" }),
    canReplaceSessionTitle: () => false, HARNESS_LABEL: {}, displayAttachments: () => [], userTurnCards: () => ({}), handoffTurnCard: () => undefined, isLiveHarness: () => true, pendingHandoff: () => null,
    setSessions: (change: (all: Session[]) => Session[]) => { shown = change(shown); }, gatewayOnAtFirstTurn: () => undefined, flushSync: (work: () => void) => { work(); throw new Error("Not given: a turn"); }, appendUser,
  });
  try { submit("s", ...args); } catch (error) { if (!/Not given: a turn/.test(String(error))) throw error; }
  return shown[0];
}
/** The turn is over, and the agent said where it began. */
const over = (session: Session): Session => ({ ...applyHarnessEvent(applyHarnessEvent(session, { type: "turn.started", providerTurnId: "t" }), { type: "message.delta", text: "Done." }), busy: false });
/** Saved, and read again after a restart. */
async function restarted(session: Session): Promise<Session> {
  const record = JSON.parse(JSON.stringify(sanitizeSessionForPersist(session)));
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: async (command: string) => (command === "session_get" ? record : undefined) });
  try { return (await readSession("s"))!; } finally { vi.unstubAllGlobals(); }
}
/** What Retry, or the pencil with `text`, gives work to. */
function resent(session: Session, text = lastTurnRecall(session)!.text) {
  expect(canEditLastTurn(session)).toBe(true);
  const run = namedBy(session);
  expect(run.submit("s", text, [], { intent: "default", resendEdited: true, onResendRejected: () => {} })).toBe(true);
  return run.found.flat();
}
const issue = composeInboxMessage(inboxCard, "Fix it");

it.each([["", false], [" and a restart", true]])("control: an issue sent at once names no model on Retry%s", async (_, restart) => {
  const done = over(sent(chat({ inboxCard }), issue, [], { intent: "default" }));
  expect(resent(restart ? await restarted(done) : done)).toEqual([]);
});

it.each([["", false], [" and a restart", true]])("1: an issue that the running turn read names no model on Retry%s", async (_, restart) => {
  // Pi: it is asked for no turn id, so Retry stands under a message that joined a turn.
  const busy = chat({ harness: "pi", busy: true, inboxCard, blocks: [{ id: "u", role: "user", text: "/init" }] });
  const { submit, sessionsRef } = submitter(busy, { loadFollowUpBehavior: () => "steer" });
  expect(submit("s", issue, [], { intent: "default" })).toBe(true);
  expect(sessionsRef.current[0].queuedMessages).toMatchObject([{ soon: true }]);
  const read = vi.fn();
  const waiting = new WaitingMessages({
    session: () => sessionsRef.current[0],
    update: (_id, change) => { sessionsRef.current = sessionsRef.current.map(change); },
    agent: () => ({ steer: async () => {} }),
    prepare: async (_session, message) => ({ sessionId: "s", cwd: "/notes", model: "", text: message.text, attachments: [] }) as never,
    read: (_id, messageId) => { read(); sessionsRef.current = sessionsRef.current.map((one) => applyHarnessEvent(one, { type: "message.read", messageId })); },
    stop: () => {},
  });
  waiting.give("s", true);
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  const done = { ...applyHarnessEvent(sessionsRef.current[0], { type: "message.delta", text: "Done." }), busy: false };
  expect(done.blocks.filter(({ role }) => role === "user").pop()?.text).toBe(issue);
  expect(resent(restart ? await restarted(done) : done)).toEqual([]);
});

it("2: a report names no model on Retry", () => {
  const report = "The session is done.\n\n> Give the rest to @Opus-5.6";
  const done = over(sent(chat(), report, [], { appRequestId: "report-a-1", followsUp: true }));
  expect(done.blocks[0].appRequestId).toBe("report-a-1");
  expect(resent(done)).toEqual([]);
});

it("3: an issue names no model when it is edited while a draft stands below it", () => {
  const done = over(sent(chat({ inboxCard }), issue, [], { intent: "default" }));
  const draft: Block = { id: "d", role: "user", text: "For later", draft: true };
  expect(resent({ ...done, blocks: [...done.blocks, draft] }, `${issue}, please`)).toEqual([]);
});

const own = composeInboxMessage(inboxCard, "Fix it, tests by @Haiku-4.5");
it("control: the person's model beside an issue counts when it is sent", () => {
  const run = namedBy(chat({ inboxCard }));
  run.submit("s", own, [], { intent: "default", names: ["Haiku-4.5"] });
  expect(run.found.flat()).toEqual(["Haiku-4.5"]);
});
it("4: the person's model beside an issue counts on Retry too", () => {
  expect(resent(over(sent(chat({ inboxCard }), own, [], { intent: "default", names: ["Haiku-4.5"] })))).toEqual(["Haiku-4.5"]);
});
it("4: the person's model beside an issue counts when its plan is approved", () => {
  const planned = over(sent(chat({ inboxCard }), own, [], { intent: "plan", names: ["Haiku-4.5"] }));
  const run = namedBy({ ...planned, blocks: [...planned.blocks, { id: "p", role: "plan", text: "Steps", plan: { status: "ready" } }] });
  run.submit("s", "Build approved plan", [], { intent: "build", planBlockId: "p" });
  expect(run.found.flat()).toEqual(["Haiku-4.5"]);
});

it("5: a refused issue message with an MCP server comes back without the issue", async () => {
  setComposerDraft("s", "Fix it with @mcp/db");
  setComposerMcpTags("s", [{ token: "@mcp/db", server: { provider: "claude", name: "db", scope: "user", configPath: "", transport: "stdio" } }]);
  const onSubmit = vi.fn(async (..._: unknown[]) => false);
  const session = chat({ inboxCard });
  const view = await draw(session, onSubmit as never);
  await view.enter();
  const box = view.field().value;
  await view.enter();
  view.close();
  setComposerDraft("s", "");
  const run = namedBy(session);
  expect(run.submit("s", onSubmit.mock.calls[1][1], [], onSubmit.mock.calls[1][3])).toBe(true);
  expect({ issueInBox: box.includes("Steps to repeat."), named: run.found.flat() }).toEqual({ issueInBox: false, named: [] });
});

it("6: an edited message that is refused after something new was typed is kept somewhere", async () => {
  localStorage.clear();
  setComposerDraft("s", "");
  let answer: (git: object) => void = () => {};
  const session = chat({ blocks: [{ id: "u", role: "user", text: "Fix it", providerTurnId: "t" }, { id: "a", role: "assistant", text: "Done." }] });
  const { submit } = submitter(session, { createEditedResendAttempt, gitBranches: () => new Promise((done) => { answer = done; }) });
  const view = await draw(session, submit);
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(view.field(), text);
    view.field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => transcript.props.onEditLastTurn!());
  expect(view.field().value).toBe("Fix it");
  await type("/compare @Haiku-4.5 @Opus-5.6 a long new text");
  await view.enter();
  expect(view.field().value).toBe("");
  await type("Newer words");
  await act(async () => { answer({ current: null, detached: false, branches: [] }); await new Promise((done) => setTimeout(done, 20)); });
  const kept = [view.field().value, getComposerDraft("s"), ...asideMessages().map(({ text }) => text)].join("\n");
  view.close();
  expect(kept).toContain("Newer words");
  expect(kept).toContain("a long new text");
});

it.each([["control: stays", "/a"], ["7: goes to another project's page", "/b"]])("sends a project page's first message when the person %s before the folder is checked", async (_, next) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const sessionsRef: { current: Session[] } = { current: [] };
  const held = { current: new Set<string>() };
  let made = 0;
  let path = "/a";
  let page: ReturnType<typeof useProjectDraft>;
  const setSessions = (change: Session[] | ((all: Session[]) => Session[])) => { sessionsRef.current = typeof change === "function" ? change(sessionsRef.current) : change; };
  const Page = () => {
    page = useProjectDraft({ path, sessions: sessionsRef.current, setSessions, held, create: (cwd) => ({ ...newSession("claude", cwd, "opus"), id: `s${(made += 1)}` }) as Session });
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const render = () => act(async () => root.render(createElement(Page)));
  await render();
  await render();
  const id = page!.draft!.id;
  let found: (value: { path: string; identity: string; moved: boolean }) => void = () => {};
  const inner = vi.fn(() => sessionsRef.current.some((one) => one.id === id));
  const { submit: submitSession } = submitter(page!.draft!, {
    sessionsRef, looksLikeProject: () => true, pathKey: (one: string) => one, projectLocationSyncs: { current: new Map() }, submitAfterProjectSync, applyProjectLocationChange: async () => {},
    synchronizeProjectLocation: () => new Promise((done) => { found = done; }), submitAfterProjectSyncRef: { current: inner },
  });
  const onSubmit = fromApp("onSubmit", { submitSession, workspaceNavigation: { isSwitching: () => false }, bringBackRef: { current: () => {} } });
  const answer = fromApp("submitProjectDraft", { sessionsRef, onSubmit, onProjectDraftSending: page!.onSending, showProjectDraft: (one: string) => page.onSent(one) })(id, "Written with care", [], { intent: "default" });
  path = next;
  await render();
  await render();
  found({ path: "/a", identity: "", moved: false });
  const accepted = await answer;
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  // Refused, its words go to the box of a chat that is gone.
  expect({ accepted, chat: sessionsRef.current.some((one) => one.id === id) }).toEqual({ accepted: true, chat: true });
});
