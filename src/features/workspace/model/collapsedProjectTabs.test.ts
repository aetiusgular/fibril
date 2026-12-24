// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collapsedProjectTabGroups, resetCollapsedProjectTabGroups, setProjectTabGroupCollapsed } from "./collapsedProjectTabs";

const KEY = "fibril:tab-groups:collapsed";

beforeEach(() => {
  localStorage.clear();
  resetCollapsedProjectTabGroups();
});

afterEach(() => {
  localStorage.clear();
  resetCollapsedProjectTabGroups();
});

describe("collapsed project tab groups", () => {
  it("starts from what was saved", () => {
    localStorage.setItem(KEY, JSON.stringify(["/repos/alpha"]));
    expect([...collapsedProjectTabGroups()]).toEqual(["/repos/alpha"]);
  });

  it("keeps the same set while nothing changes", () => {
    const before = collapsedProjectTabGroups();
    setProjectTabGroupCollapsed("/repos/alpha", false);
    expect(collapsedProjectTabGroups()).toBe(before);
    setProjectTabGroupCollapsed("/repos/alpha", true);
    expect(collapsedProjectTabGroups()).not.toBe(before);
  });
});
