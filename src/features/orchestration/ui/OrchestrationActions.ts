import { createContext } from "react";
import type { OrchestrationProposal, WhoAnswers } from "../model/orchestrationPlan";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { OrchestrationRun, WorkerAsk } from "../model/orchestrationState";
import type { Block, HarnessId } from "../../sessions/model/session";

export type OrchestrationWorkerDetail = {
  sessionId: string;
  leadId: string;
  title: string;
  harness: HarnessId;
};

/**
 * The lead's sidebar card lists workers. Approvals go to the lead, or to the
 * user where the card says so; `openDetails` is the one way to watch a worker's transcript.
 */
export const OrchestrationWorkers = createContext<{
  selectedId: string | null;
  inspect(sessionId: string | null): void;
  /**
   * Open this worker beside its lead, for when the card's model line is not
   * enough. Absent wherever the card renders without a workspace behind it.
   */
  openDetails?(worker: OrchestrationWorkerDetail): void;
}>({ selectedId: null, inspect: () => {} });

// Shared by transcript cards in both ordinary and split session panes.
export const OrchestrationActions = createContext<{
  update(
    leadId: string,
    blockId: string,
    proposal: OrchestrationProposal,
  ): void;
  confirm(leadId: string, blockId: string): Promise<void>;
  retry(leadId: string, blockId: string): void | Promise<void>;
  open(sessionId: string): void;
  /** Open every worker of a run as tabs beside the lead, not sidebar rows. */
  openAgents?(workers: OrchestrationWorkerDetail[]): void;
  /** Where the runs are when they are not on this computer. */
  runs?: {
    subscribe(listener: () => void): () => void;
    snapshot(): OrchestrationRun[];
    hydrate(leadId: string): Promise<void>;
  };
  /** The card with changes that are still on their way. */
  proposal?(block: Block): OrchestrationProposal;
  resume?(leadId: string): Promise<void>;
  stop?(leadId: string): Promise<void>;
  /** What workers wait for, when the person answers them. */
  asks?(leadId: string): WorkerAsk[];
  /** Changes who answers workers in a run that goes on. */
  answers?(leadId: string, who: WhoAnswers | undefined): Promise<void>;
  decide?(
    leadId: string,
    ask: WorkerAsk,
    answer: "allow" | "deny" | UserQuestionReply,
  ): Promise<void>;
} | null>(null);
