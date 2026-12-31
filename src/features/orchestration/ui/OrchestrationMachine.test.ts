// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false, convertFileSrc: (path: string) => path }));

import { ModelSourceContext, type ModelSource } from "../../sessions/ui/modelSource";
import type { AgentModel } from "../../sessions/model/models";
import { proposalBlock, type OrchestrationProposal } from "../model/orchestrationPlan";
import type { OrchestrationRun, OrchestrationTask } from "../model/orchestrationState";
import { OrchestrationActions } from "./OrchestrationActions";
import { OrchestrationPreview } from "./OrchestrationPreview";
import { useMachineOrchestration } from "./useMachineOrchestration";

const there: AgentModel = {
  id: "codex:there",
  harness: "codex",
  name: "Only There",
  settings: [{ id: "reasoningEffort", label: "Reasoning", kind: "select", value: "high", options: [{ value: "high", label: "Very High" }] }],
} as AgentModel;
const source: ModelSource = {
  id: "remote",
  modelsFor: () => [there],
  resolve: () => there,
  find: (id) => (id === there.id ? there : undefined),
  available: () => true,
  probed: () => true,
  refresh: () => {},
};
const proposal = (extra: Partial<OrchestrationProposal> = {}): OrchestrationProposal => ({
  version: 1,
  leadId: "lead",
  cwd: "/repo",
  request: "Improve",
  author: { harness: "codex", model: "codex:there", name: "Only There" },
  settings: { maxWorkers: 2, choices: [{ harness: "codex", model: "codex:there", name: "Only There" }] },
  status: "ready",
  title: "Improve it",
  summary: "",
  tasks: [{ id: "t1", title: "First", prompt: "Do", harness: "codex", model: "codex:there", files: ["a"], dependsOn: [] }],
  ...extra,
});
const runOf = (extra: Partial<OrchestrationRun> = {}): OrchestrationRun =>
  ({ leadId: "lead", proposalId: "card", status: "active", tasks: [{ id: "x", assignmentId: "t1", status: "running" } as OrchestrationTask], ...extra }) as OrchestrationRun;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  invoke.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

type Ask = Parameters<typeof useMachineOrchestration>[0];
function Chat({ ask, card, old }: { ask: Ask; card: OrchestrationProposal; old?: boolean }) {
  const actions = useMachineOrchestration(ask, "lead", !old);
  return createElement(
    ModelSourceContext.Provider,
    { value: source },
    createElement(OrchestrationActions.Provider, { value: actions }, createElement(OrchestrationPreview, { block: { ...proposalBlock("card", card), streaming: false } })),
  );
}
const show = async (ask: Ask, card = proposal()) => act(async () => root.render(createElement(Chat, { ask, card })));
const button = (label: string) => [...container.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label);

describe("an assignment card of a chat on a machine", () => {
  it("shows the machine's models and starts the run there, with nothing asked of this computer", async () => {
    let run: OrchestrationRun | null = null;
    const ask = vi.fn(async ({ action }: Record<string, unknown>) => {
      if (action === "confirm") run = runOf();
      return action === "state" ? { tag: String(run?.status), run } : {};
    });
    await show(ask);
    expect(container.textContent).toContain("Only There · Very High");
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Details for First"]')!.click());
    const title = container.querySelector<HTMLInputElement>('[aria-label="Title for task 1"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Better");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(title.value).toBe("Better");
    await act(async () => button("Confirm & start")!.click());
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ action: "confirm", sessionId: "lead", blockId: "card", tasks: [expect.objectContaining({ title: "Better" })] }));
    expect(container.textContent).toContain("running");
    expect(button("View agents")).toBeUndefined();
    expect(button("Resume")).toBeUndefined();
    await act(async () => button("Stop")!.click());
    expect(ask).toHaveBeenCalledWith({ action: "stop", sessionId: "lead" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("says why a run is paused, and resumes it", async () => {
    const run = runOf({ status: "paused", error: "Run interrupted", tasks: [{ id: "x", assignmentId: "t1", status: "blocked", error: "First wrote elsewhere" } as OrchestrationTask] });
    const ask = vi.fn(async ({ action }: Record<string, unknown>) => {
      if (action === "resume") throw new Error("Stop it before resuming orchestration.");
      return { tag: "p", run };
    });
    await show(ask, proposal({ status: "approved" }));
    expect(container.textContent).toContain("Run interrupted");
    expect(container.textContent).toContain("First wrote elsewhere");
    await act(async () => button("Resume")!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Stop it before resuming orchestration.");
  });

  it("offers nothing where the machine's program is too old", async () => {
    await show(null);
    expect(button("Confirm & start")!.disabled).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("who answers the workers", () => {
  it("is chosen on the card before the start, and is not offered by an older program", async () => {
    const ask = vi.fn(async ({ action }: Record<string, unknown>) => (action === "state" ? { tag: "none", run: null } : {}));
    await show(ask);
    await act(async () => button("You")!.click());
    await act(async () => button("Confirm & start")!.click());
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ action: "confirm", answers: "you" }));
    await act(async () => root.render(createElement(Chat, { ask, card: proposal(), old: true })));
    expect(button("You")).toBeUndefined();
  });

  it("shows what a worker asks, sends the answer, and can give it back to the lead", async () => {
    const asks = [{ taskId: "x", title: "First", kind: "approval" as const, requestId: 7, label: "Run", detail: "rm -rf build" }];
    const ask = vi.fn(async ({ action }: Record<string, unknown>) => (action === "state" ? { tag: "a", run: { ...runOf({ answers: "you" }), asks } } : {}));
    await show(ask, proposal({ status: "approved" }));
    expect(container.querySelector("[data-worker-ask]")?.textContent).toContain("rm -rf build");
    await act(async () => button("Allow once")!.click());
    expect(ask).toHaveBeenCalledWith({ action: "decide", sessionId: "lead", taskId: "x", requestId: 7, answer: "allow" });
    await act(async () => button("Lead")!.click());
    expect(ask).toHaveBeenCalledWith({ action: "answers", sessionId: "lead", who: undefined });
  });
});
