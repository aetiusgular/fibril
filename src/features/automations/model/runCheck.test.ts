import { beforeEach, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({ invoke: vi.fn(async (..._: unknown[]) => false as unknown) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: probe.invoke }));
import { draftFromAutomation, runMayStart, type Automation, type AutomationRun } from "./automations";

beforeEach(() => probe.invoke.mockClear());
const task = { id: "a", name: "Scan", prompt: "Go", onlyIf: "test -e x", triggers: [] } as unknown as Automation;
const run = (trigger: string) => ({ id: "r1", trigger }) as unknown as AutomationRun;

it("asks the check by the run's ID, never by a command from the page", async () => {
  expect(await runMayStart(task, run("scheduled"))).toBe(false);
  expect(probe.invoke).toHaveBeenCalledWith("automation_run_check", { runId: "r1" });
});

it("starts without a check when there is none, or when the person pressed Run now", async () => {
  expect(await runMayStart({ ...task, onlyIf: undefined }, run("scheduled"))).toBe(true);
  expect(await runMayStart(task, run("manual"))).toBe(true);
  expect(probe.invoke).not.toHaveBeenCalled();
});

it("keeps the check when the task is changed", () => {
  expect(draftFromAutomation(task).onlyIf).toBe("test -e x");
});
