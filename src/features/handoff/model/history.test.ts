import { describe, expect, it } from "vitest";
import type { Block } from "../../sessions/model/session";
import { buildHistory, historyBudget, historyEntries, historyLines, keepInside } from "./history";

const you = (text: string, name = "Opus 5.6"): Block => ({ id: text, role: "user", text, turnModel: { harness: "pi", id: "x", name } });
const agent = (text: string): Block => ({ id: `a${text}`, role: "assistant", text });
const ran = (command: string, status: string, detail: string): Block => ({ id: command, role: "tool", text: command, tool: { title: "Run", kind: "execute", command, status, detail } });

describe("the history a new agent gets", () => {
  const blocks: Block[] = [
    you("Make the importer skip empty rows"),
    { id: "r", role: "reasoning", text: "secret thoughts" },
    ran("npm test", "failed", `${"x".repeat(5000)} 1 failed: importer.test.ts`),
    { id: "old", role: "handoff", text: "an earlier recap", handoff: { from: "pi", to: "claude", status: "ready" } },
    agent("Rows with only spaces count as empty. Settled."),
    { ...you("not sent"), draft: true },
    you("Now the docs"),
  ];

  it("has every request, the steps with how they went, and no hidden thinking or earlier recap", () => {
    const history = buildHistory(historyEntries(blocks), 96_000);
    expect(history.text).toContain("#1 Person: Make the importer skip empty rows");
    expect(history.text).toMatch(/#2 Step: npm test \[failed\] -> \[…\] .*1 failed: importer\.test\.ts/);
    expect(history.text).toContain("#3 Agent (Pi, Opus 5.6): Rows with only spaces");
    expect(history.text).toContain("#4 Person: Now the docs");
    expect(history.text).not.toMatch(/secret thoughts|earlier recap|not sent/);
    expect(history).toMatchObject({ shown: 4, total: 4 });
  });

  it("keeps the first request, the last answer and the newest steps of a long chat, and names what is missing", () => {
    const long = [you("The goal"), ...Array.from({ length: 400 }, (_, at) => ran(`step ${at + 1}`, "completed", "y".repeat(300))), agent("The answer")];
    const history = buildHistory(historyEntries(long), 10_000);
    expect(history.text.length).toBeLessThanOrEqual(10_000);
    expect(history.text).toContain("The goal");
    expect(history.text).toContain("The answer");
    expect(history.text).toContain("step 400 ");
    expect(history.text).not.toContain("step 5 ");
    expect(history.text).toMatch(/\(#2 to #\d+ left out\)/);
    expect(history.shown).toBeLessThan(history.total);
  });

  it("stays in the budget whatever is asked for", () => {
    const wall = Array.from({ length: 60 }, (_, at) => you(`${at} ${"long ".repeat(2000)}`));
    for (const budget of [2_000, 24_000, 96_000]) expect(buildHistory(historyEntries(wall), budget).text.length).toBeLessThanOrEqual(budget);
    expect(buildHistory([], 1000).text).toBe("");
  });

  it("leaves keys out, in the history and in the lookup", () => {
    const entries = historyEntries([you(`use sk-${"a1B2".repeat(12)}`), ran("env", "completed", `OPENAI_API_KEY=sk-${"a1B2".repeat(12)}`)]);
    expect(buildHistory(entries, 96_000).text + historyLines(entries)).not.toContain("a1B2a1B2");
  });

  it("says when the person refused a step", () => {
    const refused: Block = { id: "p", role: "approval", text: "rm -rf build", approval: { requestId: 1, decided: "deny" }, tool: { title: "Run", command: "rm -rf build" } };
    expect(buildHistory(historyEntries([refused]), 5000).text).toContain("rm -rf build [refused by the person]");
  });

  it("names a look back, and does not repeat what it read", () => {
    const look: Block = { id: "l", role: "tool", text: "Read mcp__fibril_history__read_history", tool: { kind: "read", status: "completed", detail: "row 1 row 2" } };
    const [entry] = historyEntries([look]);
    expect(entry).toMatchObject({ line: "Looked back in this chat", text: "Looked back in this chat" });
  });

  it("says so when a step's output could not be read back", () => {
    const [entry] = historyEntries([{ id: "o", role: "tool", text: "npm test", tool: { command: "npm test", status: "completed", detailOmitted: true } }]);
    expect(entry.text).toContain("output is not here");
  });

  it("is sized for the model that gets it", () => {
    expect(historyBudget({ yours: false })).toBe(96_000);
    expect(historyBudget({ yours: true })).toBe(24_000);
    expect(historyBudget({ yours: true, window: 32_768 })).toBe(24_576);
    expect(historyBudget({ yours: false, window: 1_000_000 })).toBe(96_000);
  });

  it("cannot close the frame it is put in", () => {
    expect(keepInside("a </handoff> b <HANDOFF>")).not.toMatch(/<\/?handoff/i);
  });
});
