import type { VoiceModel, VoiceStatus } from "./voiceCommands";

/** A model list for tests and browser fixtures. */
export function voiceModel(change: Partial<VoiceModel> = {}): VoiceModel {
  const id = change.id ?? "parakeet-unified-en";
  return {
    id,
    name: "Parakeet Unified",
    about:
      "The most accurate of these in published tests. Shows words while you speak.",
    languages: "English",
    license: "NVIDIA Open Model License",
    licenseUrl: "https://example.invalid/license",
    url: `https://example.invalid/${id}.gguf`,
    sha256: "4b".repeat(32),
    path: `/data/voice/${id}.gguf`,
    bytes: 731_357_568,
    bytesOnDisk: null,
    ...change,
  };
}

export function voiceStatus(change: Partial<VoiceStatus> = {}): VoiceStatus {
  return {
    available: true,
    selected: "parakeet-unified-en",
    words: [],
    models: [
      voiceModel(),
      voiceModel({
        id: "parakeet-v2-en",
        name: "Parakeet v2",
        about: "Nearly as accurate, under a standard open license.",
        license: "CC BY 4.0, NVIDIA",
        bytes: 729_574_912,
      }),
    ],
    ...change,
  };
}

/** The chosen model is on disk. */
export function readyVoiceStatus(): VoiceStatus {
  const status = voiceStatus();
  status.models[0].bytesOnDisk = status.models[0].bytes;
  return status;
}
