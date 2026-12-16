// Shared app pieces: the types and small helpers every other
// client module (and App itself) builds on — tracker roster,
// response-balance matchers, ask timeout, pins/labels, draw
// annotations, the avatar spec type, the overlay's three code
// slots, the look request, the place chain, plus clamp and the deterministic
// particle random the wallpaper/avatar/intro fields share.
// Moved verbatim from App.tsx's top section (2026-12-14 split);
// App.tsx's header indexes where everything went.
import { FIELDS } from "./generated-field-props";
import {
  api,
  type ApiResponse,
} from "./api";

// ---- The trackers (one at a time) ----
// Three trackers, exactly ONE running at a time (the owner's call,
// 2026-12-10): "objects" — the rectangle tracker (object
// detector first, edge fallback); "hands" — hand + face
// landmarks; "body" — the NEW full-body pose tracker (33-point
// skeleton: shoulders, elbows, hips, knees, ankles — the joints
// drift detection and set completion read). "off" is no tracker.
// The user cycles them by tapping the on-screen tracker toggle
// (Off → Objects → Hands → Body → Off); the agent activates one
// at a time through the `tracker` field of its passes.
export type TrackerId = "off" | "objects" | "hands" | "body";
export const TRACKER_CYCLE: TrackerId[] = ["off", "objects", "hands", "body"];
export const TRACKER_INFO: Record<
  TrackerId,
  { label: string; icon: string; blurb: string }
> = {
  off: { label: "Off", icon: "🚫", blurb: "No tracker running. Tap the tracker toggle to cycle one on." },
  objects: { label: "Objects", icon: "🎯", blurb: "Rectangle tracker on — objects get boxes, labels, and lock-ons." },
  hands: { label: "Hands", icon: "✋", blurb: "Hand & face tracker on — fingertips, pinch, and face box are live." },
  body: { label: "Body", icon: "🧍", blurb: "Body tracker on — the full-body pose skeleton is live: shoulders, elbows, hips, knees, ankles." },
};

export { FIELDS };

export const PROC_WIDTH = 320;

export const QUICK_QUESTIONS = [
  "What is this?",
  "What color is it?",
  "Read any text on it",
  "What is it made of?",
];

// ---- The balance: simple, detailed, or a build ----
// The response balance the user asked for (2026-12-11): a
// simple message gets a simple, fast answer — no chain, no
// second task — while a question whose honest answer
// is necessarily long ("how do combustion engines work") gets
// a second inquiry for the full answer, and a build keeps the
// full show. (The fast lane's own refinement, same day: the
// simple answer still arrives in person — the quickReply pass
// returns the same intro a show opens with and the avatar
// performs it with the short answer, because audio alone felt
// like a regression; the intro is the whole fast-lane
// response, with no second inquiry and no closing after it.)
// The triage itself lives in the placement pass
// (the server's balance guide); these two matchers are the
// client's conservative reinforcement at both ends:
// isSimpleChatMessage routes OBVIOUS conversation — greetings,
// thanks, presence and speed checks — to the quickReply fast
// lane, so it never pays for the full placement pass at all;
// isDetailedQuestion flags explicit explanation asks as a
// tier-two HINT for the placement pass — the tiers are a guide,
// not fixed rules, and the agent's own judgment makes the call.
// Both matchers err
// toward NOT matching: anything that builds, looks, fetches,
// points at the scene, or is merely unrecognized falls through
// to the ordinary paths, exactly as before.
/** Terminal-shaped asks ("type echo hi in the terminal", "ask
 *  OpenCode…", "run ls in my shell") must ride the placement
 *  pass, which carries the terminalAction channel — with the
 *  camera on they otherwise fall through to askScene, which
 *  has no terminal channel at all. Mirrors the server-side
 *  trigger in terminalInPlay (actions/terminal.ts). */
export function isTerminalAsk(raw: string): boolean {
  return /\b(terminal|opencode|shell|bash|powershell|pwsh)\b|command prompt|type (?:into|in|something)\b|type (?:echo|ls|pwd|cd|cat|git|bun|node|python3?)\b|run (?:a |the )?(?:command|shell)\b|run (?:ls|pwd|echo|cd|cat|git|bun|node|python3?|opencode)\b|at the prompt|\bprompt\b/i.test(
    raw,
  );
}

