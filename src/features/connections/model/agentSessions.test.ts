import { expect, it } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import { agentSessions } from "./agentSessions";
import type { MachineChat } from "./machineChats";

const shell = (id: string): Session => ({ ...newSession("claude", "remote://rig/kit"), id });
const there = (id: string, state: MachineChat["state"], more: object = {}) =>
  [id, { state, row: { id, ...more }, session: { ...shell(id), busy: true, title: `There ${id}` } } as unknown as MachineChat] as const;

it("goes by the machine for its chats, open here or not, and by this window for the rest", () => {
  const chats = new Map([there("open", "needs"), there("closed", "needs"), there("rests", "idle"), there("old", "done", { archived: true })]);
  const found = agentSessions([shell("open"), shell("rests"), { ...shell("mine"), title: "Mine" }], chats);
  expect(found.map(({ id, title }) => [id, title])).toEqual([["mine", "Mine"], ["open", "There open"], ["closed", "There closed"]]);
});
