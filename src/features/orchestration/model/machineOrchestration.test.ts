import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../sessions/model/session";
import { machineOrchestration } from "./machineOrchestration";
import { proposalBlock, type OrchestrationProposal } from "./orchestrationPlan";
import type { OrchestrationRun } from "./orchestrationState";

const card = (extra: Partial<OrchestrationProposal> = {}): OrchestrationProposal => ({
  version: 1,
  leadId: "lead",
  cwd: "/repo",
  request: "Improve",
  author: { harness: "codex", model: "codex:one", name: "One" },
  settings: { maxWorkers: 2, choices: [{ harness: "codex", model: "codex:one", name: "One" }] },
  status: "ready",
  title: "Improve",
  summary: "",
  tasks: [{ id: "t1", title: "First", prompt: "Do", harness: "codex", model: "codex:one", files: ["a"], dependsOn: [] }],
  ...extra,
});
const block = (extra?: Partial<OrchestrationProposal>): Block => proposalBlock("card", card(extra));
const run = (status: OrchestrationRun["status"]) => ({ leadId: "lead", status, tasks: [] }) as unknown as OrchestrationRun;
const retitled = (title: string) => card({ tasks: [{ ...card().tasks[0], title }] });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("the orchestration of a chat on a machine", () => {
  it("reads the run only while somebody looks, and more often while it goes", async () => {
    let status: OrchestrationRun["status"] = "active";
    const ask = vi.fn(async ({ tag }: Record<string, unknown>) => (tag === status ? { tag, same: true } : { tag: status, run: run(status) }));
    const { runs } = machineOrchestration(ask);
    const heard = vi.fn();
    const off = runs.subscribe(heard);
    expect(ask).not.toHaveBeenCalled();
    await runs.hydrate("lead");
    expect(runs.snapshot()).toMatchObject([{ status: "active" }]);
    const seen = runs.snapshot();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(ask).toHaveBeenLastCalledWith({ action: "state", sessionId: "lead", tag: "active" });
    expect(runs.snapshot()).toBe(seen);
    expect(heard).toHaveBeenCalledTimes(1);
    status = "paused";
    await vi.advanceTimersByTimeAsync(2_000);
    expect(runs.snapshot()).toMatchObject([{ status: "paused" }]);
    const asked = ask.mock.calls.length;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(ask).toHaveBeenCalledTimes(asked);
    off();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(asked);
  });

  it("keeps asking after the machine was away", async () => {
    const ask = vi.fn(async (): Promise<unknown> => ({ tag: "a", run: run("active") })).mockRejectedValueOnce(new Error("Offline"));
    const { runs } = machineOrchestration(ask);
    runs.subscribe(() => {});
    await runs.hydrate("lead");
    expect(runs.snapshot()).toEqual([]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(runs.snapshot()).toHaveLength(1);
  });

  it("shows what was typed at once, and sends it when the typing stops", async () => {
    const ask = vi.fn(async (_: Record<string, unknown>): Promise<unknown> => ({}));
    const actions = machineOrchestration(ask);
    const before = actions.runs.snapshot();
    actions.update("lead", "card", retitled("F"));
    actions.update("lead", "card", retitled("Fine"));
    expect(actions.runs.snapshot()).not.toBe(before);
    expect(actions.proposal(block()).tasks[0].title).toBe("Fine");
    expect(actions.proposal(block({ status: "approved" })).tasks[0].title).toBe("First");
    await vi.advanceTimersByTimeAsync(500);
    expect(ask.mock.calls).toEqual([[expect.objectContaining({ action: "update", sessionId: "lead", blockId: "card", maxWorkers: 2, tasks: [expect.objectContaining({ id: "t1", title: "Fine" })] })]]);
    expect(actions.proposal(block()).tasks[0].title).toBe("Fine");
    // Once the machine has it, a change from another computer shows again.
    expect(actions.proposal({ ...block(), orchestration: retitled("Fine") }).tasks[0].title).toBe("Fine");
    expect(actions.proposal({ ...block(), orchestration: retitled("Theirs") }).tasks[0].title).toBe("Theirs");
  });

  it("confirms with what is on the card, also when it was not sent yet", async () => {
    const ask = vi.fn(async (_: Record<string, unknown>): Promise<unknown> => ({}));
    const actions = machineOrchestration(ask);
    actions.update("lead", "card", retitled("Late"));
    await actions.confirm("lead", "card");
    expect(ask.mock.calls[0][0]).toMatchObject({ action: "confirm", blockId: "card", tasks: [{ title: "Late" }] });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ask.mock.calls.some(([params]) => params.action === "update")).toBe(false);
    await actions.confirm("lead", "untouched");
    expect(ask).toHaveBeenCalledWith({ action: "confirm", sessionId: "lead", blockId: "untouched" });
  });

  it("keeps what was typed when the start is refused", async () => {
    const ask = vi.fn(async ({ action }: Record<string, unknown>): Promise<unknown> => {
      if (action === "confirm") throw new Error("The lead model has changed");
      return {};
    });
    const actions = machineOrchestration(ask);
    actions.update("lead", "card", retitled("Mine"));
    await expect(actions.confirm("lead", "card")).rejects.toThrow("The lead model has changed");
    expect(actions.proposal(block()).tasks[0].title).toBe("Mine");
  });

  it("resumes, stops and plans again on the machine", async () => {
    const ask = vi.fn(async (_: Record<string, unknown>): Promise<unknown> => ({ tag: "x", run: run("active") }));
    const actions = machineOrchestration(ask);
    await actions.resume("lead");
    await actions.stop("lead");
    await actions.retry("lead", "card");
    expect(ask.mock.calls.map(([{ action }]) => action)).toEqual(["resume", "state", "stop", "state", "retry"]);
    expect(ask).toHaveBeenLastCalledWith({ action: "retry", sessionId: "lead", blockId: "card", commandId: expect.any(String) });
  });
});
