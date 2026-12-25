import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { LiveApi } from "./liveSound";

/** One model of the list in `crates/voice/src/catalog.rs`. */
export type VoiceModel = {
  id: string;
  name: string;
  about: string;
  languages: string;
  license: string;
  licenseUrl: string;
  url: string;
  sha256: string;
  path: string;
  bytes: number;
  /** Size of the file on disk, or null when there is none. */
  bytesOnDisk: number | null;
};

/** What `voice_status` in `src-tauri/src/voice_input.rs` reports. */
export type VoiceStatus = {
  /** Whether this build can turn speech into text at all. */
  available: boolean;
  /** The id of the chosen model. */
  selected: string;
  /** The user's own names and terms. */
  words: string[];
  models: VoiceModel[];
};

export type ModelProgress = { received: number; total: number };

const PROGRESS_EVENT = "fibril:voice-model-progress";

const MODEL_TEXTS = [
  "id",
  "name",
  "about",
  "languages",
  "license",
  "licenseUrl",
  "url",
  "sha256",
  "path",
] as const;

function parseModel(value: unknown): VoiceModel | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!MODEL_TEXTS.every((key) => typeof raw[key] === "string")) return null;
  if (typeof raw.bytes !== "number" || !(raw.bytes > 0)) return null;
  return {
    ...(raw as VoiceModel),
    bytesOnDisk: typeof raw.bytesOnDisk === "number" ? raw.bytesOnDisk : null,
  };
}

/** Null when the answer is not a status, for example outside the app. */
export function parseVoiceStatus(value: unknown): VoiceStatus | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.models) || typeof raw.selected !== "string") {
    return null;
  }
  const models = raw.models.map(parseModel);
  if (!models.length || models.some((model) => !model)) return null;
  return {
    available: raw.available === true,
    selected: raw.selected,
    words: Array.isArray(raw.words)
      ? raw.words.filter((word): word is string => typeof word === "string")
      : [],
    models: models as VoiceModel[],
  };
}

export async function readVoiceStatus(): Promise<VoiceStatus | null> {
  return parseVoiceStatus(await invoke<unknown>("voice_status"));
}

/** Loads the chosen model ahead of the end of a recording. */
export function prepareVoice(): Promise<void> {
  return invoke<void>("voice_prepare");
}

/** Text while the user speaks. Everything heard so far comes each time. */
export const voiceLiveApi: LiveApi = {
  start: async (id, heard) => {
    const channel = new Channel<string>();
    channel.onmessage = heard;
    await invoke<void>("voice_live_start", { id, heard: channel });
  },
  feed: async (id, pcm) =>
    invoke<void>("voice_live_feed", { id, pcmBase64: bytesToBase64(pcm) }),
  end: async (id) => invoke<void>("voice_live_end", { id }),
};

/** Runs the chosen model on this machine. The audio is not sent anywhere. */
export function transcribeWav(wav: Uint8Array): Promise<string> {
  return invoke<string>("voice_transcribe", { wavBase64: bytesToBase64(wav) });
}

export function downloadVoiceModel(id: string): Promise<void> {
  return invoke<void>("voice_download_model", { id });
}

export function cancelVoiceModelDownload(): Promise<void> {
  return invoke<void>("voice_cancel_download");
}

export function selectVoiceModel(id: string): Promise<void> {
  return invoke<void>("voice_select_model", { id });
}

export function deleteVoiceModel(id: string): Promise<void> {
  return invoke<void>("voice_delete_model", { id });
}

export function setVoiceWords(words: string[]): Promise<void> {
  return invoke<void>("voice_set_words", { words });
}

export function onModelProgress(
  handler: (progress: ModelProgress) => void,
): Promise<UnlistenFn> {
  return listen<ModelProgress>(PROGRESS_EVENT, (event) =>
    handler(event.payload),
  );
}

/** Base64 without building one huge argument list for String.fromCharCode. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
