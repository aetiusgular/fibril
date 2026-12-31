import {
  validateOrchestrationSettings,
  type OrchestrationProposal,
  type ProposedTask,
  type WhoAnswers,
} from "./orchestrationPlan";

/** What a person can change on a card. Files and order stay the lead's. */
export type CardEdit = {
  maxWorkers: number;
  answers?: WhoAnswers;
  tasks: Pick<
    ProposedTask,
    "id" | "title" | "prompt" | "harness" | "model" | "modelSettings"
  >[];
};

export const cardEdit = ({ settings, tasks }: OrchestrationProposal): CardEdit => ({
  maxWorkers: settings.maxWorkers,
  ...(settings.answers ? { answers: settings.answers } : {}),
  tasks: tasks.map(({ id, title, prompt, harness, model, modelSettings }) => ({
    id,
    title,
    prompt,
    harness,
    model,
    ...(modelSettings ? { modelSettings } : {}),
  })),
});

export function editProposal(
  proposal: OrchestrationProposal,
  edit: CardEdit,
): OrchestrationProposal {
  return {
    ...proposal,
    settings: validateOrchestrationSettings({
      ...proposal.settings,
      maxWorkers: edit.maxWorkers,
      answers: edit.answers,
    }),
    tasks: proposal.tasks.map((task) => ({
      ...task,
      ...edit.tasks.find((entry) => entry.id === task.id),
    })),
  };
}
