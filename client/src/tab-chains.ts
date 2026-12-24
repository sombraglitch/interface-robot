// Open windows as tabs, and the autonomous tab chains that
// delegate little tasks between them: the CanvasTab / TabChain
// types, the default chain script, its normalization, and the
// task-done / proof-photo report shapes the host hands around.
// Moved verbatim from App.tsx's top section (2026-12-14 split).
import { type ChainScript } from "./library";
import { type OverlaySlots } from "./app-shared";

// ---- The tab strip: open windows as tabs ----
// The canvas used to hold ONE window: opening another (a saved
// window from the dock, an app from the library) replaced it,
// and the only way to keep a window was to save it away first.
// Now every open window is a TAB. The canvas displays the
// active tab's window; the rest wait in the strip under the
// stage, each holding its own three slots exactly as they were
// left. Tabs accumulate — opening another never closes one —
// and a tab closes only when its × is tapped, when its window
// is put away into the dock or erased, or when the screen is
// cleared; closing the active tab hands the canvas to the most
// recently used remaining tab. The strip (tabs + which one is
// active) persists server-side (getCanvasTabs /
// saveCanvasTabs), so the open windows come back when the app
// reopens. One window is DISPLAYED at a time, but every open
// tab stays MOUNTED and RUNNING (see TabOverlay): a background
// tab's DOM, script closure, and timers are never torn down on
// a switch, so a countdown started in one tab keeps counting
// while the user works in another — and beeps on time even
// from the background. A tab's code stops only when the tab
// closes. On top of this strip sits the autonomous chain
// layer (see TabChain below): a tab that finishes a delegated
// task minimizes itself into this strip and hands its result
// to the next tab.
export interface CanvasTab {
  id: string;
  name: string;
  slots: OverlaySlots;
  /** The orb dock row this tab's window was restored from —
   *  while the tab is active, its edits update that row, the
   *  same dock link the single window used to hold. */
  dockWindowId: number | null;
  /** The library app this tab is, when it was opened from the
   *  general-purpose library. */
  libraryId: string | null;
}

// ---- Autonomous tab chains: delegated little tasks ----
// The agent (or the user, by hand) delegates a little task to
// a tab and names where the result goes next. The tab does
// its task on its own — background tabs keep running — and
// when it completes, it reports through api.taskDone, the
// host MINIMIZES it (the window shrinks down into its tab in
// the strip) and hands the result to the next tab, which
// comes forward and does its part. Nobody carries the message
// in between: that handoff is the whole mechanism, and every
// later chain is this same move with different tabs.
//
// THE JSON CONTROLS LAYER: a chain is a predetermined job the
// agent scripts AHEAD of time — the steps and the metadata
// (the purpose, what to write, the proof photo and which
// camera takes it) in JSON (ChainScript, library.ts), written
// before anything runs. This host is the deterministic
// foundation: it executes exactly what was scripted. The user
// just tells the agent "set a timer, I'm about to do this or
// that" and the note and the image happen automatically — the
// chain stays the same every time, only the metadata changes.
// The agent directs, the foundation delivers.
//
// The first chain, the baseline: Timer -> proof -> Notes ->
// notify. The agent delegates with a libraryAction
// { appId: 'timer', op: 'start', seconds, chain: <script> };
// the server validates the script before it reaches here, and
// normalizeChainScript below checks it again before it is
// registered — a script the foundation cannot execute is
// never a promise. The user can arm the same chain by hand
// (the Timer card's "When done → Notes + proof" toggle, or by
// voice: "set a timer for 10 seconds and write it in notes
// when it finishes") — those paths write the DEFAULT script
// (current camera, no purpose) and run through the identical
// execution. Scripting a proof lens directs it ahead of time:
// a live camera on the other lens flips as the timer starts,
// a camera that is off wakes on the scripted lens for the
// snap. The countdown finishes and, in the same moment, ONE
// photo is snapped as evidence (a picked photo/video feed is
// never hijacked for it; if no photo can be taken the note
// says so honestly). The Timer tab minimizes itself, Notes
// comes forward and writes the scripted line down with the
// proof photo pinned above the pad, and note + image are
// delivered together like a notification — "here's the
// proof" — while the photo saves into captures storage
// behind the pin. (Both cameras, and picking the shot that
// matches the request, are the later step this sets up.)
// One chain per source app (re-delegating replaces it);
// closing the source tab or saying "cancel the chain"
// withdraws it. Chains live in memory only — a countdown
// itself does not survive the app closing, so neither does
// its delegation.
export interface TabChain {
  id: string;
  sourceAppId: string;
  targetAppId: string;
  /** The script this chain executes, exactly as written
   *  before anything ran. */
  script: ChainScript;
}

/** The default script: what the foundation runs when nobody
 *  wrote metadata — the manual toggle, the local voice
 *  command, the legacy chainTo shorthand. Same steps every
 *  time; the metadata is what a script adds. */
