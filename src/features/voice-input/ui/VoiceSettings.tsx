import { useEffect, useRef, useState, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { HERE, IS_MAC, SHIFT, MOD } from "../../../platform/tauri/platform";
import { Check, Loader } from "../../../shared/ui/icons";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { keybindingShortcutLabel } from "../../settings/model/settings";
import { testMicrophone, type MicTestResult } from "../model/micTest";
import { microphoneError, type OpenCapture } from "../model/recorder";
import { VOICE_INPUT_COMMAND } from "../model/shortcut";
import {
  deleteVoiceModel,
  selectVoiceModel,
  setVoiceWords,
  type VoiceModel,
} from "../model/voiceCommands";
import {
  cancelVoiceDownload,
  startVoiceDownload,
  useVoiceDownload,
  type VoiceDownload,
} from "../model/voiceDownload";
import {
  formatBytes,
  manualDownloadCommands,
  modelState,
  refreshVoiceStatus,
  useVoiceStatus,
  voiceReady,
  voiceSupported,
} from "../model/voiceStatus";
import { webAudioCapture } from "../model/webAudioCapture";

export type VoiceSettingsDeps = {
  supported: boolean;
  select: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  saveWords: (words: string[]) => Promise<void>;
  open: OpenCapture;
  micTestSeconds: number;
};

const DEFAULT_DEPS: VoiceSettingsDeps = {
  supported: voiceSupported(),
  select: selectVoiceModel,
  remove: deleteVoiceModel,
  saveWords: setVoiceWords,
  open: webAudioCapture(),
  micTestSeconds: 2,
};

type MicTest =
  | { kind: "idle" }
  | { kind: "listening" }
  | { kind: "done"; result: MicTestResult }
  | { kind: "failed"; message: string };

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" && error ? error : "Something went wrong.";
}

/** Settings, Voice: the models, the user's own words, and a microphone check. */
export function VoiceSettings({
  deps: overrides,
}: {
  deps?: Partial<VoiceSettingsDeps>;
}) {
  const deps = { ...DEFAULT_DEPS, ...overrides };
  const { status, checking, error } = useVoiceStatus(deps.supported);
  const download = useVoiceDownload();
  const [failure, setFailure] = useState<string | null>(null);
  const [mic, setMic] = useState<MicTest>({ kind: "idle" });
  const mounted = useRef(true);
  // Set on every mount: StrictMode unmounts and mounts again once.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  if (!deps.supported) {
    return (
      <p className="text-[13px] text-content/55">
        Voice input works on macOS and Linux.
      </p>
    );
  }

  const change = async (work: Promise<void>) => {
    setFailure(null);
    try {
      await work;
    } catch (problem) {
      if (mounted.current) setFailure(errorText(problem));
    } finally {
      void refreshVoiceStatus();
    }
  };

  const runMicTest = async () => {
    setMic({ kind: "listening" });
    try {
      const result = await testMicrophone(deps.open, deps.micTestSeconds);
      if (mounted.current) setMic({ kind: "done", result });
    } catch (problem) {
      if (mounted.current) {
        setMic({ kind: "failed", message: microphoneError(problem) });
      }
    }
  };

  const ready = voiceReady(status);
  const shortcut = keybindingShortcutLabel(
    VOICE_INPUT_COMMAND,
    `${MOD}${SHIFT}M`,
  );
  const problem = failure ?? error;

  return (
    <div data-voice-settings>
      <p
        role="status"
        className={`mb-6 flex items-center gap-2 text-[13px] ${ready ? "text-content" : "text-content/55"}`}
      >
        {checking && !status ? (
          <>
            <Loader className="size-3.5 animate-spin" />
            Checking…
          </>
        ) : ready ? (
          <>
            <Check className="size-3.5 text-emerald-400" />
            Ready. Use the mic button in the composer
            {shortcut ? ` or ${shortcut}` : ""}.
          </>
        ) : status && !status.available ? (
          "This build of Fibril has no voice input."
        ) : (
          "Download a model to use the mic button."
        )}
      </p>
      {problem ? (
        <p role="alert" className="mb-4 text-[12px] text-red-400">
          {problem}
        </p>
      ) : null}

      {status ? (
        <Card
          title="Model"
          description={`Turns speech into text on ${HERE}. Audio is never sent anywhere. Each file is checked against its published SHA-256 before use.`}
        >
          <div role="radiogroup" aria-label="Voice model">
            {status.models.map((model) => (
              <ModelRow
                key={model.id}
                model={model}
                selected={model.id === status.selected}
                download={download}
                onSelect={() => void change(deps.select(model.id))}
                onRemove={() => void change(deps.remove(model.id))}
              />
            ))}
          </div>
        </Card>
      ) : null}

      {status ? (
        <Card
          title="Your words"
          description="Names and terms the model should prefer, such as projects, tools and people. One on each line. Fewer works better."
        >
          <WordsField
            key={status.words.join("\n")}
            words={status.words}
            onSave={(words) => change(deps.saveWords(words))}
          />
        </Card>
      ) : null}

      <Card title="Microphone">
        <SettingRow
          label="Test microphone"
          description={`Listens for ${deps.micTestSeconds} seconds and says whether it heard anything. The audio is not kept.${IS_MAC ? " The first time, macOS asks for microphone access." : ""}`}
          detail={<MicTestText state={mic} />}
        >
          <SecondaryButton
            disabled={mic.kind === "listening"}
            onClick={() => void runMicTest()}
          >
            {mic.kind === "listening" ? "Listening…" : "Test microphone"}
          </SecondaryButton>
        </SettingRow>
      </Card>
    </div>
  );
}