export function isSimpleChatMessage(raw: string): boolean {
  const t = raw
    .toLowerCase()
    .replace(/[!.\s]+$/, "")
    .trim();
  if (!t || t.length > 64) return false;
  // Never fast-lane anything that asks the agent to DO, SEE, or
  // FETCH something, or that points at the scene — those have
  // their own paths and the fast lane can do none of them.
  if (
    /\b(put|place|build|make|create|draw|open|close|turn|set|start|stop|play|find|search|look|check|show|remove|take|capture|zoom|track|watch|read|tell me about|explain)\b/.test(
      t,
    )
  ) {
    return false;
  }
  return (
    /^(hi|hello|hey|yo|hiya|good (morning|afternoon|evening|night))\b/.test(t) ||
    /^(thanks|thank you|thx)\b/.test(t) ||
    /^(bye|goodbye|see you|good night)\b/.test(t) ||
    /^how are you\b/.test(t) ||
    /^how'?s it going\b/.test(t) ||
    /^what'?s up\b/.test(t) ||
    /^how fast\b/.test(t) ||
    /^are you (there|working|listening|awake|ready|alive|fast|quick)\b/.test(t) ||
    /^(can|do) you hear me\b/.test(t) ||
    /^you (good|ok|okay)\b/.test(t) ||
    /^who are you\b/.test(t) ||
    /^what are you\b/.test(t) ||
    /^what'?s your name\b/.test(t) ||
    /^(ok|okay|cool|nice|great|awesome|got it|sounds good)$/.test(t)
  );
}

/** True when the ask explicitly wants a real explanation — the
 *  balance guide's tier two. The wording markers only: explain,
 *  "how does … work", "in detail", "walk me through", "tell me
 *  about / how", "the history of", "teach me". A plain question
 *  with none of these is left for the placement pass's own
 *  triage to place. */
export function isDetailedQuestion(raw: string): boolean {
  const t = raw.toLowerCase();
  return (
    /\bexplain\b/.test(t) ||
    /\bin detail\b|\bdetailed\b|\bdeep dive\b|\bwalk me through\b|\bstep by step\b/.test(t) ||
    /\bhow (does|do|did|can|could)\b.{1,60}\bworks?\b/.test(t) ||
    /\btell me (about|everything about|how)\b/.test(t) ||
    /\bthe history of\b/.test(t) ||
    /\bteach me\b/.test(t)
  );
}

// ---- Ask timeout ----
// The action client sends its fetch with no timeout and no abort
// signal, so a stalled ask (a hung connection, a wedged inference
// call) leaves its mutation pending FOREVER: Send stays disabled,
// "Thinking…" never clears, and no error or retry ever appears —
// the chat looks dead. Every ask therefore races a clock; losing
// the race rejects with a plain-language error, the mutation
// settles, Send frees up, and the transcript offers a Retry. The
// clock is generous because a sensing ask can take two passes —
// look at the frame, then check the web and compose from the
// results — before the answer lands.
const ASK_TIMEOUT_MS = 100_000;

export function withAskTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(
        new Error(
          "That answer never came back — it took too long. Tap Retry to ask again.",
        ),
      );
    }, ASK_TIMEOUT_MS);
    work.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        window.clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

type Relevance = "high" | "medium" | "low";

/** What the Media library app's script hands the analyzeMedia
 *  bridge (see the slot api): the stills it grabbed from the
 *  file the user opened, their question when they asked one,
 *  this file's earlier analysis exchanges, and — for audio —
 *  the facts the client measured off the file itself. Mirrors
 *  the analyzeMedia action's request shape. */
export interface MediaAnalysisPayload {
  kind: "image" | "video" | "audio";
  fileName: string;
  frames: Array<{ dataBase64: string; mimeType: string }>;
  question?: string;
  history: Array<{ question: string; answer: string }>;
  audioFacts?: { durationSec?: number; format?: string };
}

// One web source behind an answer the agent looked up: title and
// URL copied from the real search results server-side.
export interface AskSource {
  title: string;
  url: string;
  source: string;
}

/** The provenance row under an answer that came from a web lookup:
 *  "From the web:" plus the real sources as tappable links. Renders
 *  nothing when the frame itself answered the question. */
export function AnswerSources({ sources }: { sources: AskSource[] }) {
  if (sources.length === 0) return null;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[var(--dim)]">
      <span className="uppercase tracking-wide">From the web:</span>
      {sources.map((s, i) => (
        <a
          key={`${s.url}-${i}`}
          href={s.url}
          target="_blank"
          rel="noreferrer"
          className="text-[var(--accent)] underline decoration-dotted underline-offset-2"
        >
          {s.title}
          {s.source ? ` · ${s.source}` : ""}
        </a>
      ))}
    </p>
  );
}

