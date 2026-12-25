import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { HERE, MOD, SHIFT } from "../../../platform/tauri/platform";
import { Loader, Mic, Square } from "../../../shared/ui/icons";
import { keybindingShortcutLabel } from "../../settings/model/settings";
import {
  caretSnapshot,
  insertAtCaret,
  type CaretSnapshot,
} from "../model/insertAtCaret";
import {
  MAX_RECORDING_MS,
  VoiceRecorder,
  type OpenCapture,
} from "../model/recorder";
import { VOICE_INPUT_COMMAND, voiceShortcutPressed } from "../model/shortcut";
import { liveSound, type StartLive } from "../model/liveSound";
import { LiveText } from "../model/liveText";
import {
  prepareVoice,
  transcribeWav,
  voiceLiveApi,
} from "../model/voiceCommands";
import {
  useVoiceStatus,
  voiceReady,
  voiceSupported,
} from "../model/voiceStatus";
import { webAudioCapture } from "../model/webAudioCapture";

export type VoiceInputDeps = {
  supported: boolean;
  open: OpenCapture;
  transcribe: (wav: Uint8Array) => Promise<string>;
  /** Called when a recording starts, so the model is loaded by its end. */
  prepare: () => Promise<void>;
  /** Text while the user speaks. */
  live: StartLive;
};

const ERROR_MS = 8000;

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * The composer's mic button. Hidden where voice input is not offered. Until a model is
 * downloaded it opens the setup (Settings, Voice), or is hidden where there is
 * no way there. Click or ⌘⇧M (Ctrl+Shift+M) starts
 * recording; click or ⌘⇧M again stops and transcribes on this computer; Escape
 * cancels. The words appear at the caret while the user speaks, the full
 * transcript takes their place at the end, and nothing is sent.
 */
export function VoiceInputButton({
  textareaRef,
  disabled = false,
  releaseSignal,
  onSetUp,
  deps,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
  /**
   * When this number changes, a recording stops and is transcribed, and a
   * microphone still starting is let go. The quick entry panel bumps it when
   * it hides or loses focus, so the microphone never stays on out of sight.
   */
  releaseSignal?: number;
  /** Opens the setup of voice input. */
  onSetUp?: () => void;
  /** Tests and browser fixtures pass fakes. */
  deps?: Partial<VoiceInputDeps>;
}) {
  const supported = deps?.supported ?? voiceSupported();
  const { status } = useVoiceStatus(supported);
  if (!supported || !status?.available) return null;
  if (!voiceReady(status)) {
    if (!onSetUp) return null;
    return (
      <button
        type="button"
        data-voice-setup
        aria-label="Set up voice input"
        title="Voice input still needs its speech model. Click to set it up."
        onClick={onSetUp}
        className="grid size-6.5 shrink-0 place-items-center rounded-md text-content/55 transition-colors hover:bg-content/10 hover:text-content focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        <Mic className="size-3.5" strokeWidth={1.75} />
      </button>
    );
  }
  return (
    <VoiceInputControl
      textareaRef={textareaRef}
      disabled={disabled}
      releaseSignal={releaseSignal}
      open={deps?.open}
      transcribe={deps?.transcribe}
      prepare={deps?.prepare}
      live={deps?.live}
    />
  );
}

