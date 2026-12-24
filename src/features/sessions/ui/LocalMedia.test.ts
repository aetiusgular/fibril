// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => ({ mtime: null as number | null, opened: [] as string[], streams: 0 }));
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
  isTauri: () => false,
  invoke: vi.fn(async (command: string, input: { path: string }) => {
    if (command !== "allow_video_stream") return undefined;
    disk.streams += 1;
    if (disk.mtime === null) throw new Error("not there");
    return input.path;
  }),
}));
vi.mock("../../../platform/tauri/fs", async (original) => ({
  ...(await original<typeof import("../../../platform/tauri/fs")>()),
  statFiles: async (paths: string[]) => paths.map((path) => ({ path, mtimeMs: disk.mtime })),
  openPathWithDefaultApp: async (path: string) => void disk.opened.push(path),
}));
const { LocalMedia } = await import("./LocalMedia");

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.useFakeTimers({ now: 1_000_000 });
  Object.assign(disk, { mtime: null, opened: [], streams: 0 });
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const show = (fallback: ReactNode = null, path = "/repo/out/clip.mp4") => act(async () => root.render(createElement(LocalMedia, { path, label: "clip", fallback })));
const pass = (time: number) => act(async () => { await vi.advanceTimersByTimeAsync(time); });
const breaks = () => act(async () => void box.querySelector("video")!.dispatchEvent(new Event("error")));

it("says that a video cannot be played, where nothing else would be shown", async () => {
  disk.mtime = 10;
  await show();
  await breaks();
  expect(box.textContent).toContain("clip.mp4 cannot be played here.");
  act(() => box.querySelector("button")!.click());
  expect(disk.opened).toEqual(["/repo/out/clip.mp4"]);
  await pass(20_000);
  expect(disk.streams).toBe(1);
});

it("keeps the link a reply had, and says when the file is still being written", async () => {
  disk.mtime = 10;
  await show(createElement("a", { href: "#" }, "the clip"));
  await breaks();
  expect(box.textContent).toBe("the clip");
  disk.mtime = Date.now();
  await pass(1_600);
  expect(box.textContent).toContain("clip.mp4 is still being written");
});

it("shows a video once it is there and nobody writes to it any more", async () => {
  await show();
  expect(box.textContent).toContain("clip.mp4 is not there yet.");
  for (let step = 0; step < 4; step++) { disk.mtime = Date.now(); await pass(1_500); }
  expect(box.textContent).toContain("is still being written. It shows here once it is done.");
  expect(disk.streams).toBe(1);
  await pass(6_000);
  expect(disk.streams).toBe(2);
  expect(box.querySelector("video")?.getAttribute("src")).toBe("asset:///repo/out/clip.mp4");
});

it("does not open half a video", async () => {
  disk.mtime = Date.now();
  await show();
  expect(box.querySelector("video")).toBeNull();
  expect(box.textContent).toContain("is still being written");
  await pass(6_000);
  expect(box.querySelector("video")).not.toBeNull();
});

it("offers no program of this computer for a file on another one", async () => {
  disk.mtime = 10;
  await show(null, "remote://box/repo/none.png");
  await pass(10);
  expect(box.textContent).toContain("none.png cannot be shown here.");
  expect(box.querySelector("button")).toBeNull();
});
