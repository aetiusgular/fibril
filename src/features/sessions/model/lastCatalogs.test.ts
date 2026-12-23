import { afterEach, beforeEach, expect, it, vi } from "vitest";

const start = async () => {
  vi.resetModules();
  return import("./models");
};
const local = { id: "pi:rig/qwen4-35b", harness: "pi" as const, name: "Qwen4 35B", nativeId: "rig/qwen4-35b", place: "local" as const, isDefault: true };

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("knows a harness's models by its last list until it answers again", async () => {
  (await start()).setHarnessModels("pi", [local]);
  const next = await start();
  expect(next.sessionModelLabel("pi", local.id)).toBe("Qwen4 35B");
  expect(next.resolveModel("pi", local.id).place).toBe("local");
  expect(next.defaultModelId("pi")).toBe(local.id);
  // It is asked for its list all the same, and that one counts.
  expect(next.hasLiveCatalog("pi")).toBe(false);
  next.setHarnessModels("pi", [{ ...local, name: "Qwen4 35B new" }]);
  expect(next.sessionModelLabel("pi", local.id)).toBe("Qwen4 35B new");
  // A harness never asked before still has the built-in list.
  expect(next.modelsFor("claude").length).toBeGreaterThan(1);
});

it("does without the last list when it cannot be read", async () => {
  localStorage.setItem("fibril.lastCatalogs", '{"pi":[{"id":1}],"nobody":[],"codex":"x"');
  expect((await start()).defaultModelId("pi")).toBe("pi:default");
  localStorage.setItem("fibril.lastCatalogs", '{"pi":[{"id":1}],"nobody":[],"codex":"x"}');
  const next = await start();
  expect(next.modelsFor("pi")[0].id).toBe("pi:default");
  expect(next.modelsFor("codex")).toEqual(next.MODELS.filter((model) => model.harness === "codex"));
});
