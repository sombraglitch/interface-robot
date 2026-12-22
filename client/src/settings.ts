// On-device settings and section-analysis shapes: movable chip
// spots, the dock's saved mode, section settings, the react-to-
// camera toggle (all localStorage), the section audio/payload
// types, and the spoken/display track-number helpers.
// Moved verbatim from App.tsx's top section (2026-12-14 split).
import { type Track } from "./tracker";
import { clamp } from "./app-shared";

// ---- Movable stage chips (dock + camera + chat + terminal) ----
// The stage chips are the user's to place: each can be
// dragged anywhere on the stage, and where it lands is SAVED
// (localStorage, so it survives the app closing and reopening
// on this device) — the chips stay where the user put them
// instead of living at fixed spots. A spot is the chip's
// CENTER as a percent of the stage's width/height, so it
// scales with the stage. A null spot means "never moved": the
// chip renders at its original fixed home (dock chip mid-left
// edge, camera chip bottom-right corner, chat chip mid-right
// edge, terminal chip mid-left below the dock chip).
type ChipSpot = { x: number; y: number };
/** Every movable stage chip. The canvas chip (opens the detached canvas
 *  app) joined 2026-12-19, below the terminal chip. */
export type ChipId =
  | "dock"
  | "camera"
  | "chat"
  | "terminal"
  | "canvas"
  | "avatar";
export type ChipSpots = Record<ChipId, ChipSpot | null>;

const CHIP_SPOTS_KEY = "interface-robot.chip-spots.v1";

const NO_SPOTS = (): ChipSpots => ({
  dock: null,
  camera: null,
  chat: null,
  terminal: null,
  canvas: null,
  avatar: null,
});

export function loadChipSpots(): ChipSpots {
  try {
    const raw = window.localStorage.getItem(CHIP_SPOTS_KEY);
    if (!raw) return NO_SPOTS();
    const parsed = JSON.parse(raw) as Partial<Record<ChipId, unknown>>;
    const spot = (v: unknown): ChipSpot | null => {
      if (typeof v !== "object" || v === null) return null;
      const { x, y } = v as { x?: unknown; y?: unknown };
      if (typeof x !== "number" || typeof y !== "number") return null;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x: clamp(x, 0, 100), y: clamp(y, 0, 100) };
    };
    return {
      dock: spot(parsed.dock),
      camera: spot(parsed.camera),
      chat: spot(parsed.chat),
      terminal: spot(parsed.terminal),
      canvas: spot(parsed.canvas),
      avatar: spot(parsed.avatar),
    };
  } catch {
    return NO_SPOTS();
  }
}

export function saveChipSpots(spots: ChipSpots): void {
  try {
    window.localStorage.setItem(CHIP_SPOTS_KEY, JSON.stringify(spots));
  } catch {
    // Storage unavailable (private mode, quota): the chips
    // still move for this session, they just won't persist.
  }
}

// ---- The dock's saved mode (orb / tool) ----
// The dock carries two lists — the saved windows and the
// general-purpose library — and which one it is showing is a
// STATE THE DOCK KEEPS: swipe up on the displayed orb and it
// turns into the tool (library mode) — displayed only, no list
// opens; swipe up on the displayed tool and it turns back into
// the orb (windows mode). Tapping either form opens its list.
// The mode is saved
// (localStorage, like the chip spots) so the dock reopens in
// the mode it was left in, and the dock chip wears the mode's
// icon — the orb, or the tool — so the saved state is visible
// even while the dock is away.
const DOCK_MODE_KEY = "interface-robot.dock-mode.v1";

export function loadDockMode(): "windows" | "library" {
  try {
    return window.localStorage.getItem(DOCK_MODE_KEY) === "library"
      ? "library"
      : "windows";
  } catch {
    return "windows";
  }
}

export function saveDockMode(mode: "windows" | "library"): void {
  try {
    window.localStorage.setItem(DOCK_MODE_KEY, mode);
  } catch {
    // Storage unavailable: the mode still holds for this
    // session, it just won't persist.
  }
}

// ---- Section analysis settings ----
// The Live AI loop reads the feed two ways: single FRAMES (the
// original — one snapshot per pass) or recorded SECTIONS — a
// stretch of the feed captured over time, stills sampled across
// it, its sound measured on the device, and the agent reads
// what HAPPENED across the whole stretch. The toggle lives in
// the camera chip's drop-down menu; the timer for the section
// length lives in the app menu beside the chat box (10 seconds
// by default, 15 at most — the user's calls, 2026-12-10).
// Both settings persist on the device
// (localStorage, like the chip spots and the dock mode), so the
// loop comes back the way the user left it.
export type AnalysisMode = "frame" | "sections";

