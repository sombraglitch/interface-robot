// ---- The voice: spoken replies in Muse's own default voice ----
//
// The pipeline:
//
//   reply text → the `speakReply` server action (the host `tts`
//   CLI with no --voice flag, i.e. Muse's professional default
//   voice) → MP3 bytes → ONE shared <audio> element → the user.
//
// The device's speech-synthesis voice is used ONLY as a
// fallback: if the speakReply API fails (missing key, network,
// provider error), the reply is spoken with the browser's own
// voice instead of not at all. The API voice stays primary
// whenever it works, and no audio is stored anywhere.
//
// Mobile browsers refuse programmatic audio until an element has
// been unlocked by a real user gesture, and a reply is only ready
// seconds after the tap that asked for it — far outside the
// gesture's own call stack. So the shared element is unlocked
// early: the first tap or key press anywhere (the component
// installs capture-phase listeners that call `primeVoice`) plays a
// fraction of a second of silence on it and leaves the element
// loaded and paused. Swapping a reply into that same element later
// and calling play() is then allowed. If a play() is still refused,
// the element is marked locked again so the next gesture re-primes,
// and the failure listener surfaces a visible notice — a reply
// never fails silently.
//
// There is deliberately NO on-stage caption for the voice: the
// reply's words live in the chat bubble and the transcript, and
// the voice is audio only.

import { api } from "./api";

// A fraction of a second of silence (tiny WAV), played only to
// unlock the shared element during a user gesture.
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";

let el: HTMLAudioElement | null = null;
let unlocked = false;
let unlockInFlight = false;
let replyUrl: string | null = null;
// Monotonic token: a newer speak/stop supersedes anything still
// being synthesized or loaded for an older one.
let seq = 0;

let failureListener: ((message: string) => void) | null = null;
// Every avatar running a state machine — the full-screen
// takeover and any avatar placed on the canvas as a piece —
// subscribes to the speech-end event; they all hear it. Only a
// reply that actually played to its end fires it; a stopped or
// superseded one does not.
const endedSubscribers = new Set<() => void>();

/** Subscribe to the speech-end event alongside any number of
 *  other listeners (placed-canvas avatars each run their own
 *  state machine). Returns the unsubscribe function. */
export function subscribeVoiceEnded(listener: () => void): () => void {
  endedSubscribers.add(listener);
  return () => {
    endedSubscribers.delete(listener);
  };
}

/** Register (or clear) the component callback for voice failures. */
export function setVoiceFailureListener(
  listener: ((message: string) => void) | null,
): void {
  failureListener = listener;
}

function getEl(): HTMLAudioElement {
  if (!el) {
    el = new Audio();
    el.preload = "auto";
  }
  return el;
}

/**
 * Unlock the shared audio element for later programmatic playback.
 * Only works from inside a user gesture (tap / key press); safe to
 * call on every gesture — it primes once, never interrupts a reply
 * that is playing or loaded, and retries on the next gesture if the
 * browser refused.
 */
export function primeVoice(): void {
  if (unlocked || unlockInFlight) return;
  const audio = getEl();
  if (!audio.paused) return; // A reply is playing; leave it alone.
  if (replyUrl && audio.src === replyUrl) {
    // A reply already lives in the element (it played, or is
    // loaded and paused): the element is exercised — treat it as
    // unlocked rather than clobbering the reply with silence.
    unlocked = true;
    return;
  }
  unlockInFlight = true;
  audio.src = SILENT_WAV;
  void audio
    .play()
    .then(() => {
      // Leave the silent clip loaded and paused: never strip the
      // src or call load() here — the loaded, gesture-played
      // element is what later play() calls are allowed on.
      audio.pause();
      unlocked = true;
    })
    .catch(() => {
      // Not unlocked yet; the next gesture tries again.
    })
    .finally(() => {
      unlockInFlight = false;
    });
}

/** Stop any reply mid-playback. */
export function stopVoice(): void {
  seq += 1; // Supersede a reply still being synthesized.
  if (el) {
    el.onended = null;
    try {
      el.pause();
    } catch {
      // Already stopped.
    }
  }
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // No device voice available; nothing to cancel.
  }
}

/** Fallback voice: speak with the browser's own speech
 *  synthesis. Only called when the speakReply API failed.
 *  Resolves true when the utterance played to its end (the
 *  speech-end subscribers fire exactly as for API audio).
 *  A superseded utterance resolves false quietly. */
function speakWithDeviceVoice(text: string, mySeq: number): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      if (
        typeof window === "undefined" ||
        !("speechSynthesis" in window) ||
        typeof SpeechSynthesisUtterance === "undefined"
      ) {
        resolve(false);
        return;
      }
      const synth = window.speechSynthesis;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const voices = synth.getVoices();
      const voice =
        voices.find((v) => v.default) ??
        voices.find((v) => v.lang?.toLowerCase().startsWith("en"));
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
      utterance.onend = () => {
        if (mySeq === seq) {
          for (const fn of [...endedSubscribers]) fn();
          resolve(true);
        } else {
          resolve(false);
        }
      };
      utterance.onerror = () => resolve(false);
      synth.speak(utterance);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Speak text aloud in Muse's voice; failures surface as a notice.
 * With `silent`, failures stay quiet instead — used by the intro's
 * greeting, which is attempted before the user's first tap, when
 * the browser may still be refusing autoplay; the greeting's text
 * is already on screen in the robot's speech bubble, so a blocked
 * first-open playback is not an error worth announcing.
 * Speech is audio only — nothing is drawn on the stage for it;
 * the words themselves live in the chat bubble and transcript.
 */
export function speakVoice(
  rawText: string,
  opts?: { silent?: boolean },
): void {
  const text = rawText.trim();
  if (!text) return;
  const mySeq = ++seq;
  // Supersede whatever is playing right now.
  if (el) {
    el.onended = null;
    try {
      el.pause();
    } catch {
      // Already stopped.
    }
  }
  void (async () => {
    let res: { audioBase64: string; mimeType: string } | null = null;
    try {
      res = await api.speakReply({ text });
    } catch {
      res = null;
    }
    if (!res) {
      // The voice API failed — fall back to the device/browser
      // voice (only ever reached on API failure; the API voice
      // above stays primary whenever it works).
      if (mySeq !== seq) return;
      const spoken = await speakWithDeviceVoice(text, mySeq);
      if (!spoken && mySeq === seq && !opts?.silent) {
        failureListener?.(
          "My voice couldn't render that reply, and the device voice fallback is unavailable — the answer is on screen.",
        );
      }
      return;
    }
    // A newer reply was requested while this one was rendering.
    if (mySeq !== seq) return;
    const binary = atob(res.audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const url = URL.createObjectURL(
      new Blob([bytes], { type: res.mimeType }),
    );
    const audio = getEl();
    if (replyUrl && replyUrl !== url) URL.revokeObjectURL(replyUrl);
    replyUrl = url;
    audio.src = url;
    audio.onended = () => {
      if (replyUrl === url) {
        URL.revokeObjectURL(url);
        replyUrl = null;
      }
      for (const fn of [...endedSubscribers]) fn();
    };
    try {
      await audio.play();
    } catch (err) {
      // A stop or a newer reply pausing us mid-start is not a
      // failure — only report a genuine block, and only if this
      // reply is still the current one.
      const name = err instanceof DOMException ? err.name : "";
      if (mySeq === seq && name !== "AbortError") {
        if (name === "NotAllowedError") unlocked = false;
        if (!opts?.silent) {
          failureListener?.(
            "Your browser blocked my voice from playing on its own — tap a Listen button to hear the reply.",
          );
        }
      }
    }
  })();
}
