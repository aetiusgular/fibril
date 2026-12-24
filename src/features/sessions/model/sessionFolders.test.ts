import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionSummary } from "../data/sessionStore";
import { addSessionToFolder, createFolderWithSessions, folderContaining, loadSessionFolders, placeSessionInFolder, saveSessionFolders, setFolderCollapsed, uniqueFolderName, type SessionFolder } from "./sessionFolders";

function summary(
  id: string,
  overrides: Partial<SessionSummary> = {},
): SessionSummary {
  return {
    id,
    cwd: "/tmp/project",
    harness: "cursor",
    model: "gpt-5",
    runtimeMode: "supervised",
    title: `cursor · ${id}`,
    createdAt: 1,
    updatedAt: 1,
    additions: 0,
    deletions: 0,
    ...overrides,
  };
}

function folder(
  id: string,
  sessionIds: string[],
  overrides: Partial<SessionFolder> = {},
): SessionFolder {
  return {
    id,
    name: id,
    sessionIds,
    collapsed: false,
    ...overrides,
  };
}

function mockLocalStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
}

describe("uniqueFolderName", () => {
  it("uses New folder, then numbers", () => {
    expect(uniqueFolderName([])).toBe("New folder");
    expect(uniqueFolderName([folder("a", ["s"], { name: "New folder" })])).toBe(
      "New folder 2",
    );
    expect(
      uniqueFolderName([
        folder("a", ["s1"], { name: "New folder" }),
        folder("b", ["s2"], { name: "New folder 2" }),
      ]),
    ).toBe("New folder 3");
  });
});

describe("folder mutations", () => {
  it("creates a folder at the top and pulls members out of other folders", () => {
    const existing = [folder("old", ["a", "c"], { name: "Old" })];
    const { folders, id } = createFolderWithSessions(existing, ["a", "b"]);
    expect(id).toBeTruthy();
    expect(folders[0]).toMatchObject({
      id,
      name: "New folder",
      sessionIds: ["a", "b"],
      collapsed: false,
    });
    expect(folders[1]).toMatchObject({ id: "old", sessionIds: ["c"] });
  });

  it("adds a session to a folder and drops an emptied source folder", () => {
    const folders = [folder("src", ["a"]), folder("dst", ["b"])];
    const next = addSessionToFolder(folders, "dst", "a");
    expect(next.map((entry) => entry.id)).toEqual(["dst"]);
    expect(next[0]?.sessionIds).toEqual(["b", "a"]);
  });

  it("places the current session in an existing expanded folder", () => {
    const folders = [folder("work", ["a"], { collapsed: true })];
    expect(
      placeSessionInFolder(folders, "b", {
        kind: "existing",
        folderId: "work",
      }),
    ).toEqual([folder("work", ["a", "b"], { collapsed: false })]);
  });

  it("creates a named folder for the current session", () => {
    const folders = placeSessionInFolder([], "a", {
      kind: "new",
      name: "  Launch work  ",
    });
    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatchObject({
      name: "Launch work",
      sessionIds: ["a"],
      collapsed: false,
    });
  });

  it("is a no-op when adding a session already in that folder", () => {
    const folders = [folder("g", ["a"])];
    expect(addSessionToFolder(folders, "g", "a")).toBe(folders);
  });

  it("toggles collapsed without rewriting unchanged folders", () => {
    const folders = [folder("g", ["a"], { collapsed: false })];
    expect(setFolderCollapsed(folders, "g", false)).toBe(folders);
    expect(setFolderCollapsed(folders, "g", true)[0]?.collapsed).toBe(true);
  });
});

describe("folderContaining", () => {
  it("finds the folder a session belongs to", () => {
    const folders = [folder("g", ["a"])];
    expect(folderContaining(folders, "a")?.id).toBe("g");
    expect(folderContaining(folders, "b")).toBeUndefined();
  });
});

describe("session folder persistence", () => {
  beforeEach(() => {
    mockLocalStorage();
  });

  afterEach(() => {
    mockLocalStorage();
  });

  it("round-trips folders for a project and ignores another cwd", () => {
    const folders = [folder("g", ["a"], { name: "Work", collapsed: true })];
    saveSessionFolders("/tmp/project/", folders);
    expect(loadSessionFolders("/tmp/project")).toEqual(folders);
    expect(loadSessionFolders("/tmp/other")).toEqual([]);
  });

  it("does not persist the home cwd", () => {
    saveSessionFolders("~", [folder("g", ["a"])]);
    expect(loadSessionFolders("~")).toEqual([]);
  });

  it("round-trips a folder color", () => {
    const folders = [folder("g", ["a"], { name: "Work", colorIndex: 4 })];
    saveSessionFolders("/tmp/project", folders);
    expect(loadSessionFolders("/tmp/project")[0]?.colorIndex).toBe(4);
  });

  it("round-trips a custom folder color and prefers it over a palette index", () => {
    const folders = [
      folder("g", ["a"], { name: "Work", customColor: "#AABBCC" }),
    ];
    saveSessionFolders("/tmp/project", folders);
    expect(loadSessionFolders("/tmp/project")[0]).toMatchObject({
      customColor: "#aabbcc",
    });
    expect(loadSessionFolders("/tmp/project")[0]?.colorIndex).toBeUndefined();

    saveSessionFolders("/tmp/project", [
      folder("g", ["a"], {
        name: "Work",
        colorIndex: 4,
        customColor: "#ff00aa",
      }),
    ]);
    expect(loadSessionFolders("/tmp/project")[0]).toMatchObject({
      customColor: "#ff00aa",
    });
    expect(loadSessionFolders("/tmp/project")[0]?.colorIndex).toBeUndefined();
  });

  it("drops an invalid custom folder color on load", () => {
    saveSessionFolders("/tmp/project", [
      folder("g", ["a"], { name: "Work", customColor: "red" }),
    ]);
    expect(loadSessionFolders("/tmp/project")[0]?.customColor).toBeUndefined();
  });

  it("drops a project key when the last folder is gone", () => {
    saveSessionFolders("/tmp/project", [folder("g", ["a"])]);
    saveSessionFolders("/tmp/project", []);
    expect(localStorage.getItem("fibril.sessionFolders")).toBe("{}");
  });
});
