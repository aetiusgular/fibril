// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import type { Block } from "../../sessions/model/session";

const far = vi.hoisted(() => new Map<string, { lastLine: string }>());
vi.mock("../../connections/model/machineChats", () => ({ machineChat: (id: string) => far.get(id) }));
const { lastLine, rememberLastLines } = await import("./lastLines");

const said = (text: string) => [{ id: "1", role: "user", text: "Do it" }, { id: "2", role: "assistant", text }] as Block[];
beforeEach(() => far.clear());

it("knows it for a chat on another machine, which tells it itself", () => {
  far.set("there", { lastLine: "Wrote clock.txt" });
  expect(lastLine("there")).toBe("Wrote clock.txt");
});
