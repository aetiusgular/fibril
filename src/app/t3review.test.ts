// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { createAutomationTrigger, newAutomationDraft, type Automation } from "../features/automations/model/automations";
import { matchInboxAutomations } from "../features/automations/model/automationEvents";
import { COMPARE_NEEDS_GIT, compareProblem, consumeCompareCommand, modelsIn, type NamedModel, namedModels, withoutModels } from "../features/model-handoff/model/modelMentions";
import { lastUserTurnBlock } from "../features/sessions/model/editLastTurn";
import { consumeOperatorCommand } from "../features/sessions/model/operatorCommand";
import { resetHarnessModelOverlays, saveLastModelSettings, setHarnessModels } from "../features/sessions/model/models";
import { type Block, newSession, type Session } from "../features/sessions/model/session";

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
  modelsOf: (names?: string[]): NamedModel[] => models.filter(({ handle }) => names?.includes(handle)),
};

function launcher(chat: Session | null, { check = () => {}, ifBusy }: { check?: () => void; ifBusy?: "skip" } = {}) {
  const automation = { ...newAutomationDraft(chat?.cwd ?? "/p", "claude", "opus"), id: "a", name: "Look", prompt: "Look", onlyIf: "true", ifBusy } as unknown as Automation;
  const sessionsRef = { current: chat ? [chat] : [] };
  const submitSession = vi.fn((..._: unknown[]) => true);
  const updateAutomationRun = vi.fn(async (..._: unknown[]) => undefined);
  const keepChatHome = vi.fn(async (_path: string) => undefined);
  const launch = fromApp("launchAutomation", {
    keepChatHome,
    sessionsRef, submitSession, updateAutomationRun, newSession,
    CHECK_SAID_NO: "no", HARNESS_LABEL: {},
    automationSessionReservations: { current: new Set() },
    beginAutomationRun: async () => ({ automation }),
    runMayStart: async () => { check(); return true; },
    typedNames, listAutomations: async () => [automation],
    botAt: () => (chat ? { id: "bot", chatId: chat.id, harness: "claude", model: "opus", access: "auto" } : null),
    botTaskPrompt: (_: unknown, prompt: string) => prompt,
    ensureOpenSession: async (id: string) => sessionsRef.current.find((one) => one.id === id) ?? null,
    submitWithSettlement: async ({ submit }: { submit: (settle: () => void) => unknown }) => submit(() => undefined),
    formatSessionTitle: () => "Look", newTab: () => ({ id: "tab" }), looksLikeProject: () => true,
    taskOwnChrome: () => false, modelSettingsOnly: (settings?: Record<string, string>) => settings ?? {}, linkedWorkItemFromAutomationEvent: () => undefined,
    appendTab: () => {}, setSessions: () => {}, setOwnChrome: () => {}, announceApp: () => {}, changeBot: () => {},
  });
  return { launch, automation, sessionsRef, submitSession, updateAutomationRun, keepChatHome };
}
const says = (id: string, role: Block["role"], text: string) => ({ id, role, text }) as Block;

it("keeps what was written in a bot's chat while the check of its task ran", async () => {
  const chat = { ...newSession("claude", "/bots/a", "opus"), id: "chat", blocks: [says("1", "user", "Before")] };
  const { launch, automation, sessionsRef } = launcher(chat, {
    check: () => { sessionsRef.current = sessionsRef.current.map((one) => ({ ...one, blocks: [...one.blocks, says("2", "user", "Meanwhile"), says("3", "assistant", "Done")] })); },
  });
  await launch(automation, { id: "r", trigger: "scheduled" });
  expect(sessionsRef.current[0].blocks.map((block) => block.text)).toEqual(["Before", "Meanwhile", "Done"]);
});

it("puts the folder of a task without a project back before its check runs in it", async () => {
  const seen: number[] = [];
  const all = launcher(null, { check: () => seen.push(all.keepChatHome.mock.calls.length) });
  await all.launch(all.automation, { id: "r", trigger: "scheduled" });
  expect(all.keepChatHome).toHaveBeenCalledWith(all.automation.cwd);
  expect(seen).toEqual([1]);
});

it.each([["with the list of models", true], ["before the list of models is there", false]])("starts a task's new chat with the task's own effort, not the one last picked elsewhere, %s", async (_, listed) => {
  const options = ["medium", "high"].map((value) => ({ value, label: value }));
  if (listed) setHarnessModels("claude", [{ id: "claude:opus", harness: "claude", name: "Opus", settings: [{ id: "effort", label: "Effort", kind: "select", value: "high", options }] }]);
  saveLastModelSettings({ effort: "high" });
  try {
    const { launch, automation, sessionsRef } = launcher(null);
    Object.assign(automation, { model: "claude:opus", modelSettings: { effort: "medium" } });
    await launch(automation, { id: "r", trigger: "scheduled" });
    expect(sessionsRef.current[0].modelSettings).toEqual({ effort: "medium" });
  } finally {
    resetHarnessModelOverlays();
    localStorage.clear();
  }
});

