import { expect, it } from "vitest";
import { newSession, type Block, type Session } from "../../sessions/model/session";
import { answeredByNeverAsk } from "./neverAsk";

const user = (over: Partial<Block> = {}): Block => ({ id: "u", role: "user", text: "go", startedAt: 1, ...over });
const ask = (requestId: number, over: Partial<NonNullable<Block["approval"]>> = {}): Block => ({ id: `a${requestId}`, role: "tool", text: "ls", tool: { callId: `a${requestId}`, title: "ls", kind: "execute", status: "pending" }, approval: { requestId, ...over } });
const chat = (blocks: Block[], over: Partial<Session> = {}): Session => ({ ...newSession("pi", "/r"), busy: true, runtimeMode: "full-access", blocks, ...over });

it("answers what a running turn still asks once the chat says never ask", () => {
  expect(answeredByNeverAsk(chat([user(), ask(1, { decided: "allow" }), ask(2), ask(3)]))).toEqual([2, 3]);
});

it("answers nothing under another setting, or when no turn runs", () => {
  expect(answeredByNeverAsk(chat([user(), ask(2)], { runtimeMode: "supervised" }))).toEqual([]);
  expect(answeredByNeverAsk(chat([user(), ask(2)], { busy: false }))).toEqual([]);
});

it("leaves to you what only you may answer", () => {
  expect(answeredByNeverAsk(chat([user(), ask(8, { personOnly: true }), ask(9)]))).toEqual([9]);
});

it("leaves a sign-in and a web site to you, and lets a plan only read", () => {
  expect(answeredByNeverAsk(chat([user(), ask(4, { signIn: { server: "s", host: "h" } }), ask(5, { site: { server: "s", host: "h" } })]))).toEqual([]);
  expect(answeredByNeverAsk(chat([user({ id: "old" }), user({ intent: "plan" }), ask(6)]))).toEqual([]);
  // A message sent into the running turn does not make it another turn.
  expect(answeredByNeverAsk(chat([user({ intent: "plan" }), user({ id: "s", startedAt: undefined, sentAt: 2 }), ask(7)]))).toEqual([]);
});
