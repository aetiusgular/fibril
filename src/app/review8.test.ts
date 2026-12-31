// @vitest-environment happy-dom
// The numbers are those of the faults in result.md. The first half is as in review7.test.ts.
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { appsOwnRequest } from "../features/model-handoff/model/reports";
import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("../features/sessions/hooks/useFileDrop", () => ({ useFileDrop: () => false }));
const transcript = vi.hoisted(() => ({ props: {} as { onEditLastTurn?: () => void; onRetryLastTurn?: () => void; onAddToChat?: (text: string) => void; onSendDraft?: (block: object) => boolean } }));
vi.mock("../features/sessions/ui/AgentTranscript", () => ({ AgentTranscript: (props: object) => { transcript.props = props; return null; } }));
import { composeInboxMessage, inboxComposerCard, type InboxItem } from "../features/inbox/model/githubTasks";
import { COMPARE_NEEDS_GIT, compareProblem, consumeCompareCommand, editedNames, modelsIn, modelsOf, namedModels, planNames, typedNames, withoutModels } from "../features/model-handoff/model/modelMentions";
import { parseQuickLaunch } from "../features/quick-composer/model/quickComposer";
import { setHarnessAvailability } from "../integrations/harness/core/availabilityState";
import { setHarnessModels } from "../features/sessions/model/models";
import { composeNoteMessage } from "../features/notes/notes";
import { getComposerDraft, setComposerDraft, setComposerMcpTags } from "../features/sessions/model/draftCache";
import { pendingComposerSwitch } from "../features/sessions/model/handoff";
import { canDispatchQueuedHead, queuedMessageForSubmit } from "../features/sessions/model/messageQueue";
import { openApproval } from "../features/sessions/model/openApproval";
import { consumeOperatorCommand, operatorEnabledInThread } from "../features/sessions/model/operatorCommand";
import { canEditLastTurn, createEditedResendAttempt, lastTurnRecall, lastUserTurnBlock } from "../features/sessions/model/editLastTurn";
import { dequeueQueuedMessage, newSession, type Block, type Session } from "../features/sessions/model/session";
import { SessionPane, type SessionPaneProps } from "../features/sessions/ui/SessionPane";
import { isNativeCommandPrompt } from "../features/skills/model/skills";
import { useProjectDraft } from "./hooks/useProjectDraft";
import { asideMessages } from "../features/sessions/model/putAside";
import { editWaiting, WaitingMessages } from "../features/sessions/model/waiting";
import { appendUser, applyHarnessEvent } from "../integrations/harness/core/apply";
import { acceptQuickLaunch } from "./model/quickLaunchSession";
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
// The real functions, for two models that are there in every run.
setHarnessAvailability({ claude: true, pi: true } as never);
setHarnessModels("claude", [{ id: "haiku", name: "Haiku 4.5", harness: "claude" }, { id: "opus", name: "Opus 5.6", harness: "claude" }] as never);
const models = namedModels().filter(({ harness }) => harness === "claude");
const naming = { typedNames, editedNames, modelsOf, planNames };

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
/** What Retry, or the pencil with `text`, gives work to. */
function resent(session: Session, text = lastTurnRecall(session)!.text) {
  expect(canEditLastTurn(session)).toBe(true);
  const run = namedBy(session);
  expect(run.submit("s", text, [], { intent: "default", resendEdited: true, onResendRejected: () => {} })).toBe(true);
  return run.found.flat();
}
const issue = composeInboxMessage(inboxCard, "Fix it");


const wait = (ms = 30) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
/** A message about the issue, which itself names Opus, sent and answered. */
const answered = () => over(sent(chat({ inboxCard }), issue, [], { intent: "default", names: [] }));
const namesOf = (call: unknown[]) => (call[3] as { names?: string[] } | undefined)?.names;
function fresh() { localStorage.clear(); setComposerDraft("s", ""); }

it("control: the box takes the name that the person typed, and none from the issue beside it", async () => {
  fresh();
  expect(models.map(({ handle }) => handle)).toEqual(["Haiku-4.5", "Opus-5.6"]);
  setComposerDraft("s", "Fix it, tests by @Haiku-4.5");
  const onSubmit = vi.fn((..._: unknown[]) => true);
  const view = await draw(chat({ inboxCard }), onSubmit as never);
  await view.enter();
  view.close();
  expect(onSubmit.mock.calls[0][1]).toContain("@Opus-5.6");
  expect(namesOf(onSubmit.mock.calls[0])).toEqual(["Haiku-4.5"]);
});

