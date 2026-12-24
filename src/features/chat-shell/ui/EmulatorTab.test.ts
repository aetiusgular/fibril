import { describe, expect, it } from "vitest";
import { homeEdge, inOrder, thinned, upright } from "./EmulatorTab";

describe("the list of phones", () => {
  it("has what runs first, then the newest system, and leaves none out", () => {
    const phone = (name: string, os: string, on = false) => ({ id: name, name, os, on });
    const apple = Array.from({ length: 11 }, (_, n) => phone(`old ${n}`, "iOS 9.3"));
    const list = inOrder([...apple, phone("new", "iOS 27.3"), phone("mid", "iOS 26.5", true)]);
    expect(list).toHaveLength(13);
    expect(list.slice(0, 3).map((entry) => entry.name)).toEqual(["mid", "new", "old 0"]);
  });
});

describe("touches that wait", () => {
  it("lose the moves between, never the start or the end", () => {
    const at = (type: "begin" | "move" | "end", x: number) => ({ type, x, y: 0 });
    expect(thinned([at("begin", 0), at("move", 1), at("move", 2), at("move", 3), at("end", 4), at("begin", 5), at("move", 6)]).map((touch) => touch.x)).toEqual([0, 3, 4, 5, 6]);
  });
});

describe("a phone on its side", () => {
  it("gets its touches where Apple counts them, upright", () => {
    expect(upright(false, { x: 0.2, y: 0.3 })).toEqual({ x: 0.2, y: 0.3 });
    // Seen top left is the upright bottom left. Seen bottom right is the upright top right.
    expect(upright(true, { x: 0, y: 0 })).toEqual({ x: 0, y: 1 });
    expect(upright(true, { x: 1, y: 1 })).toEqual({ x: 1, y: 0 });
  });
  it("goes home from the bottom as it is seen", () => {
    expect([homeEdge(false, 0.5), homeEdge(false, 0.97), homeEdge(true, 0.97)]).toEqual([{}, { edge: 3 }, { edge: 4 }]);
  });
});
