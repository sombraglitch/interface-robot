// ---- The voice: spoken replies in Muse's own default voice ----
//
// A clean, self-contained implementation (rebuilt from scratch —
// the previous in-App wiring was removed wholesale). The pipeline:
//
//   reply text → the `speakReply` server action (the host `tts`
//   CLI with no --voice flag, i.e. Muse's professional default
//   voice) → MP3 bytes → ONE shared <audio> element → the user.
//
// The device's speech-synthesis voice is never used, and no audio
// is stored anywhere.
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
// Captions: the component registers a caption listener; every reply
// pushes its text there as playback starts and null when playback
// ends or is stopped, and the component renders it as the animated
// 3D-letter line on the canvas (with its own safety timer, so the
// letters show even if the audio itself was blocked).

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

let captionListener: ((text: string | null) => void) | null = null;
let failureListener: ((message: string) => void) | null = null;
let endedListener: (() => void) | null = null;
// Every avatar running a state machine — the full-screen
// takeover and any avatar placed on the canvas as a piece —
// subscribes to the speech-end event; they all hear it.
const endedSubscribers = new Set<() => void>();

/** Register (or clear) the component callback for voice captions. */
export function setVoiceCaptionListener(
  listener: ((text: string | null) => void) | null,
): void {
  captionListener = listener;
}

/** Register (or clear) a callback fired when a spoken reply
 *  finishes playing — the avatar state machine's "speechEnd"
 *  trigger listens here. Only a reply that actually played to
 *  its end fires it; a stopped or superseded one does not. */
export function setVoiceEndedListener(
  listener: (() => void) | null,
): void {
  endedListener = listener;
}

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

function setCaption(text: string | null): void {
  captionListener?.(text);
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
      // Leave the silent clip loaded and paused. (The previous
      // implementation stripped the src and called load() here,
      // resetting the element — this one deliberately does not:
      // the loaded, gesture-played element is what later play()
      // calls are allowed on.)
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

/** Stop any reply mid-playback and clear its caption. */
export function stopVoice(): void {
  seq += 1; // Supersede a reply still being synthesized.
  setCaption(null);
  if (el) {
    el.onended = null;
    try {
      el.pause();
    } catch {
      // Already stopped.
    }
  }
}

/**
 * Speak text aloud in Muse's voice; failures surface as a notice.
 * With `silent`, failures stay quiet instead — used by the intro's
 * greeting, which is attempted before the user's first tap, when
 * the browser may still be refusing autoplay; the greeting's text
 * is already on screen in the robot's speech bubble, so a blocked
 * first-open playback is not an error worth announcing.
 * With `noCaption`, the words are NOT pushed to the caption
 * listener: the speech still plays in full, but no 3D-letter
 * caption is set for it. Used for speech that originates from a
 * card's own listen button (the [data-say] delegation, or a slot
 * script calling api.speak) — those words are already written on
 * the card itself, so captioning them would only draw the same
 * text across the card's face. The app's own reply voice leaves
 * this off and captions exactly as before.
 */
export function speakVoice(
  rawText: string,
  opts?: { silent?: boolean; noCaption?: boolean },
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
  setCaption(null);
  void (async () => {
    let res: { audioBase64: string; mimeType: string } | null = null;
    try {
      res = await api.speakReply({ text });
    } catch {
      res = null;
    }
    if (!res) {
      if (mySeq === seq && !opts?.silent) {
        failureListener?.(
          "My voice couldn't render that reply — the answer is on screen.",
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
        setCaption(null);
        URL.revokeObjectURL(url);
        replyUrl = null;
      }
      endedListener?.();
      for (const fn of [...endedSubscribers]) fn();
    };
    // The reply lands on the canvas as animated 3D letters while
    // it plays; if playback was blocked the letters still show the
    // answer until the component's safety timer clears them.
    // Card-originated speech (noCaption) skips the letters: its
    // words are already on the card that asked for them.
    if (!opts?.noCaption) setCaption(text);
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