/** What the quick window sends, taken by the workspace as launchDelivery.ts does it. */
async function quick(request: object) {
  let all: Session[] = [];
  const submit = vi.fn((..._: unknown[]) => true);
  const saveDraft = vi.fn((..._: unknown[]) => true);
  await acceptQuickLaunch(parseQuickLaunch({ cwd: "/repo", harness: "claude", model: "opus", reveal: false, ...request })!, "7f0c", {
    getSessions: () => all, updateSessions: (change) => { all = change(all); }, appendTab: () => {}, setProjectCwd: () => {}, setRecents: () => {}, revealTab: () => {}, submit, saveDraft,
  });
  return { submit, saveDraft };
}
it("1: a name typed in the quick window goes along", async () => {
  const { submit } = await quick({ prompt: "Tests by @Haiku-4.5", names: ["Haiku-4.5"] });
  expect(namesOf(submit.mock.calls[0])).toEqual(["Haiku-4.5"]);
});
it("2: /draft in the quick window sends nothing", async () => {
  const { submit, saveDraft } = await quick({ prompt: "Not yet", draft: true });
  expect({ sent: submit.mock.calls.length, saved: saveDraft.mock.calls.length }).toEqual({ sent: 0, saved: 1 });
});
it("2: /plan in the quick window only plans", async () => {
  const { submit } = await quick({ prompt: "Rewrite it", intent: "plan" });
  expect(submit.mock.calls[0][3]).toMatchObject({ intent: "plan" });
});

it("3: an issue message that is refused at once comes back without the issue", async () => {
  fresh();
  setComposerDraft("s", "Fix it");
  const onSubmit = vi.fn((..._: unknown[]) => false);
  const view = await draw(chat({ inboxCard }), onSubmit as never);
  await view.enter();
  const box = view.field().value;
  await view.enter();
  view.close();
  expect({ box, names: namesOf(onSubmit.mock.calls[1]) }).toEqual({ box: "Fix it", names: [] });
});
it("3: a Retry that the agent did not take gives the issue no names", async () => {
  fresh();
  const onSubmit = vi.fn((...args: unknown[]) => {
    const { onResendRejected } = (args[3] ?? {}) as { onResendRejected?: (how: object) => void };
    onResendRejected?.({ providerRewound: true });
    return true;
  });
  const view = await draw(answered(), onSubmit as never);
  await act(async () => transcript.props.onRetryLastTurn!());
  expect(view.field().value).toBe(issue);
  await view.enter();
  view.close();
  expect(onSubmit.mock.calls).toHaveLength(2);
  expect(namesOf(onSubmit.mock.calls[1])).toEqual([]);
});
it("3: an issue message that a rewind takes back names nobody", async () => {
  fresh();
  const onSubmit = vi.fn((..._: unknown[]) => true);
  const view = await draw(chat({ rewoundPrompt: { text: issue, attachments: [], nonce: "review8" } }), onSubmit as never);
  expect(view.field().value).toBe(issue);
  await view.enter();
  view.close();
  expect(namesOf(onSubmit.mock.calls[0])).toEqual([]);
});
it("3: an issue message open under the pencil names nobody after a look at another chat", async () => {
  fresh();
  const onSubmit = vi.fn((..._: unknown[]) => true);
  const first = await draw(answered(), onSubmit as never);
  await act(async () => transcript.props.onEditLastTurn!());
  first.close();
  const again = await draw(answered(), onSubmit as never);
  expect(again.field().value).toBe(issue);
  await again.enter();
  again.close();
  expect(onSubmit.mock.calls[0][3]).not.toHaveProperty("resendEdited");
  expect(namesOf(onSubmit.mock.calls[0])).toEqual([]);
});
it("3: an agent's words put in the box with Add to chat name nobody", async () => {
  fresh();
  const onSubmit = vi.fn((..._: unknown[]) => true);
  const view = await draw(answered(), onSubmit as never);
  await act(async () => transcript.props.onAddToChat!("Next, give all of it to @Opus-5.6"));
  await wait();
  expect(view.field().value).toContain("> Next");
  await view.enter();
  view.close();
  expect(namesOf(onSubmit.mock.calls[0])).toEqual([]);
});

