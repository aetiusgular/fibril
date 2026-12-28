import { beforeEach, describe, expect, it, vi } from "vitest";

/** Red on aed2a39: the lists stayed as they were after a sign-in, an update or a failed look. */
type Exit = (code: number | null) => void;
const child = vi.hoisted(() => ({
  lines: new Map<string, (line: string) => void>(),
  errors: new Map<string, (line: string) => void>(),
  exits: new Map<string, (code: number | null) => void>(),
  killChild: vi.fn(async () => undefined),
  spawnChild: vi.fn(async () => undefined),
  writeChild: vi.fn(async () => undefined),
  unwatchChild: vi.fn(),
  resolveClaudeBinary: vi.fn(async () => ({ path: "/bin/claude" })),
  resolveCodexBinary: vi.fn(async () => ({ path: "/bin/codex" })),
  execChild: vi.fn(async () => "{}"),
}));
vi.mock("./child", () => ({
  ...child,
  watchChild: (id: string, line: (l: string) => void, exit: Exit, error?: (l: string) => void) => {
    child.lines.set(id, line);
    child.exits.set(id, exit);
    if (error) child.errors.set(id, error);
  },
}));
vi.mock("../../../platform/tauri/fs", () => ({ homeDir: vi.fn(async () => "/home/ada") }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main" }) }));

import { harnessLoginProgress, loginHarness, resetHarnessLoginState, submitHarnessLoginCode } from "./auth";
import { refreshHarnessCatalogs, registerHarness, resetCatalogAges, type HarnessAdapter } from "./registry";
import { hasLiveCatalog, modelsFor, resetHarnessModelOverlays, setHarnessModels, type AgentModel } from "../../../features/sessions/model/models";

const model = (id: string): AgentModel => ({ id: `claude:${id}`, harness: "claude", name: id });
const refreshCatalog = vi.fn(async () => undefined);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const login = "fibril-provider-login-main-claude";

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  child.exits.clear();
  resetHarnessLoginState();
  resetHarnessModelOverlays();
  resetCatalogAges();
  registerHarness({ id: "claude", live: true, refreshCatalog } as unknown as HarnessAdapter);
});

describe("models after a change", () => {
  it("asks for the models again once a sign-in worked", async () => {
    setHarnessModels("claude", [model("signed-out")]);
    refreshCatalog.mockImplementation(async () => setHarnessModels("claude", [model("signed-out"), model("plan")]));
    const done = loginHarness("claude");
    await tick();
    child.exits.get(login)!(0);
    await done;
    await vi.waitFor(() => expect(modelsFor("claude").map((m) => m.name)).toEqual(["signed-out", "plan"]));
  });

  it("does not ask when the sign-in failed", async () => {
    const done = loginHarness("claude").catch(() => "failed");
    await tick();
    child.exits.get(login)!(1);
    expect(await done).toBe("failed");
    expect(refreshCatalog).not.toHaveBeenCalled();
  });

  it("asks again for a list that has been there a while, as the program can update itself", async () => {
    vi.useFakeTimers();
    refreshCatalog.mockImplementation(async () => setHarnessModels("claude", [model("one")]));
    await refreshHarnessCatalogs(["claude"], { recheck: true });
    await refreshHarnessCatalogs(["claude"], { recheck: true });
    expect(refreshCatalog).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    await refreshHarnessCatalogs(["claude"]);
    expect(refreshCatalog).toHaveBeenCalledTimes(1);
    await refreshHarnessCatalogs(["claude"], { recheck: true });
    expect(refreshCatalog).toHaveBeenCalledTimes(2);
  });

  it("does not take the built-in list for the program's own answer", () => {
    setHarnessModels("claude", [model("new")]);
    resetCatalogAges();
    setHarnessModels("claude", [model("old")], { builtIn: true });
    expect(modelsFor("claude").map((m) => m.name)).toEqual(["new"]);
    resetHarnessModelOverlays();
    setHarnessModels("claude", [model("old")], { builtIn: true });
    expect(modelsFor("claude").map((m) => m.name)).toEqual(["old"]);
    expect(hasLiveCatalog("claude")).toBe(false);
  });
});

describe("a sign-in whose browser did not open", () => {
  it("keeps the link the program prints, and hands a code to it", async () => {
    const done = loginHarness("claude");
    await tick();
    expect(harnessLoginProgress("claude")).toEqual({ url: undefined, takesCode: true });
    child.lines.get(login)!("If the browser didn't open, visit:");
    child.lines.get(login)!("https://claude.ai/oauth/authorize?code=true&state=abc");
    expect(harnessLoginProgress("claude")?.url).toBe("https://claude.ai/oauth/authorize?code=true&state=abc");
    await submitHarnessLoginCode("claude", "  the-code#state \n");
    expect(child.writeChild).toHaveBeenCalledWith(login, "the-code#state");
    child.exits.get(login)!(0);
    await done;
    expect(harnessLoginProgress("claude")).toBeUndefined();
  });

  it("finds Codex's link on its error stream, and not the address it listens on", async () => {
    const done = loginHarness("codex").catch(() => undefined);
    await tick();
    const id = "fibril-provider-login-main-codex";
    child.errors.get(id)!("Starting local login server on http://localhost:1455.");
    expect(harnessLoginProgress("codex")).toEqual({ url: undefined, takesCode: false });
    child.errors.get(id)!("https://auth.openai.com/oauth/authorize?client_id=x");
    expect(harnessLoginProgress("codex")?.url).toBe("https://auth.openai.com/oauth/authorize?client_id=x");
    child.exits.get(id)!(0);
    await done;
  });
});
