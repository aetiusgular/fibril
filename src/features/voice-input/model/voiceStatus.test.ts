import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
// The shortcut's keys differ by system. `shortcut.linux.test.ts` has Linux.
vi.mock("../../../platform/tauri/platform", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../platform/tauri/platform")
  >()),
  IS_MAC: true,
}));

import {
  bytesToBase64,
  parseVoiceStatus,
  transcribeWav,
} from "./voiceCommands";
import {
  __setVoiceStatusReader,
  formatBytes,
  manualDownloadCommands,
  modelState,
  refreshVoiceStatus,
  selectedModel,
  voiceReady,
  voiceStatusSnapshot,
  voiceSupported,
} from "./voiceStatus";
import { testMicrophone } from "./micTest";
import { VOICE_INPUT_COMMAND, voiceShortcutPressed } from "./shortcut";

import { readyVoiceStatus, voiceModel, voiceStatus } from "./voiceFixture";

const STATUS = readyVoiceStatus();

afterEach(() => {
  __setVoiceStatusReader(null);
  invoke.mockReset();
  vi.unstubAllGlobals();
});

describe("voice status", () => {
  it("is ready only when the chosen model is whole and there is an engine", () => {
    expect(voiceReady(STATUS)).toBe(true);
    expect(voiceReady({ ...STATUS, available: false })).toBe(false);
    expect(voiceReady({ ...STATUS, selected: "parakeet-v2-en" })).toBe(false);
    expect(voiceReady({ ...STATUS, selected: "gone" })).toBe(false);
    expect(voiceReady(voiceStatus())).toBe(false);
    expect(voiceReady(null)).toBe(false);
    expect(selectedModel(STATUS)?.name).toBe("Parakeet Unified");
  });

  it("names the state of a model", () => {
    expect(modelState(STATUS.models[0])).toBe("ready");
    expect(modelState(voiceModel())).toBe("missing");
    expect(modelState(voiceModel({ bytesOnDisk: 12 }))).toBe("wrong-size");
  });

  it("is offered on macOS and Linux", () => {
    expect(voiceSupported(true, false)).toBe(true);
    expect(voiceSupported(false, true)).toBe(true);
    expect(voiceSupported(false, false)).toBe(false);
  });

  it("parses the app's answer and rejects anything else", () => {
    expect(parseVoiceStatus(STATUS)).toEqual(STATUS);
    expect(parseVoiceStatus(undefined)).toBeNull();
    expect(parseVoiceStatus({ ...STATUS, models: [] })).toBeNull();
    expect(
      parseVoiceStatus({
        ...STATUS,
        models: [{ ...STATUS.models[0], path: 4 }],
      }),
    ).toBeNull();
    expect(parseVoiceStatus({ ...STATUS, words: ["a", 1] })?.words).toEqual([
      "a",
    ]);
  });

  it("shares one request and publishes the result", async () => {
    const read = vi.fn(async () => STATUS);
    __setVoiceStatusReader(read);
    expect(voiceStatusSnapshot().checking).toBe(true);
    await Promise.all([refreshVoiceStatus(), refreshVoiceStatus()]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(voiceStatusSnapshot()).toEqual({
      status: STATUS,
      checking: false,
      error: null,
    });
  });

  it("reports a failed check", async () => {
    __setVoiceStatusReader(async () => {
      throw new Error("no app");
    });
    await refreshVoiceStatus();
    expect(voiceStatusSnapshot()).toEqual({
      status: null,
      checking: false,
      error: "no app",
    });
    __setVoiceStatusReader(async () => null);
    await refreshVoiceStatus();
    expect(voiceStatusSnapshot().error).toBe(
      "Could not read the voice input status.",
    );
  });

  it("gives copyable commands to fetch and check the model by hand", () => {
    const path =
      "/Users/sam/Library/Application Support/com.opone111.fibril/voice/m.gguf";
    const url = "https://example.invalid/m.gguf";
    expect(manualDownloadCommands(voiceModel({ path, url }))).toEqual([
      "mkdir -p '/Users/sam/Library/Application Support/com.opone111.fibril/voice'",
      `curl -L --fail -o '${path}' ${url}`,
      `shasum -a 256 '${path}'`,
    ]);
    expect(manualDownloadCommands(voiceModel({ path: "/a'b/m.bin" }))[2]).toBe(
      "shasum -a 256 '/a'\\''b/m.bin'",
    );
  });

  it("formats sizes", () => {
    expect(formatBytes(147_964_211)).toBe("141.1 MB");
    expect(formatBytes(2048)).toBe("2 KB");
  });
});

describe("voice commands", () => {
  it("encodes large WAVs as base64 in chunks", () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
    const decoded = Uint8Array.from(atob(bytesToBase64(bytes)), (c) =>
      c.charCodeAt(0),
    );
    expect(decoded).toEqual(bytes);
  });

  it("sends the WAV to voice_transcribe and nothing else", async () => {
    invoke.mockResolvedValue("hi");
    await expect(transcribeWav(new Uint8Array([1, 2, 3]))).resolves.toBe("hi");
    expect(invoke).toHaveBeenCalledWith("voice_transcribe", {
      wavBase64: "AQID",
    });
  });
});

describe("voice shortcut", () => {
  const key = (
    overrides: Partial<Parameters<typeof voiceShortcutPressed>[0]>,
  ) => ({
    key: "m",
    code: "KeyM",
    metaKey: true,
    shiftKey: true,
    ctrlKey: false,
    altKey: false,
    ...overrides,
  });

  it("is Cmd+Shift+M", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    expect(voiceShortcutPressed(key({}))).toBe(true);
    expect(voiceShortcutPressed(key({ key: "M" }))).toBe(true);
    expect(voiceShortcutPressed(key({ shiftKey: false }))).toBe(false);
    expect(voiceShortcutPressed(key({ altKey: true }))).toBe(false);
    expect(voiceShortcutPressed(key({ key: "n", code: "KeyN" }))).toBe(false);
  });

  it("can be turned off in Keybindings", () => {
    const stored = JSON.stringify({
      [VOICE_INPUT_COMMAND]: { disabled: true },
    });
    vi.stubGlobal("localStorage", {
      getItem: () => stored,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    expect(voiceShortcutPressed(key({}))).toBe(false);
  });
});

describe("testMicrophone", () => {
  it("reports the loudest sample and whether it was speech", async () => {
    const cancel = vi.fn();
    const open = vi.fn(async () => ({
      finish: () => ({
        chunks: [new Float32Array([0.01, -0.4]), new Float32Array([0.2])],
        sampleRate: 48_000,
      }),
      cancel,
    }));
    const wait = vi.fn(async () => undefined);
    const result = await testMicrophone(open, 2, wait);
    expect(open).toHaveBeenCalledWith(2);
    expect(wait).toHaveBeenCalledWith(2000);
    expect(result.heard).toBe(true);
    expect(result.peak).toBeCloseTo(0.4);
  });

  it("calls a silent room silent", async () => {
    const result = await testMicrophone(
      async () => ({
        finish: () => ({
          chunks: [new Float32Array([0.001])],
          sampleRate: 48_000,
        }),
        cancel: () => undefined,
      }),
      1,
      async () => undefined,
    );
    expect(result.heard).toBe(false);
  });
});
