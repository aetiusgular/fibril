import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { setChatsRootForTest } from "../../chat-shell/model/chatHome";
import { resolveProjectLocation } from "../../../platform/tauri/fs";
import {
  forgetProjectLocation,
  rememberProjectLocation,
  synchronizeProjectLocation,
} from "./projectLocation";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../platform/tauri/fs", () => ({
  resolveProjectLocation: vi.fn(),
}));

function mockLocalStorage() {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
      clear: () => data.clear(),
      key: (index: number) => [...data.keys()][index] ?? null,
      get length() {
        return data.size;
      },
    },
  });
}

beforeEach(() => {
  mockLocalStorage();
  vi.mocked(resolveProjectLocation).mockReset();
});

describe("project location synchronization", () => {
  it("makes the folder of a chat without a project again when an empty one was cleared", async () => {
    setChatsRootForTest("/data/chats");
    vi.mocked(invoke).mockResolvedValue("/data/chats/abc-1f2e");
    vi.mocked(resolveProjectLocation).mockResolvedValue({ path: "/data/chats/abc-1f2e", identity: "unix:1:3" });
    await expect(synchronizeProjectLocation("/data/chats/abc-1f2e")).resolves.toMatchObject({ moved: false });
    expect(invoke).toHaveBeenCalledWith("chat_home", { name: "abc-1f2e" });
    vi.mocked(invoke).mockClear();
    await synchronizeProjectLocation("/work/fibril");
    expect(invoke).not.toHaveBeenCalled();
    setChatsRootForTest("");
  });

  it("records an identity and uses it to follow a rename", async () => {
    vi.mocked(resolveProjectLocation)
      .mockResolvedValueOnce({ path: "/work/fibril", identity: "unix:1:2" })
      .mockResolvedValueOnce({
        path: "/work/fibril-personal",
        identity: "unix:1:2",
      });

    await rememberProjectLocation("/work/fibril");
    await expect(synchronizeProjectLocation("/work/fibril")).resolves.toEqual(
      {
        path: "/work/fibril-personal",
        identity: "unix:1:2",
        moved: true,
      },
    );
    expect(resolveProjectLocation).toHaveBeenLastCalledWith(
      "/work/fibril",
      "unix:1:2",
    );
  });

  it("cannot guess a rename before an identity has been recorded", async () => {
    vi.mocked(resolveProjectLocation).mockResolvedValueOnce(null);
    await expect(
      synchronizeProjectLocation("/work/missing"),
    ).resolves.toBeNull();
    expect(resolveProjectLocation).toHaveBeenCalledWith(
      "/work/missing",
      undefined,
    );
  });

  it("forgets the saved identity when a project is removed", async () => {
    vi.mocked(resolveProjectLocation)
      .mockResolvedValueOnce({ path: "/work/repo", identity: "unix:1:2" })
      .mockResolvedValueOnce(null);
    await rememberProjectLocation("/work/repo");
    forgetProjectLocation("/work/repo");
    await synchronizeProjectLocation("/work/repo");
    expect(resolveProjectLocation).toHaveBeenLastCalledWith(
      "/work/repo",
      undefined,
    );
  });
});