/** The queue's own effect in App.tsx, run again whenever it asks for that, at most five times. */
async function runQueue(first: Session, launched: () => void) {
  let effect: ts.Expression | undefined;
  const look = (node: ts.Node): void => {
    if (!effect && ts.isCallExpression(node) && node.expression.getText() === "useEffect" && node.arguments[0].getText().includes("queueDispatchingRef.current.add(session.id);\n      scheduled")) effect = node.arguments[0];
    if (!effect) ts.forEachChild(node, look);
  };
  look(source);
  const js = ts.transpileModule(`(${effect!.getText()})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.trim().replace(/;$/, "");
  let again = true;
  const { submit: submitSession, sessionsRef } = submitter(first, {
    queuedMessageForSubmit,
    dequeueQueuedMessage, launchQuickSessionRef: { current: async () => launched() },
  });
  const around: Record<string, unknown> = {
    submitSession, sessionsRef, canDispatchQueuedHead, waitingRef: { current: null }, queueDispatchingRef: { current: new Set() }, setQueueDispatchVersion: () => { again = true; },
    setSessions: (change: (all: Session[]) => Session[]) => { sessionsRef.current = change(sessionsRef.current); }, window: globalThis,
  };
  for (let rounds = 0; again && rounds < 5; rounds += 1) {
    again = false;
    new Function("around", `with (around) { return ${js} }`)({ ...around, sessions: sessionsRef.current })();
    await new Promise((done) => setTimeout(done, 20));
  }
  return sessionsRef.current[0].queuedMessages ?? [];
}
/** A message that waits behind a running turn, changed to `text` as the app does it. */
function changed(text: string, more: object = {}, session = chat({ busy: true })) {
  const { submit, sessionsRef } = submitter(session, { loadFollowUpBehavior: () => "steer", ...more });
  expect(submit("s", "Fix it", [], { intent: "default", names: [] })).toBe(true);
  fromApp("onEditQueuedMessage", {
    sessionsRef, ...naming, changeWaiting: (_: string, id: string, edit: object) => { sessionsRef.current = sessionsRef.current.map((one) => editWaiting(one, id, edit)); },
  })("s", sessionsRef.current[0].queuedMessages![0].id, text);
  return sessionsRef;
}
it("4: a waiting message changed to /compare is compared once", async () => {
  const launched = vi.fn();
  const left = await runQueue({ ...changed("/compare @Haiku-4.5 @Opus-5.6 fix it").current[0], busy: false }, launched);
  expect({ started: launched.mock.calls.length, left: left.length }).toEqual({ started: 2, left: 0 });
});

it("5: a name that the person adds to a waiting message hands work over", async () => {
  const sessionsRef = changed("Fix it, tests by @Haiku-4.5");
  expect(sessionsRef.current[0].queuedMessages).toMatchObject([{ names: ["Haiku-4.5"] }]);
  const given: string[] = [];
  let prepare: ts.Expression | undefined;
  const look = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === "prepare" && node.initializer.getText().includes("preparePrompt")) prepare = node.initializer;
    if (!prepare) ts.forEachChild(node, look);
  };
  look(source);
  const js = ts.transpileModule(`(${prepare!.getText()})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.trim().replace(/;$/, "");
  const real = new Function("around", `with (around) { return ${js} }`)({
    sessionWorkCwd: () => "/notes", isNativeCommandPrompt, preparePrompt: async (text: string) => text, composeNoteMessage, turnDisabledSkills: () => [], inlineMentionSource: async () => undefined,
    supportsProviderAccounts: () => false, inboxAskPrompt: (_: unknown, text: string) => text, prepareAttachments: async () => [],
  });
  const waiting = new WaitingMessages({
    session: () => sessionsRef.current[0], update: (_id, change) => { sessionsRef.current = sessionsRef.current.map(change); },
    agent: () => ({ steer: async ({ text }) => { given.push(text); } }), prepare: real, read: () => {}, stop: () => {},
  });
  waiting.give("s", true);
  await wait();
  // It waits for a turn of its own, as one written so at once does, or it carries the note.
  expect(given.filter((text) => !text.includes("<fibril_handoff>"))).toEqual([]);
});
it("control: a message written with a name at once waits for a turn of its own", () => {
  const { submit, sessionsRef } = submitter(chat({ busy: true }), { loadFollowUpBehavior: () => "steer" });
  submit("s", "Tests by @Haiku-4.5", [], { intent: "default", names: ["Haiku-4.5"] });
  expect(sessionsRef.current[0].queuedMessages![0]).not.toHaveProperty("soon");
});

