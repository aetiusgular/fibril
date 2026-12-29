import * as codex from "../src/integrations/harness/providers/codex/codex";
import * as claude from "../src/integrations/harness/providers/claude/claude";
import * as cursor from "../src/integrations/harness/providers/cursor/cursor";
import * as grok from "../src/integrations/harness/providers/grok/grok";
import * as opencode from "../src/integrations/harness/providers/opencode/opencode";
import * as pi from "../src/integrations/harness/providers/pi/pi";
import * as omp from "../src/integrations/harness/providers/omp/omp";
import * as fx from "../src/integrations/harness/providers/fx/fx";
import * as hermes from "../src/integrations/harness/providers/hermes/hermes";
import * as antigravity from "../src/integrations/harness/providers/antigravity/antigravity";
import * as devin from "../src/integrations/harness/providers/devin/devin";
import type {
  SendTurnInput,
  SteerTurnInput,
  CompactContextInput,
  ApprovalDecision,
  HarnessToolAccess,
} from "../src/integrations/harness/core/types";
import type { UserQuestionReply } from "../src/features/sessions/model/userQuestion";
import type { RemoteProvider } from "../src/features/connections/model/protocol";
import type { GeneratedSessionTitle } from "../src/features/sessions/model/sessionTitle";
import {
  helperBranchName,
  helperTitle,
  type HelperRoute,
} from "../src/integrations/harness/core/helperPrompt";
import {
  registerHarness,
  type HarnessAdapter,
} from "../src/integrations/harness/core/registry";
import { runCodexTextPrompt } from "../src/integrations/harness/providers/codex/codexText";
import { runClaudeTextPrompt } from "../src/integrations/harness/providers/claude/claudeText";
import { runCursorTextPrompt } from "../src/integrations/harness/providers/cursor/cursorText";
import { runGrokTextPrompt } from "../src/integrations/harness/providers/grok/grokText";
import { runOpenCodeTextPrompt } from "../src/integrations/harness/providers/opencode/opencodeText";
import {
  runOmpTextPrompt,
  runPiTextPrompt,
} from "../src/integrations/harness/providers/pi/piText";
import {
  PI_FLAVOR,
  OMP_FLAVOR,
} from "../src/integrations/harness/providers/pi/piFlavor";
import {
  ompCommandProvider,
  respondQuestion as respondPiQuestion,
} from "../src/integrations/harness/providers/pi/piFamily";
import { discoverPiSkills } from "../src/integrations/harness/providers/pi/piSkills";

/** The chat that a title or a branch name is for, and its first message. */
export type NameInput = {
  sessionId: string;
  cwd: string;
  message: string;
  model: string;
  modelSettings?: Record<string, string>;
};

