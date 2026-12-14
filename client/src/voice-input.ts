// Voice input: the Web Speech API's minimal structural types
// and runtime detection for tap-avatar-to-talk.
// Moved verbatim from App.tsx's top section (2026-12-14 split).

// ---- Web Speech API (voice input) — minimal structural types; the
// API is prefixed in some browsers and absent in others, so support
// is detected at runtime and tap-avatar-to-talk degrades gracefully
// (a notice, and typed commands in the input bar still work). ----
interface SRAlternative {
  transcript: string;
}
interface SRResult {
  isFinal: boolean;
  length: number;
  [index: number]: SRAlternative | undefined;
}
interface SRResultList {
  length: number;
  [index: number]: SRResult | undefined;
}
interface SREvent {
  resultIndex: number;
  results: SRResultList;
}
interface SRErrorEvent {
  error: string;
}
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SRCtor = new () => SpeechRecognitionLike;

export function getSRCtor(): SRCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SRCtor;
    webkitSpeechRecognition?: SRCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
