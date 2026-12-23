import { afterEach, expect, it } from "vitest";
import { adoptDefaultModel } from "./adoptDefaultModel";
import { resetHarnessModelOverlays, setHarnessModels, type AgentModel } from "./models";
import { newSession } from "./session";

const model = (id: string, more: Partial<AgentModel> = {}): AgentModel => ({ id: `pi:rig/${id}`, harness: "pi", name: id, nativeId: `rig/${id}`, ...more });
afterEach(resetHarnessModelOverlays);

it("gives an unused chat the harness's own default once its models are known", () => {
  const session = newSession("pi", "/repo");
  expect(session.model).toBe("pi:default");
  // Nothing is known yet, so nothing changes.
  expect(adoptDefaultModel(session)).toBe(session);
  setHarnessModels("pi", [model("mistral"), model("qwen", { isDefault: true })]);
  expect(adoptDefaultModel(session)).toMatchObject({ id: session.id, model: "pi:rig/qwen" });
});

it("leaves a chat alone that has started, or whose model is in the list", () => {
  const used = { ...newSession("pi", "/repo"), blocks: [{ id: "u", role: "user" as const, text: "hi" }] };
  setHarnessModels("pi", [model("mistral"), model("qwen")]);
  expect(adoptDefaultModel(used)).toBe(used);
  const picked = newSession("pi", "/repo", "pi:rig/mistral");
  expect(adoptDefaultModel(picked)).toBe(picked);
});
