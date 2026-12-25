// @vitest-environment happy-dom
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../../../platform/tauri/platform", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../platform/tauri/platform")
  >()),
  IS_MAC: true,
}));

import { formatElapsed, VoiceInputButton } from "./VoiceInputButton";
import { __setVoiceStatusReader } from "../model/voiceStatus";
import type { VoiceStatus } from "../model/voiceCommands";
import { readyVoiceStatus, voiceStatus } from "../model/voiceFixture";
import type { AudioCapture } from "../model/recorder";

const READY = readyVoiceStatus();
const MISSING = voiceStatus();

let container: HTMLDivElement;
let root: Root;
let textarea: HTMLTextAreaElement;
let canceled = 0;
const transcribe = vi.fn(async (_wav: Uint8Array) => "dictated text");
const prepare = vi.fn(async () => undefined);
let hear: (text: string) => void = () => {};
const endLive = vi.fn();
const live = vi.fn((heard: (text: string) => void) => {
  hear = heard;
  return { push: () => {}, end: endLive };
});
const open = vi.fn(async (): Promise<AudioCapture> => ({
  finish: () => ({
    chunks: [new Float32Array(16_000)],
    sampleRate: 16_000,
  }),
  cancel: () => {
    canceled += 1;
  },
}));

async function render(
  status: VoiceStatus | null,
  props: { supported?: boolean; disabled?: boolean; onSetUp?: () => void } = {},
) {
  __setVoiceStatusReader(async () => status);
  const ref = createRef<HTMLTextAreaElement>();
  await act(async () =>
    root.render(
      createElement(
        "div",
        null,
        createElement("textarea", {
          ref,
          defaultValue: "Fix ",
          "aria-label": "Message",
        }),
        createElement(VoiceInputButton, {
          textareaRef: ref,
          disabled: props.disabled,
          onSetUp: props.onSetUp,
          deps: {
            supported: props.supported ?? true,
            open,
            transcribe,
            prepare,
            live,
          },
        }),
      ),
    ),
  );
  textarea = ref.current!;
}

const button = () =>
  container.querySelector<HTMLButtonElement>("[data-voice-input] button");
const phase = () =>
  container.querySelector<HTMLElement>("[data-voice-input]")?.dataset
    .voiceInput;

async function click() {
  await act(async () => button()!.click());
}

