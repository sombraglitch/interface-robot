// AvatarOrb — the liquid neon-green orb that IS the microphone.
//
// Press it and it listens (voice-to-text becomes the prompt), the AI
// answers in its talking bubble with an API voice whose pitch follows
// its size, and JSON control commands from the action library drive
// its face and body. Pinch anywhere to resize it from really small to
// really big (past screen size it squishes flat), drag to move it; it
// knows its own size, position, state, and voice pitch, and reports
// that self-state with every prompt.
//
// This is the exact component from the Avatar Prototype Space, with
// the host seams as props: hand it a respond function (see
// createFetchResponder + server/respond.ts), optionally persist
// onPoke / onSelfState, and give it a full-height parent. Requires
// React 18+ and Tailwind utilities for layout; the orb's own look is
// in avatar.css. Formats come from SKIN_REGISTRY (action-library.ts):
// orb / retro / 3d all implement the same JSON commands, only the
// renderer in skins.tsx changes — the 3d skin needs the three
// package (peer dependency, see package.json). See README.md for the full wiring guide — and note
// the status there: this upgrade is parked until the foundation is
// ready, nothing in the live app imports it yet.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ACTION_LIBRARY,
  EMOTIONS,
  MAX_ORB_SCALE,
  MIN_ORB_SCALE,
  SIZE_LABELS,
  SIZE_SCALES,
  SKIN_REGISTRY,
  describeSkin,
  isSkinId,
  clampOrbScale,
  computeOrbVisualScale,
  describePitch,
  voicePitchForScale,
  describePositionZone,
  describeSize,
  type AvatarActionCommand,
  type AvatarSelfState,
  type AvatarTurn,
  type Emotion,
  type LookDirection,
  type PositionLabel,
  type SizeLabel,
  type SkinId,
} from "./action-library";
import { executeCommands, type AvatarEffects } from "./action-executor";
import { TERMINAL_COMMAND_EVENT } from "../../client/src/terminal-commands";
import { DOCK_COMMAND_EVENT } from "../../client/src/dock-commands";
import { CANVAS_COMMAND_EVENT } from "../../client/src/canvas-commands";
import { CAMERA_COMMAND_EVENT } from "../../client/src/camera-commands";
import { CHAT_COMMAND_EVENT } from "../../client/src/chat-commands";
import { PREVIEW_COMMAND_EVENT } from "../../client/src/preview-commands";
import { BASKET_COMMAND_EVENT } from "../../client/src/basket-commands";
import { MENU_COMMAND_EVENT } from "../../client/src/menu-commands";
import { INPUTBAR_COMMAND_EVENT } from "../../client/src/inputbar-commands";
import { WIDGET_COMMAND_EVENT } from "../../client/src/widget-commands";
import { getSRCtor, type SpeechRecognitionLike } from "./voice-input";
import { RetroFace, ThreeAvatar, type SkinFaceProps } from "./skins";
import "./avatar.css";

const MAX_HISTORY_TURNS = 12;
const MAX_HISTORY_CHARS = 2400;
const MAX_TURN_CHARS = 500;

/** What the server answers: a spoken reply plus JSON control commands. */
export interface AvatarReply {
  reply: string;
  emotion?: Emotion;
  actions: AvatarActionCommand[];
  talkCount?: number;
}

/** The one required seam: transcript + self-state in, reply out. */
export type AvatarRespondFn = (input: {
  transcript: string;
  selfState: AvatarSelfState;
  /** Session conversation so far (oldest first), for follow-ups. */
  history?: AvatarTurn[];
  /** Live host state the orb can't see itself (e.g. the chip
   *  wrangler's positions, colors, basket) as plain JSON. */
  hostContext?: Record<string, unknown>;
}) => Promise<AvatarReply>;

export interface AvatarOrbProps {
  respond: AvatarRespondFn;
  /** Every press, with the zone hit — persist poke counts/mood here. */
  onPoke?: (zone: Zone) => void;
  /** Size/position/state reports (wake, pinch end, drag drop, self-move). */
  onSelfState?: (selfState: AvatarSelfState) => void;
  initialPokeCount?: number;
  /** Starting format/skin from SKIN_REGISTRY (orb | retro | 3d). */
  initialSkin?: SkinId;
  initialTalkCount?: number;
  /** First line in the talking bubble. */
  greeting?: string;
  /** Show the JSON controls panel (self-state, size buttons, voice picker). */
  showControls?: boolean;
  /** Host mute: no voice, no mic, and no bubbles (automated, model, or
   *  observer). A press is a poke that asks the host to unmute instead (no
   *  burst, no listening). */
  muted?: boolean;
  /** Called when a press happens while muted (the host clears its mute). */
  onUnmute?: () => void;
  /** Embedded on the robot page: transparent root, touches pass through
   *  everywhere except the orb and its controls. */
  embedded?: boolean;
  /** Reads the host's live context for the next prompt (chips, etc.).
   *  Called at ask time, so it is always current. */
  hostContext?: () => Record<string, unknown>;
  /** Which engine speaks the orb's lines: the app's TTS audio ("api",
   *  the default) or the browser's own synthesis ("synth"). Synthesized
   *  falls back to the app voice when the browser has no usable voice. */
  voiceSource?: "api" | "synth";
  className?: string;
}

/** Build a respond function that POSTs JSON to your endpoint. */
export function createFetchResponder(
  endpoint = "/api/avatar/respond",
): AvatarRespondFn {
  return async (input) => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error("Avatar respond failed: " + res.status);
    return (await res.json()) as AvatarReply;
  };
}

type Mode = "idle" | "listening" | "thinking" | "speaking";
/** The cross-document lease the app installs on window (voice-bus.ts).
 *  The avatar folder is isolated, so it reads the global structurally
 *  instead of importing an app module. */
type VoiceLease = {
  claim(kind: "speaking" | "listening", cancel: () => void): () => void;
  silence?(kind: "speaking" | "listening"): void;
};
type WindowWithVoice = Window & {
  __irVoiceBus?: VoiceLease;
  __irVoice?: {
    speak(text: string, opts?: { pitch?: number }): void;
    speakLocal(text: string, opts?: { pitch?: number }): void;
    stop(): void;
    muted(): boolean;
    level(): number;
  };
};
export type Zone = "eye" | "cheek" | "belly" | "top";

interface Ripple { id: number; x: number; y: number }
interface Heart { id: number; x: number; delay: number }

let nextId = 1;

