import { useSyncExternalStore } from "react";
import {
  cancelVoiceModelDownload,
  downloadVoiceModel,
  onModelProgress,
  type ModelProgress,
} from "./voiceCommands";
import { refreshVoiceStatus } from "./voiceStatus";

/** Kept outside Settings, so closing it does not lose sight of a download. */
export type VoiceDownload =
  | { kind: "idle" }
  | { kind: "running"; id: string; received: number; total: number }
  | { kind: "failed"; id: string; message: string };

export type DownloadApi = {
  download: (id: string) => Promise<void>;
  cancel: () => Promise<void>;
  onProgress: (
    handler: (progress: ModelProgress) => void,
  ) => Promise<() => void>;
};

const APP: DownloadApi = {
  download: downloadVoiceModel,
  cancel: cancelVoiceModelDownload,
  onProgress: onModelProgress,
};

let api: DownloadApi = APP;
let state: VoiceDownload = { kind: "idle" };
let canceled = false;
const listeners = new Set<() => void>();

function publish(next: VoiceDownload) {
  state = next;
  for (const listener of [...listeners]) listener();
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" && error ? error : "Something went wrong.";
}

export async function startVoiceDownload(id: string): Promise<void> {
  if (state.kind === "running") return;
  canceled = false;
  publish({ kind: "running", id, received: 0, total: 0 });
  let stop: (() => void) | null = null;
  try {
    stop = await api.onProgress((progress) => {
      if (state.kind === "running") {
        publish({ kind: "running", id, ...progress });
      }
    });
    await api.download(id);
    publish({ kind: "idle" });
  } catch (failure) {
    publish(
      canceled
        ? { kind: "idle" }
        : { kind: "failed", id, message: errorText(failure) },
    );
  } finally {
    stop?.();
    void refreshVoiceStatus();
  }
}

export function cancelVoiceDownload(): void {
  canceled = true;
  void api.cancel().catch(() => {});
}

export function useVoiceDownload(): VoiceDownload {
  const read = () => state;
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}

/** Tests and browser fixtures replace the app calls. */
export function __setVoiceDownloadApi(next: Partial<DownloadApi> | null) {
  api = { ...APP, ...next };
  canceled = false;
  publish({ kind: "idle" });
}
