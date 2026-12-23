import { expect, it } from "vitest";
import type { Block } from "../../sessions/model/session";
import { conversationRecap } from "./exportMarkdown";

const turn = (n: number, answer = `Answer ${n}`): Block[] => [
  { id: `u${n}`, role: "user", text: `Question ${n}` },
  { id: `t${n}`, role: "tool", text: "Read a.ts", tool: { title: "Read a.ts", status: "completed", detail: "x".repeat(2_000) } } as Block,
  { id: `a${n}`, role: "assistant", text: answer },
];

it("tells what was said and done, without the head of an exported file", () => {
  const recap = conversationRecap({ harness: "claude", blocks: turn(1) });
  expect(recap).toMatch(/^---\n\n## You\n\nQuestion 1/);
  expect(recap).toContain("Read a.ts");
  expect(recap).toContain("Answer 1");
  expect(recap).not.toMatch(/Exported|Project:|Untitled/);
  // What a tool printed is cut short: the agent can look again.
  expect(recap.length).toBeLessThan(900);
});

it("keeps the newest messages when there is too much, from the start of one", () => {
  const blocks = [1, 2, 3, 4].flatMap((n) => turn(n, `Answer ${n} ${"y".repeat(400)}`));
  const recap = conversationRecap({ harness: "pi", blocks }, 2_000);
  expect(recap).toMatch(/^\(Earlier messages are left out\.\)\n\n---\n\n## You\n\nQuestion [23]/);
  expect(recap).toContain("Answer 4");
  expect(recap).not.toContain("Question 1");
  expect(recap.length).toBeLessThan(2_100);
});

it("has nothing to tell of a chat that has not begun", () => {
  expect(conversationRecap({ harness: "pi", blocks: [] })).toBe("");
});
