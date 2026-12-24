import { useEffect, useSyncExternalStore } from "react";
import { IS_LINUX, IS_MAC } from "../../../platform/tauri/platform";
import {
  readVoiceStatus,
  type VoiceModel,
  type VoiceStatus,
} from "./voiceCommands";

export type VoiceStatusSnapshot = {
  status: VoiceStatus | null;
  /** True until the first answer arrives, and while checking again. */
  checking: boolean;
  error: string | null;
};

/** The builds that carry the speech engine. */
export function voiceSupported(
  isMac: boolean = IS_MAC,
  isLinux: boolean = IS_LINUX,
): boolean {
  return isMac || isLinux;
}

export type ModelState = "missing" | "ready" | "wrong-size";

export function modelState(model: VoiceModel): ModelState {
  if (model.bytesOnDisk == null) return "missing";
  return model.bytesOnDisk === model.bytes ? "ready" : "wrong-size";
}

export function selectedModel(status: VoiceStatus | null): VoiceModel | null {
  return status?.models.find((model) => model.id === status.selected) ?? null;
}

/** The chosen model is on disk: the mic button records. */
export function voiceReady(status: VoiceStatus | null): boolean {
  const model = selectedModel(status);
  return !!status?.available && !!model && modelState(model) === "ready";
}

/** What to run by hand to fetch and check a model without the app. */
export function manualDownloadCommands(model: VoiceModel): string[] {
  const path = shellQuote(model.path);
  const dir = shellQuote(model.path.replace(/\/[^/]*$/, ""));
  return [
    `mkdir -p ${dir}`,
    `curl -L --fail -o ${path} ${model.url}`,
    `${IS_MAC ? "shasum -a 256" : "sha256sum"} ${path}`,
  ];
}

function shellQuote(value: string): string {
  return `'${value.split("'").join(`'\\''`)}'`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type Reader = () => Promise<VoiceStatus | null>;

let reader: Reader = readVoiceStatus;
let snapshot: VoiceStatusSnapshot = {
  status: null,
  checking: true,
  error: null,
};
let loaded = false;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: VoiceStatusSnapshot) {
  snapshot = next;
  for (const listener of [...listeners]) listener();
}

/** Ask the app again. Concurrent calls share one request. */
export function refreshVoiceStatus(): Promise<void> {
  if (inFlight) return inFlight;
  loaded = true;
  if (!snapshot.checking) publish({ ...snapshot, checking: true });
  inFlight = reader()
    .then(
      (status) =>
        publish({
          status,
          checking: false,
          error: status ? null : "Could not read the voice input status.",
        }),
      (error: unknown) =>
        publish({
          status: null,
          checking: false,
          error: error instanceof Error ? error.message : String(error),
        }),
    )
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function voiceStatusSnapshot(): VoiceStatusSnapshot {
  return snapshot;
}

export function subscribeVoiceStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The shared status. The first component to mount asks the app; later ones
 * reuse the answer until something calls `refreshVoiceStatus`. Where voice
 * input is not offered the app is never asked.
 */
export function useVoiceStatus(supported: boolean): VoiceStatusSnapshot {
  const current = useSyncExternalStore(
    subscribeVoiceStatus,
    voiceStatusSnapshot,
    voiceStatusSnapshot,
  );
  useEffect(() => {
    if (supported && !loaded) void refreshVoiceStatus();
  }, [supported]);
  return current;
}

/** Tests and browser fixtures replace the app call. */
export function __setVoiceStatusReader(next: Reader | null) {
  reader = next ?? readVoiceStatus;
  loaded = false;
  inFlight = null;
  snapshot = { status: null, checking: true, error: null };
}
