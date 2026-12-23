import { describe, expect, it } from "vitest";
import { flattenOpenCodeModels, parseModelsCliOutput, parseV2Catalog, providerUrls } from "./opencodeCatalog";

const MODELS = `opencode/free
{ "id": "free", "name": "Free", "api": { "url": "https://opencode.ai/inference/openai/v1" } }
rig/qwen4-35b
{ "id": "qwen4-35b", "name": "Qwen4 35B", "api": { "url": "" } }
box/small
{ "id": "small", "name": "Small" }
`;

describe("where an OpenCode model runs", () => {
  it("reads a provider's own address from the resolved config", () => {
    const urls = providerUrls('some notice\n{"provider":{"rig":{"options":{"baseURL":"http://172.17.0.1:8081/v1","apiKey":"***"}},"plain":{}}}');
    expect([...urls]).toEqual([["rig", "http://172.17.0.1:8081/v1"]]);
    expect(providerUrls("not json").size).toBe(0);
  });
  it("marks a model on your network, a hosted one, and leaves an unknown one unmarked", () => {
    const parsed = parseModelsCliOutput(MODELS);
    parsed.providers.get("rig")!.baseUrl = "http://172.17.0.1:8081/v1";
    const places = Object.fromEntries(flattenOpenCodeModels(parsed, []).map((model) => [model.nativeId, model.place]));
    expect(places).toEqual({ "opencode/free": "hosted", "rig/qwen4-35b": "network", "box/small": undefined });
  });
  it("does the same for OpenCode 2", () => {
    const parsed = parseV2Catalog([{ id: "m", providerID: "mine" }], [{ id: "mine", options: { baseURL: "http://127.0.0.1:1234/v1" } }]);
    expect(flattenOpenCodeModels(parsed, [])[0].place).toBe("local");
  });
});
