// The local (synthesized) voice: espeak-ng in a worker, played through Web
// Audio. This is the second of the two orb voice choices; voice.ts owns the
// first (the server's API TTS through the shared <audio> element) and calls
// into here as its fallback and for the "Synthesized" setting.
//
// One worker and one AudioContext per document. Both are created lazily and
// warmed on the first user gesture (primeLocalVoice, from voice.ts's
// primeVoice), so the first spoken line starts as soon as its few
// milliseconds of synthesis finish. Playback goes through an
// AudioBufferSourceNode: its playbackRate raises or lowers pitch naturally
// (no pitch preservation), which is how the orb keeps pitch-by-size on this
// voice too.

import type { VoiceWorkerResponse } from "./voice-worker-protocol";

const VOICE_WORKER_URL = "/voice-worker.js";

let worker: Worker | null = null;
let nextId = 1;
/** The newest request; older results are dropped, never played late. */
let latestId = 0;
let ctx: AudioContext | null = null;
let source: AudioBufferSourceNode | null = null;

const pending = new Map<
  number,
  (response: VoiceWorkerResponse) => void
>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(VOICE_WORKER_URL, { type: "module" });
  w.onmessage = (event: MessageEvent<VoiceWorkerResponse>) => {
    const msg = event.data;
    const settle = pending.get(msg.id);
    if (!settle) return;
    pending.delete(msg.id);
    settle(msg);
  };
  w.onerror = () => {
    // A worker that can't load can't answer anything: settle every waiter
    // with an honest error so no line hangs forever.
    const waiters = [...pending.entries()];
    pending.clear();
    worker = null;
    for (const [id, settle] of waiters) {
      settle({ id, error: "the local voice worker failed to load" });
    }
  };
  worker = w;
  return w;
}

function getCtx(): AudioContext {
  ctx ??= new AudioContext();
  return ctx;
}

/** The shared audio context (the API voice and the local voice both play
 *  through it, so one analyser hears either). Created on first use; call
 *  from a user gesture to keep autoplay policies happy. */
export function sharedAudioContext(): AudioContext {
  return getCtx();
}

let masterAnalyser: AnalyserNode | null = null;

/** The one analyser every spoken line is routed through: the orb reads its
 *  level to sync its mouth and squish with the actual speech amplitude. */
export function getVoiceAnalyser(): AnalyserNode {
  if (!masterAnalyser) {
    const c = getCtx();
    masterAnalyser = c.createAnalyser();
    masterAnalyser.fftSize = 1024;
    masterAnalyser.smoothingTimeConstant = 0.35;
    masterAnalyser.connect(c.destination);
  }
  return masterAnalyser;
}

/** Current speech amplitude, 0-1 (RMS scaled for speech). */
export function readVoiceLevel(): number {
  if (!masterAnalyser) return 0;
  const data = new Float32Array(masterAnalyser.fftSize);
  masterAnalyser.getFloatTimeDomainData(data);
  let sum = 0;
  for (const v of data) sum += v * v;
  const rms = Math.sqrt(sum / data.length);
  return Math.min(1, rms * 3.2);
}

/** Map the orb's synthesis pitch (0.55 normal, higher small, lower big)
 *  onto a playback rate. Shared by both voices so size sounds the same
 *  whichever engine speaks. */
export function playbackRateForPitch(pitch?: number): number {
  if (pitch == null) return 1;
  return Math.min(1.5, Math.max(0.8, 1 + (pitch - 0.55) * 0.6));
}

/** Warm the worker and the audio context. Call from a user gesture. */
export function primeLocalVoice(): void {
  getWorker();
  try {
    const c = getCtx();
    if (c.state === "suspended") void c.resume().catch(() => {});
  } catch {
    // No audio context (unsupported browser): speakLocal reports honestly.
  }
}

/** Stop whatever the local voice is playing, and drop anything in flight. */
export function stopLocalVoice(): void {
  latestId = nextId++;
  const src = source;
  source = null;
  if (!src) return;
  // A stop is not a finished line: detach the end callback so it neither
  // fires the speech-end event nor releases a newer line's lease.
  src.onended = null;
  try {
    src.stop();
  } catch {
    // Already stopped.
  }
}

function play(
  samples: Int16Array,
  sampleRate: number,
  rate: number,
  onEnded?: () => void,
): void {
  try {
    const c = getCtx();
    const buffer = c.createBuffer(1, samples.length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      data[i] = (samples[i] ?? 0) / 32768;
    }
    try {
      source?.stop();
    } catch {}
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    src.connect(getVoiceAnalyser());
    src.onended = () => {
      // A preempted source ends after the newer one became `source`; its
      // callback must not release the newer line's lease.
      if (source !== src) return;
      source = null;
      onEnded?.();
    };
    src.start();
    source = src;
    if (c.state === "suspended") void c.resume().catch(() => {});
  } catch {
    // Playback failed: the caller's failure notice covers it.
  }
}

/**
 * Speak text with the local engine. Returns false when no worker could be
 * created; onError fires when the worker itself fails to synthesize.
 */
export function speakLocal(
  text: string,
  opts?: { pitch?: number; onEnded?: () => void },
  onError?: (message: string) => void,
): boolean {
  let w: Worker;
  try {
    w = getWorker();
  } catch {
    return false;
  }
  const id = nextId++;
  latestId = id;
  pending.set(id, (msg) => {
    if (latestId !== id) return;
    if ("error" in msg) {
      onError?.(`My local voice couldn't render that: ${msg.error}.`);
      return;
    }
    play(msg.samples, msg.sampleRate, playbackRateForPitch(opts?.pitch), opts?.onEnded);
  });
  w.postMessage({ id, text });
  return true;
}
