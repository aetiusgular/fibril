// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../../../platform/tauri/platform", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../platform/tauri/platform")
  >()),
  IS_MAC: true,
}));

import { VoiceSettings, type VoiceSettingsDeps } from "./VoiceSettings";
import { __setVoiceStatusReader } from "../model/voiceStatus";
import { __setVoiceDownloadApi } from "../model/voiceDownload";
import { readyVoiceStatus, voiceStatus } from "../model/voiceFixture";
import type { ModelProgress, VoiceStatus } from "../model/voiceCommands";

let container: HTMLDivElement;
let root: Root;
let status: VoiceStatus | null;

// StrictMode, as in the app: its extra unmount once left a row on "Starting…".
async function render(deps: Partial<VoiceSettingsDeps> = {}) {
  await act(async () =>
    root.render(
      createElement(
        StrictMode,
        null,
        createElement(VoiceSettings, {
          deps: { supported: true, micTestSeconds: 1, ...deps },
        }),
      ),
    ),
  );
}

const text = () => container.textContent ?? "";
const row = (id: string) =>
  container.querySelector<HTMLElement>(`[data-voice-model="${id}"]`)!;
const buttonIn = (parent: HTMLElement, name: string) =>
  Array.from(parent.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === name,
  );
const radio = (id: string) =>
  row(id).querySelector<HTMLButtonElement>('[role="radio"]')!;

const FIRST = "parakeet-unified-en";
const SECOND = "parakeet-v2-en";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  status = voiceStatus();
  __setVoiceStatusReader(async () => status);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  __setVoiceStatusReader(null);
  __setVoiceDownloadApi(null);
  vi.unstubAllGlobals();
});

describe("VoiceSettings", () => {
  it("lists the models with size and license, and asks for a download", async () => {
    await render();
    expect(text()).toContain("Download a model to use the mic button.");
    expect(row(FIRST).textContent).toContain("Parakeet Unified");
    expect(row(FIRST).textContent).toContain("English. 697.5 MB.");
    expect(row(FIRST).textContent).toContain("NVIDIA Open Model License");
    expect(buttonIn(row(FIRST), "Download")).toBeDefined();
    expect(radio(FIRST).disabled).toBe(true);
  });

  it("reads ready, and swaps to another downloaded model", async () => {
    status = readyVoiceStatus();
    status.models[1].bytesOnDisk = status.models[1].bytes;
    const select = vi.fn(async (id: string) => {
      status = { ...status!, selected: id };
    });
    await render({ select });
    expect(text()).toContain("Ready. Use the mic button in the composer");
    expect(radio(FIRST).getAttribute("aria-checked")).toBe("true");
    await act(async () => radio(SECOND).click());
    expect(select).toHaveBeenCalledWith(SECOND);
    expect(radio(FIRST).getAttribute("aria-checked")).toBe("false");
    expect(radio(SECOND).getAttribute("aria-checked")).toBe("true");
  });

  it("deletes a downloaded model", async () => {
    status = readyVoiceStatus();
    const remove = vi.fn(async () => {
      status = voiceStatus();
    });
    await render({ remove });
    await act(async () => buttonIn(row(FIRST), "Delete")!.click());
    expect(remove).toHaveBeenCalledWith(FIRST);
    expect(text()).toContain("Download a model to use the mic button.");
  });

  it("offers to download again when the file is the wrong size", async () => {
    status!.models[0].bytesOnDisk = 1_048_576;
    await render();
    expect(text()).toContain("The file is 1.0 MB, not 697.5 MB.");
    expect(buttonIn(row(FIRST), "Download again")).toBeDefined();
  });

  it("shows a download's progress, also after Settings was closed", async () => {
    let report!: (progress: ModelProgress) => void;
    let finish!: () => void;
    const stopListening = vi.fn();
    const download = vi.fn(
      (_id: string) => new Promise<void>((resolve) => (finish = resolve)),
    );
    __setVoiceDownloadApi({
      download,
      onProgress: async (handler) => {
        report = handler;
        return stopListening;
      },
    });
    await render();
    await act(async () => buttonIn(row(FIRST), "Download")!.click());
    expect(download).toHaveBeenCalledWith(FIRST);
    expect(text()).toContain("Starting…");
    // One at a time.
    expect(buttonIn(row(SECOND), "Download")!.disabled).toBe(true);
    await act(async () =>
      report({ received: 365_678_784, total: 731_357_568 }),
    );
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    expect(
      container
        .querySelector('[role="progressbar"]')
        ?.getAttribute("aria-valuenow"),
    ).toBe("50");
    expect(text()).toContain("348.7 MB of 697.5 MB");
    status = readyVoiceStatus();
    await act(async () => finish());
    expect(stopListening).toHaveBeenCalled();
    expect(text()).toContain("Ready.");
    expect(text()).not.toContain("Starting…");
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("says nothing went wrong after Cancel", async () => {
    let fail!: (reason: string) => void;
    const cancel = vi.fn(async () => fail("Download canceled."));
    __setVoiceDownloadApi({
      download: () => new Promise<void>((_, reject) => (fail = reject)),
      cancel,
      onProgress: async () => () => {},
    });
    await render();
    await act(async () => buttonIn(row(FIRST), "Download")!.click());
    await act(async () => buttonIn(row(FIRST), "Cancel")!.click());
    expect(cancel).toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(buttonIn(row(FIRST), "Download")).toBeDefined();
  });

  it("shows a failed download with the way to do it by hand", async () => {
    __setVoiceDownloadApi({
      download: async () => {
        throw "Downloaded model does not match its published SHA-256.";
      },
      onProgress: async () => () => {},
    });
    await render();
    await act(async () => buttonIn(row(FIRST), "Download")!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Downloaded model does not match its published SHA-256.",
    );
    expect(text()).toContain("curl -L --fail -o");
    expect(text()).toContain(status!.models[0].sha256);
    expect(text()).toContain("731,357,568 bytes");
    expect(buttonIn(row(FIRST), "Cancel")).toBeUndefined();
  });

  it("saves the user's words, one on each line", async () => {
    const saveWords = vi.fn(async (words: string[]) => {
      status = { ...status!, words };
    });
    status!.words = ["Fibril"];
    await render({ saveWords });
    const field = container.querySelector("textarea")!;
    expect(field.value).toBe("Fibril");
    const save = () => buttonIn(container, "Save words")!;
    expect(save().disabled).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(field, "Fibril\nllama-swap");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => save().click());
    expect(saveWords).toHaveBeenCalledWith(["Fibril", "llama-swap"]);
    expect(save().disabled).toBe(true);
  });

  it("shows why a change did not work", async () => {
    status = readyVoiceStatus();
    await render({
      remove: async () => {
        throw "Permission denied";
      },
    });
    await act(async () => buttonIn(row(FIRST), "Delete")!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Permission denied",
    );
  });

  it("tests the microphone without keeping audio", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const cancel = vi.fn();
    const open = vi.fn(async () => ({
      finish: () => ({
        chunks: [new Float32Array([0.5])],
        sampleRate: 48_000,
      }),
      cancel,
    }));
    await render({ open });
    await act(async () => buttonIn(container, "Test microphone")!.click());
    expect(buttonIn(container, "Listening…")?.disabled).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(text()).toContain("Heard you. Peak level 50%.");
    vi.useRealTimers();
  });

  it("says so where it is not offered", async () => {
    await render({ supported: false });
    expect(text()).toBe("Voice input works on macOS and Linux.");
  });
});