export interface Pin {
  trackId: number;
  label: string;
  text: string;
}

export interface LiveLabel {
  label: string;
  note: string;
  relevance: Relevance;
}

export type Facing = "environment" | "user";

// ---- Tracking: one mode, watching + drawing on request ----
// There is a single camera mode, called tracking in general
// (the old Tracking / AI Draw split was merged away 2026-12-06:
// both halves ran the same tracker and the same live loop, so
// the split was only a toggle). The agent watches through the
// live loop, answers questions about highlighted rectangles and
// the whole scene, and draws — via the `drawFrame` action it
// freely chooses what to mark, how many marks, their shapes and
// colors, anywhere on the whole screen, no rectangle required.
// Draw passes fire only at the user's request (chat, voice,
// Redraw now) or when a placement needs one — never from the
// live loop, whose automatic passes cluttered the canvas; the
// loop only watches and offers. Each mark
// links to zero, one, or several tracks, or to a body part (face /
// hand) the on-device body tracker is following; its coordinates
// live in a 0-1000 grid relative to its anchor's box (or the whole
// frame when unanchored), and values outside 0-1000 place the mark
// outside that box. Anchored marks ride their anchor live between
// agent passes, so overlays stick while things move.
type DrawShape =
  | "rect"
  | "ellipse"
  | "circle"
  | "cube"
  | "line"
  | "arrow"
  | "point"
  | "label";
export type DrawColorName = "green" | "amber" | "cyan" | "magenta" | "red" | "white";

export const DRAW_COLORS: Record<DrawColorName, string> = {
  green: "#3dff73",
  amber: "#ffb02e",
  cyan: "#38e1ff",
  magenta: "#ff5ee1",
  red: "#ff6b5e",
  white: "#eef5ee",
};

