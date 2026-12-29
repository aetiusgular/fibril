// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const remoteRequest = vi.hoisted(() => vi.fn());
vi.mock("./connections", () => ({
  REMOTE_HISTORY_CHANGE: "history",
  knownRemoteMachine: (environmentId: string) => (environmentId === "rig" ? { id: "m1", environmentId, name: "rig", endpoint: "" } : undefined),
  refreshRemoteProjectSessions: () => undefined,
  remoteRequest,
  reportRemoteMachineStatus: () => undefined,
  useRemoteMachines: () => ({ machines: [], loaded: true }),
}));

type Chats = typeof import("./machineChats");
type Chat = Record<string, unknown> & { id: string };

const PROJECT = { id: "p", cwd: "/home/node/kit", name: "kit" };
const chat = (id: string, more: Record<string, unknown> = {}): Chat => ({ id, projectId: "p", title: id, harness: "pi", status: "idle", runId: `${id}-run`, updatedAt: 100, ...more });
const overview = (...sessions: Chat[]) => ({ tag: JSON.stringify(sessions), projects: [PROJECT], sessions }) as never;

/** The app as it is after a start: it knows only what it kept. */
async function start(): Promise<Chats> {
  vi.resetModules();
  return import("./machineChats");
}
const stateOf = (chats: Chats, id: string) => chats.machineChat(id)?.state;

beforeEach(() => {
  localStorage.clear();
  remoteRequest.mockReset();
  remoteRequest.mockResolvedValue(undefined);
});

describe("chats on a machine", () => {
  it("say of their news whether the machine has told the phone", async () => {
    const chats = await start();
    const news: unknown[] = [];
    chats.onMachineNews(({ kind, chat: { phoned } }) => news.push([kind, !!phoned]));
    chats.takeOverview("rig", overview(chat("a", { status: "running" }), chat("b", { status: "running" })));
    chats.takeOverview("rig", overview(chat("a", { updatedAt: 200, phonedAt: 201 }), chat("b", { updatedAt: 200, phonedAt: 150 })));
    expect(news).toEqual([["finished", true], ["finished", false]]);
  });

  it("are listed under their folder there, with the worktree they run in", async () => {
    const chats = await start();
    chats.takeOverview("rig", overview(chat("a", { cwd: "/home/node/kit-trees/a", pinned: true })));
    expect(chats.machineChat("a")?.row).toMatchObject({ id: "a", cwd: "remote://rig/home/node/kit", worktreeCwd: "remote://rig/home/node/kit-trees/a", pinned: true });
  });

  it("are no news when this computer meets them finished", async () => {
    const chats = await start();
    const news: unknown[] = [];
    chats.onMachineNews((each) => news.push(each));
    chats.takeOverview("rig", overview(chat("a")));
    expect(stateOf(chats, "a")).toBe("idle");
    expect(news).toEqual([]);
  });

  it("go from working to waiting to done, and each is told once", async () => {
    const chats = await start();
    const news: string[] = [];
    chats.onMachineNews(({ kind, chat: { row } }) => news.push(`${kind} ${row.id}`));
    chats.takeOverview("rig", overview(chat("a", { status: "running" })));
    expect(stateOf(chats, "a")).toBe("working");
    chats.takeOverview("rig", overview(chat("a", { status: "running", needsInput: true, updatedAt: 110 })));
    chats.takeOverview("rig", overview(chat("a", { status: "running", needsInput: true, updatedAt: 120 })));
    expect(stateOf(chats, "a")).toBe("needs");
    chats.takeOverview("rig", overview(chat("a", { updatedAt: 130 })));
    expect(stateOf(chats, "a")).toBe("done");
    expect(news).toEqual(["needs a", "finished a"]);

    chats.showMachineChats(new Set(["a"]));
    expect(stateOf(chats, "a")).toBe("idle");
  });

  it("says that a build ended while the app was closed", async () => {
    const before = await start();
    before.takeOverview("rig", overview(chat("a", { status: "running" })));

    const after = await start();
    after.takeOverview("rig", overview(chat("a", { updatedAt: 900, lastLine: "All 15 tests pass." })));
    expect(stateOf(after, "a")).toBe("done");
    expect(after.machineChat("a")?.lastLine).toBe("All 15 tests pass.");
  });

  it("tell a failed turn from a finished one", async () => {
    const chats = await start();
    chats.takeOverview("rig", overview(chat("a", { status: "running" }), chat("b", { status: "running" })));
    chats.takeOverview("rig", overview(chat("a", { updatedAt: 200, error: "Rate limit reached" }), chat("b", { status: "interrupted", updatedAt: 200 })));
    expect([stateOf(chats, "a"), stateOf(chats, "b")]).toEqual(["failed", "failed"]);
    expect(chats.machineChat("a")?.session.blocks.at(-1)).toMatchObject({ role: "system", text: "Rate limit reached" });
    // An error stays on the chat until its next turn, as it does for chats here.
    chats.showMachineChats(new Set(["a", "b"]));
    expect([stateOf(chats, "a"), stateOf(chats, "b")]).toEqual(["failed", "idle"]);
  });

  it("stay as they are when the machine says nothing changed, and go with the machine", async () => {
    const chats = await start();
    chats.takeOverview("rig", overview(chat("a")));
    const kept = chats.machineChat("a");
    chats.takeOverview("rig", { tag: "x", same: true });
    expect(chats.machineChat("a")).toBe(kept);
    chats.forgetMachineChats("rig");
    expect(chats.machineChat("a")).toBeUndefined();
    expect(localStorage.getItem("fibril.machineChats.v1:rig")).toBeNull();
  });
});

