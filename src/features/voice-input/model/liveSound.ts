import { resample, SPEECH_SAMPLE_RATE, toPcm16 } from "./wav";

/** What a recording passes on while it goes on. */
export type LiveSession = {
  push: (samples: Float32Array, sampleRate: number) => void;
  end: () => void;
};

export type StartLive = (heard: (text: string) => void) => LiveSession;

export type LiveApi = {
  start: (id: string, heard: (text: string) => void) => Promise<void>;
  feed: (id: string, pcm: Uint8Array) => Promise<void>;
  end: (id: string) => Promise<void>;
};

/** Sound goes out in pieces of about this length. */
const PIECE_SECONDS = 0.16;

/**
 * Sends the sound to the app in order: one piece at a time, and what gathers
 * meanwhile goes with the next. A failure only means no text while speaking.
 */
export function liveSound(api: LiveApi): StartLive {
  return (heard) => {
    const id = crypto.randomUUID();
    let waiting: Float32Array[] = [];
    let gathered = 0;
    let sending = false;
    let over = false;
    const started = Promise.resolve()
      .then(() =>
        api.start(id, (text) => {
          if (!over) heard(text);
        }),
      )
      .catch(() => {
        over = true;
      });
    const send = async () => {
      sending = true;
      await started;
      while (!over && gathered >= PIECE_SECONDS * SPEECH_SAMPLE_RATE) {
        const pcm = join(waiting, gathered);
        waiting = [];
        gathered = 0;
        await api.feed(id, pcm).catch(() => {
          over = true;
        });
      }
      sending = false;
    };
    let rest = new Float32Array(0);
    return {
      push: (samples, sampleRate) => {
        if (over) return;
        // Resample whole steps only and keep the remainder, so the pieces join.
        const all = new Float32Array(rest.length + samples.length);
        all.set(rest);
        all.set(samples, rest.length);
        const step = stepOf(sampleRate);
        const whole = Math.floor(all.length / step) * step;
        rest = all.slice(whole);
        const piece = resample(all.subarray(0, whole), sampleRate);
        waiting.push(piece);
        gathered += piece.length;
        if (!sending) void send();
      },
      end: () => {
        over = true;
        void api.end(id).catch(() => {});
      },
    };
  };
}

/** The fewest samples at this rate that are a whole number at 16 kHz. */
export function stepOf(sampleRate: number): number {
  let [a, b] = [Math.round(sampleRate), SPEECH_SAMPLE_RATE];
  while (b) [a, b] = [b, a % b];
  return Math.round(sampleRate) / a;
}

function join(pieces: Float32Array[], length: number): Uint8Array {
  const all = new Float32Array(length);
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  const pcm = toPcm16(all);
  const bytes = new Uint8Array(pcm.length * 2);
  const view = new DataView(bytes.buffer);
  pcm.forEach((value, i) => view.setInt16(i * 2, value, true));
  return bytes;
}