export interface DrawAnnotation {
  id: string;
  shape: DrawShape;
  color: DrawColorName;
  label: string;
  note: string;
  anchorTrackIds: number[];
  bodyPart: "face" | "hand" | null;
  bodyIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---- Avatar takeovers ----
// The agent can answer IN PERSON: a pass returns an avatar spec
// (the shape it wears, its coloration, the face it makes, any
// extra chat bubbles, and whether it plays hard-to-tap) and the
// stage transitions full-screen to that avatar delivering the
// reply — the narration as its speech bubble, the voice slot
// spoken as its voice. The orb is only its default placeholder
// self; form, color, and mood are chosen per reply to fit the
// circumstances and the emotion — and one of the forms is the
// intro robot itself, the interface robot from the boot-up
// intro, which the agent can also place on the canvas as an
// ordinary piece (see introBotHTML). The user taps the avatar to
// go back; a dodging avatar hops away from the first few taps
// (teasing as it goes) but the hops are capped, so it always
// settles and the way back always lands. See AvatarTakeover.
export type AvatarSpec = NonNullable<
  ApiResponse<typeof api, "placeOverlay">["avatar"]
>;

// ---- HTML overlay canvas: three code slots ----
// The agent authors the overlay as real code in three slots:
// an HTML slot (markup that becomes the innerHTML of the
// overlay root over the feed), a CSS slot (a stylesheet for
// that markup), and a JS slot (a script that runs against the
// real overlay DOM — it receives the root element and an api
// exposing the live tracks and body parts, so it can read and
// change what is on screen, stick pieces to moving things, and
// power real tools: notepads, timers, poke buttons, drawing
// pads, little animated scenes). Each pass, the agent returns
// one edit per slot: keep it as is, replace it whole, or patch
// it — swap one exact snippet for new text — so the overlay
// can be overwritten, updated, or adjusted in small pieces.
// The feed stays underneath; this is an AR layer on top of it.
export interface OverlaySlots {
  html: string;
  css: string;
  js: string;
}

export interface SlotEdit {
  mode: "keep" | "replace" | "patch";
  code: string;
  find: string;
}

export const EMPTY_SLOTS: OverlaySlots = { html: "", css: "", js: "" };

// ---- The look action: see without showing ----
// The first step of the scanning concept (the owner, 2026-12-12):
// the robot takes a picture on request, or analyzes its
// surroundings when it is curious, and handles the image like
// overlay HTML — it can live in a window and be saved into the
// dock. The feed itself is never displayed for a look: raw
// video decreases the magic, so the robot recreates what it saw
// and reacts on its own, however it decides, with the tools it
// already has. The deterministic foundation (performLook in
// App): hide the feed — waking the camera hidden first when it
// was off — snap one still, save it to captures storage, and
// run the placement pass over that still with the look context
// attached; the agent's whole toolbox is the reaction. The
// still rides inside a window BY REFERENCE: the agent writes
// <img data-look-photo> (no src, no id), the app stamps the
// saved still's captures id into the piece as the build lands,
// and TabOverlay hydrates the picture from captures storage
// every time the window mounts — so the window, photograph and
// all, docks, restores, and survives reopening exactly like any
// other window, without a multi-hundred-KB data URL ever
// entering the slots (or the agent's prompts).
export type LookReason = "asked" | "curious" | "agent";

export interface LookRequest {
  reason: LookReason;
  /** The words the look pass works from: the user's own ask, or
   *  the app's record of the curiosity / the agent's order. */
  instruction: string;
  /** Lens to look through; omitted = whichever lens stands. */
  facing?: "user" | "environment";
  /** What stirred a curious look (the watcher's label / how). */
  triggerLabel?: string | null;
  triggerReason?: "entered" | "held-up" | null;
  /** Transcript entry to settle with the reaction, when the ask
   *  landed in the transcript (camera off / agent-ordered). */
  entryId?: number;
  /** Speak the reaction when it lands. */
  wantSpeak?: boolean;
  /** The look continues an ask already holding the busy flag
   *  (the agent ordered it mid-ask): don't refuse it as a
   *  second ask, and don't re-arm speech/entry — they ride in
   *  the fields above. */
  continuation?: boolean;
  /** Chain-step context when the look completes a chain step. */
  chainStep?: {
    chainId: number;
    index: number;
    total: number;
    original: string;
    introOpened?: boolean;
  };
}

// ---- The general multi-step chain ----
// One request can carry several steps ("make a timer and a
// card and a video"): the first placement pass does step one
// and returns the rest of the plan; this is the chain the
// client then works through — one placement pass per step,
// in order. The type lives here (moved verbatim from App()
// in the 2026-12-14 cleanup's look slice) because useLook
// names it too: a look completing a chain step re-arms the
// step's watchdog, and a failed look ends the chain.
export type PlaceChain = {
  id: number;
  entryId?: number;
  // The user's original request, handed to every step pass
  // as context alongside the step's own standalone order.
  original: string;
  // Steps not yet run, in order.
  remaining: string[];
  total: number;
  // Each finished step's narration, in order — the final
  // transcript answer is all of them, so the record shows
  // the whole chain, not just its last step.
  reports: string[];
  wantSpeak: boolean;
  // The camera follow-up pass has already fired inside this
  // chain (its one-per-ask budget).
  followUpUsed: boolean;
  // True when the chain OPENED with a show response's intro
  // (the plan's first task was the greeting) or a look's
  // opening reaction played inside it: its steps run with
  // chainIntro set, and when the job completes, the
  // completing pass's closing is performed in place — the
  // avatar answering once more to close the loop.
  introOpened?: boolean;
};

/** Stamp a look still's captures id into the photo pieces the
 *  agent wrote for it (<img data-look-photo> with no value), so
 *  the slots carry the reference and the picture hydrates from
 *  storage wherever the window goes. Pieces already stamped
 *  with an id (earlier looks) are left exactly as they stand.
 *  With no saved still (the save failed), the unstamped pieces
 *  come out — a photo piece with nothing to show is not left
 *  standing as a broken image. */
export function stampLookPhoto(html: string, captureId: number | null): string {
  if (!html.includes("data-look-photo")) return html;
  if (captureId == null) {
    return html.replace(
      /<img\b[^>]*\bdata-look-photo(?:\s*=\s*(?:""|'')|\s*(?=[\s/>]))[^>]*>/gi,
      "",
    );
  }
  return html.replace(
    /(\bdata-look-photo)(?:\s*=\s*(?:""|'')|(?=[\s/>]))/gi,
    `$1="${captureId}"`,
  );
}

export interface Crop {
  base64: string;
  url: string;
}

export interface Notice {
  kind: "ok" | "err";
  text: string;
}

export type SourceKind = "none" | "camera" | "photo" | "video";

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// Deterministic pseudo-random per particle, so the field is
// the same on every render (no jitter when a parent
// re-renders) while still looking scattered.
export function particleRand(i: number, salt: number): number {
  const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return v - Math.floor(v);
}