describe("changing a chat on a machine", () => {
  const sent = () => remoteRequest.mock.calls.map(([, method, args]) => [method, (args as { type?: string }).type ?? args]);

  it("stops what runs in it before it is deleted, and waits for the agent to end", async () => {
    vi.useFakeTimers();
    const chats = await start();
    chats.takeOverview("rig", overview(chat("a", { status: "running" })));
    let tries = 0;
    remoteRequest.mockImplementation(async (_id: string, method: string) => {
      if (method === "sessions.delete" && ++tries < 3) throw "Host rejected request: Stop this session before deleting it.";
    });
    const deleting = chats.deleteMachineChat("a");
    await vi.advanceTimersByTimeAsync(2_000);
    await deleting;
    vi.useRealTimers();
    expect(sent()).toEqual([["commands.dispatch", "cancel"], ...Array(3).fill(["sessions.delete", { projectId: "p", sessionId: "a" }])]);
  });

  it("passes on the machine's own words when it refuses", async () => {
    const chats = await start();
    chats.takeOverview("rig", overview(chat("a")));
    remoteRequest.mockRejectedValue(new Error("Host rejected request: This session no longer exists."));
    await expect(chats.changeMachineChat("a", { title: "New" })).rejects.toThrow(/^This session no longer exists\.$/);
    await expect(chats.changeMachineChat("gone", { title: "New" })).rejects.toThrow("The machine of this chat is not connected.");
  });

  it("answers a request with the run it belongs to", async () => {
    const chats = await start();
    chats.takeOverview("rig", overview(chat("a", { status: "running", needsInput: true })));
    await chats.answerMachineChat("a", 7, "allow");
    expect(remoteRequest).toHaveBeenCalledWith("m1", "commands.dispatch", expect.objectContaining({ type: "approve", sessionId: "a", runId: "a-run", requestId: 7, decision: "allow" }));
  });

  it("of a bot are no news when it had nothing to report, but what it said before that stays news", async () => {
    localStorage.setItem("fibril.bots.v1", JSON.stringify([{ id: "b", name: "Scout", color: "#5b8def", home: "remote://rig/home/node/kit", harness: "pi", model: "m", access: "supervised", createdAt: 1 }]));
    const chats = await start();
    const news: string[] = [];
    chats.onMachineNews(({ kind, chat: { row } }) => news.push(`${kind} ${row.id}`));
    chats.takeOverview("rig", overview(chat("a")));
    chats.takeOverview("rig", overview(chat("a", { status: "running", updatedAt: 110 })));
    chats.takeOverview("rig", overview(chat("a", { updatedAt: 120, quiet: { newsAt: 90 } })));
    expect(stateOf(chats, "a")).toBe("idle");
    expect(news).toEqual([]);
    // The app was closed while it told something and then had nothing more to tell.
    chats.takeOverview("rig", overview(chat("a", { updatedAt: 300, quiet: { newsAt: 200 } })));
    expect(stateOf(chats, "a")).toBe("done");
    chats.showMachineChats(new Set(["a"]));
    expect(stateOf(chats, "a")).toBe("idle");
  });
});