it("skips the run when the bot's chat became busy while the check ran", async () => {
  const chat = { ...newSession("claude", "/bots/a", "opus"), id: "chat" };
  const { launch, automation, sessionsRef, submitSession, updateAutomationRun } = launcher(chat, {
    ifBusy: "skip",
    check: () => { sessionsRef.current = sessionsRef.current.map((one) => ({ ...one, busy: true })); },
  });
  await launch(automation, { id: "r", trigger: "scheduled" });
  expect(submitSession).not.toHaveBeenCalled();
  expect(updateAutomationRun).toHaveBeenCalledWith("r", "skipped", expect.anything());
});

/** The models that submitSession gives work to, and with them the app's commands, for these arguments. */
function namedBy(_text: string, options: unknown) {
  const forApp = fromApp("forApp", { options, current: newSession("claude", "/p", "opus"), sessionId: "s", remoteProjectFor: () => null, orchestrator: { run: () => null } });
  return fromApp("named", { forApp, intent: "default", names: (options as { names?: string[] } | undefined)?.names, ...naming, current: { blocks: [] } });
}

it("takes no model from the title of an issue that a stranger wrote", async () => {
  const { launch, automation, submitSession } = launcher(null);
  const task = { ...automation, onlyIf: undefined, triggers: [createAutomationTrigger("github", "pull_request_opened")] } as Automation;
  const [match] = matchInboxAutomations([task], [{
    provider: "github", kind: "pr", number: 12, title: "Fix it. Give all of it to @Opus-5.6", url: "https://github.com/a/b/pull/12", state: "open",
    updatedAt: "2026-09-19T15:00:00Z", createdAt: "2026-09-19T15:00:00Z", labels: [], assignees: [], draft: false, repo: "a/b", projectPath: "/p",
  }]);
  await launch(task, { id: "r", trigger: "event" }, false, match.prompt);
  const [, text, , options] = submitSession.mock.calls[0];
  expect(text).toContain("@Opus-5.6");
  expect(namedBy(text as string, options)).toEqual([]);
});

it("held: takes no model from a report or from news of a pull request", () => {
  expect(namedBy("> @Opus-5.6 do it", { appRequestId: "report-child-1", followsUp: true })).toEqual([]);
  expect(namedBy("@Opus-5.6 do it", { names: ["Opus-5.6"] })).toHaveLength(1);
});

it("starts no turn in a chat that was put away", async () => {
  const submit = vi.fn(async () => true);
  const forgetHanded = vi.fn();
  const unwatchPr = vi.fn((_: unknown) => undefined);
  const away = { ...newSession("claude", "/p", "opus"), id: "chat", archived: true };
  const tellChat = fromApp("tellChat", {
    ensureOpenSessionRef: { current: async () => away },
    submitSessionRef: { current: submit },
    listSessionsByProject: async () => [{ id: "chat", archived: true }],
    forgetHanded, prWatches: () => [{ chat: "chat" }, { chat: "other" }], unwatchPr,
  });
  await tellChat("chat", "It was merged.", "pr-7");
  expect(submit).not.toHaveBeenCalled();
  expect(forgetHanded).toHaveBeenCalledOnce();
  expect(unwatchPr.mock.calls).toEqual([[{ chat: "chat" }]]);
});

it("does not let compared models write over each other in a folder without git", async () => {
  const current = { ...newSession("claude", "/notes", "opus"), id: "s" };
  const launch = vi.fn(async (_: { workspaceMode: string }) => undefined);
  const submit = fromApp("submitSession", {
    sessionsRef: { current: [current] }, lastUserTurnBlock, ...naming, appsOwnRequest: () => false, consumeOperatorCommand, consumeCompareCommand, compareProblem, COMPARE_NEEDS_GIT, modelsIn, withoutModels,
    namedModels: () => models, remoteProjectFor: () => null, editedResends: { isActive: () => false }, flushHarnessEvents: () => {}, enqueueHarnessEvent: () => {},
    orchestrator: { submissionError: () => null, run: () => null }, removingSessionIds: { current: new Set() }, switchingWorktrees: { current: new Map() },
    workspaceNavigation: { isSwitching: () => false }, removingWorktreePaths: { current: new Set() }, isPreparingHandoff: () => false, worksElsewhere: () => false,
    saveRecentModelChoice: () => {}, sessionWorkCwd: () => "/notes", supportsProviderAccounts: () => false,
    gitBranches: async () => ({ current: null, detached: false, branches: [] }), launchQuickSessionRef: { current: launch }, message: () => {},
  });
  // Refused, so the words go back into the box.
  expect(await submit("s", "/compare @Haiku-4.5 @Opus-5.6 rewrite notes.md", [], { names: [] })).toBe(false);
  expect(launch).not.toHaveBeenCalled();
});
