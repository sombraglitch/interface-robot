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
import { installVoiceBus } from "./voice-bus";
import {
  getVoiceAnalyser,
  playbackRateForPitch,
  primeLocalVoice,
  readVoiceLevel,
  sharedAudioContext,
  speakLocal,
  stopLocalVoice,
} from "./voice-local";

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
// True while a reply is actually sounding (API audio playing or
// device voice speaking). Background reporters (the terminal
// watcher) queue behind this instead of cutting across the
// avatar's current response.
let speaking = false;
// Avatar mute (the ☺ chip on the robot page): every spoken line
// funnels through speakVoice below, so this one flag silences all
// of them — and engaging it stops anything sounding right now.
let voiceMuted = false;
// The cross-document speaking lease (voice-bus.ts): one voice across every
// window of this browser profile, not just this document. The release
// function is swapped on every claim; calling a stale one is a no-op.
const voiceBus = installVoiceBus();
export { voiceBus };

/**
 * The small bridge isolated surfaces (the avatar upgrade) read instead of
 * importing this module: speak in the app's voice, stop it, ask if muted.
 * Installed once per document; the functions close over this module's one
 * audio element and lease.
 */
export interface VoiceBridge {
  speak(text: string, opts?: { pitch?: number }): void;
  speakLocal(text: string, opts?: { pitch?: number }): void;
  stop(): void;
  muted(): boolean;
  /** Current speech amplitude, 0-1, for the orb's mouth/squish sync. */
  level(): number;
}
const voiceBridge: VoiceBridge = {
  speak: (text, opts) => speakVoice(text, opts),
  speakLocal: (text, opts) => speakLocalVoice(text, opts),
  stop: () => stopVoice(),
  muted: () => voiceMuted,
  level: () => readVoiceLevel(),
};
(window as Window & { __irVoice?: VoiceBridge }).__irVoice ??= voiceBridge;
let speakingLease: (() => void) | null = null;
// Re-entrancy guard: stopping a voice can preempt a lease whose cancel
// callback is stopVoice itself.
let stoppingVoice = false;

export function isVoiceSpeaking(): boolean {
  return speaking;
}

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

// The API voice's own audio element feeds the shared analyser too, so the
// orb's mouth follows the server voice exactly like the local one. Created
// on the first gesture: routing an element through Web Audio needs a
// running context.
let apiSource: MediaElementAudioSourceNode | null = null;
function ensureApiAudioGraph(): void {
  if (apiSource) return;
  try {
    const audio = getEl();
    const c = sharedAudioContext();
    apiSource = c.createMediaElementSource(audio);
    apiSource.connect(getVoiceAnalyser());
    if (c.state === "suspended") void c.resume().catch(() => {});
  } catch {
    // No Web Audio here: the element still plays on its own.
  }
}

/**
 * Unlock the shared audio element for later programmatic playback.
 * Only works from inside a user gesture (tap / key press); safe to
 * call on every gesture — it primes once, never interrupts a reply
 * that is playing or loaded, and retries on the next gesture if the
 * browser refused.
 */
export function primeVoice(): void {
  // The local engine and its audio context warm up on the same gesture, so
  // a synthesized reply starts instantly when it is chosen.
  primeLocalVoice();
  ensureApiAudioGraph();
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
  if (stoppingVoice) return;
  stoppingVoice = true;
  try {
    const held = speakingLease !== null;
    speakingLease?.();
    speakingLease = null;
    seq += 1; // Supersede a reply still being synthesized.
    speaking = false;
    if (el) {
      el.onended = null;
      try {
        el.pause();
      } catch {
        // Already stopped.
      }
    }
    // The local engine is ours to stop; another surface's voice is silenced
    // by preempting the shared lease and letting its own callback stop it.
    stopLocalVoice();
    if (!held) voiceBus.silence("speaking");
  } finally {
    stoppingVoice = false;
  }
}

/** Set the avatar mute: engaging it stops current playback at
 *  once; while set, speakVoice is a no-op for every caller. */
export function setVoiceMuted(muted: boolean): void {
  voiceMuted = muted;
  if (muted) stopVoice();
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
  opts?: { silent?: boolean; pitch?: number },
): void {
  const text = rawText.trim();
  if (!text) return;
  if (voiceMuted) return;
  // Take the cross-document speaking lease before touching our own
  // seq: it cancels whatever is speaking in this window or another
  // (the orb included), and our cancel bumps seq, so the lease must
  // come first.
  speakingLease = voiceBus.claim("speaking", stopVoice);
  const mySeq = ++seq;
  speaking = false;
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
      // The voice API failed: speak with our own local espeak-ng voice
      // (never the browser's speech synthesis), under the lease already
      // held for this line.
      if (mySeq !== seq) return;
      speaking = true;
      const started = speakLocal(
        text,
        {
          pitch: opts?.pitch,
          onEnded: () => {
            speaking = false;
            speakingLease?.();
            speakingLease = null;
            for (const fn of [...endedSubscribers]) fn();
          },
        },
        (message) => {
          speaking = false;
          speakingLease?.();
          speakingLease = null;
          if (!opts?.silent) failureListener?.(message);
        },
      );
      if (!started && mySeq === seq) {
        speaking = false;
        speakingLease?.();
        speakingLease = null;
        if (!opts?.silent) {
          failureListener?.(
            "My voice couldn't render that reply, and the local voice is unavailable too — the answer is on screen.",
          );
        }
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
    // Pitch by orb size: the caller passes the avatar's synthesis pitch
    // (0.55 at normal size, higher when small, lower when big). The shared
    // element is a plain audio player, so express it as a modest playback
    // rate with pitch preservation OFF — the tape effect raises pitch when
    // small and lowers it when big, without the extreme rate a direct
    // pitch mapping would give speech.
    const rate = playbackRateForPitch(opts?.pitch);
    audio.preservesPitch = false;
    (audio as HTMLAudioElement & { webkitPreservesPitch?: boolean })
      .webkitPreservesPitch = false;
    (audio as HTMLAudioElement & { mozPreservesPitch?: boolean })
      .mozPreservesPitch = false;
    audio.playbackRate = rate;
    audio.onended = () => {
      speaking = false;
      speakingLease?.();
      speakingLease = null;
      if (replyUrl === url) {
        URL.revokeObjectURL(url);
        replyUrl = null;
      }
      for (const fn of [...endedSubscribers]) fn();
    };
    try {
      ensureApiAudioGraph();
      await audio.play();
      if (mySeq === seq) speaking = true;
    } catch (err) {
      if (mySeq === seq) {
        speaking = false;
        speakingLease?.();
        speakingLease = null;
      }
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

/**
 * Speak text with the local espeak-ng voice, taking the shared speaking
 * lease first. This is the "Synthesized" orb voice (and the bridge the
 * avatar upgrade calls); the API voice above stays the first choice.
 */
export function speakLocalVoice(
  rawText: string,
  opts?: { pitch?: number },
): void {
  const text = rawText.trim();
  if (!text) return;
  if (voiceMuted) return;
  speakingLease = voiceBus.claim("speaking", stopVoice);
  speaking = true;
  const started = speakLocal(
    text,
    {
      pitch: opts?.pitch,
      onEnded: () => {
        speaking = false;
        speakingLease?.();
        speakingLease = null;
        for (const fn of [...endedSubscribers]) fn();
      },
    },
    (message) => {
      speaking = false;
      speakingLease?.();
      speakingLease = null;
      failureListener?.(message);
    },
  );
  if (!started) {
    speaking = false;
    speakingLease?.();
    speakingLease = null;
    failureListener?.("My local voice couldn't start on this device.");
  }
}
