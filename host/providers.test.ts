import {
  registerHarness,
  type HarnessAdapter,
  type TextPromptInput,
} from "../src/integrations/harness/core/registry";
import { expect, it } from "vitest";
import {
  REMOTE_PROVIDERS,
  isRemoteProvider,
  requireHostDescriptor,
} from "../src/features/connections/model/protocol";
import { hostProviders } from "./providers";
import { HARNESSES } from "../src/features/sessions/model/session";

it("exposes every local harness through the remote host contract", () => {
  expect(Object.keys(hostProviders).sort()).toEqual(
    [...REMOTE_PROVIDERS].sort(),
  );
  // Agents a person added by their command are set up per computer.
  expect([...REMOTE_PROVIDERS].sort()).toEqual(
    HARNESSES.filter((id) => id !== "acp").sort(),
  );
  for (const provider of REMOTE_PROVIDERS) {
    expect(isRemoteProvider(provider)).toBe(true);
    expect(hostProviders[provider].send).toBeTypeOf("function");
    expect(hostProviders[provider].cancel).toBeTypeOf("function");
    expect(hostProviders[provider].bind).toBeTypeOf("function");
    expect(hostProviders[provider].approve).toBeTypeOf("function");
  }
  expect(
    requireHostDescriptor({
      protocolVersion: 1,
      environmentId: "host",
      name: "fixture",
      providers: [...REMOTE_PROVIDERS],
      capabilities: [],
    }).providers,
  ).toHaveLength(REMOTE_PROVIDERS.length);
});

it("asks the model a chat runs on for its title and branch, without letting it think first", async () => {
  // Another local model would push this one out of memory in the middle of the turn.
  const asked: TextPromptInput[] = [];
  registerHarness({
    id: "pi",
    live: true,
    runTextPrompt: async (input: TextPromptInput) => {
      asked.push(input);
      return asked.length === 1
        ? '{"title":"Add a mean function"}'
        : '{"branch":"mean-function"}';
    },
  } as unknown as HarnessAdapter);
  const about = {
    sessionId: "one",
    cwd: "/work",
    message: "Add mean",
    model: "pi:rig/qwen4-35b",
    modelSettings: { thinking: "high" },
  };
  expect((await hostProviders.pi.generateTitle!(about))?.title).toBe(
    "Add a mean function",
  );
  expect(await hostProviders.pi.generateBranchName!(about)).toBe(
    "mean-function",
  );
  for (const input of asked)
    expect(input).toMatchObject({
      cwd: "/work",
      model: "rig/qwen4-35b",
      modelSettings: {},
    });
});
