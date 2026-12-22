// The local voice worker: espeak-ng (WASM) synthesizes speech off the main
// thread. It is the "Synthesized" orb voice, the second of the two voice
// choices; the "API" voice stays the server's TTS.
//
// The engine is created once per worker and warmed at startup: the first
// request then only pays for synthesis (a few milliseconds), not for loading
// the WASM module or the English dictionary. Data and wasm are served from
// this app's own dist (copied there by client/build.mjs), so a synthesized
// line needs no external service.
import { createEspeak, type Espeak } from "@spelling-creator/spellophone/browser";
import type {
  VoiceWorkerRequest,
  VoiceWorkerResponse,
} from "./voice-worker-protocol";

// The DOM lib types `self` as a Window; only these members are used in the
// worker.
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<VoiceWorkerRequest>) => void) | null;
  postMessage: (message: VoiceWorkerResponse, transfer?: Transferable[]) => void;
};

let enginePromise: Promise<Espeak> | null = null;

// The tuned voice: a male en-us variant, slightly slower than the default,
// with a lower, narrower pitch (flat equals robotic) and no word gaps. The
// goal is a clear, characterful robot on a phone speaker, not a natural
// human voice. Rate stays near conversational (~170 wpm) so it is still
// instant and intelligible.
const VOICE = "en-us+m3";
const SYNTH_OPTIONS = {
  rate: 165,
  pitch: 45,
  range: 38,
  wordGap: 0,
} as const;

function getEngine(): Promise<Espeak> {
  enginePromise ??= createEspeak({
    dataUrl: "/espeak-ng-data/",
    wasmUrl: "/espeak-ng.wasm",
    languages: ["en"],
  }).then(async (engine) => {
    await engine.loadVoice(VOICE);
    return engine;
  });
  return enginePromise;
}

/**
 * Clean a raw espeak buffer without changing its robotic character: peak
 * normalize so phone speakers get full volume, and fade the first/last few
 * milliseconds so the formant buzz never starts or ends on a click.
 */
function cleanVoice(samples: Int16Array): Int16Array {
  const n = samples.length;
  if (n === 0) return samples;
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  const gain = peak > 0 ? Math.min(4, 27852 / peak) : 1;
  const fade = Math.min(110, Math.floor(n / 4));
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    let v = (samples[i] ?? 0) * gain;
    if (i < fade) v *= i / fade;
    const tail = n - 1 - i;
    if (tail < fade) v *= tail / fade;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(v)));
  }
  return out;
}

// Warm it now: the worker is only created when the app is ready to speak.
void getEngine().catch(() => {
  // A failed load is retried by the next request (a fresh promise).
  enginePromise = null;
});

scope.onmessage = async (event) => {
  const req = event.data;
  try {
    const engine = await getEngine();
    const result = engine.synthesize(req.text, { voice: VOICE, ...SYNTH_OPTIONS });
    const samples = cleanVoice(result.samples);
    scope.postMessage(
      {
        id: req.id,
        samples,
        sampleRate: result.sampleRate,
      },
      [samples.buffer],
    );
  } catch (error) {
    scope.postMessage({
      id: req.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
