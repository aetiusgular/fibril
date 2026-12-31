import type { Block } from "../../sessions/model/session";
import { cardEdit, editProposal, type CardEdit } from "./orchestrationCard";
import type { OrchestrationProposal, WhoAnswers } from "./orchestrationPlan";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { OrchestrationRun, WorkerAsk } from "./orchestrationState";

const GOING_MS = 2_000;
const RESTING_MS = 15_000;
const TYPING_MS = 500;

/** Sends `orchestration.run` to the machine that a chat lives on. */
export type AskMachine = (params: Record<string, unknown>) => Promise<unknown>;
type State = { tag: string; same?: true; run?: (OrchestrationRun & { asks?: WorkerAsk[] }) | null };

/**
 * What the assignment cards of one chat on a machine do. The run is there and
 * goes on without this app, so its state is asked for while a card is shown.
 */
export function machineOrchestration(ask: AskMachine, mayAnswer = false) {
  let runs: (OrchestrationRun & { asks?: WorkerAsk[] })[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const tags = new Map<string, string | undefined>();
  /** Changes to a card that its chat does not have back from the machine yet. */
  const drafts = new Map<
    string,
    { edit: CardEdit; saved: boolean; timer?: ReturnType<typeof setTimeout> }
  >();
  const show = (next: typeof runs) => {
    runs = next;
    for (const listener of listeners) listener();
  };
  const look = async (sessionId: string) => {
    const state = (await ask({ action: "state", sessionId, tag: tags.get(sessionId) })) as State;
    if (state.same) return;
    tags.set(sessionId, state.tag);
    show([
      ...runs.filter((run) => run.leadId !== sessionId),
      ...(state.run ? [state.run] : []),
    ]);
  };
  // A machine that is away is asked again: the chat itself says that it is.
  const lookAll = async () => {
    await Promise.allSettled([...tags.keys()].map(look));
    clearTimeout(timer);
    if (!listeners.size) return;
    timer = setTimeout(
      () => void lookAll(),
      runs.some((run) => run.status === "active") ? GOING_MS : RESTING_MS,
    );
  };
  const act = async (action: string, sessionId: string, more = {}) => {
    await ask({ action, sessionId, ...more });
    tags.set(sessionId, undefined);
    await lookAll();
  };
  return {
    runs: {
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        if (tags.size) void lookAll();
        return () => {
          listeners.delete(listener);
          if (!listeners.size) clearTimeout(timer);
        };
      },
      snapshot: () => runs,
      hydrate: async (leadId: string) => {
        if (!tags.has(leadId)) tags.set(leadId, undefined);
        await lookAll();
      },
    },
    proposal(block: Block): OrchestrationProposal {
      const card = block.orchestration!;
      const draft = drafts.get(block.id);
      if (!draft || card.status !== "ready") return card;
      const shown = editProposal(card, draft.edit);
      if (draft.saved && JSON.stringify(cardEdit(shown)) === JSON.stringify(cardEdit(card)))
        drafts.delete(block.id);
      return shown;
    },
    update(sessionId: string, blockId: string, proposal: OrchestrationProposal) {
      clearTimeout(drafts.get(blockId)?.timer);
      const draft = {
        edit: cardEdit(proposal),
        saved: false,
        timer: setTimeout(() => {
          saving = saving
            .then(() => ask({ action: "update", sessionId, blockId, ...draft.edit }))
            .then(() => void (draft.saved = true))
            // Confirming sends it once more, and says what is wrong.
            .catch((error) => console.debug("[fibril] assignment card", error));
        }, TYPING_MS),
      };
      drafts.set(blockId, draft);
      show([...runs]);
    },
    async confirm(sessionId: string, blockId: string) {
      const draft = drafts.get(blockId);
      clearTimeout(draft?.timer);
      await saving;
      await ask({ action: "confirm", sessionId, blockId, ...draft?.edit });
      drafts.delete(blockId);
      tags.set(sessionId, undefined);
      await lookAll();
    },
    retry: async (sessionId: string, blockId: string) => {
      await ask({ action: "retry", sessionId, blockId, commandId: crypto.randomUUID() });
    },
    resume: (sessionId: string) => act("resume", sessionId),
    stop: (sessionId: string) => act("stop", sessionId),
    open: () => {},
    ...(mayAnswer
      ? {
          asks: (sessionId: string) =>
            runs.find((run) => run.leadId === sessionId)?.asks ?? [],
          answers: (sessionId: string, who: WhoAnswers | undefined) =>
            act("answers", sessionId, { who }),
          decide: (sessionId: string, { taskId, requestId }: WorkerAsk, answer: "allow" | "deny" | UserQuestionReply) =>
            act("decide", sessionId, { taskId, requestId, answer }),
        }
      : {}),
  };
}
