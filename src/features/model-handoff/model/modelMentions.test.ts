import { describe, expect, it } from "vitest";
import { compareProblem, consumeCompareCommand, handoffNote, modelsIn, type NamedModel, namedModels, rankModels, withoutModels } from "./modelMentions";

const catalog: Record<string, { id: string; name: string }[]> = {
  claude: [{ id: "claude-haiku-4-5", name: "Haiku 4.5" }, { id: "opus", name: "Opus 5.6" }],
  pi: [{ id: "rig/nano", name: "Mistral 5 Nano (rig)" }, { id: "x/opus", name: "Opus 5.6" }, { id: "none", name: "···" }],
};
const models = namedModels(["claude", "pi"] as never, ((harness: string) => catalog[harness]) as never);
const names = (text: string) => modelsIn(text, models).map((model) => `${model.harness}/${model.id}`);

it("gives each model a name of its own that can be typed", () => {
  expect(models.map((model) => model.handle)).toEqual(["Haiku-4.5", "Opus-5.6-claude", "Mistral-5-Nano-rig", "Opus-5.6-pi"]);
});

describe("the models a message names", () => {
  it("are found in any case, once each, also before punctuation", () => {
    expect(names("Plan it, then @mistral-5-nano-rig builds it. (@Haiku-4.5) checks, @Haiku-4.5.")).toEqual(["pi/rig/nano", "claude/claude-haiku-4-5"]);
    expect(names("@Haiku-4.5: go")).toEqual(["claude/claude-haiku-4-5"]);
  });
  it("are not files, addresses, parts of words or code", () => {
    for (const text of ["see @src/a.ts", "me@Haiku-4.5", "@Haiku", "@Haiku-4.5-fast", "`@Haiku-4.5`", "```\n@Haiku-4.5\n```", ""]) expect(names(text), text).toEqual([]);
  });
});

it("lists models only for what is typed, and few", () => {
  expect(rankModels(models, "")).toEqual([]);
  expect(rankModels(models, "mistral")[0]).toMatchObject({ relative: "Mistral-5-Nano-rig", path: "model:pi/rig/nano" });
  expect(rankModels(models, "Opus-5", 1)).toHaveLength(1);
});

it("tells the agent the exact names to start them with", () => {
  const note = handoffNote([models[2]], "/x/fibril app");
  expect(note).toContain('- @Mistral-5-Nano-rig: {"harness":"pi","model":"rig/nano"}');
  expect(note).toContain("/x/fibril app sessions.start");
  expect(note).toContain('"report":true');
});

it("takes one message for several models apart", () => {
  const { matched, text } = consumeCompareCommand("/compare @Haiku-4.5 and @Mistral-5-Nano-rig fix @src/a.ts");
  expect(matched).toBe(true);
  const chosen = modelsIn(text, models);
  expect(withoutModels("@Haiku-4.5 @Mistral-5-Nano-rig: fix @src/a.ts\n\nand   test", chosen)).toBe(": fix @src/a.ts\n\nand   test");
  // Of the text around a name only the space beside it goes.
  expect(withoutModels("ask @Haiku-4.5 to fix\tx  = 1", chosen)).toBe("ask to fix\tx  = 1");
  expect(withoutModels("@Haiku-4.5 @Mistral-5-Nano-rig\n\n    if x:\n        y\n", chosen)).toBe("    if x:\n        y");
  expect(withoutModels("(@Haiku-4.5) go, @Haiku-4.5.", chosen)).toBe("() go,");
  expect(withoutModels("@Haiku-4.5", chosen)).toBe("");
  expect(compareProblem(chosen, "x")).toBeNull();
  expect(compareProblem(chosen.slice(1), "x")).toMatch(/two or more/);
  expect(compareProblem(chosen, "")).toMatch(/what the models/);
  expect(compareProblem(Array(6).fill(models[0]) as NamedModel[], "x")).toMatch(/up to 5/);
  expect(consumeCompareCommand("/compared x").matched).toBe(false);
});
