import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import type { HostProvider } from "./providers";
import { HostEngine, parseCommand } from "./engine";
import { HostStore } from "./store";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function setup(more: Partial<HostProvider> = {}) {
  const directory = mkdtempSync(join(tmpdir(), "fibril-automatic-test-"));
  const store = new HostStore(join(directory, "host.db"));
  const project = store.addProject(directory, "Test");
  const turns: Array<{ input: SendTurnInput; finish: () => void }> = [];
  const provider: HostProvider = {
    send: vi.fn((input) => new Promise<void>((resolve) => void turns.push({ input, finish: resolve }))),
    cancel: vi.fn(async () => turns.at(-1)?.finish()),
    stop: vi.fn(async () => turns.at(-1)?.finish()),
    bind: vi.fn(),
    approve: vi.fn(),
    answer: vi.fn(),
    ...more,
  };
  const open = () => new HostEngine(store, { codex: provider });
  const engine = open();
  const create = (commandId: string) =>
    engine.command({ type: "create", commandId, projectId: project.id, harness: "codex", model: "codex:test", runtimeMode: "supervised" }).sessionId;
  const id = create("create");
  cleanups.push(async () => {
    await engine.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const session = () => store.session(id).session;
  const turn = async (count: number) => {
    await vi.waitFor(() => expect(turns).toHaveLength(count));
    return turns[count - 1];
  };
  const idle = () => vi.waitFor(() => expect(store.session(id).status).toBe("idle"));
  return { store, project, provider, engine, open, turns, turn, idle, id, session, create };
}

describe("a message that a program on the machine sends", () => {
  it("starts a turn, is marked in the chat, and the agent is told that nobody wrote it", async () => {
    const { engine, id, session, turn } = setup();
    expect(engine.sendAutomatic(id, "Lane 2 is done.")).toEqual({ sessionId: id, waits: false });
    expect(session().blocks[0]).toMatchObject({ role: "user", text: "Lane 2 is done.", automatic: true });
    const { input, finish } = await turn(1);
    expect(input.text).toContain("Lane 2 is done.");
    expect(input.text).toMatch(/sent by a program on this machine, not by the person/);
    expect(input.text).toMatch(/answers no question and approves nothing/i);
    finish();
  });

  it("waits in line while the chat is busy, in order, and is never given to the running turn", async () => {
    const steer = vi.fn(async () => {});
    const { engine, id, session, turn, turns } = setup({ steer, withdraw: async () => true });
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    const first = await turn(1);
    expect(engine.sendAutomatic(id, "A")).toEqual({ sessionId: id, waits: true });
    engine.command({ type: "queue", commandId: "mine", sessionId: id, text: "Mine" });
    engine.sendAutomatic(id, "B");
    first.input.onEvent({ type: "tool.started", callId: "x", title: "Run" });
    first.input.onEvent({ type: "tool.updated", callId: "x", title: "Run", status: "completed" });
    expect(session().queuedMessages?.map(({ text, automatic }) => [text, automatic])).toEqual([["A", true], ["Mine", undefined], ["B", true]]);
    expect(steer).not.toHaveBeenCalled();
    first.finish();
    (await turn(2)).finish();
    const mine = await turn(3);
    expect(mine.input.text).toBe("Mine");
    mine.finish();
    (await turn(4)).finish();
    expect(turns[3].input.text).toContain("B");
    expect(session().blocks.filter(({ role }) => role === "user").map(({ text, automatic }) => [text, automatic])).toEqual([["Work", undefined], ["A", true], ["Mine", undefined], ["B", true]]);
  });

  it("answers no question and no approval that waits for the person", async () => {
    const { engine, provider, id, session, turn } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    const { input, finish } = await turn(1);
    input.onEvent({ type: "approval.requested", requestId: 1, title: "rm -rf build" });
    engine.sendAutomatic(id, "yes");
    input.onEvent({ type: "question.asked", requestId: 2, questions: [{ id: "1", question: "Which?", options: [] }] } as never);
    engine.sendAutomatic(id, "1");
    await vi.waitFor(() => expect(session().pendingQuestion?.requestId).toBe(2));
    expect(session().blocks.find(({ approval }) => approval)?.approval?.decided).toBeFalsy();
    expect(provider.approve).not.toHaveBeenCalled();
    expect(provider.answer).not.toHaveBeenCalled();
    expect(session().queuedMessages).toHaveLength(2);
    finish();
  });

  it("does not go past a plan that waits for the person, but the person's own message does", async () => {
    const { engine, id, session, turn, turns, idle } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Plan it", intent: "plan" });
    const { input, finish } = await turn(1);
    input.onEvent({ type: "plan", text: "1. Build", streaming: false });
    finish();
    await idle();
    expect(session().blocks.some(({ role, plan }) => role === "plan" && plan?.status === "ready")).toBe(true);
    expect(engine.sendAutomatic(id, "Go on")).toEqual({ sessionId: id, waits: true });
    expect(turns).toHaveLength(1);
    engine.command({ type: "queue", commandId: "mine", sessionId: id, text: "Smaller, please" });
    const mine = await turn(2);
    expect(mine.input.text).toBe("Smaller, please");
    mine.finish();
    const last = await turn(3);
    expect(last.input.text).toContain("Go on");
    last.finish();
  });

  it("goes past a waiting plan when the person presses Send now", async () => {
    const { engine, id, session, turn, idle } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Plan it", intent: "plan" });
    const { input, finish } = await turn(1);
    input.onEvent({ type: "plan", text: "1. Build", streaming: false });
    finish();
    await idle();
    engine.sendAutomatic(id, "Go on");
    engine.command({ type: "queueSteer", commandId: "now", sessionId: id, messageId: session().queuedMessages![0].id });
    (await turn(2)).finish();
  });

  it("stays marked when the running turn reads it because the person pressed Send now", async () => {
    const steer = vi.fn(async () => {});
    const { engine, id, session, turn } = setup({ steer, withdraw: async () => true, hurry: async () => true });
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    const { input, finish } = await turn(1);
    engine.sendAutomatic(id, "News");
    const { id: messageId } = session().queuedMessages![0];
    engine.command({ type: "queueSteer", commandId: "now", sessionId: id, messageId });
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    expect((steer.mock.calls as unknown as [{ text: string }][])[0][0].text).toMatch(/not by the person/);
    input.onEvent({ type: "message.read", messageId });
    expect(session().blocks.at(-1)).toMatchObject({ text: "News", automatic: true });
    finish();
  });

  it("is the person's own once they have written it anew, and not for looking at it", async () => {
    const { engine, id, session, turn } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    const { finish } = await turn(1);
    engine.sendAutomatic(id, "News");
    const { id: messageId } = session().queuedMessages![0];
    engine.command({ type: "queueEdit", commandId: "hold", sessionId: id, messageId, text: "News", hold: true });
    expect(session().queuedMessages![0].automatic).toBe(true);
    engine.command({ type: "queueEdit", commandId: "edit", sessionId: id, messageId, text: "Old news" });
    expect(session().queuedMessages![0].automatic).toBeUndefined();
    finish();
  });

  it("stays marked when it is sent again after a failure", async () => {
    const { engine, id, session, turn, idle } = setup();
    engine.sendAutomatic(id, "News");
    const { input, finish } = await turn(1);
    input.onEvent({ type: "session.error", message: "Not logged in" });
    finish();
    await idle();
    engine.command({ type: "send", commandId: "again", sessionId: id, text: "", retryBlockId: session().blocks[0].id });
    const again = await turn(2);
    expect(session().blocks[0]).toMatchObject({ text: "News", automatic: true });
    expect(again.input.text).toMatch(/not by the person/);
    again.finish();
  });

  it("runs no command of the agent and leaves the person's draft", async () => {
    const { engine, id, session, turn } = setup();
    engine.command({ type: "draft", commandId: "draft", sessionId: id, text: "Later" });
    engine.sendAutomatic(id, "/compact");
    const { input, finish } = await turn(1);
    expect(input.text.startsWith("/")).toBe(false);
    expect(session().blocks.map(({ text, draft }) => [text, !!draft])).toEqual([["Later", true], ["/compact", false]]);
    finish();
  });

  it("waits behind a queue that the person's Stop has held", async () => {
    const { engine, store, id, session, turn, idle, turns } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    await turn(1);
    engine.command({ type: "queue", commandId: "mine", sessionId: id, text: "Mine" });
    engine.command({ type: "cancel", commandId: "stop", sessionId: id, runId: store.session(id).runId! });
    await idle();
    expect(engine.sendAutomatic(id, "News").waits).toBe(true);
    expect(session()).toMatchObject({ queueStatus: "paused", queuedMessages: [{ text: "Mine" }, { text: "News" }] });
    expect(turns).toHaveLength(1);
  });

  it("finds a chat by its ID or its whole name, and refuses what it can't be sure of", () => {
    const { engine, store, id, create } = setup();
    const other = create("other");
    const name = (chat: string, title: string) => {
      const value = store.session(chat);
      store.save({ ...value, revision: value.revision + 1, session: { ...value.session, title } }, { type: "named" });
    };
    name(id, "Driver");
    name(other, "Lane 2");
    expect(engine.sendAutomatic("Lane 2", "Go").sessionId).toBe(other);
    name(other, "Driver");
    expect(() => engine.sendAutomatic("Driver", "Go")).toThrow(/More than one chat/);
    expect(() => engine.sendAutomatic("driv", "Go")).toThrow(/no chat "driv"/);
    expect(() => engine.sendAutomatic(id, " \n")).toThrow(/empty/);
    expect(() => engine.sendAutomatic(id, "a\0b")).toThrow();
    expect(() => engine.sendAutomatic(id, "x".repeat(256_001))).toThrow(/too long/);
  });

  it("lets no more than twenty wait in one chat", async () => {
    const { engine, id, session, turn } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    const { finish } = await turn(1);
    for (let i = 0; i < 20; i++) engine.sendAutomatic(id, `${i}`);
    expect(() => engine.sendAutomatic(id, "20")).toThrow(/20 automatic messages wait/);
    expect(session().queuedMessages).toHaveLength(20);
    engine.command({ type: "cancel", commandId: "stop", sessionId: id, runId: engine.store.session(id).runId! });
    finish();
  });

  it("is still in line, and still marked, after the host program started again", async () => {
    const { engine, open, id, session, turn } = setup();
    engine.command({ type: "send", commandId: "one", sessionId: id, text: "Work" });
    await turn(1);
    engine.sendAutomatic(id, "News");
    const next = open();
    expect(session()).toMatchObject({ queueStatus: "paused", queuedMessages: [{ text: "News", automatic: true }] });
    await next.close();
  });

  it("can't be marked by a device: what comes from there is the person's", () => {
    const { id } = setup();
    expect(parseCommand({ type: "queue", commandId: "c", sessionId: id, text: "Hi", automatic: true })).not.toHaveProperty("automatic");
    expect(parseCommand({ type: "send", commandId: "d", sessionId: id, text: "Hi", automatic: true })).not.toHaveProperty("automatic");
  });
});