function ModelRow({
  model,
  selected,
  download,
  onSelect,
  onRemove,
}: {
  model: VoiceModel;
  selected: boolean;
  download: VoiceDownload;
  onSelect: () => void;
  onRemove: () => void;
}) {
  const state = modelState(model);
  const mine = download.kind !== "idle" && download.id === model.id;
  const running = mine && download.kind === "running" ? download : null;
  const percent =
    running && running.total > 0
      ? Math.min(100, Math.floor((running.received / running.total) * 100))
      : 0;
  return (
    <div
      data-voice-model={model.id}
      className="border-b border-content/5 last:border-b-0"
    >
      <div className="flex items-start gap-3 px-4 py-3.5">
        <button
          type="button"
          role="radio"
          aria-checked={selected && state === "ready"}
          aria-label={`Use ${model.name}`}
          disabled={state !== "ready"}
          onClick={onSelect}
          className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border border-content/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-40"
        >
          {selected && state === "ready" ? (
            <span className="size-2 rounded-full bg-accent" />
          ) : null}
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="text-[13px] font-medium text-content">
            {model.name}
          </div>
          <p className="text-[12px] leading-relaxed text-content/55">
            {model.about}
          </p>
          <p className="text-[12px] text-content/45">
            {model.languages}. {formatBytes(model.bytes)}.{" "}
            <button
              type="button"
              onClick={() => void openUrl(model.licenseUrl).catch(() => {})}
              className="underline decoration-content/25 underline-offset-2 hover:text-content"
            >
              {model.license}
            </button>
          </p>
          {state === "wrong-size" ? (
            <p className="text-[12px] text-red-400">
              The file is {formatBytes(model.bytesOnDisk ?? 0)}, not{" "}
              {formatBytes(model.bytes)}. Download it again.
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {running ? (
            <>
              <span className="text-[12px] tabular-nums text-content/55">
                {running.total ? `${percent}%` : "Starting…"}
              </span>
              <SecondaryButton onClick={cancelVoiceDownload}>
                Cancel
              </SecondaryButton>
            </>
          ) : state === "ready" ? (
            <SecondaryButton onClick={onRemove}>Delete</SecondaryButton>
          ) : (
            <SecondaryButton
              disabled={download.kind === "running"}
              onClick={() => void startVoiceDownload(model.id)}
            >
              {state === "wrong-size" ? "Download again" : "Download"}
            </SecondaryButton>
          )}
        </div>
      </div>
      {running ? (
        <div className="pb-3.5 pl-11 pr-4">
          <div
            role="progressbar"
            aria-label="Model download"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 overflow-hidden rounded-full bg-content/10"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
          {running.total ? (
            <p className="mt-1.5 text-[11px] tabular-nums text-content/45">
              {formatBytes(running.received)} of {formatBytes(running.total)}
            </p>
          ) : null}
        </div>
      ) : null}
      {mine && download.kind === "failed" ? (
        <div className="pb-3.5 pl-11 pr-4 text-[12px]">
          <p role="alert" className="text-red-400">
            {download.message}
          </p>
          <details className="mt-2 text-content/55">
            <summary className="cursor-default select-none">
              Download it yourself
            </summary>
            <div className="mt-2 flex flex-col gap-1.5">
              {manualDownloadCommands(model).map((line) => (
                <Command key={line} text={line} />
              ))}
              <p className="text-[11px] text-content/45">
                The SHA-256 must be{" "}
                <code className="break-all font-mono">{model.sha256}</code> and
                the size {model.bytes.toLocaleString("en-US")} bytes.
              </p>
            </div>
          </details>
        </div>
      ) : null}
    </div>
  );
}

function WordsField({
  words,
  onSave,
}: {
  words: string[];
  onSave: (words: string[]) => Promise<void>;
}) {
  const saved = words.join("\n");
  const [text, setText] = useState(saved);
  return (
    <div className="flex flex-col items-end gap-2 px-4 py-3.5">
      <textarea
        aria-label="Your words"
        rows={5}
        value={text}
        spellCheck={false}
        placeholder={"Fibril\nllama-swap"}
        onChange={(event) => setText(event.target.value)}
        className="w-full resize-y rounded-md border border-content/10 bg-content/3 px-2.5 py-2 text-[13px] text-content outline-none placeholder:text-content/30 focus-visible:border-accent"
      />
      <SecondaryButton
        disabled={text === saved}
        onClick={() => void onSave(text.split("\n"))}
      >
        Save words
      </SecondaryButton>
    </div>
  );
}

function MicTestText({ state }: { state: MicTest }) {
  if (state.kind === "failed") {
    return (
      <span role="alert" className="text-[12px] text-red-400">
        {state.message}
      </span>
    );
  }
  if (state.kind !== "done") return null;
  const level = Math.round(state.result.peak * 100);
  return (
    <span
      role="status"
      className={`text-[12px] ${state.result.heard ? "text-emerald-400" : "text-content/55"}`}
    >
      {state.result.heard
        ? `Heard you. Peak level ${level}%.`
        : `Heard nothing. Check the input device in ${IS_MAC ? "System Settings, Sound" : "your sound settings"}.`}
    </span>
  );
}

function Command({ text }: { text: string }) {
  return (
    <code className="block select-all break-all rounded-md bg-content/5 px-2 py-1 font-mono text-[11px] text-content/70">
      {text}
    </code>
  );
}

/** Same look as the cards on the other Settings pages. */
function Card({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="pt-8 first:pt-0">
      <div className="pb-2.5">
        <h2 className="text-[13px] font-semibold text-content">{title}</h2>
        {description ? (
          <p className="mt-1 text-[12px] leading-relaxed text-content/45">
            {description}
          </p>
        ) : null}
      </div>
      <div className="overflow-hidden rounded-xl border border-content/10 bg-content/3">
        {children}
      </div>
    </section>
  );
}

function SettingRow({
  label,
  description,
  detail,
  children,
}: {
  label: string;
  description?: string;
  detail?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-6 border-b border-content/5 px-4 py-3.5 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="text-[13px] font-medium text-content">{label}</div>
        {description ? (
          <p className="text-[12px] leading-relaxed text-content/45">
            {description}
          </p>
        ) : null}
        {detail}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {children}
      </div>
    </div>
  );
}
