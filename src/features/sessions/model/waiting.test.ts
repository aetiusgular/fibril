import { describe, expect, it, vi } from "vitest";
import { applyHarnessEvent, stopStreaming } from "../../../integrations/harness/core/apply";
import { newSession, type QueuedMessage, type Session } from "./session";
import { WaitingMessages, endsStep, settleWaiting, type WaitingAgent } from "./waiting";

const message = (id: string, more: Partial<QueuedMessage> = {}): QueuedMessage => ({ id, text: id, attachments: [], soon: true, ...more });

function chat(agent: WaitingAgent | undefined, ...queuedMessages: QueuedMessage[]) {
  let session: Session = { ...newSession("/repo", "claude"), id: "s", busy: true, queuedMessages, queueStatus: "active" };
  const stop = vi.fn();
  const waiting = new WaitingMessages({
    session: () => session,
    update: (_, change) => { session = change(session); },
    agent: () => agent,
    prepare: async (_, { text }) => ({ sessionId: "s", cwd: "/repo", model: "m", text }),
    read: (_, messageId) => { session = applyHarnessEvent(session, { type: "message.read", messageId }); },
    stop,
  });
  return {
    waiting,
    stop,
    get: () => session,
    set: (change: (now: Session) => Session) => { session = change(session); },
    ids: () => (session.queuedMessages ?? []).map(({ id, handed }) => (handed ? `${id}*` : id)),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("messages that wait while an agent works", () => {
  it("go to an agent that gives them back at once, and to any other at the next break", async () => {
    const claude = chat({ steer: vi.fn(async () => {}), withdraw: async () => true }, message("a"), message("later", { soon: false }));
    claude.waiting.give("s");
    await settle();
    expect(claude.ids()).toEqual(["a*", "later"]);

    const steer = vi.fn(async () => {});
    const codex = chat({ steer }, message("a"));
    codex.waiting.give("s");
    await settle();
    expect(steer).not.toHaveBeenCalled();
    codex.waiting.give("s", true);
    await settle();
    expect(steer).toHaveBeenCalledWith(expect.objectContaining({ text: "a", messageId: "a" }));
    expect(codex.ids()).toEqual([]);
    expect(codex.get().blocks.at(-1)).toMatchObject({ id: "a", role: "user", text: "a" });
  });

  it("stay in line for the next turn when the agent does not take them, or takes none", async () => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    const no = chat({ steer: async () => { throw new Error("not now"); }, withdraw: async () => true }, message("a"));
    no.waiting.give("s");
    await settle();
    expect(no.get().queuedMessages).toEqual([message("a")]);
    const grok = chat(undefined, message("a"));
    grok.waiting.give("s", true);
    await settle();
    expect(grok.ids()).toEqual(["a"]);
  });

  it("are not given twice when the turn ends while they are on their way", async () => {
    const steer = vi.fn(async () => {});
    const { waiting, set } = chat({ steer, withdraw: async () => true }, message("a"));
    waiting.give("s");
    set((session) => ({ ...settleWaiting(stopStreaming(session)), busy: true }));
    await settle();
    expect(steer).not.toHaveBeenCalled();
  });

  it("can be held for an edit, changed and taken out until they are read", async () => {
    const steer = vi.fn(async (_: { text: string }) => {});
    const withdraw = vi.fn(async () => true);
    const { waiting, ids, get } = chat({ steer: steer as never, withdraw }, message("a"), message("b"));
    waiting.give("s");
    await settle();
    expect(await waiting.edit("s", "a", { hold: true })).toBe(true);
    waiting.give("s", true);
    await settle();
    expect(ids()).toEqual(["a", "b*"]);
    expect(await waiting.edit("s", "a", { text: "better" })).toBe(true);
    await settle();
    expect(ids()).toEqual(["a*", "b*"]);
    expect(steer.mock.calls.at(-1)![0].text).toBe("better");
    expect(await waiting.edit("s", "b", null)).toBe(true);
    withdraw.mockResolvedValue(false);
    expect(await waiting.edit("s", "a", null)).toBe(false);
    expect(ids()).toEqual(["a*"]);
    expect(get().editingQueuedMessageId).toBeUndefined();
  });

  it("are read now by an agent that can put its work aside, and any other is stopped for them", async () => {
    const hurry = vi.fn(async () => true);
    const claude = chat({ steer: async () => {}, withdraw: async () => true, hurry }, message("a", { soon: false, intent: "default" }));
    await claude.waiting.sendNow("s", "a");
    expect(hurry).toHaveBeenCalledWith("s", "a");
    expect(claude.stop).not.toHaveBeenCalled();

    // Pi has to be asked: it can only with a plugin.
    const pi = chat({ steer: async () => {}, withdraw: async () => true, hurry: async () => false }, message("a"), message("b"));
    pi.waiting.give("s");
    await settle();
    await pi.waiting.sendNow("s", "b");
    expect(pi.stop).toHaveBeenCalledWith("s");
    expect(pi.get().queuedMessages![0]).toMatchObject({ id: "b", stopped: true });
    expect(pi.get().queueStatus).toBe("active");
  });

  it("are sent now also when they are still on their way", async () => {
    let arrive = () => {};
    let has = false;
    const agent: WaitingAgent = { steer: () => new Promise((resolve) => { arrive = () => { has = true; resolve(); }; }), withdraw: async () => true, hurry: vi.fn(async () => !has) };
    const pi = chat(agent, message("a"));
    pi.waiting.give("s");
    await settle();
    const sent = pi.waiting.sendNow("s", "a");
    await settle();
    expect(agent.hurry).not.toHaveBeenCalled();
    arrive();
    await sent;
    expect(agent.hurry).toHaveBeenCalledTimes(1);
    expect(pi.stop).toHaveBeenCalledTimes(1);
    expect(pi.ids()).toEqual(["a"]);
  });

  it("knows a break", () => {
    expect(endsStep({ type: "tool.updated", callId: "1", status: "completed" })).toBe(true);
    expect(endsStep({ type: "tool.updated", callId: "1", status: "in_progress" })).toBe(false);
  });

  it("are read into the chat once, after what the agent said before", () => {
    const { get, set } = chat(undefined, message("a"));
    set((session) => applyHarnessEvent(session, { type: "message.delta", text: "Before" }));
    for (let i = 0; i < 2; i++) set((session) => applyHarnessEvent(session, { type: "message.read", messageId: "a" }));
    set((session) => applyHarnessEvent(session, { type: "message.delta", text: "After" }));
    expect(get().blocks.map(({ text }) => text)).toEqual(["Before", "a", "After"]);
  });
});
