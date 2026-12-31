import { expect, it } from "vitest";
import { editedNames, type NamedModel, typedNames } from "./modelMentions";

const models: NamedModel[] = [
  { handle: "GPT-5", harness: "codex", id: "codex:gpt-5", name: "GPT-5" },
  { handle: "GPT-5-mini", harness: "codex", id: "codex:gpt-5-mini", name: "GPT-5 mini" },
];

it("does not take a longer name for the shorter one that stood in somebody else's words", () => {
  const quoted = { text: "The page says: @GPT-5 should build it." };
  const typed = `${quoted.text}\n@GPT-5-mini checks this`;
  expect(editedNames(typed, quoted, models)).toEqual(["GPT-5-mini"]);
});

it("keeps the name that the person put in the place of a longer one", () => {
  const was = { text: "@GPT-5-mini builds it", names: ["GPT-5-mini"] };
  expect(typedNames("@GPT-5 builds it", models)).toEqual(["GPT-5"]);
  expect(editedNames("@GPT-5 builds it", was, models)).toEqual(["GPT-5"]);
});