async function press(init: KeyboardEventInit) {
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, ...init }),
    );
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  canceled = 0;
  transcribe.mockClear();
  open.mockClear();
  prepare.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  __setVoiceStatusReader(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("VoiceInputButton", () => {
  it("is hidden without a model, and in a build without an engine", async () => {
    await render(MISSING);
    expect(button()).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    await render({ ...READY, available: false }, { onSetUp: vi.fn() });
    expect(container.querySelector("button")).toBeNull();
  });

  it("shows the way to setup, where there is one, instead of hiding", async () => {
    const onSetUp = vi.fn();
    await render(MISSING, { onSetUp });
    const setUp =
      container.querySelector<HTMLButtonElement>("[data-voice-setup]")!;
    expect(setUp.title).toContain("speech model");
    await act(async () => setUp.click());
    expect(onSetUp).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    // Not before the app has answered, and not once voice input works.
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(null, { onSetUp });
    expect(container.querySelector("[data-voice-setup]")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(READY, { onSetUp });
    expect(container.querySelector("[data-voice-setup]")).toBeNull();
    expect(button()).not.toBeNull();
  });

  it("is hidden off macOS and never asks the app there", async () => {
    const read = vi.fn(async () => READY);
    __setVoiceStatusReader(read);
    const ref = createRef<HTMLTextAreaElement>();
    await act(async () =>
      root.render(
        createElement(VoiceInputButton, {
          textareaRef: ref,
          deps: { supported: false },
        }),
      ),
    );
    expect(button()).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("records, shows elapsed time, transcribes and inserts at the caret", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    await render(READY);
    expect(button()!.getAttribute("aria-label")).toBe("Voice input");
    textarea.focus();
    textarea.setSelectionRange(4, 4);
    await click();
    expect(prepare).toHaveBeenCalledOnce();
    expect(phase()).toBe("recording");
    expect(button()!.getAttribute("aria-label")).toBe("Stop and transcribe");
    expect(button()!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    expect(container.querySelector('[role="timer"]')?.textContent).toBe("0:03");
    await click();
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(phase()).toBe("idle"));
    expect(textarea.value).toBe("Fix dictated text");
  });

  it("shows a spinner while transcribing", async () => {
    let finish!: (text: string) => void;
    transcribe.mockImplementationOnce(
      () => new Promise<string>((resolve) => (finish = resolve)),
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    await render(READY);
    await click();
    vi.setSystemTime(Date.now() + 1_000);
    await click();
    expect(phase()).toBe("transcribing");
    expect(button()!.disabled).toBe(true);
    expect(button()!.getAttribute("aria-label")).toBe("Transcribing");
    expect(container.querySelector(".animate-spin")).not.toBeNull();
    await act(async () => finish("ok"));
    expect(phase()).toBe("idle");
  });

  it("shows the words while the user speaks, then the full transcript", async () => {
    await render(READY);
    textarea.setSelectionRange(4, 4);
    await click();
    await act(async () => hear("dictated"));
    expect(textarea.value).toBe("Fix dictated");
    await act(async () => hear("dictated tex"));
    expect(textarea.value).toBe("Fix dictated tex");
    vi.setSystemTime(Date.now() + 2_000);
    await click();
    expect(endLive).toHaveBeenCalled();
    expect(textarea.value).toBe("Fix dictated text");
  });

  it("takes the words back on Escape", async () => {
    await render(READY);
    await click();
    await act(async () => hear("never mind"));
    expect(textarea.value).toBe("Fix never mind");
    await press({ key: "Escape" });
    expect(textarea.value).toBe("Fix ");
  });

  it("ends with the message when it is sent while the user speaks", async () => {
    await render(READY);
    await click();
    await act(async () => hear("send this"));
    // Sending empties the box.
    textarea.value = "";
    await act(async () => hear("send this now"));
    expect(textarea.value).toBe("");
    expect(phase()).toBe("idle");
    expect(canceled).toBe(1);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("Escape cancels a recording without transcribing", async () => {
    await render(READY);
    await click();
    expect(phase()).toBe("recording");
    await press({ key: "Escape" });
    expect(phase()).toBe("idle");
    expect(canceled).toBe(1);
    expect(transcribe).not.toHaveBeenCalled();
    expect(textarea.value).toBe("Fix ");
  });

  it("Cmd+Shift+M starts and stops from the focused composer only", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await render(READY);
    const shortcut = {
      key: "m",
      code: "KeyM",
      metaKey: true,
      shiftKey: true,
    };
    // Focus elsewhere: another composer's shortcut, not this one's.
    await press(shortcut);
    expect(phase()).toBe("idle");
    textarea.focus();
    await press(shortcut);
    expect(phase()).toBe("recording");
    vi.setSystemTime(Date.now() + 1_000);
    await press(shortcut);
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  });

  it("shows why it failed, then clears", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    open.mockRejectedValueOnce(
      Object.assign(new Error("denied"), { name: "NotAllowedError" }),
    );
    await render(READY);
    await click();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Microphone access is off",
    );
    await act(async () => {
      vi.advanceTimersByTime(8_000);
    });
    expect(phase()).toBe("idle");
  });

  it("is disabled with the composer", async () => {
    await render(READY, { disabled: true });
    expect(button()!.disabled).toBe(true);
  });
});

describe("formatElapsed", () => {
  it("reads as minutes and seconds", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(65_400)).toBe("1:05");
    expect(formatElapsed(300_000)).toBe("5:00");
  });
});
