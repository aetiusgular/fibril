import { afterEach, describe, expect, it, vi } from "vitest";

const statFiles = vi.hoisted(() => vi.fn());

vi.mock("../../../platform/tauri/fs", () => ({ statFiles }));

import {
  invalidateWatchedFiles,
  nudgeWatchedFiles,
  watchFile,
} from "./fileWatch";

describe("file watch", () => {
  const stops: Array<() => void> = [];

  afterEach(() => {
    while (stops.length > 0) stops.pop()?.();
    statFiles.mockReset();
  });

  it("reconciles the file after establishing its initial mtime baseline", async () => {
    statFiles.mockResolvedValue([{ path: "/repo/README.md", mtimeMs: 2 }]);
    const changed = vi.fn();

    stops.push(watchFile("/repo/README.md", changed));

    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
  });

  it("does not notify again while the sampled mtime is unchanged", async () => {
    statFiles.mockResolvedValue([{ path: "/repo/README.md", mtimeMs: 2 }]);
    const changed = vi.fn();
    stops.push(watchFile("/repo/README.md", changed));
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());

    nudgeWatchedFiles(["/repo/README.md"]);

    await vi.waitFor(() => expect(statFiles).toHaveBeenCalledTimes(2));
    expect(changed).toHaveBeenCalledOnce();
  });

  it("notifies when a later sample observes a different mtime", async () => {
    statFiles
      .mockResolvedValueOnce([{ path: "/repo/README.md", mtimeMs: 2 }])
      .mockResolvedValueOnce([{ path: "/repo/README.md", mtimeMs: 3 }]);
    const changed = vi.fn();
    stops.push(watchFile("/repo/README.md", changed));
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());

    nudgeWatchedFiles(["/repo/README.md"]);

    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
  });

  it("does not duplicate an invalidation while resetting its baseline", async () => {
    statFiles.mockResolvedValue([{ path: "/repo/README.md", mtimeMs: 2 }]);
    const changed = vi.fn();
    stops.push(watchFile("/repo/README.md", changed));
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());

    invalidateWatchedFiles(["/repo/README.md"]);

    await vi.waitFor(() => expect(statFiles).toHaveBeenCalledTimes(2));
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("notices what another program writes while the window stays in front", async () => {
    vi.useFakeTimers();
    try {
      let mtimeMs = 2;
      statFiles.mockImplementation(async (paths: string[]) => paths.map((path) => ({ path, mtimeMs })));
      const changed = vi.fn();
      stops.push(watchFile("/repo/notes.md", changed));
      await vi.advanceTimersByTimeAsync(0);
      expect(changed).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(10_000);
      expect(changed).toHaveBeenCalledOnce();
      mtimeMs = 3;
      await vi.advanceTimersByTimeAsync(2_000);
      expect(changed).toHaveBeenCalledTimes(2);

      // With nothing open there is nothing to ask about.
      stops.pop()!();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks another machine less often, and is not held up by one that gives no answer", async () => {
    vi.useFakeTimers();
    try {
      const far = "remote://oslo/work/notes.md";
      let mtimeMs = 2;
      const asked: string[][] = [];
      statFiles.mockImplementation((paths: string[]) => {
        asked.push(paths);
        if (paths.includes(far) && asked.filter((entry) => entry.includes(far)).length > 2) return new Promise(() => {});
        return Promise.resolve(paths.map((path) => ({ path, mtimeMs })));
      });
      const here = vi.fn();
      stops.push(watchFile("/repo/notes.md", here), watchFile(far, vi.fn()));
      await vi.advanceTimersByTimeAsync(0);
      asked.length = 0;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(asked.filter((entry) => entry.includes("/repo/notes.md"))).toHaveLength(5);
      expect(asked.filter((entry) => entry.includes(far))).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(30_000);
      asked.length = 0;
      mtimeMs = 3;
      here.mockClear();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(here).toHaveBeenCalledOnce();
      expect(asked).toEqual([["/repo/notes.md"]]);
    } finally {
      vi.useRealTimers();
    }
  });
});