export function defaultChainScript(opts: {
  /** Omitted when arming by hand: the length is whatever the
   *  Timer card is showing, and the finish report carries it. */
  seconds?: number;
  purpose?: string | null;
  noteText?: string | null;
}): ChainScript {
  return {
    version: 1,
    ...(opts.purpose ? { purpose: opts.purpose } : {}),
    steps: [
      {
        app: "timer",
        op: "start",
        ...(opts.seconds ? { seconds: opts.seconds } : {}),
      },
      { app: "camera", op: "proof", camera: "current" },
      {
        app: "notes",
        op: "append",
        ...(opts.noteText ? { text: opts.noteText } : {}),
      },
      { app: "notify", op: "show" },
    ],
  };
}

/** Check a script against the steps the foundation knows and
 *  rebuild it in canonical order — the client-side twin of the
 *  server's cleanChainScript, so a script is verified at
 *  registration no matter which path carried it in. Null when
 *  the foundation cannot execute it as written. */
export function normalizeChainScript(
  raw: ChainScript | undefined,
  fallbackSeconds: number | undefined,
): ChainScript | null {
  if (!raw || !Array.isArray(raw.steps)) return null;
  const timer = raw.steps.find((s) => s.app === "timer");
  const notes = raw.steps.find((s) => s.app === "notes");
  const proof = raw.steps.find((s) => s.app === "camera");
  const notify = raw.steps.find((s) => s.app === "notify");
  const known = raw.steps.every(
    (s) =>
      (s.app === "timer" && s.op === "start") ||
      (s.app === "camera" && s.op === "proof") ||
      (s.app === "notes" && s.op === "append") ||
      (s.app === "notify" && s.op === "show"),
  );
  const secondsRaw = timer?.seconds ?? fallbackSeconds;
  const roundedSeconds =
    typeof secondsRaw === "number" && isFinite(secondsRaw) && secondsRaw > 0
      ? Math.round(secondsRaw)
      : null;
  // 0.4 rounds to 0 — same guard as the server twin (capSeconds):
  // a zero-length script must not register and start stale.
  const seconds =
    roundedSeconds !== null && roundedSeconds >= 1
      ? Math.min(roundedSeconds, 359_999)
      : null;
  if (!known || !timer || !notes || seconds == null) return null;
  const purpose = raw.purpose?.trim().slice(0, 200);
  const noteText = notes.text?.trim().slice(0, 500);
  const notifyText = notify?.text?.trim().slice(0, 300);
  return {
    version: 1,
    ...(purpose ? { purpose } : {}),
    steps: [
      { app: "timer", op: "start", seconds },
      ...(proof
        ? [
            {
              app: "camera" as const,
              op: "proof",
              camera: proof.camera ?? ("current" as const),
            },
          ]
        : []),
      {
        app: "notes",
        op: "append",
        ...(noteText ? { text: noteText } : {}),
      },
      ...(notify
        ? [
            {
              app: "notify" as const,
              op: "show",
              ...(notifyText ? { text: notifyText } : {}),
            },
          ]
        : []),
    ],
  };
}

/** The scripted proof camera, or null when the script calls
 *  for no photo (no camera step, or camera: 'off') — the
 *  foundation then takes none and says nothing about proof. */
export function scriptProofCamera(
  script: ChainScript,
): "selfie" | "rear" | "current" | null {
  const proof = script.steps.find((s) => s.app === "camera");
  if (!proof || proof.camera === "off") return null;
  return proof.camera ?? "current";
}

/** What a tab reports when its little task completes
 *  (api.taskDone): which app finished, what kind of task, and
 *  the result facts the handoff line is composed from. */
export interface TaskDoneReport {
  appId: string;
  kind: string;
  seconds?: number;
}

/** The chain's evidence: one camera photo snapped the moment
 *  the chained timer finished, pinned to the note it proves. */
export interface ChainProofPhoto {
  id: string;
  dataUrl: string;
  base64: string;
  /** Which camera took it, in the user's words. */
  facingLabel: string;
  /** When it was actually snapped, in the user's clock words. */
  capturedClock: string;
  /** True only when the live camera gave the frame in the
   *  finish moment itself; a woken/warming camera's shot is
   *  honestly captioned as right after, at its real time. */
  atFinish: boolean;
}

/** The note-and-proof delivery: a notification card carrying
 *  what was written down and the proof photo beside it, shown
 *  the moment the handoff lands. It minimizes on its own
 *  (or by tap) into the pin on the note — the photo itself
 *  lives in captures storage once `stored` lands. */
export interface ProofNotice {
  id: string;
  noteLine: string;
  /** The scripted purpose, when the chain carried one. */
  purpose: string | null;
  /** Whether the script called for a proof photo at all —
   *  a script with no proof step delivers a plain note
   *  notification, with nothing said about a photo. */
  proofScripted: boolean;
  proofUrl: string | null;
  proofCaption: string | null;
  stored: "saving" | "stored" | "local" | "none";
  /** Why there is no proof photo, when one was scripted
   *  and there isn't one. */
  noProofReason: string | null;
  notesLanded: boolean;
}