function VoiceInputControl({
  textareaRef,
  disabled,
  releaseSignal,
  open,
  transcribe,
  prepare = prepareVoice,
  live,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
  releaseSignal?: number;
  open?: OpenCapture;
  transcribe?: (wav: Uint8Array) => Promise<string>;
  prepare?: () => Promise<void>;
  live?: StartLive;
}) {
  const caret = useRef<CaretSnapshot | null>(null);
  const shown = useRef<LiveText | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const recorder = useMemo(
    () =>
      new VoiceRecorder(
        {
          open: open ?? webAudioCapture(),
          transcribe: transcribe ?? transcribeWav,
          live: live ?? liveSound(voiceLiveApi),
        },
        (text) => {
          const field = textareaRef.current;
          if (shown.current?.gone) shown.current.close();
          else if (shown.current) shown.current.finish(text);
          else if (field) insertAtCaret(field, text, caret.current);
          shown.current = null;
          caret.current = null;
        },
        {
          onLive: (text) => {
            const field = textareaRef.current;
            if (!field) return;
            shown.current ??= new LiveText(field, caret.current);
            if (shown.current.gone) recorder.cancel();
            else shown.current.show(text);
          },
          onNothing: () => {
            if (shown.current && !shown.current.gone) shown.current.drop();
            shown.current?.close();
            shown.current = null;
          },
        },
      ),
    // One recorder per mounted button; fakes do not change after mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  useEffect(() => () => recorder.dispose(), [recorder]);
  const lastRelease = useRef(releaseSignal);
  useEffect(() => {
    if (lastRelease.current === releaseSignal) return;
    lastRelease.current = releaseSignal;
    const kind = recorder.state.kind;
    if (kind === "recording") void recorder.stop();
    else if (kind === "starting") {
      recorder.cancel();
      caret.current = null;
    }
  }, [releaseSignal, recorder]);
  const phase = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (phase.kind !== "recording") return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      setNow(Date.now());
      // The message was sent, so the recording that wrote it is over.
      if (shown.current?.gone) recorder.cancel();
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase.kind, recorder]);

  useEffect(() => {
    if (phase.kind !== "error") return;
    // What was heard so far stays.
    shown.current?.close();
    shown.current = null;
    const timer = window.setTimeout(() => recorder.dismiss(), ERROR_MS);
    return () => window.clearTimeout(timer);
  }, [phase, recorder]);

  const toggle = () => {
    if (recorder.state.kind === "transcribing") return;
    if (!recorder.active) {
      const field = textareaRef.current;
      caret.current = field ? caretSnapshot(field) : null;
      // A failure shows when the recording is transcribed.
      void prepare().catch(() => {});
    }
    recorder.toggle();
  };
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        if (!recorder.active) return;
        event.preventDefault();
        event.stopPropagation();
        recorder.cancel();
        caret.current = null;
        textareaRef.current?.focus();
        return;
      }
      if (event.repeat || !voiceShortcutPressed(event)) return;
      // Only the composer being typed in, or the one already recording.
      const focused = document.activeElement;
      const mine =
        recorder.active ||
        (focused != null &&
          (focused === textareaRef.current || focused === button.current));
      if (!mine || (disabled && !recorder.active)) return;
      event.preventDefault();
      event.stopPropagation();
      toggleRef.current();
    };
    // Capture, so Escape cancels the recording before Settings, popovers or
    // the composer act on it.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recorder, textareaRef, disabled]);

  const shortcut = keybindingShortcutLabel(
    VOICE_INPUT_COMMAND,
    `${MOD}${SHIFT}M`,
  );
  const hint = shortcut ? ` (${shortcut})` : "";
  const limit = formatElapsed(MAX_RECORDING_MS);

  let label = "Voice input";
  let title = `Voice input${hint}. Transcribed on ${HERE}.`;
  let icon = <Mic className="size-3.5" strokeWidth={1.75} />;
  let tone = "text-content/55 hover:bg-content/10 hover:text-content";
  if (phase.kind === "starting") {
    label = "Starting microphone";
    title = "Starting microphone. Esc cancels.";
    icon = <Loader className="size-3.5 animate-spin" />;
  } else if (phase.kind === "recording") {
    label = "Stop and transcribe";
    title = `Stop and transcribe${hint}. Esc cancels. Stops at ${limit}.`;
    icon = <Square className="size-2.5 fill-current" strokeWidth={0} />;
    tone = "bg-red-500/15 text-red-400 hover:bg-red-500/25";
  } else if (phase.kind === "transcribing") {
    label = "Transcribing";
    title = `Transcribing on ${HERE}. Esc discards.`;
    icon = <Loader className="size-3.5 animate-spin" />;
  }
  const busy = phase.kind === "starting" || phase.kind === "transcribing";

  return (
    <div
      className="flex min-w-0 shrink items-center gap-1.5"
      data-voice-input={phase.kind}
    >
      {phase.kind === "error" ? (
        <span
          role="alert"
          title={phase.message}
          className="min-w-0 max-w-64 truncate text-[11px] text-red-400"
        >
          {phase.message}
        </span>
      ) : null}
      {phase.kind === "recording" ? (
        <span
          className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-red-400 @max-3xs:hidden"
          aria-label={`Recording, ${formatElapsed(now - phase.startedAt)}`}
          role="timer"
        >
          <span
            aria-hidden
            className="size-1.5 animate-pulse rounded-full bg-red-500"
          />
          {formatElapsed(now - phase.startedAt)}
        </span>
      ) : null}
      {phase.kind === "transcribing" ? (
        <span className="shrink-0 text-[11px] text-content/45" role="status">
          Transcribing…
        </span>
      ) : null}
      <button
        ref={button}
        type="button"
        title={title}
        aria-label={label}
        aria-pressed={phase.kind === "recording"}
        aria-busy={busy || undefined}
        disabled={busy || (disabled && !recorder.active)}
        // Keep the caret in the composer, where the text will go.
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        className={`grid size-6.5 shrink-0 place-items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-default disabled:opacity-60 ${tone}`}
      >
        {icon}
      </button>
    </div>
  );
}