export interface HostProvider {
  send(input: SendTurnInput): Promise<void>;
  compact?(input: CompactContextInput): Promise<void>;
  cancel(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  /** Takes a message into the running turn. Absent where the agent cannot. */
  steer?(input: SteerTurnInput): Promise<void>;
  /** See `HarnessAdapter`. */
  withdraw?(id: string, messageId: string): Promise<boolean>;
  hurry?(id: string, messageId: string): Promise<boolean>;
  bind(id: string, providerId: string, cwd: string): void;
  approve(id: string, request: number, decision: ApprovalDecision): void;
  /** Hands a running turn what the chat may do without asking. */
  setToolAccess?(id: string, access?: HarnessToolAccess): void;
  answer(id: string, request: number, reply: UserQuestionReply): void;
  generateTitle?(input: NameInput): Promise<GeneratedSessionTitle | null>;
  generateBranchName?(input: NameInput): Promise<string | null>;
}

/**
 * Titles and branch names come from the model the chat runs on, as in the
 * app. Another local model would push that one out of memory first.
 */
function names(
  harness: RemoteProvider,
  runTextPrompt: NonNullable<HarnessAdapter["runTextPrompt"]>,
  commands?: HarnessAdapter["commands"],
): Pick<HostProvider, "generateTitle" | "generateBranchName"> {
  registerHarness({
    id: harness,
    live: true,
    runTextPrompt,
    commands,
  } as unknown as HarnessAdapter);
  const route = (input: NameInput): HelperRoute => ({
    kind: "route",
    harness,
    modelId: input.model,
    modelSettings: input.modelSettings,
    sessionId: input.sessionId,
  });
  return {
    generateTitle: (input) => helperTitle(route(input), input),
    generateBranchName: (input) =>
      helperBranchName(route(input), input.cwd, input.message),
  };
}

export const hostProviders: Record<RemoteProvider, HostProvider> = {
  codex: {
    send: codex.sendCodexTurn,
    compact: codex.compactCodexContext,
    steer: codex.steerCodexTurn,
    cancel: codex.cancelCodexTurn,
    stop: codex.forgetCodexSession,
    bind: codex.bindCodexSession,
    approve: codex.respondCodexApproval,
    setToolAccess: codex.setCodexToolAccess,
    answer: codex.respondCodexQuestion,
    ...names("codex", runCodexTextPrompt),
  },
  claude: {
    send: claude.sendClaudeTurn,
    compact: claude.compactClaudeContext,
    steer: claude.steerClaudeTurn,
    withdraw: claude.withdrawClaudeSteer,
    hurry: claude.hurryClaudeSteer,
    cancel: claude.cancelClaudeTurn,
    stop: claude.forgetClaudeSession,
    bind: claude.bindClaudeSession,
    approve: claude.respondClaudeApproval,
    setToolAccess: claude.setClaudeToolAccess,
    answer: claude.respondClaudeQuestion,
    ...names("claude", runClaudeTextPrompt),
  },
  cursor: {
    send: cursor.sendCursorTurn,
    steer: cursor.steerCursorTurn,
    cancel: cursor.cancelCursorTurn,
    stop: cursor.forgetCursorSession,
    bind: cursor.bindCursorSession,
    approve: cursor.respondCursorApproval,
    answer: cursor.respondCursorQuestion,
    ...names("cursor", runCursorTextPrompt),
  },
  grok: {
    send: grok.sendGrokTurn,
    compact: grok.compactGrokContext,
    cancel: grok.cancelGrokTurn,
    stop: grok.forgetGrokSession,
    bind: grok.bindGrokSession,
    approve: grok.respondGrokApproval,
    answer: grok.respondGrokQuestion,
    ...names("grok", runGrokTextPrompt),
  },
  opencode: {
    send: opencode.sendOpenCodeTurn,
    compact: opencode.compactOpenCodeContext,
    steer: opencode.steerOpenCodeTurn,
    cancel: opencode.cancelOpenCodeTurn,
    stop: opencode.forgetOpenCodeSession,
    bind: opencode.bindOpenCodeSession,
    approve: opencode.respondOpenCodeApproval,
    answer: opencode.respondOpenCodeQuestion,
    ...names("opencode", runOpenCodeTextPrompt),
  },
  pi: {
    send: pi.sendPiTurn,
    compact: pi.compactPiContext,
    steer: pi.steerPiTurn,
    withdraw: pi.withdrawPiSteer,
    hurry: pi.hurryPiSteer,
    cancel: pi.cancelPiTurn,
    stop: pi.forgetPiSession,
    bind: pi.bindPiSession,
    approve: pi.respondPiApproval,
    setToolAccess: pi.setPiToolAccess,
    answer: (id, request, reply) =>
      respondPiQuestion(PI_FLAVOR, id, request, reply),
    ...names("pi", runPiTextPrompt, {
      discover: ({ cwd }) => discoverPiSkills(cwd),
    }),
  },
  omp: {
    send: omp.sendOmpTurn,
    compact: omp.compactOmpContext,
    steer: omp.steerOmpTurn,
    cancel: omp.cancelOmpTurn,
    stop: omp.forgetOmpSession,
    bind: omp.bindOmpSession,
    approve: omp.respondOmpApproval,
    answer: (id, request, reply) =>
      respondPiQuestion(OMP_FLAVOR, id, request, reply),
    ...names("omp", runOmpTextPrompt, ompCommandProvider),
  },
  fx: {
    send: fx.sendFxTurn,
    cancel: fx.cancelFxTurn,
    stop: fx.forgetFxSession,
    bind: fx.bindFxSession,
    approve: fx.respondFxApproval,
    answer: unsupportedQuestion,
  },
  hermes: {
    send: hermes.sendHermesTurn,
    steer: hermes.steerHermesTurn,
    cancel: hermes.cancelHermesTurn,
    stop: hermes.forgetHermesSession,
    bind: hermes.bindHermesSession,
    approve: hermes.respondHermesApproval,
    answer: unsupportedQuestion,
  },
  antigravity: {
    send: antigravity.sendAntigravityTurn,
    cancel: antigravity.cancelAntigravityTurn,
    stop: antigravity.forgetAntigravitySession,
    bind: antigravity.bindAntigravitySession,
    approve: antigravity.respondAntigravityApproval,
    answer: unsupportedQuestion,
  },
  devin: {
    send: devin.sendDevinTurn,
    compact: devin.compactDevinContext,
    cancel: devin.cancelDevinTurn,
    stop: devin.forgetDevinSession,
    bind: devin.bindDevinSession,
    approve: devin.respondDevinApproval,
    answer: unsupportedQuestion,
    generateTitle: ({ sessionId }) =>
      devin
        .waitForDevinSessionTitle(sessionId)
        .then((title) => (title ? { title, workItem: null } : null)),
  },
};

function unsupportedQuestion(): never {
  throw new Error("This provider does not support questions");
}
