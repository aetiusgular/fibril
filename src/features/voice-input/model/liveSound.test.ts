import { describe, expect, it, vi } from "vitest";
import { liveSound, stepOf, type LiveApi } from "./liveSound";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const fed: number[] = [];
  let release: (() => void)[] = [];
  let say!: (text: string) => void;
  const api = {
    start: vi.fn(async (_id: string, heard: (text: string) => void) => {
      say = heard;
    }),
    feed: vi.fn((_id: string, pcm: Uint8Array) => {
      fed.push(pcm.length / 2);
      return new Promise<void>((resolve) => release.push(resolve));
    }),
    end: vi.fn(async () => undefined),
  } satisfies LiveApi;
  const heard = vi.fn();
  const session = liveSound(api)(heard);
  const answer = async () => {
    const all = release;
    release = [];
    for (const run of all) run();
    await tick();
  };
  return { api, fed, heard, session, answer, say: (t: string) => say(t) };
}

describe("liveSound", () => {
  it("sends one piece at a time, in order, and loses no sound", async () => {
    const { fed, session, answer } = setup();
    // 10 buffers of a 44.1 kHz microphone, 0.93 seconds.
    for (let i = 0; i < 10; i += 1) {
      session.push(new Float32Array(4096), 44_100);
      if (i === 4) await tick();
    }
    expect(fed).toHaveLength(1);
    await answer();
    expect(fed).toHaveLength(2);
    await answer();
    const sent = fed.reduce((sum, n) => sum + n, 0);
    expect(Math.abs(sent - (40_960 * 16_000) / 44_100)).toBeLessThan(160);
  });

  it("knows the steps in which rates meet", () => {
    expect(stepOf(48_000)).toBe(3);
    expect(stepOf(44_100)).toBe(441);
    expect(stepOf(16_000)).toBe(1);
  });

  it("ends, and passes on nothing after that", async () => {
    const { api, heard, session, say } = setup();
    await tick();
    say("hello");
    session.end();
    say("hello there");
    session.push(new Float32Array(48_000), 48_000);
    await tick();
    expect(heard.mock.calls).toEqual([["hello"]]);
    expect(api.feed).not.toHaveBeenCalled();
    expect(api.end).toHaveBeenCalledWith(api.start.mock.calls[0][0]);
  });

  it("stays quiet when the app cannot do it", async () => {
    const { api, heard } = setup();
    await tick();
    api.start.mockRejectedValueOnce(new Error("no"));
    const session = liveSound(api)(heard);
    session.push(new Float32Array(48_000), 48_000);
    await tick();
    expect(api.feed).not.toHaveBeenCalled();
  });
});
