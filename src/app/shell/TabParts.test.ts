import { describe, expect, it } from "vitest";
import { titleTabClosable, type Tab } from "./TabParts";

function tab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "t1",
    project: "agent-terminal",
    title: "",
    more: [],
    sessionCount: 1,
    harnesses: [],
    busyHarnesses: [],
    files: [],
    ...overrides,
  };
}

describe("titleTabClosable", () => {
  it("hides close on a sole blank tab", () => {
    expect(titleTabClosable(tab({ blank: true }), 1)).toBe(false);
  });

  it("shows close on a sole tab once it has a conversation", () => {
    expect(titleTabClosable(tab({ blank: false }), 1)).toBe(true);
  });

  it("allows a blank tab to be removed when another tab remains", () => {
    expect(titleTabClosable(tab({ blank: true }), 2)).toBe(true);
  });
});