const SECTION_SETTINGS_KEY = "interface-robot.section-analysis.v1";
export const SECTION_MIN_SECS = 3;
export const SECTION_MAX_SECS = 15;
export const SECTION_DEFAULT_SECS = 10;

export function clampSectionSecs(n: number): number {
  if (!Number.isFinite(n)) return SECTION_DEFAULT_SECS;
  return Math.min(
    SECTION_MAX_SECS,
    Math.max(SECTION_MIN_SECS, Math.round(n)),
  );
}

export function loadSectionSettings(): { mode: AnalysisMode; secs: number } {
  try {
    const raw = window.localStorage.getItem(SECTION_SETTINGS_KEY);
    if (!raw) return { mode: "frame", secs: SECTION_DEFAULT_SECS };
    const parsed = JSON.parse(raw) as { mode?: unknown; secs?: unknown };
    return {
      mode: parsed.mode === "sections" ? "sections" : "frame",
      secs:
        typeof parsed.secs === "number"
          ? clampSectionSecs(parsed.secs)
          : SECTION_DEFAULT_SECS,
    };
  } catch {
    return { mode: "frame", secs: SECTION_DEFAULT_SECS };
  }
}

export function saveSectionSettings(mode: AnalysisMode, secs: number): void {
  try {
    window.localStorage.setItem(
      SECTION_SETTINGS_KEY,
      JSON.stringify({ mode, secs }),
    );
  } catch {
    // Storage unavailable: the settings still hold for this
    // session, they just won't persist.
  }
}

// ---- React to the camera: the reaction foundation ----
// Step 1 of the scanner build (the user, 2026-12-11): when the
// camera notices anything — a thing entering the feed or held
// up to it — the avatar is prompted to react as part of its
// avatar reaction: it turns toward the thing, shows a bubble
// line, and names what it sees. No scanner app yet; noticing
// and reacting is the foundation the scanner template and the
// minimize-and-label tabs build on later. The noticing itself
// lives in notice.ts (baseline scene, persistence, cooldowns,
// held-up growth); the naming is the reactToNoticed pass
// reading a crop of the thing. ON by default — the robot
// noticing is the point — and the menu toggle (or "stop
// reacting") turns it off; the choice persists on the device,
// like the section settings above. Noticing is NOT tracking:
// it draws no rectangles, starts no Live AI loop, and leaves
// the tracking gate exactly as it stands — the watcher reads
// the same detections the tracker would, quietly, and only
// the robot's reaction shows.
const REACT_SETTING_KEY = "interface-robot.react-to-camera.v1";

