import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import type { Block } from "../../sessions/model/session";
import { editedBy } from "./editedBy";

const chat = (id: string, updatedAt: number, cwd = "/kit", more: Partial<SessionSummary> = {}) => ({ id, cwd, title: `claude · ${id.toUpperCase()}`, updatedAt, harness: "claude", ...more }) as SessionSummary;
const edit = (path: string): Block => ({ id: path, role: "tool", text: `Edit ${path}`, tool: { callId: path, title: `Edit ${path}`, kind: "edit", preview: { path, diff: "@@ -1 +1 @@\n-a\n+b\n" } } }) as Block;
const said = (...paths: string[]) => ({ harness: "claude" as const, cwd: "/kit", blocks: paths.map(edit) });

describe("which chat changed a file", () => {
  const told: Record<string, ReturnType<typeof said>> = {};
  const read = vi.fn(async (id: string) => told[id] ?? null);
  beforeEach(() => { read.mockClear(); for (const id of Object.keys(told)) delete told[id]; });

  it("is the one that did it last, and an open chat is not read from disk", async () => {
    Object.assign(told, { old1: said("/kit/a.py", "/kit/b.py") });
    const found = await editedBy("/kit", [chat("old1", 1), chat("new1", 2)], { open: (id) => (id === "new1" ? said("/kit/a.py") : undefined), read });
    expect(Object.fromEntries(found.chats)).toEqual({ "/kit/a.py": "NEW1", "/kit/b.py": "OLD1" });
    expect(found.all).toBe(true);
    expect(read.mock.calls).toEqual([["old1"]]);
  });

  it("looks at chats of this folder and its worktrees, and reads each once", async () => {
    Object.assign(told, { far: said("/kit/a.py"), tree: said("/trees/kit/a.py") });
    const chats = [chat("far", 5, "/other"), chat("tree", 4, "/kit", { worktreeCwd: "/trees/kit" })];
    expect([...(await editedBy("/trees/kit", chats, { open: () => undefined, read })).chats.values()]).toEqual(["TREE"]);
    await editedBy("/trees/kit", chats, { open: () => undefined, read });
    expect(read.mock.calls).toEqual([["tree"]]);
  });

  it("says when some were not looked at", async () => {
    const many = Array.from({ length: 31 }, (_, at) => chat(`many${at}`, at));
    for (const one of many) told[one.id] = said();
    expect((await editedBy("/kit", many, { open: () => undefined, read })).all).toBe(false);
    expect((await editedBy("/kit", [chat("gone", 1)], { open: () => undefined, read })).all).toBe(false);
  });
});