export function AvatarOrb({
  respond,
  onPoke,
  onSelfState,
  initialPokeCount = 0,
  initialSkin,
  initialTalkCount = 0,
  greeting,
  showControls = true,
  muted = false,
  onUnmute,
  embedded = false,
  hostContext,
  voiceSource = "api",
  className,
}: AvatarOrbProps) {
  const hostContextRef = useRef(hostContext);
  hostContextRef.current = hostContext;
  const voiceSourceRef = useRef(voiceSource);
  voiceSourceRef.current = voiceSource;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [pokeCount, setPokeCount] = useState(initialPokeCount);
  const [talkCount, setTalkCount] = useState(initialTalkCount);
  const pokeCountRef = useRef(initialPokeCount);
  const talkCountRef = useRef(initialTalkCount);

  const [emotion, setEmotion] = useState<Emotion>("curious");
  const [mode, setMode] = useState<Mode>("idle");
  // Live speech amplitude (0-1) while a line sounds, read from the shared
  // analyser: the mouth opens and the orb squishes with the actual voice,
  // for the API voice and the local synthesized one alike.
  const [speechLevel, setSpeechLevel] = useState(0);
  const [blink, setBlink] = useState(false);
  const [look, setLook] = useState({ x: 0, y: 0 });
  const [squish, setSquish] = useState({ x: 0, y: 0, down: false });
  // Position: drag the orb and it stays where it's dropped (remembered
  // across visits). Offset is px from its home spot at screen center.
  const [offset, setOffset] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem("interface-robot-avatar-position") ?? "null") as
        | { x?: unknown; y?: unknown }
        | null;
      if (saved && typeof saved.x === "number" && typeof saved.y === "number") {
        return { x: saved.x, y: saved.y };
      }
    } catch {
      // No remembered spot on this browser.
    }
    return { x: 0, y: 0 };
  });
  const [dragging, setDragging] = useState(false);
  // Live measurement of the rendered orb + viewport, for self-awareness.
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const [measured, setMeasured] = useState({ diameterPx: 0, heightPx: 0, centerXPct: 50, centerYPct: 50 });
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [hearts, setHearts] = useState<Heart[]>([]);
  const [glitching, setGlitching] = useState(false);
  const [spinKey, setSpinKey] = useState(0);
  const [bounceKey, setBounceKey] = useState(0);
  const [glowPulsing, setGlowPulsing] = useState(false);
  const [lastCommands, setLastCommands] = useState<AvatarActionCommand[] | null>(null);
  const [notice, setNotice] = useState("");
  // The agent's talking bubble: every reply lands here and stays up after
  // the voice ends, so a missed line is still readable.
  const [bubbleText, setBubbleText] = useState(
    greeting ?? "Yo. Press me and talk — I hear you, I answer right here.",
  );
  const [bubbleKey, setBubbleKey] = useState(0);
  // Voice-to-text, live: interim words while listening, the final
  // transcript once it's sent to the agent as the prompt.
  const [heardText, setHeardText] = useState("");
  // Pinch size: two fingers spread/pinch resize the orb, and it stays at
  // the chosen size (remembered across visits).
  const [orbScale, setOrbScale] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem("interface-robot-avatar-scale"));
      return saved >= MIN_ORB_SCALE && saved <= MAX_ORB_SCALE ? saved : 1;
    } catch {
      return 1;
    }
  });
  const [pinching, setPinching] = useState(false);
  // Current format/skin from SKIN_REGISTRY. Same commands in every
  // skin — only the renderer swaps. Remembered across visits.
  const [skin, setSkin] = useState<SkinId>(() => {
    try {
      const saved = window.localStorage.getItem("interface-robot-avatar-skin");
      return isSkinId(saved) ? saved : (initialSkin ?? "orb");
    } catch {
      return "orb";
    }
  });
  const hadLocalSkinRef = useRef<boolean | null>(null);
  if (hadLocalSkinRef.current === null) {
    try {
      hadLocalSkinRef.current = isSkinId(window.localStorage.getItem("interface-robot-avatar-skin"));
    } catch {
      hadLocalSkinRef.current = false;
    }
  }

  const modeRef = useRef<Mode>("idle");
  const emotionRef = useRef<Emotion>("curious");
  emotionRef.current = emotion;
  const glitchingRef = useRef(false);
  glitchingRef.current = glitching;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const emotionTimer = useRef<number | undefined>(undefined);
  const lastInteract = useRef(Date.now());
  const pressRef = useRef<{
    x: number;
    y: number;
    at: number;
    zone: Zone;
    moved: boolean;
    startOffset: { x: number; y: number };
  } | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  // This session's conversation with the brain: memory only, so a refresh
  // starts blank. Capped by rememberTurn below.
  const historyRef = useRef<AvatarTurn[]>([]);
  const heardRef = useRef(false);
  const interimRef = useRef("");
  const orbRef = useRef<HTMLDivElement | null>(null);
  const speakTimerRef = useRef<number | undefined>(undefined);
  const micLeaseRef = useRef<(() => void) | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{
    startDist: number;
    startScale: number;
    startLabel: SizeLabel;
    startSquish: number;
  } | null>(
    null,
  );
  const orbScaleRef = useRef(orbScale);
  orbScaleRef.current = orbScale;
  const skinRef = useRef(skin);
  skinRef.current = skin;

  // The bubble rides the orb: it is positioned from the orb's real rect
  // (so drag/pinch keep it attached), flipped below when there is no
  // room above, clamped inside the viewport, and it fades out after a
  // readable time (4-6s by length) until the next line brings it back.
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const [bubblePos, setBubblePos] = useState<{
    left: number;
    top: number;
    place: "above" | "below";
    tailX: number;
  } | null>(null);
  const [bubbleVisible, setBubbleVisible] = useState(true);
  useLayoutEffect(() => {
    const place = () => {
      const orb = orbRef.current?.getBoundingClientRect();
      const bub = bubbleRef.current?.getBoundingClientRect();
      if (!orb || !bub) return;
      const pad = 8;
      const gap = 16;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = Math.min(bub.width, vw - pad * 2);
      let left = orb.left + orb.width / 2 - w / 2;
      left = Math.min(Math.max(pad, left), vw - w - pad);
      let top = orb.top - gap - bub.height;
      let place: "above" | "below" = "above";
      if (top < pad) {
        // No room above (orb near the top): flip under it, still clamped.
        top = Math.min(orb.bottom + gap, vh - bub.height - pad);
        place = "below";
      }
      const tailX = Math.min(
        Math.max(orb.left + orb.width / 2 - left, 22),
        w - 22,
      );
      setBubblePos({ left, top, place, tailX });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [offset, orbScale, bubbleKey, mode, skin, muted]);
  // Fade by a readable time (4-6s by length) counted from the line
  // itself: a later mode change (the voice finishing) must not restart
  // the clock, or the bubble would outlive its welcome.
  useEffect(() => {
    if (muted) {
      setBubbleVisible(false);
      return;
    }
    if (modeRef.current === "thinking") {
      setBubbleVisible(true);
      return;
    }
    if (!bubbleText) {
      setBubbleVisible(false);
      return;
    }
    setBubbleVisible(true);
    const readableMs = Math.min(6000, Math.max(4000, 4000 + bubbleText.length * 25));
    const timer = window.setTimeout(() => setBubbleVisible(false), readableMs);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bubbleKey, muted]);
  useEffect(() => {
    // Thinking dots stay up until the reply replaces them (never while muted).
    if (mode === "thinking" && !muted) setBubbleVisible(true);
  }, [mode, muted]);

  const setModeBoth = useCallback((m: Mode) => {
    modeRef.current = m;
    setMode(m);
  }, []);

  const wearEmotion = useCallback((e: Emotion, holdMs = 4200) => {
    setEmotion(e);
    window.clearTimeout(emotionTimer.current);
    emotionTimer.current = window.setTimeout(() => {
      if (modeRef.current === "idle") setEmotion("curious");
    }, holdMs);
  }, []);

  // The voice: the app owns the one speaking engine (voice.ts). The orb
  // only decides which of its two voices speaks the line and carries its
  // size as pitch; stopping goes through the same bridge, so a barge-in or
  // mute cuts whichever engine is sounding.
  const cancelVoice = useCallback(() => {
    window.clearTimeout(speakTimerRef.current);
    (window as WindowWithVoice).__irVoice?.stop();
  }, []);

  // Muting cuts whatever is sounding right now and clears/hides the whole
  // bubble surface (automated, model, and observer lines alike).
  useEffect(() => {
    if (!muted) return;
    cancelVoice();
    setBubbleVisible(false);
    setBubbleText("");
  }, [muted, cancelVoice]);

  const speak = useCallback(
    (text: string) => {
      // Muted suppresses every avatar bubble, not just voice.
      if (mutedRef.current) return;
      setBubbleText(text);
      setBubbleKey((k) => k + 1);
      const bridge = (window as WindowWithVoice).__irVoice;
      if (!bridge) {
        setNotice("no voice is available here — read my bubble");
        return;
      }
      // One voice: stop whatever this orb was saying, then speak through
      // the chosen engine. Both carry the size-derived pitch.
      cancelVoice();
      const pitch = voicePitchForScale(orbScaleRef.current);
      if (voiceSourceRef.current === "synth") {
        bridge.speakLocal(text, { pitch });
      } else {
        bridge.speak(text, { pitch });
      }
      setModeBoth("speaking");
      speakTimerRef.current = window.setTimeout(() => {
        if (modeRef.current === "speaking") setModeBoth("idle");
      }, 1400 + text.length * 85);
    },
    [cancelVoice, setModeBoth],
  );

  // Follow the spoken amplitude while a line sounds (both voices route
  // through the shared analyser in voice.ts). Throttled to ~20 fps: the
  // mouth only needs to track syllables, and this avoids a render per frame.
  useEffect(() => {
    if (mode !== "speaking") {
      setSpeechLevel(0);
      return;
    }
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      if (t - last >= 50) {
        last = t;
        const level = (window as WindowWithVoice).__irVoice?.level?.() ?? 0;
        setSpeechLevel((prev) =>
          Math.abs(prev - level) > 0.02 ? level : prev,
        );
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

  // Local lines (mic blocked, etc.) still wear a face: same JSON command
  // shape the AI sends, executed through the same library path.
  const speakWithEmotion = useCallback(
    (text: string, e: Emotion) => {
      wearEmotion(e, 6000);
      speak(text);
    },
    [speak, wearEmotion],
  );

  /* ---- self-awareness: size, position, state ---- */
  // The orb measures itself — pinch scale, drag offset, mode, emotion,
  // and the real rendered diameter/center — into one JSON snapshot.
  // That snapshot is shown live, sent with every prompt so the AI knows
  // itself, and reported to the server so it remembers between visits.

  function clampOffset(next: { x: number; y: number }) {
    const maxX = Math.max(0, window.innerWidth / 2 - 64);
    const maxY = Math.max(0, window.innerHeight * 0.34);
    return {
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  }

  // The orb's unscaled diameter: min(76vw, 380px), capped at 44vh —
  // the same box the CSS below gives it.
  function baseDiameterPx() {
    return Math.min(window.innerWidth * 0.76, 380, window.innerHeight * 0.44);
  }

  function visualScale(scale: number) {
    return computeOrbVisualScale(
      scale,
      baseDiameterPx(),
      window.innerWidth,
      window.innerHeight,
    );
  }

  function snapshotSelfState(overrides?: {
    scale?: number;
    offset?: { x: number; y: number };
    mode?: Mode;
    skin?: SkinId;
  }): AvatarSelfState {
    const scale = overrides?.scale ?? orbScaleRef.current;
    const pos = overrides?.offset ?? offsetRef.current;
    const rect = orbRef.current?.getBoundingClientRect();
    const visual = visualScale(scale);
    const diameterPx = Math.round(baseDiameterPx() * visual.scaleX);
    const heightPx = Math.round(baseDiameterPx() * visual.scaleY);
    return {
      skin: overrides?.skin ?? skinRef.current,
      size: {
        scale: Math.round(scale * 100) / 100,
        label: describeSize(scale),
        diameterPx,
        heightPx,
        squish: Math.round(visual.squish * 100) / 100,
      },
      position: {
        offsetXPx: Math.round(pos.x),
        offsetYPx: Math.round(pos.y),
        zone: describePositionZone(pos.x, pos.y),
        centerXPct: rect
          ? Math.round(((rect.left + rect.width / 2) / window.innerWidth) * 100)
          : 50,
        centerYPct: rect
          ? Math.round(((rect.top + rect.height / 2) / window.innerHeight) * 100)
          : 50,
      },
      state: {
        mode: overrides?.mode ?? modeRef.current,
        emotion: emotionRef.current,
        glitching: glitchingRef.current,
      },
      voice: {
        pitch: Math.round(voicePitchForScale(scale) * 100) / 100,
        label: describePitch(scale),
      },
      viewport: {
        widthPx: window.innerWidth,
        heightPx: window.innerHeight,
        orientation: window.innerWidth > window.innerHeight ? "landscape" : "portrait",
      },
    };
  }

  // Report size/position/state to the host — persist it server-side
  // if the avatar should remember between devices.
  const reportRef = useRef((selfState: AvatarSelfState) => {
    onSelfState?.(selfState);
  });
  reportRef.current = (selfState: AvatarSelfState) => {
    onSelfState?.(selfState);
  };

  // Bubble-only line (no voice): the orb noticing itself changed. Suppressed
  // while muted; the visual emotion still changes.
  function noticeSelf(text: string, e: Emotion) {
    if (modeRef.current !== "idle") return;
    wearEmotion(e, 5000);
    if (mutedRef.current) return;
    setBubbleText(text);
    setBubbleKey((k) => k + 1);
  }

  const SIZE_LINES: Record<SizeLabel, { text: string; emotion: Emotion }> = {
    tiny: { text: "Yo, I'm tiny now. Don't step on me.", emotion: "annoyed" },
    small: { text: "Compact mode. Still premium.", emotion: "happy" },
    normal: { text: "Back to normal size. Classic me.", emotion: "curious" },
    big: { text: "Big orb energy now. I feel it.", emotion: "excited" },
    huge: { text: "HUGE. I take up the whole screen and I know it.", emotion: "excited" },
  };
  // Said when the pitch class changes with size, so the orb notices its
  // own voice going squeaky or dropping into a rumble.
  const PITCH_COMMENTS: Record<ReturnType<typeof describePitch>, string> = {
    squeaky: "Hear that? Full squeak mode.",
    high: "My voice went up. Cute, right?",
    normal: "Voice is back to normal.",
    deep: "Hear that? Voice dropped.",
    rumble: "That's the rumble. Squished-orb bass.",
  };

  function pitchComment(prevScale: number, nextScale: number): string | null {
    const label = describePitch(nextScale);
    return label !== describePitch(prevScale) ? PITCH_COMMENTS[label] : null;
  }

  const SQUISH_LINE = {
    text: "Yo—I'm getting squished in here. The screen's too small for all this.",
    emotion: "annoyed" as Emotion,
  };

  // announce "voice" speaks the size line at the new pitch (pinch, preset
  // buttons — the user just did it, so hearing the squeak/rumble is the
  // payoff); "bubble" is for the AI resizing itself mid-reply; "silent"
  // adopts a host-supplied size (shell layout doc) without a line.
  function applySize(
    scale: number,
    announce: "bubble" | "voice" | "silent" = "bubble",
  ) {
    const prevScale = orbScaleRef.current;
    const prevLabel = describeSize(prevScale);
    const prevSquish = visualScale(orbScaleRef.current).squish;
    const next = clampOrbScale(scale);
    // Ref first, so a spoken size line already carries the new pitch.
    orbScaleRef.current = next;
    setOrbScale(next);
    try {
      window.localStorage.setItem("interface-robot-avatar-scale", String(next));
    } catch {
      // Size just won't persist on this browser.
    }
    reportRef.current(snapshotSelfState({ scale: next }));
    const label = describeSize(next);
    const squish = visualScale(next).squish;
    const baseLine =
      squish > 0.4 && prevSquish <= 0.4
        ? SQUISH_LINE
        : label !== prevLabel
          ? SIZE_LINES[label]
          : null;
    const comment = pitchComment(prevScale, next);
    const line = baseLine
      ? { ...baseLine, text: comment ? `${baseLine.text} ${comment}` : baseLine.text }
      : comment
        ? { text: comment, emotion: "curious" as Emotion }
        : null;
    if (line && announce !== "silent") {
      if (announce === "voice" && modeRef.current === "idle") {
        speakWithEmotion(line.text, line.emotion);
      } else {
        noticeSelf(line.text, line.emotion);
      }
    }
  }

  function applyPosition(nextOffset: { x: number; y: number }) {
    const clamped = clampOffset(nextOffset);
    setOffset(clamped);
    try {
      window.localStorage.setItem("interface-robot-avatar-position", JSON.stringify(clamped));
    } catch {
      // Position just won't persist on this browser.
    }
    reportRef.current(snapshotSelfState({ offset: clamped }));
    // Position awareness stays in the self-state sent to the model; the
    // visible feedback is a simple bounce on every drop / move end.
    setBounceKey((k) => k + 1);
  }

  function moveToLabel(position: PositionLabel) {
    const dx = Math.min(window.innerWidth * 0.3, 200);
    const dy = Math.min(window.innerHeight * 0.2, 160);
    const spots: Record<PositionLabel, { x: number; y: number }> = {
      center: { x: 0, y: 0 },
      left: { x: -dx, y: offsetRef.current.y },
      right: { x: dx, y: offsetRef.current.y },
      up: { x: offsetRef.current.x, y: -dy },
      down: { x: offsetRef.current.x, y: dy },
    };
    applyPosition(spots[position]);
  }

  const SKIN_LINES: Record<SkinId, { text: string; emotion: Emotion }> = {
    orb: { text: "Classic liquid orb. The original recipe.", emotion: "happy" },
    retro: { text: "Retro mode. Pixel me, CRT scanlines, same commands.", emotion: "excited" },
    "3d": { text: "3D mode. Real depth, real light — Three.js, baby.", emotion: "excited" },
  };

  // Swap format through the registry. Size, spot, mode, emotion, mic,
  // bubble, and pitch all carry across — only the renderer changes.
  // "voice" = user tapped the switcher; "bubble" = AI sent skin.set
  // mid-reply (never talks over its own reply); "silent" = adopting
  // the server-remembered skin on wake.
  function applySkin(next: SkinId, announce: "voice" | "bubble" | "silent" = "bubble") {
    if (next === skinRef.current && announce !== "silent") return;
    skinRef.current = next;
    setSkin(next);
    try {
      window.localStorage.setItem("interface-robot-avatar-skin", next);
    } catch {
      // Skin just won't persist on this browser.
    }
    // The host (the app's settings menu) mirrors the choice; voice-driven
    // skin.set changes reach it the same way.
    try {
      window.dispatchEvent(
        new CustomEvent("interface-robot:avatar-skin-changed", { detail: next }),
      );
    } catch {}
    reportRef.current(snapshotSelfState({ skin: next }));
    if (announce === "silent") return;
    const line = SKIN_LINES[next];
    if (announce === "voice" && modeRef.current === "idle") {
      speakWithEmotion(line.text, line.emotion);
    } else {
      noticeSelf(line.text, line.emotion);
    }
  }

  // The host asks for a format from its settings menu: same path as a
  // voice skin.set, so size, spot, mic, bubble, and pitch carry across.
  const applySkinRef = useRef(applySkin);
  applySkinRef.current = applySkin;
  useEffect(() => {
    const onRequest = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail;
      if (isSkinId(next)) applySkinRef.current(next, "voice");
    };
    window.addEventListener("interface-robot:set-avatar-skin", onRequest);
    return () =>
      window.removeEventListener("interface-robot:set-avatar-skin", onRequest);
  }, []);

  // The host applies a shell-layout scale live, like skin: a plain
  // number detail adopts silently (stored doc at boot); an
  // {scale, announce} detail (a layout order) may announce in the
  // bubble. applySize clamps, persists, and reports self-state.
  const applySizeRef = useRef(applySize);
  applySizeRef.current = applySize;
  useEffect(() => {
    const onRequest = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const scale =
        detail && typeof detail === "object"
          ? Number((detail as { scale?: unknown }).scale)
          : Number(detail);
      if (!Number.isFinite(scale)) return;
      const announce =
        detail && typeof detail === "object" &&
        (detail as { announce?: unknown }).announce === "bubble"
          ? "bubble"
          : "silent";
      applySizeRef.current(scale, announce);
    };
    window.addEventListener("interface-robot:set-avatar-scale", onRequest);
    return () =>
      window.removeEventListener("interface-robot:set-avatar-scale", onRequest);
  }, []);

  // On wake, tell the server how big I am and where I sit, and keep the
  // measurement honest when the screen itself changes size.
  useEffect(() => {
    reportRef.current(snapshotSelfState());
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      setOffset((current) => clampOffset(current));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function recordPoke(zone: Zone) {
    pokeCountRef.current += 1;
    setPokeCount(pokeCountRef.current);
    const count = pokeCountRef.current;
    // Mood drifts with how it's pressed: eye pokes annoy, cheek
    // pokes charm, and a long session eventually wins it over.
    if (zone === "eye") wearEmotion("annoyed", 3000);
    else if (count % 25 === 0) {
      wearEmotion("love", 5000);
      spawnHearts();
    } else if (zone === "cheek") wearEmotion("happy", 3000);
    else if (count % 7 === 0) wearEmotion("excited", 3000);
    onPoke?.(zone);
  }

  /** Remember one turn, trimming the oldest until the session memory fits
   *  both caps. Text is collapsed and capped so one long reply can't crowd
   *  out the whole conversation. */
  function rememberTurn(role: AvatarTurn["role"], raw: string) {
    const text = raw.replace(/\s+/g, " ").trim().slice(0, MAX_TURN_CHARS);
    if (!text) return;
    const turns = [...historyRef.current, { role, text }];
    let chars = turns.reduce((n, t) => n + t.text.length, 0);
    while (turns.length > MAX_HISTORY_TURNS || chars > MAX_HISTORY_CHARS) {
      const dropped = turns.shift();
      if (!dropped) break;
      chars -= dropped.text.length;
    }
    historyRef.current = turns;
  }

  async function submitToAgent(input: {
    transcript: string;
    selfState: AvatarSelfState;
  }) {
    try {
      let hostState: Record<string, unknown> | undefined;
      try {
        hostState = hostContextRef.current?.();
      } catch {}
      // A copy: the request gets the memory as it stood before this turn.
      const history = historyRef.current.map((turn) => ({ ...turn }));
      const data = await respond({
        ...input,
        ...(history.length > 0 ? { history } : {}),
        ...(hostState ? { hostContext: hostState } : {}),
      });
      talkCountRef.current = data.talkCount ?? talkCountRef.current + 1;
      setTalkCount(talkCountRef.current);
      const commands = data.actions;
      setLastCommands(commands);
      executeCommands(commands, effectsRef.current);
      // Memory first, speech second: a voice that fails must never lose
      // what was just said. Only a real exchange becomes memory; a failed
      // turn is not context.
      rememberTurn("user", input.transcript);
      rememberTurn("avatar", data.reply);
      speak(data.reply);
    } catch {
      setModeBoth("idle");
      const commands: AvatarActionCommand[] = [
        { command: "face.set_emotion", params: { emotion: "glitch" } },
        { command: "body.glitch" },
      ];
      setLastCommands(commands);
      executeCommands(commands, effectsRef.current);
      speak("Yo, my brain just glitched. Say that again?");
    }
  }

  function spawnHearts() {
    const batch = Array.from({ length: 6 }, (_, i) => ({
      id: nextId++,
      x: 30 + Math.random() * 40,
      delay: i * 0.12,
    }));
    setHearts((h) => [...h, ...batch]);
    window.setTimeout(
      () => setHearts((h) => h.filter((x) => !batch.some((b) => b.id === x.id))),
      2400,
    );
  }

  // Chip commands leave the orb for the host page (it owns the chips).
  const wrangleChip = (op: string, chip: string, value: string) => {
    try {
      window.dispatchEvent(
        new CustomEvent("interface-robot:chip-command", {
          detail: { op, chip, value },
        }),
      );
    } catch {}
  };

  // The host side of the action library: what each registered control
  // actually does to this orb. The executor maps JSON commands onto these.
  const effects: AvatarEffects = {
    setEmotion: (e) => wearEmotion(e, 6000),
    look: (direction: LookDirection) => {
      const at: Record<LookDirection, { x: number; y: number }> = {
        left: { x: -0.9, y: 0 },
        right: { x: 0.9, y: 0 },
        up: { x: 0, y: -0.8 },
        down: { x: 0, y: 0.8 },
        center: { x: 0, y: 0 },
      };
      setLook(at[direction]);
    },
    spin: () => setSpinKey((k) => k + 1),
    bounce: () => setBounceKey((k) => k + 1),
    squish: () => {
      setSquish({ x: 0, y: 0.16, down: true });
      window.setTimeout(() => setSquish((v) => ({ ...v, down: false })), 200);
    },
    glitch: () => {
      setGlitching(true);
      window.setTimeout(() => setGlitching(false), 850);
    },
    hearts: () => spawnHearts(),
    ripple: () => {
      const id = nextId++;
      setRipples((r) => [...r.slice(-5), { id, x: 50, y: 50 }]);
      window.setTimeout(() => setRipples((r) => r.filter((x) => x.id !== id)), 750);
    },
    glowPulse: () => {
      setGlowPulsing(true);
      window.setTimeout(() => setGlowPulsing(false), 950);
    },
    setSize: (size) => applySize(SIZE_SCALES[size]),
    moveTo: (position) => moveToLabel(position),
    setSkin: (nextSkin) => applySkin(nextSkin, "bubble"),
    // Chip wrangling is the host's job (the chips live on its page):
    // the orb only sends the request; the host applies it visibly,
    // harmlessly, and reversibly.
    moveChip: (chip, spot) => wrangleChip("move", chip, spot),
    recolorChip: (chip, color) => wrangleChip("recolor", chip, color),
    basketChip: (chip, action) => wrangleChip("basket", chip, action),
    // Hide/show/move/recolor the floating basket tray through the host's
    // basket seam; contents stay in the basket while hidden.
    runBasketCommand: (command, value) => {
      try {
        window.dispatchEvent(
          new CustomEvent(BASKET_COMMAND_EVENT, {
            detail: { command, value },
          }),
        );
      } catch {}
    },
    // View-only terminal commands leave the orb the same way chip
    // commands do: the host page owns the window and applies them.
    runTerminalCommand: (command) => {
      try {
        window.dispatchEvent(
          new CustomEvent(TERMINAL_COMMAND_EVENT, {
            detail: { command },
          }),
        );
      } catch {}
    },
    // Dock raise/put-away leaves the same way: the host page owns the dock.
    runDockCommand: (command) => {
      try {
        window.dispatchEvent(
          new CustomEvent(DOCK_COMMAND_EVENT, {
            detail: { command },
          }),
        );
      } catch {}
    },
    // Canvas show/hide likewise: the host page owns the creation.
    runCanvasCommand: (command) => {
      try {
        window.dispatchEvent(
          new CustomEvent(CANVAS_COMMAND_EVENT, {
            detail: { command },
          }),
        );
      } catch {}
    },
    // Camera on/off (explicit asks only, enforced server-side): the host
    // page owns the camera.
    runCameraCommand: (command) => {
      try {
        window.dispatchEvent(
          new CustomEvent(CAMERA_COMMAND_EVENT, {
            detail: { command },
          }),
        );
      } catch {}
    },
    // Chat page/transcript navigation likewise: the host page owns the pages.
    runChatCommand: (command) => {
      try {
        window.dispatchEvent(
          new CustomEvent(CHAT_COMMAND_EVENT, {
            detail: { command },
          }),
        );
      } catch {}
    },
    // Menu open/close/toggle: the host page owns the hamburger sheet.
    runMenuCommand: (command) => {
      try {
        window.dispatchEvent(
          new CustomEvent(MENU_COMMAND_EVENT, {
            detail: { command },
          }),
        );
      } catch {}
    },
    // Terminal/chat/camera preview open/close/expand/move (explicit asks
    // only, enforced server-side): the host page owns the preview cards.
    runPreviewCommand: (command, value) => {
      try {
        window.dispatchEvent(
          new CustomEvent(PREVIEW_COMMAND_EVENT, {
            detail: { command, value },
          }),
        );
      } catch {}
    },
    // Input-bar show/hide/move/recolor (explicit asks only, enforced
    // server-side): the host page owns the actual bar.
    runInputBarCommand: (command, value) => {
      try {
        window.dispatchEvent(
          new CustomEvent(INPUTBAR_COMMAND_EVENT, {
            detail: { command, value },
          }),
        );
      } catch {}
    },
    // Overlay-widget instance control (explicit asks only, enforced
    // server-side): the host page owns the widget ledger and the layer.
    runWidgetCommand: (command, widgetId, value) => {
      try {
        window.dispatchEvent(
          new CustomEvent(WIDGET_COMMAND_EVENT, {
            detail: { command, widgetId, value },
          }),
        );
      } catch {}
    },
  };
  const effectsRef = useRef(effects);
  effectsRef.current = effects;

  // Observer comments from the host's observation feed: something
  // happened on screen (an input-bar send, a card, a delegation) and
  // the orb just reacts. It never routes anywhere and never does the
  // work; a muted orb suppresses the bubble (speak() returns early).
  useEffect(() => {
    const onObserve = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          reply?: unknown;
          emotion?: unknown;
          actions?: unknown;
        } | null>
      ).detail;
      if (!detail || typeof detail.reply !== "string" || !detail.reply.trim()) {
        return;
      }
      const text = detail.reply.trim().slice(0, 280);
      const emotion = (EMOTIONS as readonly string[]).includes(
        String(detail.emotion),
      )
        ? (detail.emotion as Emotion)
        : "curious";
      wearEmotion(emotion, 6000);
      const actions = Array.isArray(detail.actions)
        ? (detail.actions as AvatarActionCommand[])
        : [];
      executeCommands(actions, effectsRef.current);
      speak(text);
    };
    window.addEventListener("interface-robot:avatar-observe", onObserve);
    return () =>
      window.removeEventListener("interface-robot:avatar-observe", onObserve);
  }, [speak, wearEmotion]);

  const wake = useCallback(() => {
    lastInteract.current = Date.now();
  }, []);

  // Press feedback only: squish + ripple where the finger landed.
  function pressFeedback(nx: number, ny: number) {
    const id = nextId++;
    setRipples((r) => [...r.slice(-5), { id, x: nx * 100, y: ny * 100 }]);
    window.setTimeout(() => setRipples((r) => r.filter((x) => x.id !== id)), 750);
    setSquish({ x: (nx - 0.5) * 0.22, y: (ny - 0.5) * 0.22, down: true });
    window.setTimeout(() => setSquish((v) => ({ ...v, down: false })), 180);
  }

  // The orb IS the microphone: press it and it listens, press again to stop.
  // Pressing while it talks barges in — speech stops, listening starts.
  function pressOrb(zone: Zone) {
    wake();
    setNotice("");
    if (mutedRef.current) {
      // Quiet until unmuted or poked: this poke is the permission.
      // No burst, no mood swing, no mic.
      onUnmute?.();
      return;
    }
    recordPoke(zone);
    if (zone === "cheek") spawnHearts();
    if (modeRef.current === "thinking") {
      wearEmotion("annoyed", 1400);
      return;
    }
    toggleMic();
  }

  function zoneAt(nx: number, ny: number): Zone {
    if (ny < 0.24) return "top";
    if (ny < 0.48 && nx > 0.24 && nx < 0.76) return "eye";
    if (ny < 0.66 && (nx < 0.3 || nx > 0.7)) return "cheek";
    return "belly";
  }

  function pointerDistance(): number {
    const [a, b] = [...pointersRef.current.values()];
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  // Handlers live on the whole stage, not just the orb: pinch works
  // anywhere (a really tiny orb is too small to land two fingers on),
  // while a press/drag still has to start on the orb itself.
  function onOrbPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const rect = orbRef.current?.getBoundingClientRect();
    if (!rect) return;
    const onOrb = orbRef.current?.contains(event.target as Node) ?? false;
    const nx = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const ny = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2) {
      // Pinch: capture both fingers to the stage so moves keep tracking.
      for (const id of pointersRef.current.keys()) {
        try {
          event.currentTarget.setPointerCapture(id);
        } catch {
          // Pointer already gone.
        }
      }
      // Second finger down: this is a pinch, not a press or a drag.
      pinchRef.current = {
        startDist: Math.max(pointerDistance(), 1),
        startScale: orbScaleRef.current,
        startLabel: describeSize(orbScaleRef.current),
        startSquish: visualScale(orbScaleRef.current).squish,
      };
      if (pressRef.current) pressRef.current.moved = true;
      setDragging(false);
      setPinching(true);
      wake();
      return;
    }
    if (pointersRef.current.size > 2 || !onOrb) return;
    // Press/drag on the orb itself: capture so the drag tracks off-orb.
    event.currentTarget.setPointerCapture(event.pointerId);
    pressRef.current = {
      x: event.clientX,
      y: event.clientY,
      at: Date.now(),
      zone: zoneAt(nx, ny),
      moved: false,
      startOffset: offsetRef.current,
    };
    if (!mutedRef.current) pressFeedback(nx, ny);
  }

  function onOrbPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (pinchRef.current && pointersRef.current.size >= 2) {
      // Follow the fingers smoothly: scale tracks the distance ratio.
      const ratio = pointerDistance() / pinchRef.current.startDist;
      const next = clampOrbScale(pinchRef.current.startScale * ratio);
      setOrbScale(next);
      return;
    }
    const rect = orbRef.current?.getBoundingClientRect();
    if (!rect) return;
    const nx = (event.clientX - rect.left) / rect.width;
    const ny = (event.clientY - rect.top) / rect.height;
    setLook({
      x: Math.max(-1, Math.min(1, (nx - 0.5) * 2)),
      y: Math.max(-1, Math.min(1, (ny - 0.5) * 2)),
    });
    const press = pressRef.current;
    if (!press) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.moved && Math.hypot(dx, dy) > 16) {
      press.moved = true;
      setDragging(true);
    }
    if (press.moved) {
      // Dragging moves the orb for real — it stays where it's dropped.
      setOffset(
        clampOffset({ x: press.startOffset.x + dx, y: press.startOffset.y + dy }),
      );
    }
  }

  function onOrbPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(event.pointerId);
    if (pinchRef.current) {
      if (pointersRef.current.size < 2) {
        // Pinch over: stay at the chosen size, remember it, report it,
        // and notice out loud if the size class changed. No mic press.
        const startLabel = pinchRef.current.startLabel;
        const startSquish = pinchRef.current.startSquish;
        const startScale = pinchRef.current.startScale;
        pinchRef.current = null;
        setPinching(false);
        pressRef.current = null;
        try {
          window.localStorage.setItem("interface-robot-avatar-scale", String(orbScaleRef.current));
        } catch {
          // Size just won't persist on this browser.
        }
        reportRef.current(snapshotSelfState());
        const label = describeSize(orbScaleRef.current);
        const squish = visualScale(orbScaleRef.current).squish;
        const baseLine =
          squish > 0.4 && startSquish <= 0.4
            ? SQUISH_LINE
            : label !== startLabel
              ? SIZE_LINES[label]
              : null;
        const comment = pitchComment(startScale, orbScaleRef.current);
        const line = baseLine
          ? {
              ...baseLine,
              text: comment ? `${baseLine.text} ${comment}` : baseLine.text,
            }
          : comment
            ? { text: comment, emotion: "curious" as Emotion }
            : null;
        if (line) {
          // Spoken, so the new pitch lands with the new size.
          if (modeRef.current === "idle") speakWithEmotion(line.text, line.emotion);
          else noticeSelf(line.text, line.emotion);
        }
      }
      wake();
      return;
    }
    const press = pressRef.current;
    pressRef.current = null;
    setDragging(false);
    wake();
    if (press?.moved) {
      // Dropped: stay here, remember the spot, report it, and bounce.
      applyPosition(offsetRef.current);
    } else if (press && Date.now() - press.at < 700) {
      // A short, still press is a mic press.
      pressOrb(press.zone);
    }
  }

  /* ---- microphone ---- */
  // Copied from the edge-tracker (Interface Robot) Space, where
  // voice-to-text worked: recognition starts synchronously inside
  // the tap, with NO getUserMedia stream held open alongside it.
  // The previous version grabbed the mic for a level meter first
  // and only started recognition after that await — on Android
  // the held stream starves the recognizer, so no prompt was
  // ever captured. The orb is the mic: press it and it listens,
  // press again to stop; interim words show live, a final result
  // is sent to the agent as the prompt.

  const stopListening = useCallback(() => {
    // Detach first: a stopped recognition's late events (a
    // trailing final, its onend) must not run a command the
    // user just cancelled or switch a fresh listen off.
    micLeaseRef.current?.();
    micLeaseRef.current = null;
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    try {
      rec?.stop();
    } catch {
      // Already stopped.
    }
    if (modeRef.current === "listening") setModeBoth("idle");
  }, [setModeBoth]);

  // One mic at a time: when another surface claims the mic, stand down
  // (silently) and drop any pending voice so it is never transcribed.
  useEffect(() => {
    const onClaimed = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail === "avatar") return;
      if (recognitionRef.current) stopListening();
      cancelVoice();
    };
    window.addEventListener("interface-robot:mic-claimed", onClaimed);
    return () =>
      window.removeEventListener("interface-robot:mic-claimed", onClaimed);
  }, [stopListening, cancelVoice]);

  function toggleMic() {
    wake();
    setNotice("");
    if (modeRef.current === "listening") {
      stopListening();
      wearEmotion("curious", 1500);
      return;
    }
    if (modeRef.current === "thinking") return;
    const Ctor = getSRCtor();
    if (!Ctor) {
      setNotice("voice-to-text isn't supported in this browser");
      speakWithEmotion(
        "Yo, this browser can't turn your voice into words for me.",
        "glitch",
      );
      return;
    }
    setHeardText("");
    interimRef.current = "";
    heardRef.current = false;
    try {
      const rec = new Ctor();
      rec.lang = "en-US";
      rec.continuous = false;
      rec.interimResults = true;
      // Voice-to-text becomes the prompt: the transcript is what
      // gets sent to the agent, and it stays on screen as
      // "you said …".
      const submitTranscript = (transcript: string) => {
        heardRef.current = true;
        // The listen is over the moment the words are in: free the shared
        // mic lease now, so a later mic claim can never reach into the
        // orb's thinking/speaking and cancel its voice.
        micLeaseRef.current?.();
        micLeaseRef.current = null;
        recognitionRef.current = null;
        try {
          rec.stop();
        } catch {
          // Already ended.
        }
        setHeardText(transcript);
        setModeBoth("thinking");
        wearEmotion("curious", 30000);
        // The prompt carries the orb's awareness of itself: how big it
        // is, where it's sitting, and the state it's in.
        void submitToAgent({
          transcript,
          selfState: snapshotSelfState({ mode: "thinking" }),
        });
      };
      rec.onresult = (e) => {
        if (recognitionRef.current !== rec) return;
        let interim = "";
        let finalText = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          const alt = r?.[0];
          if (!r || !alt) continue;
          if (r.isFinal) finalText += alt.transcript;
          else interim += alt.transcript;
        }
        if (finalText.trim()) {
          submitTranscript(finalText.trim());
        } else if (interim) {
          interimRef.current = interim.trim();
          setHeardText(interim.trim());
        }
      };
      rec.onerror = (e) => {
        if (recognitionRef.current !== rec) return;
        micLeaseRef.current?.();
        micLeaseRef.current = null;
        recognitionRef.current = null;
        if (modeRef.current === "listening") setModeBoth("idle");
        if (e.error === "not-allowed" || e.error === "service-not-allowed") {
          setNotice("mic blocked — check permission");
          speakWithEmotion("Mic's blocked, homie. Let me hear you.", "annoyed");
        } else if (e.error === "network") {
          setNotice("voice-to-text needs a network connection — check your signal");
        } else if (e.error === "audio-capture") {
          setNotice("no mic available — it may be busy with another app");
        } else if (e.error !== "aborted" && e.error !== "no-speech") {
          setNotice("voice-to-text hit a snag — press me and try again");
        }
      };
      rec.onend = () => {
        if (recognitionRef.current !== rec) return;
        micLeaseRef.current?.();
        micLeaseRef.current = null;
        recognitionRef.current = null;
        if (modeRef.current !== "listening" || heardRef.current) return;
        // Android often ends with interim words but no final
        // result — those words are still what was said, so
        // prompt with them instead of dropping the prompt.
        if (interimRef.current) {
          submitTranscript(interimRef.current);
          return;
        }
        setModeBoth("idle");
        setNotice("didn't catch that — press me and talk");
        wearEmotion("curious", 2000);
      };
      recognitionRef.current = rec;
      // One listener across documents, then one within this one: the
      // lease preempts any mic in another window, and the event stands
      // down the other mic surfaces in this window.
      micLeaseRef.current?.();
      micLeaseRef.current =
        (window as WindowWithVoice).__irVoiceBus?.claim(
          "listening",
          () => {
            stopListening();
            cancelVoice();
          },
        ) ?? null;
      // One mic at a time: the robot page's other mic surfaces stand
      // down when they hear this claim.
      try {
        window.dispatchEvent(
          new CustomEvent("interface-robot:mic-claimed", { detail: "avatar" }),
        );
      } catch {}
      // Barge-in: the orb stops talking when the user starts,
      // so it never transcribes its own voice.
      cancelVoice();
      rec.start();
      setModeBoth("listening");
      wearEmotion("curious", 30000);
    } catch {
      recognitionRef.current = null;
      setModeBoth("idle");
      setNotice("mic didn't start — press me and try again");
    }
  }

  /* ---- idle life ---- */

  useEffect(() => {
    let blinkTimer: number;
    const scheduleBlink = () => {
      blinkTimer = window.setTimeout(() => {
        setBlink(true);
        window.setTimeout(() => setBlink(false), 150);
        scheduleBlink();
      }, 2200 + Math.random() * 3200);
    };
    scheduleBlink();
    return () => window.clearTimeout(blinkTimer);
  }, []);

  useEffect(() => {
    const wander = window.setInterval(() => {
      if (modeRef.current === "idle" && Date.now() - lastInteract.current > 4000) {
        setLook({ x: Math.random() * 1.4 - 0.7, y: Math.random() * 0.9 - 0.45 });
      }
    }, 3400);
    const sleepCheck = window.setInterval(() => {
      if (modeRef.current === "idle" && Date.now() - lastInteract.current > 50000) {
        setEmotion("sleepy");
      }
    }, 5000);
    let glitchTimer: number;
    const scheduleGlitch = () => {
      glitchTimer = window.setTimeout(() => {
        if (modeRef.current === "idle") {
          setGlitching(true);
          window.setTimeout(() => setGlitching(false), 480);
        }
        scheduleGlitch();
      }, 16000 + Math.random() * 18000);
    };
    scheduleGlitch();
    return () => {
      window.clearInterval(wander);
      window.clearInterval(sleepCheck);
      window.clearTimeout(glitchTimer);
    };
  }, []);

  // Stop listening if the component unmounts mid-command.
  useEffect(
    () => () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // Already stopped.
      }
      // Only the orb's own line is ours to stop here; another surface's
      // voice is left to the lease.
      if (modeRef.current === "speaking") cancelVoice();
    },
    [cancelVoice],
  );

  const listening = mode === "listening";
  const thinking = mode === "thinking";
  const speaking = mode === "speaking";
  const shownEmotion: Emotion = glitching ? "glitch" : emotion;

  const status = notice
    ? notice
    : listening
      ? heardText
        ? `“${heardText}”`
        : "listening… press me to stop"
      : thinking || speaking || heardText
        ? heardText
          ? `you said “${heardText}”`
          : "thinking…"
        : "press me and talk — I'm the mic";

  const squishTransform = squish.down
    ? `scale(${1 - Math.abs(squish.y) * 0.5 + squish.x * 0.3}, ${1 - Math.abs(squish.x) * 0.5 - squish.y * 0.3})`
    : "scale(1, 1)";

  // Measure the real rendered orb whenever its size, spot, or the screen
  // changes — the readout and the JSON below are measured, not guessed.
  useLayoutEffect(() => {
    const rect = orbRef.current?.getBoundingClientRect();
    if (!rect) return;
    const next = {
      diameterPx: Math.round(rect.width),
      heightPx: Math.round(rect.height),
      centerXPct: Math.round(((rect.left + rect.width / 2) / window.innerWidth) * 100),
      centerYPct: Math.round(((rect.top + rect.height / 2) / window.innerHeight) * 100),
    };
    setMeasured((prev) =>
      Math.abs(prev.diameterPx - next.diameterPx) > 1 ||
      Math.abs(prev.heightPx - next.heightPx) > 1 ||
      prev.centerXPct !== next.centerXPct ||
      prev.centerYPct !== next.centerYPct
        ? next
        : prev,
    );
  }, [orbScale, offset, viewport, listening]);

  // Rendered shape: even growth until it outgrows the screen, then the
  // squish (see computeOrbVisualScale). Pitch rides the same scale.
  const visual = computeOrbVisualScale(
    orbScale,
    Math.min(viewport.width * 0.76, 380, viewport.height * 0.44),
    viewport.width,
    viewport.height,
  );
  const voicePitch = voicePitchForScale(orbScale);

  // The live self-state, exactly as sent to the AI with each prompt.
  const selfState: AvatarSelfState = {
    skin,
    size: {
      scale: Math.round(orbScale * 100) / 100,
      label: describeSize(orbScale),
      diameterPx: measured.diameterPx,
      heightPx: measured.heightPx,
      squish: Math.round(visual.squish * 100) / 100,
    },
    position: {
      offsetXPx: Math.round(offset.x),
      offsetYPx: Math.round(offset.y),
      zone: describePositionZone(offset.x, offset.y),
      centerXPct: measured.centerXPct,
      centerYPct: measured.centerYPct,
    },
    state: { mode, emotion: shownEmotion, glitching },
    voice: {
      pitch: Math.round(voicePitch * 100) / 100,
      label: describePitch(orbScale),
    },
    viewport: {
      widthPx: viewport.width,
      heightPx: viewport.height,
      orientation: viewport.width > viewport.height ? "landscape" : "portrait",
    },
  };
  const offCenter = selfState.position.zone !== "center";
  const skinDescriptor = describeSkin(skin);
  // One prop bundle for every skin renderer — the registry seam.
  const skinFaceProps: SkinFaceProps = {
    emotion: shownEmotion,
    blink,
    look,
    speaking,
    listening,
    thinking,
    squish: visual.squish,
    level: speechLevel,
    glitching,
    glowPulsing,
    spinKey,
    bounceKey,
  };

  return (
    <div
      className={
        (embedded
          ? "av-root av-embedded relative flex h-full w-full flex-col overflow-hidden text-[#eafff0]"
          : "av-root relative flex h-full w-full flex-col overflow-hidden bg-[#050807] text-[#eafff0]") +
        (className ? " " + className : "")
      }
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 38%, rgba(57,255,106,0.13) 0%, transparent 55%), radial-gradient(circle at 50% 110%, rgba(57,255,106,0.08) 0%, transparent 60%)",
        }}
      />
      <div className="relative min-h-0 flex-1">
        <div
          className={`relative flex h-full w-full touch-none flex-col items-center justify-center px-6 pt-3${
            embedded ? " pointer-events-none" : ""
          }`}
          onPointerDown={onOrbPointerDown}
          onPointerMove={onOrbPointerMove}
          onPointerUp={onOrbPointerUp}
          onPointerCancel={onOrbPointerUp}
        >
          {/* the agent's talking bubble: rides the orb, clamped on screen.
              Suppressed entirely while muted (automated, model, and observer
              lines); unmuted replies render normally.
              The outer box only positions (transform, never `left`, so the
              shrink-to-fit width cannot feed back into the clamp); the
              inner card keeps the pop animation. */}
          {!muted && (thinking || bubbleText.trim().length > 0) && (
          <div
            ref={bubbleRef}
            data-avatar-bubble
            className="pointer-events-none absolute z-20"
            style={{
              left: 0,
              top: bubblePos?.top ?? 8,
              transform: `translateX(${bubblePos?.left ?? 8}px)`,
              opacity: bubbleVisible ? 1 : 0,
              transition: "opacity 600ms ease",
              visibility: bubblePos ? "visible" : "hidden",
            }}
          >
          <div
            key={thinking ? "thinking" : bubbleKey}
            role="status"
            aria-label={thinking ? "The avatar is thinking" : `Avatar says: ${bubbleText}`}
            className="av-bubble-pop relative max-w-[calc(100vw-16px)] rounded-3xl border-2 border-[rgba(57,255,106,0.55)] bg-[#eafff0] px-5 py-3 text-center shadow-[0_0_34px_rgba(57,255,106,0.35)]"
          >
              {thinking ? (
                <span className="flex items-center gap-1.5 py-1" aria-hidden>
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="av-thinking-dot h-2.5 w-2.5 rounded-full bg-[#0a9c3c]"
                      style={{ animationDelay: `${i * 0.18}s` }}
                    />
                  ))}
                </span>
              ) : (
                <p className="text-base font-medium leading-snug text-[#04331a]">
                  {bubbleText}
                </p>
              )}
              {/* tail pointing at the orb, on the side facing it */}
              <span
                aria-hidden
                className="absolute h-4 w-4 bg-[#eafff0]"
                style={{
                  left: bubblePos?.tailX ?? 0,
                  transform: "translateX(-50%) rotate(45deg)",
                  ...(bubblePos?.place === "below"
                    ? {
                        top: -8,
                        borderTop: "2px solid rgba(57,255,106,0.55)",
                        borderLeft: "2px solid rgba(57,255,106,0.55)",
                      }
                    : {
                        bottom: -8,
                        borderBottom: "2px solid rgba(57,255,106,0.55)",
                        borderRight: "2px solid rgba(57,255,106,0.55)",
                      }),
                }}
              />
          </div>
          </div>
          )}

          {/* listening rings */}
          <div className="relative flex items-center justify-center">
            {listening && !muted && (
              <>
                <span
                  aria-hidden
                  className="absolute rounded-full border-2 border-[rgba(255,176,32,0.5)]"
                  style={{
                    width: Math.max(measured.diameterPx, 60) * 1.18,
                    height: Math.max(measured.heightPx, 60) * 1.18,
                    translate: `${offset.x}px ${offset.y}px`,
                    animation: "av-ring-pulse 1.6s ease-out 0.8s infinite",
                  }}
                />
                <span
                  aria-hidden
                  className="absolute rounded-full border border-[rgba(57,255,106,0.45)]"
                  style={{
                    width: Math.max(measured.diameterPx, 60) * 1.18,
                    height: Math.max(measured.heightPx, 60) * 1.18,
                    translate: `${offset.x}px ${offset.y}px`,
                    animation: "av-ring-pulse 1.6s ease-out infinite",
                  }}
                />
              </>
            )}

            <div className="av-orb-float relative">
              <div key={bounceKey} className={bounceKey > 0 ? "av-orb-bounce" : undefined}>
              <div
                key={spinKey}
                className={spinKey > 0 ? "av-orb-spin" : undefined}
                style={{
                  transform: `translate(${offset.x}px, ${offset.y}px) scale(${visual.scaleX}, ${visual.scaleY})`,
                  transition:
                    dragging || pinching
                      ? "transform 60ms linear"
                      : "transform 650ms cubic-bezier(0.2, 1.6, 0.4, 1)",
                }}
              >
                <div
                  ref={orbRef}
                  role="button"
                  tabIndex={0}
                  aria-label={
                    listening
                      ? "Stop listening"
                      : `Press the avatar and talk — it is the microphone. Pinch with two fingers anywhere to resize it from really small to really big, drag to move it. It is currently in ${skinDescriptor.label} format, ${selfState.size.label}${visual.squish > 0.4 ? ' and squished against the screen' : ''} and sitting ${selfState.position.zone}.`
                  }
                  aria-pressed={listening}
                  className={`av-orb-body ${skin === "retro" ? "av-skin-retro-body" : skin === "3d" ? "av-skin-3d-body" : ""} relative flex items-center justify-center ${
                    listening ? "av-orb-listening" : ""
                  } ${glitching ? "av-orb-glitching" : ""} ${glowPulsing ? "av-orb-glow-pulse" : ""} ${
                    visual.squish > 0.35 ? "av-orb-strained" : ""
                  } ${muted ? "av-orb-muted" : ""}`}
                  style={{
                    width: "min(76vw, 380px)",
                    height: "min(76vw, 380px)",
                    maxHeight: "44vh",
                    maxWidth: "44vh",
                    pointerEvents: embedded ? "auto" : undefined,
                    transform: `${squishTransform} scale(${
                      (listening ? 1.03 : 1) + (speaking ? speechLevel * 0.05 : 0)
                    }, ${
                      (listening ? 1.03 : 1) - (speaking ? speechLevel * 0.05 : 0)
                    })`,
                    transition: "transform 220ms cubic-bezier(0.2, 1.8, 0.4, 1), box-shadow 0.35s ease",
                    cursor: "pointer",
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      pressFeedback(0.5, 0.62);
                      pressOrb("belly");
                    }
                  }}
                >
                  {skin === "retro" ? (
                    <RetroFace {...skinFaceProps} />
                  ) : skin === "3d" ? (
                    <ThreeAvatar {...skinFaceProps} />
                  ) : (
                    <Face
                      emotion={shownEmotion}
                      blink={blink}
                      look={look}
                      speaking={speaking}
                      listening={listening}
                      thinking={thinking}
                      squish={visual.squish}
                      level={speechLevel}
                    />
                  )}
                  {/* the orb is the mic: this badge just shows its state */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute bottom-[9%] left-1/2 z-10 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full"
                    style={{
                      background: listening ? "rgba(255,176,32,0.92)" : "rgba(4,51,26,0.35)",
                      boxShadow: listening
                        ? "0 0 34px rgba(255,176,32,0.85)"
                        : "inset 0 0 0 1.5px rgba(230,255,238,0.35)",
                      transition: "background 0.25s ease, box-shadow 90ms linear",
                    }}
                  >
                    <MicGlyph active={listening} />
                  </span>
                  {ripples.map((r) => (
                    <span
                      key={r.id}
                      aria-hidden
                      className="pointer-events-none absolute rounded-full border-[3px] border-[rgba(230,255,238,0.8)]"
                      style={{
                        left: `${r.x}%`,
                        top: `${r.y}%`,
                        width: "46%",
                        height: "46%",
                        animation: "av-ripple-out 0.75s ease-out forwards",
                      }}
                    />
                  ))}
                </div>
              </div>
              </div>

              {hearts.map((h) => (
                <span
                  key={h.id}
                  aria-hidden
                  className="pointer-events-none absolute top-[16%] text-2xl"
                  style={{
                    left: `${h.x}%`,
                    translate: `${offset.x}px ${offset.y}px`,
                    animation: `av-heart-float 2.1s ease-out ${h.delay}s forwards`,
                    opacity: 0,
                  }}
                >
                  💚
                </span>
              ))}
              {shownEmotion === "sleepy" && mode === "idle" && (
                <>
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      aria-hidden
                      className="pointer-events-none absolute right-[6%] top-[2%] font-bold text-[#7fae8d]"
                      style={{
                        fontSize: 16 + i * 7,
                        translate: `${offset.x}px ${offset.y}px`,
                        animation: `av-zzz-float 3s ease-out ${i * 0.9}s infinite`,
                        opacity: 0,
                      }}
                    >
                      z
                    </span>
                  ))}
                </>
              )}
            </div>
          </div>

          {/* floor glow */}
          <div
            aria-hidden
            className="mt-8 h-6 w-56 rounded-[100%] bg-[rgba(57,255,106,0.22)] blur-xl"
            style={{
              transform: `translateX(${offset.x}px) scaleX(${(listening ? 1.25 : 1) * visual.scaleX})`,
              transition: dragging ? "transform 60ms linear" : "transform 500ms ease",
            }}
          />
        </div>
      </div>

      {!embedded && (
      <div className="relative z-20 flex w-full flex-col items-center gap-2 px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
        <p
          role="status"
          className="h-5 max-w-full truncate px-2 text-center text-sm text-[#7fae8d]"
        >
          {status}
        </p>
        <p className="text-xs text-[rgba(127,174,141,0.65)]">
          {pokeCount} presses · {talkCount} talks
        </p>
        {/* skin/format switcher: registry skins, same commands */}
        <div
          role="group"
          aria-label="Avatar skin format"
          className="flex items-center gap-1 rounded-full border border-[#1d3325] bg-[#0b1410] p-1"
        >
          {SKIN_REGISTRY.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-label={`Switch avatar skin to ${entry.label}`}
              aria-pressed={skin === entry.id}
              className={`rounded-full px-4 py-1.5 text-sm active:scale-95 ${
                skin === entry.id
                  ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                  : "text-[#7fae8d]"
              }`}
              onClick={() => {
                wake();
                applySkin(entry.id, "voice");
              }}
            >
              {entry.shortLabel}
            </button>
          ))}
        </div>
        {/* self-awareness readout: measured live, same JSON the AI gets */}
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[#7fae8d]">
          <span aria-label="Avatar self-awareness">
            <span className="font-mono text-[#8dffb0]">skin:{skin}</span>
            {" · "}
            <span className="font-mono text-[#8dffb0]">
              {selfState.size.scale.toFixed(2)}× {selfState.size.label}
            </span>
            {" · "}
            <span className="font-mono text-[#8dffb0]">{selfState.position.zone}</span>
            {" · "}
            <span className="font-mono text-[#8dffb0]">
              {selfState.state.mode} · {selfState.state.emotion}
            </span>
            {visual.squish > 0.05 && (
              <>
                {" · "}
                <span className="font-mono text-[#ffb020]">
                  squished {Math.round(visual.squish * 100)}%
                </span>
              </>
            )}
            {" · "}
            <span className="font-mono text-[#8dffb0]">
              pitch {voicePitch.toFixed(2)} {selfState.voice.label}
            </span>
          </span>
          {offCenter && (
            <button
              type="button"
              className="rounded-full border border-[#1d3325] px-3 py-0.5 text-xs text-[#eafff0] active:scale-95"
              onClick={() => {
                wake();
                moveToLabel("center");
              }}
            >
              ⌂ center me
            </button>
          )}
        </div>
        {showControls && (
        <details className="mb-3 w-full max-w-[560px] rounded-[16px] border border-[#1d3325] bg-[#0b1410] px-4 py-2 text-left">
          <summary className="cursor-pointer py-1 text-sm text-[#7fae8d]">
            JSON controls · action library ({ACTION_LIBRARY.length})
          </summary>
          <div className="max-h-[38vh] overflow-y-auto pb-2">
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-[#7fae8d]">
              Skin registry — every format, same {ACTION_LIBRARY.length} commands
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#7fae8d]">
              One registry maps each format to the identical JSON action
              library. Switch skins above or say “go retro” / “go 3D” /
              “back to the orb” — the AI sends{" "}
              <span className="font-mono text-[#8dffb0]">skin.set</span> and
              only the renderer changes. Size, spot, mic, bubble, and pitch
              carry across.
            </p>
            <ul className="mt-2 space-y-2 text-xs leading-relaxed text-[#eafff0]">
              {SKIN_REGISTRY.map((entry) => (
                <li key={entry.id}>
                  <span className="font-mono text-[#8dffb0]">
                    {entry.id}
                  </span>{" "}
                  <span className="font-semibold">{entry.label}</span>
                  {skin === entry.id ? " · current" : ""} — {entry.description}{" "}
                  <span className="text-[#7fae8d]">
                    renderer: {entry.renderer} · implements{" "}
                    {entry.commands.length}/{ACTION_LIBRARY.length} commands
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs leading-relaxed text-[#7fae8d]">
              Prove it — same JSON command, whatever skin is wearing it:
            </p>
            <div className="mt-1 flex flex-wrap gap-2">
              {(
                [
                  { label: "Bounce", command: "body.bounce" },
                  { label: "Spin", command: "body.spin" },
                  { label: "Hearts", command: "fx.hearts" },
                  { label: "Glitch", command: "body.glitch" },
                  { label: "Glow", command: "glow.pulse" },
                ] as const
              ).map((test) => (
                <button
                  key={test.command}
                  type="button"
                  aria-label={`Test command ${test.command} on current skin`}
                  className="rounded-full border border-[#1d3325] px-3 py-1 text-xs text-[#eafff0] active:scale-95"
                  onClick={() => {
                    wake();
                    const commands: AvatarActionCommand[] = [
                      { command: test.command },
                    ];
                    setLastCommands(commands);
                    executeCommands(commands, effectsRef.current);
                  }}
                >
                  {test.label}
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-[#7fae8d]">
              Self-awareness (live JSON — sent with every prompt)
            </p>
            <pre className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-black/40 p-3 font-mono text-xs leading-relaxed text-[#8dffb0]">
              {JSON.stringify(selfState, null, 2)}
            </pre>
            <p className="mt-1 text-xs leading-relaxed text-[#7fae8d]">
              Pinch anywhere to resize — really small to really big; past
              screen size it squishes flat and its voice drops, tiny makes
              it squeak. Drag to move. It stays where you leave it,
              notices when its size or spot changes, remembers both between
              visits, and can resize or move itself when you ask out loud.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {SIZE_LABELS.map((label) => (
                <button
                  key={label}
                  type="button"
                  aria-label={`Set avatar size ${label}`}
                  className="rounded-full border border-[#1d3325] px-3 py-1 text-xs text-[#eafff0] active:scale-95"
                  onClick={() => {
                    wake();
                    applySize(SIZE_SCALES[label], "voice");
                  }}
                >
                  {label} {SIZE_SCALES[label]}×
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-[#7fae8d]">
              Last commands from the AI
            </p>
            <pre className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-black/40 p-3 font-mono text-xs leading-relaxed text-[#8dffb0]">
              {lastCommands
                ? JSON.stringify(lastCommands, null, 2)
                : "// press the orb and talk —\n// the AI's JSON commands land here"}
            </pre>
            <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-[#7fae8d]">
              Registered controls
            </p>
            <ul className="mt-1 space-y-1 text-xs leading-relaxed text-[#eafff0]">
              {ACTION_LIBRARY.map((a) => (
                <li key={a.id}>
                  <span className="font-mono text-[#8dffb0]">{a.id}</span>
                  {a.params
                    ? ` ${Object.entries(a.params)
                        .map(([k, v]) => `${k}: ${v.join("|")}`)
                        .join(", ")}`
                    : ""}{" "}
                  — {a.description}
                </li>
              ))}
            </ul>
          </div>
        </details>
        )}
      </div>
      )}
    </div>
  );
}

function MicGlyph({ active }: { active: boolean }) {
  const ink = active ? "#3a2400" : "rgba(230,255,238,0.85)";
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="9" y="2.5" width="6" height="11" rx="3" fill={ink} />
      <path
        d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"
        stroke={ink}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Face({
  emotion,
  blink,
  look,
  speaking,
  listening,
  thinking,
  squish,
  level,
}: {
  emotion: Emotion;
  blink: boolean;
  look: { x: number; y: number };
  speaking: boolean;
  listening: boolean;
  thinking: boolean;
  /** 0 round → 1 fully squished against the screen. */
  squish: number;
  /** Live speech amplitude, 0-1, for the talking mouth. */
  level: number;
}) {
  const strained = squish > 0.4;
  const eyeDx = look.x * 7;
  const eyeDy = look.y * 5 + (thinking ? -6 : 0);
  const dark = "#04331a";
  const closed = blink || emotion === "sleepy";

  const mouth = (() => {
    if (speaking) return null;
    if (strained && (emotion === "curious" || emotion === "happy")) {
      // Wavy strained mouth: too much orb, not enough screen.
      return <path d="M76 134 Q88 125 100 134 Q112 143 124 134" stroke={dark} strokeWidth="6" fill="none" strokeLinecap="round" />;
    }
    switch (emotion) {
      case "happy":
      case "love":
        return <path d="M78 128 Q100 150 122 128" stroke={dark} strokeWidth="6" fill="none" strokeLinecap="round" />;
      case "excited":
        return <ellipse cx="100" cy="134" rx="15" ry="18" fill={dark} />;
      case "annoyed":
        return <path d="M82 140 Q100 130 118 140" stroke={dark} strokeWidth="6" fill="none" strokeLinecap="round" />;
      case "sleepy":
        return <ellipse cx="100" cy="136" rx="8" ry="10" fill={dark} opacity="0.75" />;
      case "glitch":
        return <path d="M80 136 h12 l6 -8 l8 12 l6 -6 h10" stroke={dark} strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
      default:
        return <path d="M84 132 Q100 142 116 132" stroke={dark} strokeWidth="6" fill="none" strokeLinecap="round" />;
    }
  })();

  const eye = (cx: number) => {
    if (emotion === "love") {
      return (
        <path
          d={`M${cx} 98 c-3-8-16-8-16 2 c0 8 9 12 16 18 c7-6 16-10 16-18 c0-10-13-10-16-2z`}
          fill="#0b5c2a"
          transform={`translate(${eyeDx * 0.4} ${eyeDy * 0.4})`}
        />
      );
    }
    if (emotion === "happy" || emotion === "excited") {
      return (
        <path
          d={`M${cx - 15} 102 Q${cx} 84 ${cx + 15} 102`}
          stroke={dark}
          strokeWidth="7"
          fill="none"
          strokeLinecap="round"
          transform={`translate(${eyeDx * 0.4} ${eyeDy * 0.4})`}
        />
      );
    }
    if (emotion === "glitch") {
      return (
        <g stroke={dark} strokeWidth="6" strokeLinecap="round">
          <path d={`M${cx - 11} 88 L${cx + 11} 110`} />
          <path d={`M${cx + 11} 88 L${cx - 11} 110`} />
        </g>
      );
    }
    if (closed) {
      return (
        <path
          d={`M${cx - 14} 100 Q${cx} 108 ${cx + 14} 100`}
          stroke={dark}
          strokeWidth="6"
          fill="none"
          strokeLinecap="round"
        />
      );
    }
    const ry = (emotion === "annoyed" ? 9 : listening ? 19 : 16) * (1 - squish * 0.35);
    return (
      <g>
        <ellipse cx={cx} cy={98} rx={13} ry={ry} fill={dark} />
        <circle cx={cx + 4 + eyeDx} cy={92 + eyeDy} r={4.2} fill="#eafff0" />
        <circle cx={cx - 4 + eyeDx} cy={104 + eyeDy} r={2.1} fill="#b8ffd0" opacity="0.8" />
        {emotion === "annoyed" && (
          <path
            d={cx < 100 ? `M${cx - 16} 78 L${cx + 14} 88` : `M${cx + 16} 78 L${cx - 14} 88`}
            stroke={dark}
            strokeWidth="6"
            strokeLinecap="round"
          />
        )}
      </g>
    );
  };

  return (
    <svg
      viewBox="0 0 200 200"
      className="pointer-events-none relative z-10 w-[72%]"
      aria-hidden
      style={{ transform: `translate(${eyeDx * 0.55}px, ${eyeDy * 0.55}px)`, transition: "transform 180ms ease-out" }}
    >
      {/* ear nubs */}
      <ellipse
        cx="16"
        cy="104"
        rx="10"
        ry="16"
        fill="#0a9c3c"
        className={listening ? "av-ear-listening" : undefined}
      />
      <ellipse
        cx="184"
        cy="104"
        rx="10"
        ry="16"
        fill="#0a9c3c"
        className={listening ? "av-ear-listening" : undefined}
      />
      {eye(66)}
      {eye(134)}
      {(emotion === "happy" || emotion === "love" || emotion === "excited" || strained) && (
        <>
          <ellipse cx="44" cy="124" rx={13 + squish * 10} ry="8" fill="#ff9db0" opacity="0.55" />
          <ellipse cx="156" cy="124" rx={13 + squish * 10} ry="8" fill="#ff9db0" opacity="0.55" />
        </>
      )}
      {speaking ? (
        <ellipse
          cx="100"
          cy="136"
          rx={10 + level * 10}
          ry={5 + level * 24}
          fill={dark}
        />
      ) : (
        mouth
      )}
      {thinking && (
        <g fill={dark} opacity="0.7">
          <circle cx="158" cy="52" r="4" />
          <circle cx="172" cy="40" r="5.5" />
          <circle cx="188" cy="26" r="7" />
        </g>
      )}
    </svg>
  );
}