export function loadReactSetting(): boolean {
  try {
    return window.localStorage.getItem(REACT_SETTING_KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveReactSetting(on: boolean): void {
  try {
    window.localStorage.setItem(REACT_SETTING_KEY, on ? "on" : "off");
  } catch {
    // Storage unavailable: the toggle still holds for this
    // session, it just won't persist.
  }
}

// ---- The orb's voice source: API voice or synthesized ----
// The orb can speak through the app's TTS (the server voice on the
// already-unlocked shared audio element) or through the local espeak-ng
// engine in a worker (the synthesized voice, pitch-by-size included).
// The API voice stays first/default; the choice persists on the device
// like the other prefs, and AvatarOrb reads it through its voiceSource
// prop.
const ORB_VOICE_KEY = "interface-robot.orb-voice-source.v1";
export type OrbVoiceSource = "api" | "synth";

export function loadOrbVoiceSetting(): OrbVoiceSource {
  try {
    return window.localStorage.getItem(ORB_VOICE_KEY) === "synth"
      ? "synth"
      : "api";
  } catch {
    return "api";
  }
}

export function saveOrbVoiceSetting(source: OrbVoiceSource): void {
  try {
    window.localStorage.setItem(ORB_VOICE_KEY, source);
  } catch {
    // Storage unavailable: the choice still holds for this session.
  }
}

// ---- Approval gates: ask before external actions ----
// the user, 2026-12-15: the approval prompts from the laptop
// capability layer get annoying, so the gates get a toggle
// that remembers its state. OFF (default) = the agent runs
// external / computer actions (edits, shell, web,
// browser) without asking; ON = it asks first. The state of
// record is SERVER-side (approval_gate_state, read through
// getApprovalGates / loadApprovalGates) so capability
// routing on the standalone server honors the same choice;
// this localStorage copy is only a mirror, so the Settings
// switch paints the last-known state instantly on open
// instead of flashing the default while the query lands.
// The server value wins whenever the two disagree.
const APPROVAL_GATES_KEY = "interface-robot.approval-gates.v1";

export function loadApprovalGatesMirror(): boolean {
  try {
    return window.localStorage.getItem(APPROVAL_GATES_KEY) === "on";
  } catch {
    return false;
  }
}

export function saveApprovalGatesMirror(on: boolean): void {
  try {
    window.localStorage.setItem(APPROVAL_GATES_KEY, on ? "on" : "off");
  } catch {
    // Storage unavailable: the server copy still persists;
    // only the instant-paint mirror is lost.
  }
}

// The section's sound, measured on the device while the section
// is captured: per-second loudness (RMS averages) and the share
// of the sound's energy in the low / mid / high pitch bands.
// Measurements only — the agent never hears the section; these
// numbers are what it knows about the sound (see analyzeSection
// on the server, which words them with the same honesty).
export type SectionAudioSummary = {
  perSecond: number[];
  lowShare: number;
  midShare: number;
  highShare: number;
};

// The live meter a running section samples from: an analyser
// fed by the microphone (camera feed) or by the picked video's
// own sound. Accumulators reset at each section boundary.
export type SectionAudioMeter = {
  ctx: AudioContext;
  analyser: AnalyserNode;
  micStream: MediaStream | null;
  perSecondSum: number[];
  perSecondCount: number[];
  bandSum: [number, number, number];
  /** Releases this meter's listening lease (voice-bus.ts) at teardown;
   *  a stale release is a no-op. */
  lease?: () => void;
  /** Set when another surface took the mic mid-section: everything
   *  after that is unmeasured and must be reported as no sound at
   *  all, never as silence. */
  lost?: boolean;
};

// One finished section, ready for its analysis pass: the stills
// sampled across it, its length, its measured sound (null when
// no sound could be measured), the one-line sound summary the
// stage strip shows, and its running number. It also carries
// the section's LAST FRAME made explicit: the final still is
// captured at the section's very end (not at a sampling
// fraction short of it), `lastFrame` says which still that is
// and the second it was taken at, and `tracksAtEnd` is the
// track snapshot taken in the same moment — so the agent knows
// exactly where the section ended, and the rectangle positions
// it is handed are positions IN that last frame. That is the
// frame an overlay would land on: the live feed continues from
// it, so anything placed from the section's reading anchors to
// the last frame's layout, not an earlier still's.
export type SectionPayload = {
  frames: Array<{ dataBase64: string; atSec: number }>;
  secs: number;
  audio: SectionAudioSummary | null;
  audioLine: string | null;
  index: number;
  lastFrame: { atSec: number; stillIndex: number };
  tracksAtEnd: Array<{
    id: number;
    num: number;
    label?: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
};

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
};

/** "rectangle two" / "track #3" / "the first one" -> a spoken number. */
export function spokenTrackNumber(text: string): number | null {
  const m = text.match(
    /(?:rectangle|rect|track|box|number|#)\s*#?\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten)/,
  );
  if (m?.[1]) {
    const raw = m[1];
    const n = /^\d+$/.test(raw) ? Number(raw) : WORD_NUMBERS[raw];
    return n ?? null;
  }
  const m2 = text.match(
    /\b(first|second|third|fourth|fifth)\s+(?:one|rectangle|track|box)\b/,
  );
  if (m2?.[1]) return WORD_NUMBERS[m2[1]] ?? null;
  return null;
}

/**
 * The number the user sees on a tracked rectangle: the visible
 * rectangles are numbered 1, 2, 3… in the order they appear in the
 * tracks list — the same order the canvas draws their labels in —
 * so "rectangle two" always means the rectangle labeled 2 on
 * screen. The internal track id stays the identity (pins, mark
 * anchors, the agent's focus pick, and every server payload key
 * off it, and it grows into the hundreds as tracks come and go),
 * but it is never shown to or spoken to the user; this display
 * number is the only number a rectangle is ever called by.
 */
export function displayNumber(list: Track[], id: number): number | null {
  const i = list.findIndex((t) => t.id === id);
  return i >= 0 ? i + 1 : null;
}

/**
 * The text a targeting lock-on wears: the target's title, with
 * the bound track's detector label appended ("TARGET 1 · CAR")
 * when the caller passes one — the caller passes the label only
 * while the auto-label setting is on, and only when the detector
 * actually named the thing (edge-only tracks carry no label, so
 * their lock-ons keep the plain title). A title that already
 * says the label's word doesn't get it twice.
 */
export function lockOnTitle(
  title: string,
  label: string | null | undefined,
): string {
  const base = title.toUpperCase();
  if (!label) return base;
  const lab = label.toUpperCase();
  return base.includes(lab) ? base : `${base} · ${lab}`;
}
