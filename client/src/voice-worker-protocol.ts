// The local voice worker's message contract (voice-worker.ts, driven by
// voice-local.ts): text in, 16-bit mono PCM out. The espeak-ng engine
// itself never runs on the main thread.

export interface VoiceWorkerRequest {
  id: number;
  text: string;
}

export interface VoiceWorkerResult {
  id: number;
  /** 16-bit mono PCM, transferred (not copied). */
  samples: Int16Array;
  sampleRate: number;
}

export interface VoiceWorkerError {
  id: number;
  error: string;
}

export type VoiceWorkerResponse = VoiceWorkerResult | VoiceWorkerError;
