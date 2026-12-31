import { expect, it, vi } from "vitest";
import type { Block, Session } from "../../sessions/model/session";
import { HandedWork, MOST_REPORTS } from "./reports";
import { HandoffReports } from "./handoffReports";

// No window and no localStorage here, as in the host program.
const child = (id: string, ...more: Block[]) => ({ id, title: "Build it", busy: false, blocks: [{ id: `u-${id}`, role: "user", text: "do", startedAt: 1, durationMs: 5 }, { id: "a", role: "assistant", text: "Built." }, ...more] }) as unknown as Session;
const lead = (...words: string[]) => ({ id: "lead", title: "", busy: false, blocks: words.map((id) => ({ id, role: "user", text: "x" })) }) as unknown as Session;
function setup() {
  const kept = new Map<string, string>();
  const keep = { read: (key: string) => kept.get(key) ?? null, write: (key: string, text: string) => void kept.set(key, text) };
  const open = new Map<string, Session>([["lead", lead("a")]]);
  const tell = vi.fn(async (..._: string[]) => true);
  const start = () => new HandoffReports(new HandedWork(keep), { open: (id) => open.get(id), load: async (id) => open.get(id) ?? null, tell });
  return { open, tell, start, work: new HandedWork(keep) };
}

it("tells once of each turn, also after a new start", async () => {
  const { open, tell, start, work } = setup();
  work.remember("app-lead-1", "lead");
  open.set("app-lead-1", child("app-lead-1"));
  const reports = start();
  await Promise.all([reports.report(work.all()[0], true), reports.report(work.all()[0], true)]);
  await start().report(work.all()[0], true);
  expect(tell.mock.calls.map(([chat, , id]) => [chat, id])).toEqual([["lead", "report-app-lead-1-u-app-lead-1"]]);
});

it("counts to the same limit and goes on when the person writes", async () => {
  const { open, tell, start, work } = setup();
  for (let at = 0; at <= MOST_REPORTS; at += 1) {
    work.remember(`app-lead-${at}`, "lead");
    open.set(`app-lead-${at}`, child(`app-lead-${at}`));
  }
  for (const one of work.all()) await start().report(one, true);
  expect(tell).toHaveBeenCalledTimes(MOST_REPORTS);
  open.set("lead", lead("a", "b"));
  for (const one of work.all()) await start().report(one, true);
  expect(tell).toHaveBeenCalledTimes(MOST_REPORTS + 1);
});

it("takes what the chat did by itself after a cut for a part of the same work", async () => {
  const { open, tell, start, work } = setup();
  work.remember("app-lead-1", "lead");
  open.set("app-lead-1", child("app-lead-1", { id: "cut", role: "system", text: "Restarted", notice: "interrupt" }, { id: "on", role: "user", text: "go on", unasked: true }, { id: "b", role: "assistant", text: "Done after all." }));
  await start().report(work.all()[0], true);
  expect(tell.mock.calls[0][1]).toContain("is done");
  expect(tell.mock.calls[0][1]).toContain("> Done after all.");
});
