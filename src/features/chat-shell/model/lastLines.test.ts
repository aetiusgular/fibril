// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import type { MessageBlock } from "../../sessions/model/blocks";

const far = vi.hoisted(() => new Map<string, { lastLine: string }>());
vi.mock("../../connections/model/machineChats", () => ({ machineChat: (id: string) => far.get(id) }));
const { lastLine, rememberLastLines } = await import("./lastLines");

const said = (text: string) => [{ id: "1", role: "user", text: "Do it" }, { id: "2", role: "assistant", text }] as MessageBlock[];
beforeEach(() => far.clear());

it("keeps the first line of a chat's last reply", () => {
  rememberLastLines([{ id: "here", busy: false, blocks: said("All 15 tests pass. Here is the list.") }]);
  expect(lastLine("here")).toBe("All 15 tests pass");
  // One that is being written says nothing yet.
  rememberLastLines([{ id: "here", busy: true, blocks: said("Look") }]);
  expect(lastLine("here")).toBe("All 15 tests pass");
  expect(lastLine("nowhere")).toBe("");
});

it("knows it for a chat on another machine, which tells it itself", () => {
  far.set("there", { lastLine: "Wrote clock.txt" });
  expect(lastLine("there")).toBe("Wrote clock.txt");
});
