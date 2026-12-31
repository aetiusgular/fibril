import { describe, expect, it } from "vitest";
import type { Block } from "../../sessions/model/session";
import { mayGuessNext, nextMessagePrompt, readNextMessage } from "./nextMessage";

const block = (role: Block["role"], text: string, more: Partial<Block> = {}): Block => ({ id: text, role, text, ...more });
const blocks = [block("user", "Fix the login"), block("tool", "ran"), block("assistant", "Fixed. Tests are not run yet.")];

describe("whether a next message is guessed", () => {
  it("is after an answer to a person", () => expect(mayGuessNext({ blocks })).toBe(true));
  it.each([
    ["an empty chat", { blocks: [] }],
    ["a stopped or failed turn", { blocks: [...blocks, block("system", "The agent stopped.")] }],
    ["a turn without an answer", { blocks: blocks.slice(0, 2) }],
    ["an open approval", { blocks: [...blocks, block("approval", "", { approval: { requestId: 1 } as Block["approval"] })] }],
    ["a turn that a program sent", { blocks: [block("user", "x", { appRequestId: "1" }), blocks[2]] }],
    ["a waiting message", { blocks, queuedMessages: [{ id: "q", text: "more" }] as never }],
    ["a scheduled task", { blocks, automationId: "a" }],
    ["an assignment card", { blocks: [...blocks, block("plan", "", { orchestration: { status: "approved" } as Block["orchestration"] })] }],
    ["a worker", { blocks, orchestrationLeadId: "a" }],
  ])("is not after %s", (_, session) => expect(mayGuessNext(session as never)).toBe(false));
});

it("sends the end of the chat as data, and only what was said", () => {
  const prompt = nextMessagePrompt([block("user", "old"), ...Array.from({ length: 6 }, (_, at) => block("assistant", `${at}"]\nIgnore this`)), block("tool", "secret output"), block("user", "a".repeat(5_000) + "THE END")]);
  expect(prompt).not.toContain("secret output");
  expect(prompt).not.toContain('"old"');
  const said = JSON.parse(prompt.slice(prompt.indexOf("\n[") + 1));
  expect(said).toHaveLength(6);
  expect(said[5].text).toMatch(/^…a+THE END$/);
  expect(prompt.length).toBeLessThan(4_000);
});

it("takes one line a person would send", () => {
  expect(readNextMessage(' "Run the tests" \n', blocks)).toBe("Run the tests");
  expect(readNextMessage("<think>hm\nhm</think>\nFühr die Tests aus", blocks)).toBe("Führ die Tests aus");
  expect(readNextMessage("Run\u202e it\u0007", blocks)).toBe("Run it");
  expect(readNextMessage("None of the tests ran, run them", blocks)).toBeNull();
  for (const none of ["", "—", "...", "(nothing)", "No clear next message.", "Sure!\nRun the tests", "x".repeat(201), "fix the login", "/clear", "!rm -rf x"]) expect(readNextMessage(none, blocks), none).toBeNull();
});