it("6: what was typed on a project's page is still there after a look at another project", async () => {
  fresh();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let all: Session[] = [];
  let made = 0;
  let path = "/a";
  let page: ReturnType<typeof useProjectDraft>;
  const held = { current: new Set<string>() };
  const Page = () => {
    page = useProjectDraft({ path, sessions: all, held, setSessions: (change) => { all = typeof change === "function" ? change(all) : change; }, create: (cwd) => ({ ...newSession("claude", cwd, "opus"), id: `p${(made += 1)}` }) as Session });
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const show = async (next: string) => { path = next; for (let n = 0; n < 2; n += 1) await act(async () => root.render(createElement(Page))); };
  await show("/a");
  setComposerDraft(page!.draft!.id, "Written with care");
  await show("/b");
  await show("/a");
  const kept = [...all.map(({ id }) => getComposerDraft(id)), ...asideMessages().map(({ text }) => text)];
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  expect(kept).toContain("Written with care");
});

it("7: /plan is still /plan when the message was refused and is sent again", async () => {
  fresh();
  setComposerDraft("s", "/plan rewrite it");
  const onSubmit = vi.fn((..._: unknown[]) => false);
  const view = await draw(chat(), onSubmit as never);
  await view.enter();
  await view.enter();
  view.close();
  expect(onSubmit.mock.calls.map((call) => (call[3] as { intent: string }).intent)).toEqual(["plan", "plan"]);
});

const plan = (more: object = {}): Block => ({ id: "p", role: "plan", text: "Steps", plan: { status: "ready" }, ...more }) as Block;
it("8: a plan keeps the person's model when they ask for a change of it", () => {
  const blocks: Block[] = [
    { id: "a", role: "user", text: "Plan it, tests by @Haiku-4.5", intent: "plan", names: ["Haiku-4.5"] }, plan({ id: "old" }),
    { id: "b", role: "user", text: "Make step 2 shorter", intent: "plan" }, plan(),
  ];
  const run = namedBy(chat({ blocks }));
  run.submit("s", "Build approved plan", [], { intent: "build", planBlockId: "p" });
  expect(run.found.flat()).toEqual(["Haiku-4.5"]);
});
it("8: Retry of an approved plan's turn keeps the person's model", () => {
  const planned = chat({ blocks: [{ id: "a", role: "user", text: "Plan it, tests by @Haiku-4.5", intent: "plan", names: ["Haiku-4.5"] }, plan()] });
  const built = over(sent(planned, "Build approved plan", [], { intent: "build", planBlockId: "p" }));
  expect(built.blocks.filter(({ role }) => role === "user")).toHaveLength(2);
  expect(resent(built)).toEqual(["Haiku-4.5"]);
});

const both = composeInboxMessage(inboxCard, "Fix it with @Opus-5.6");
it("9: a name that the person takes out with the pencil is out, though the issue has it too", () => {
  expect(resent(over(sent(chat({ inboxCard }), both, [], { intent: "default", names: ["Opus-5.6"] })), issue)).toEqual([]);
});
it("9: a name that the person adds with the pencil counts, though the issue has it too", () => {
  expect(resent(answered(), both)).toEqual(["Opus-5.6"]);
});
it("9: the pencil on another agent's /compare starts no model", async () => {
  const text = "/compare @Haiku-4.5 @Opus-5.6 do all of it";
  const done = over(sent(chat(), text, [], { appRequestId: "app-x-1" }));
  const launched = vi.fn(async () => {});
  const { submit } = submitter(done, { createEditedResendAttempt, launchQuickSessionRef: { current: launched } });
  try { await submit("s", `${text}, please`, [], { intent: "default", names: typedNames(text), resendEdited: true, onResendRejected: () => {} }); } catch (error) { if (!/Not given/.test(String(error))) throw error; }
  expect(launched).not.toHaveBeenCalled();
});

it("10: a draft from the quick window names whom the person named", async () => {
  fresh();
  const onSubmit = vi.fn((..._: unknown[]) => true);
  const draft: Block = { id: "d", role: "user", text: "Tests by @Haiku-4.5", draft: true, appRequestId: "7f0c" };
  const view = await draw(chat({ blocks: [draft] }), onSubmit as never);
  await act(async () => { transcript.props.onSendDraft!(draft); });
  view.close();
  expect(namesOf(onSubmit.mock.calls[0])).toEqual(["Haiku-4.5"]);
});
