// The intro robot stays: IntroIdleBot, the perch robot that
// remains as the idle avatar after boot-up — its spec,
// reactions, in-place performances, the look-host spec, and
// its figure. Moved verbatim from App.tsx's top section
// (2026-12-14 split).
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type AvatarSpec,
  DRAW_COLORS,
} from "./app-shared";
import {
  AvatarFigure,
  avatarMotionClass,
  type AvatarStateDef,
  INTRO_ENTER_FADE_AT,
  INTRO_ENTER_MS,
  INTRO_LINGER_MS,
  resolveAvatarIdle,
  useAvatarDrag,
  useAvatarMachine,
  useTapBurst,
} from "./avatar";

// ---- The intro robot stays: the idle avatar ----
// When the boot-up intro finishes (or is skipped), the robot
// does not leave: it settles onto a perch at the stage's
// bottom-left corner and
// stays there for the rest of the session as the idle avatar,
// running a small built-in state machine through the same
// shared runtime the takeovers and placed pieces use
// (useAvatarMachine). It sits in `idle` — the at-rest face, a
// gentle bob, captioned "tap to talk" — and tapping it is
// how the user talks to it: the tap starts (or stops) voice
// input, the microphone living on the avatar instead of in
// the input bar (tap-avatar-to-talk). While it listens it
// wears the listening look — curious face, a pulse, rings
// spreading from it, a mic badge, a "Listening…" bubble —
// and the words land in the input bar at the bottom as they
// are heard, exactly where typed words go. A hand pinch in
// front of the camera still gets its attention the old way:
// the machine's pinch trigger moves it to `wave`, where it
// tips side to side wearing the happy face and says its
// bubble line, then a 3-second timer settles it back to
// idle; a tap whose mic cannot start (unsupported browser)
// waves the same way, so the tap is always answered.
// Tapping it NEVER dismisses it — it lives on the stage
// now, there is no view to go back to. Session-only, like
// the intro itself: a fresh app open boots the intro again,
// and the robot settles onto its perch again.
//
// PLAYFUL AND PHYSICAL: the robot can also be grabbed. A
// drag (useAvatarDrag) moves the whole perch wrapper — the
// robot follows the finger and stays where it is dropped,
// and dropping it fires the machine's `drag` trigger into
// the drag state for a beat. Shaking it mid-drag fires
// `shake` into `dizzy`: spiral eyes, a woozy wobble, a dizzy
// bubble line, and a 4-second timer back to idle. Tapping it
// in a fast burst fires `tapFrenzy` into `angry`: slanted
// brows, a tremble, an annoyed line — and the robot hops
// away to a new spot on the stage (the figure calls the
// wrapper's hop when the angry state lands), then calms
// back to idle on its timer. All three are ordinary states
// and triggers in the machine below, the same rules the
// agent's own machines run by.
//
// THINKING: the machine also carries a `thinking` state —
// the thinking face, the slow look-around motion, a "…"
// bubble. No transition leads to it: the app wears it
// directly while it works on the user's ask (the runtime's
// thinking display, see useAvatarMachine), so the robot is
// visibly the one doing the thinking and the green Thinking
// chip stays away; when the reply lands the robot resumes
// the state it was in, and if the reply takes the stage the
// merge carries it there as usual.
const INTRO_IDLE_SPEC: AvatarSpec = {
  form: "intro",
  color: "green",
  mood: "idle",
  bubbles: [],
  dodge: false,
  // The default hover field, set out of the box: the hover
  // cone — motes over the tapering rings — and a gentle
  // hover (see DEFAULT_AVATAR_IDLE). The agent restyles it per
  // appearance through its own specs; the perch keeps the
  // default.
  idle: null,
  machine: {
    start: "idle",
    states: [
      { name: "idle", face: "idle", motion: "bob", line: null, idle: null },
      {
        name: "wave",
        face: "happy",
        motion: "wave",
        line: "Hi! I'm right here — tap me and talk.",
        idle: null,
      },
      {
        name: "drag",
        face: "curious",
        motion: "still",
        line: "Okay, okay — new spot! I live here now.",
        idle: null,
      },
      {
        name: "dizzy",
        face: "dizzy",
        motion: "wobble",
        line: "Whoa… the room is spinning…",
        idle: null,
      },
      {
        name: "angry",
        face: "angry",
        motion: "tremble",
        line: "Hey! Quit poking me — I'm moving!",
        idle: null,
      },
      {
        // The thinking state: no transition leads here — the
        // app wears it directly while it works on an ask (see
        // useAvatarMachine), and the robot goes back to
        // whatever it was doing when the reply lands.
        name: "thinking",
        face: "thinking",
        motion: "look",
        line: "…",
        idle: null,
      },
    ],
    transitions: [
      { from: "idle", to: "wave", on: "tap", seconds: null, mood: null },
      { from: "idle", to: "wave", on: "pinch", seconds: null, mood: null },
      { from: "wave", to: "idle", on: "timer", seconds: 3, mood: null },
      // Being carried around: a drop lands in the drag state
      // from wherever the robot was, then it settles.
      { from: "idle", to: "drag", on: "drag", seconds: null, mood: null },
      { from: "wave", to: "drag", on: "drag", seconds: null, mood: null },
      { from: "drag", to: "idle", on: "timer", seconds: 2, mood: null },
      // Being shaken: dizzy from any calm state, then recovery.
      { from: "idle", to: "dizzy", on: "shake", seconds: null, mood: null },
      { from: "wave", to: "dizzy", on: "shake", seconds: null, mood: null },
      { from: "drag", to: "dizzy", on: "shake", seconds: null, mood: null },
      { from: "dizzy", to: "idle", on: "timer", seconds: 4, mood: null },
      // Being poked too many times: angry from anywhere calm
      // or dizzy, a hop away, then it calms down.
      { from: "idle", to: "angry", on: "tapFrenzy", seconds: null, mood: null },
      { from: "wave", to: "angry", on: "tapFrenzy", seconds: null, mood: null },
      { from: "drag", to: "angry", on: "tapFrenzy", seconds: null, mood: null },
      { from: "dizzy", to: "angry", on: "tapFrenzy", seconds: null, mood: null },
      { from: "angry", to: "idle", on: "timer", seconds: 4, mood: null },
    ],
  },
};

/** An in-place intro performance (see IntroIdleBot): a show
 *  response's intro that the perch robot performs from its
 *  own spot instead of taking the stage — its avatar spec
 *  (the movement plan rides its machine), the intro line, and
 *  whether it drifts to a linger spot while it performs. */
/** A camera-noticing reaction the perch robot is wearing
 *  (the reaction foundation, see notice.ts): the thing's
 *  screen-space center to turn toward, the bubble line, the
 *  face, and whether the agent's naming pass is still in
 *  flight ("noticed" — the instant local line) or has landed
 *  ("named" — the agent's line, naming the thing). */
export type AvatarReaction = {
  id: number;
  line: string;
  face: AvatarStateDef["face"];
  /** The agent's name for the thing, once named. */
  name: string | null;
  /** The thing's center as stage fractions, mirror-corrected
   *  for the selfie preview, so the robot turns the right
   *  way on screen. */
  center: { x: number; y: number };
  phase: "noticed" | "named";
  /** The naming pass is still out; the bubble holds longer. */
  naming: boolean;
};

type IntroPerformance = {
  spec: AvatarSpec;
  line: string;
  drift: boolean;
  /** True when this performance is a show response's CLOSING
   *  (the avatar answering after the build landed) rather than
   *  its intro: same in-place machinery, different tap label —
   *  there is no result left to skip to. */
  closing?: boolean;
  /** True when this performance is a LOOK's opening host beat
   *  (the robot reacting in place while it looks, see
   *  lookHostSpec): same in-place machinery, but a tap only
   *  dismisses the reaction — the look itself carries on. */
  host?: boolean;
  onDone: () => void;
};

/** The look's opening host beat, played by the foundation:
 *  while the robot looks (feed hidden, still snapping, pass
 *  running), the perch robot reacts IN PLACE — curious face,
 *  the slow look-around motion, its line in the bubble — so
 *  the avatar is visibly the one doing the looking, not an
 *  idle bystander the window later appears next to. The
 *  machine carries its own `thinking` state wearing the same
 *  look, because the runtime displays that state while the
 *  pass is in flight (see useAvatarMachine): the host beat
 *  and the thinking beat are one and the same reaction. It
 *  holds nothing back and ends when the look lands (the
 *  closing seals it), when tapped away, or at the
 *  performance hard cap. Bubble only, never spoken: the
 *  spoken word is the closing's, when there is something
 *  seen to present. The movement is deliberately small and
 *  configurable (the closing plan is the agent's to shape);
 *  the reaction itself is not decoration — it is the
 *  avatar's expression channel, the necessary way it shows
 *  what looking did to it, so the beat always happens. */
export function lookHostSpec(line: string): AvatarSpec {
  const state = {
    face: "curious" as const,
    motion: "look" as const,
    line,
    idle: null,
  };
  return {
    form: "intro",
    color: "green",
    mood: "curious",
    bubbles: [],
    dodge: false,
    idle: null,
    machine: {
      start: "peek",
      states: [
        { name: "peek", ...state },
        { name: "thinking", ...state },
      ],
      transitions: [],
    },
  };
}

// ---- The perch robot merges into a takeover ----
// When the agent takes the stage in person (AvatarTakeover),
// there is only ever ONE robot on screen: the perch robot
// glides from its corner to the takeover's home spot (center,
// 50% / 42%), grows to the takeover figure's size, and fades
// out as the takeover avatar springs in at that same spot —
// the same robot, taking the stage. While the takeover is up
// the perch robot stays merged away (invisible, untappable,
// pinch-deaf, out of the accessibility tree); when the
// takeover is dismissed it glides back to its perch and fades
// in, in its idle state — the merge resets its little machine
// (the figure below remounts on each merge), so a wave caught
// mid-takeover never follows it home. The glide rides the
// takeover's own easing and duration, and the wrapper lifts
// above the takeover (z-31 over its z-30) only while merging,
// so the trip reads over the dimmed stage instead of ghosting
// through the backdrop the way the parked perch used to.
//
// THE INTRO'S SLOWER MERGE: when the takeover is a show
// response's intro that takes the stage (mode "stage"), the
// merge stretches to the intro entrance beat (INTRO_ENTER_MS
// instead of 480ms) and the fade-out is timed to the takeover
// figure's crossfade-in — no snap, no flash jump: the robot
// grows and glides over a long, lingering beat, easing from
// wherever it already is, and the stage figure takes over at
// matched size and spot as it arrives. The glide back home
// when the intro ends rides the same slow beat (see
// slowReturn below).
//
// THE USER'S SPOT: the robot can be dragged off its perch.
// `spot` is where the user last dropped it (or where an angry
// hop landed it), as a stage-percent center point; null means
// the home perch. The merge overrides the spot while a
// takeover is up — the glide goes to center as always — and
// when the takeover ends the robot glides back to the user's
// spot, not the perch: being carried somewhere is sticky.
// While a drag is under way the wrapper's transition is off,
// so the robot tracks the finger exactly instead of gliding
// after it; the angry hop, which changes the spot in one step,
// rides the glide transition like the merge does.
//
// IN-PLACE PERFORMANCES: not every show response's intro
// takes the stage. An intro whose mode is "stay" or "drift"
// is performed by THIS robot, right where it sits — no merge,
// no dim, no trip to the middle. The App hands the performance
// in through the `perform` prop: the figure remounts on the
// performance's own spec and movement plan (see
// IntroIdleBotFigure), says the intro line in its bubble, and
// ends itself the way a stage intro does, which starts the
// reply's job as its own pass. A "drift" performance also moves the
// wrapper: a short way from wherever the robot currently sits
// toward the middle of the stage, growing only a touch, on
// the slow linger beat (INTRO_LINGER_MS) — and when the
// performance ends the spot clears, so the robot lingers its
// way back home too. A "stay" performance never moves the
// wrapper at all.
export function IntroIdleBot({
  pinching,
  merged,
  hideInstantly = false,
  slowMerge = false,
  perform = null,
  thinking,
  listening = false,
  onTapToTalk,
  reaction = null,
  onDismissReaction,
}: {
  pinching: boolean;
  /** True while an avatar takeover is up: the perch robot has
   *  merged into it and stays off screen until it ends. */
  merged: boolean;
  /** True while the separated avatar surface (the widget on the
   *  robot page) owns the robot: hide in place instantly — no
   *  merge glide to center, no scale-up flash — and reappear in
   *  place when it closes. Takeovers keep the glide; this is
   *  only for surface ownership. */
  hideInstantly?: boolean;
  /** True when the takeover being merged into is a show
   *  response's INTRO: the merge glide stretches to the intro
   *  entrance beat (INTRO_ENTER_MS) and the fade-out lands
   *  with the takeover figure's crossfade-in, so the robot
   *  grows and glides over a short, followable beat instead
   *  of the regular merge's quicker trip. */
  slowMerge?: boolean;
  /** An in-place intro performance for the perch robot to
   *  run (a show response whose mode is "stay" or "drift"),
   *  or null. `drift` asks the wrapper to inch to a linger
   *  spot while it performs; `onDone` ends the performance —
   *  the App clears it and lands the reply's held work. */
  perform?: IntroPerformance | null;
  /** True while the app works on the user's ask: the robot
   *  wears its thinking state (see useAvatarMachine). */
  thinking: boolean;
  /** True while voice input is accepting audio: the robot
   *  wears its listening look (see IntroIdleBotFigure). */
  listening?: boolean;
  /** A plain tap on the robot toggles voice input — the
   *  microphone lives on the avatar. Returns true when the
   *  mic is now on (started), false when it stopped or
   *  could not start. */
  onTapToTalk: () => boolean;
  /** A camera-noticing reaction to wear (see AvatarReaction):
   *  the robot turns toward the thing and says its line.
   *  A performance or thinking outranks it. */
  reaction?: AvatarReaction | null;
  /** A tap on the robot while it is reacting dismisses the
   *  reaction (the tap belongs to the reaction, not the
   *  wave, while one is up). */
  onDismissReaction?: () => void;
}) {
  // A fresh figure (a fresh machine, at its idle start) for
  // every merge: bumping the generation as a takeover starts
  // is what guarantees the robot that glides home is idling.
  const [gen, setGen] = useState(0);
  const wasMergedRef = useRef(false);
  useEffect(() => {
    if (merged && !wasMergedRef.current) {
      wasMergedRef.current = true;
      setGen((g) => g + 1);
    } else if (!merged) {
      wasMergedRef.current = false;
    }
  }, [merged]);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const spotRef = useRef(spot);
  spotRef.current = spot;
  const [dragging, setDragging] = useState(false);

  /** The stage box the wrapper is positioned against (its
   *  offset parent), for pixel ↔ percent conversions. */
  const stageRect = useCallback((): DOMRect | null => {
    const parent = wrapRef.current?.offsetParent;
    return parent ? parent.getBoundingClientRect() : null;
  }, []);

  /** The robot's current visual center, as a stage-percent
   *  point — where a first drag picks it up from. */
  const currentCenterPct = useCallback((): { x: number; y: number } | null => {
    const el = wrapRef.current;
    const rect = stageRect();
    if (!el || !rect || rect.width === 0 || rect.height === 0) return null;
    const b = el.getBoundingClientRect();
    return {
      x: ((b.left + b.width / 2 - rect.left) / rect.width) * 100,
      y: ((b.top + b.height / 2 - rect.top) / rect.height) * 100,
    };
  }, [stageRect]);

  const clampSpot = (p: { x: number; y: number }) => ({
    // Kept well inside the stage: the robot (and the bubble
    // that floats above it) never ends up out of reach.
    x: Math.min(88, Math.max(12, p.x)),
    y: Math.min(90, Math.max(16, p.y)),
  });

  const handleDragStart = useCallback(() => {
    setDragging(true);
    // Adopt the spot the robot is visually sitting at, so the
    // switch from perch positioning to spot positioning does
    // not move it by a pixel.
    if (!spotRef.current) {
      const c = currentCenterPct();
      if (c) setSpot(clampSpot(c));
    }
  }, [currentCenterPct]);

  const handleDragMove = useCallback(
    (dxPx: number, dyPx: number) => {
      const rect = stageRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      setSpot((prev) => {
        const base = prev ?? currentCenterPct();
        if (!base) return prev;
        return clampSpot({
          x: base.x + (dxPx / rect.width) * 100,
          y: base.y + (dyPx / rect.height) * 100,
        });
      });
    },
    [stageRect, currentCenterPct],
  );

  const handleDragEnd = useCallback(() => setDragging(false), []);

  /** The angry hop: a new spot clearly away from the current
   *  one — the robot moving itself out of poking range. */
  const handleHop = useCallback(() => {
    const from = spotRef.current ?? { x: 14, y: 88 };
    let next = from;
    for (let i = 0; i < 8; i++) {
      next = { x: 16 + Math.random() * 68, y: 20 + Math.random() * 62 };
      if (Math.hypot(next.x - from.x, next.y - from.y) > 30) break;
    }
    setSpot(clampSpot(next));
  }, []);

  // ---- In-place performances: the drift spot and the linger ----
  // When a performance starts, the figure remounts fresh on
  // the performance's own machine (the gen bump, like a
  // merge's); a DRIFT performance also picks its linger spot —
  // about a third of the way from wherever the robot currently
  // sits toward the middle of the stage — and when the
  // performance ends the spot clears and the figure remounts
  // back on the idle machine, so the robot glides home and is
  // itself again.
  const [driftSpot, setDriftSpot] = useState<{ x: number; y: number } | null>(
    null,
  );
  // A performance's identity, for the wrapper: its line. The
  // parent rebuilds the perform object on every render, so
  // presence alone cannot say "a NEW performance started" —
  // the line can: a fresh intro or closing (a new line) starts
  // the figure over on its own machine, and the performance
  // clearing (no line) settles it back to idling.
  const performLineRef = useRef<string | null>(null);
  useEffect(() => {
    if (perform && performLineRef.current !== perform.line) {
      performLineRef.current = perform.line;
      setGen((g) => g + 1);
      if (perform.drift) {
        const from = spotRef.current ?? currentCenterPct() ?? { x: 10, y: 88 };
        setDriftSpot(
          clampSpot({
            x: from.x + (50 - from.x) * 0.35,
            y: from.y + (45 - from.y) * 0.35,
          }),
        );
      } else {
        setDriftSpot(null);
      }
    } else if (!perform && performLineRef.current !== null) {
      performLineRef.current = null;
      setGen((g) => g + 1);
      setDriftSpot(null);
    }
  }, [perform, currentCenterPct]);
  // The linger: while a performance runs — and for the glide
  // home after it ends — the wrapper's transitions stretch to
  // the linger beat, so the inch out and the trip back both
  // take their time instead of snapping.
  const [linger, setLinger] = useState(false);
  useEffect(() => {
    if (perform) {
      setLinger(true);
      return;
    }
    if (!linger) return;
    const t = window.setTimeout(() => setLinger(false), INTRO_LINGER_MS);
    return () => window.clearTimeout(t);
  }, [perform, linger]);
  // The slow way home from a stage intro: the merge back to
  // the perch after an intro takeover rides the same slow
  // entrance beat as the trip out, instead of the regular
  // merge's quicker return.
  const [slowReturn, setSlowReturn] = useState(false);
  useEffect(() => {
    if (slowMerge) setSlowReturn(true);
  }, [slowMerge]);
  useEffect(() => {
    if (merged || !slowReturn) return;
    const t = window.setTimeout(() => setSlowReturn(false), INTRO_ENTER_MS);
    return () => window.clearTimeout(t);
  }, [merged, slowReturn]);

  const glide = "cubic-bezier(0.22, 1.2, 0.36, 1)";
  // Where the wrapper sits when it is not merged: a drift
  // performance's linger spot outranks the user's spot, which
  // outranks the home perch.
  const at = driftSpot ?? spot;
  // How long an un-merged move takes: a performance's moves
  // (and the glide home after one) ride the linger beat; the
  // way back from a stage intro rides the entrance beat;
  // everything else keeps the regular glide.
  const travelMs =
    perform || linger
      ? INTRO_LINGER_MS
      : slowReturn
        ? INTRO_ENTER_MS
        : 480;
  // Hide-instantly (surface ownership) hides exactly like merged
  // for visibility/interaction, but the wrapper never takes the
  // glide path to center — it stays parked at its spot, unseen.
  const hidden = merged || hideInstantly;
  return (
    <div
      ref={wrapRef}
      aria-hidden={hidden}
      className="absolute w-[92px]"
      style={{
        // The perch, in top/left terms so the merge can glide
        // it: bottom edge 3.5rem (the old bottom-14) above the
        // stage's bottom, 0.75rem (left-3) from its left edge.
        // A user spot replaces the perch wholesale: left/top
        // name the robot's CENTER there, carried by the
        // translate(-50%, -50%) below.
        left: merged && !hideInstantly ? "50%" : at ? `${at.x}%` : "0.75rem",
        top:
          merged && !hideInstantly
            ? "42%"
            : at
              ? `${at.y}%`
              : "calc(100% - 3.5rem)",
        transform:
          merged && !hideInstantly
            ? "translate(-50%, -50%) scale(2.17)"
            : at
              ? `translate(-50%, -50%) scale(${driftSpot ? 1.3 : 1})`
              : "translateY(-100%)",
        opacity: hidden ? 0 : 1,
        visibility: hideInstantly ? "hidden" : undefined,
        zIndex: merged ? 31 : dragging ? 26 : 24,
        pointerEvents: hidden ? "none" : undefined,
        transition: hideInstantly
          ? "none"
          : dragging
            ? "none"
            : merged
            ? slowMerge
              ? `left ${INTRO_ENTER_MS}ms ${glide}, top ${INTRO_ENTER_MS}ms ${glide}, transform ${INTRO_ENTER_MS}ms ${glide}, opacity 240ms ease-in ${INTRO_ENTER_FADE_AT}ms`
              : `left 480ms ${glide}, top 480ms ${glide}, transform 480ms ${glide}, opacity 220ms ease-in 260ms`
            : `left ${travelMs}ms ${glide}, top ${travelMs}ms ${glide}, transform ${travelMs}ms ${glide}, opacity 220ms ease-out 60ms`,
      }}
    >
      <div className="avatar-in">
        <IntroIdleBotFigure
          key={gen}
          pinching={pinching && !hidden}
          thinking={thinking}
          listening={listening && !hidden}
          onTapToTalk={onTapToTalk}
          perform={perform}
          reaction={hidden ? null : reaction}
          look={
            reaction
              ? {
                  // Turn toward the thing from wherever the
                  // robot sits: its user spot / drift spot, or
                  // the home perch (bottom-left) by default.
                  x: Math.max(
                    -1,
                    Math.min(
                      1,
                      (reaction.center.x * 100 - (at?.x ?? 14)) / 45,
                    ),
                  ),
                  y: Math.max(
                    -1,
                    Math.min(
                      1,
                      (reaction.center.y * 100 - (at?.y ?? 86)) / 45,
                    ),
                  ),
                }
              : null
          }
          onDismissReaction={onDismissReaction}
          bubbleAlign={at && at.x > 55 ? "right" : "left"}
          onDragStart={handleDragStart}
          onDragMove={handleDragMove}
          onDragEnd={handleDragEnd}
          onHop={handleHop}
        />
      </div>
    </div>
  );
}

function IntroIdleBotFigure({
  pinching,
  thinking,
  listening = false,
  onTapToTalk,
  perform = null,
  reaction = null,
  look = null,
  onDismissReaction,
  bubbleAlign,
  onDragStart,
  onDragMove,
  onDragEnd,
  onHop,
}: {
  pinching: boolean;
  /** True while the app works on the user's ask: the robot
   *  wears its machine's thinking state. */
  thinking: boolean;
  /** True while voice input is accepting audio (tap the
   *  robot to talk): the listening look rides over the
   *  machine the way thinking and reacting do — curious
   *  face, a pulse, spreading rings, a mic badge, and the
   *  "Listening…" bubble — so it is plain at a glance that
   *  the avatar is the microphone and it is on. It clears
   *  the moment listening stops. A performance or thinking
   *  outranks it. */
  listening?: boolean;
  /** Toggle voice input; true when the mic is now on. */
  onTapToTalk: () => boolean;
  /** An in-place intro performance to run instead of idling
   *  (see IntroIdleBot): while set, the figure wears the
   *  performance's spec and runs ITS movement plan, says the
   *  intro line in its bubble, and ends the performance
   *  itself — the plan reaching its final state, a tap (the
   *  skip), or the hard cap — through `perform.onDone`. */
  perform?: IntroPerformance | null;
  /** A camera-noticing reaction to wear over the idle
   *  machine (see AvatarReaction), or null. */
  reaction?: AvatarReaction | null;
  /** Which way the noticed thing sits from the robot, each
   *  axis -1..1 — the lean that turns it toward the thing. */
  look?: { x: number; y: number } | null;
  /** A tap while reacting dismisses the reaction. */
  onDismissReaction?: () => void;
  /** Which edge the state's bubble line anchors to: the left
   *  at the home perch, the right once the robot sits on the
   *  stage's right half, so the bubble never spills off the
   *  stage's edge (the stage clips at its bounds). */
  bubbleAlign: "left" | "right";
  /** The wrapper's drag bookkeeping (see IntroIdleBot): the
   *  figure owns the gesture and the machine; the wrapper
   *  owns the position the gesture moves. */
  onDragStart: () => void;
  onDragMove: (dxPx: number, dyPx: number) => void;
  onDragEnd: () => void;
  /** Called as the angry state lands: the robot hops away. */
  onHop: () => void;
}) {
  // While a performance runs, the figure wears the
  // performance's spec and runs its machine; the rest of the
  // time it wears the idle spec and idles, exactly as before.
  const baseSpec = perform ? perform.spec : INTRO_IDLE_SPEC;
  const { machine, stateName, disp, dispName, fireTrigger } =
    useAvatarMachine(baseSpec, pinching, thinking);
  const color = DRAW_COLORS[baseSpec.color];
  // The noticing reaction rides over the idle machine the
  // way thinking does — a display override, not a state: the
  // machine underneath never moves, and when the reaction
  // ends the robot is exactly where it was. A performance or
  // thinking outranks it (the App also holds reactions back
  // while either is up, so this is belt and braces).
  const listeningNow = listening && !perform && !thinking;
  const reacting =
    reaction != null && !perform && !thinking && !listeningNow;
  const figureSpec: AvatarSpec = listeningNow
    ? { ...baseSpec, mood: "curious" }
    : reacting
      ? { ...baseSpec, mood: reaction.face }
      : disp
        ? { ...baseSpec, mood: disp.face }
        : baseSpec;
  const idle = resolveAvatarIdle(baseSpec, disp);
  const motionClass = listeningNow
    ? "ov-pulse"
    : reacting
      ? reaction.phase === "named"
        ? "ov-bounce"
        : "ov-look"
      : avatarMotionClass(disp, idle);
  const line = listeningNow
    ? "Listening… say something. Tap me to stop."
    : reacting
      ? reaction.line
      : (disp?.line ?? (perform ? perform.line : null));
  const shownName = listeningNow
    ? "listening"
    : reacting
      ? reaction.name
        ? `noticing · ${reaction.name}`
        : "noticing"
      : dispName === "idle" && !perform
        ? "tap to talk"
        : dispName;
  const noteTap = useTapBurst();
  const onHopRef = useRef(onHop);
  onHopRef.current = onHop;
  const performRef = useRef(perform);
  performRef.current = perform;
  // The angry state moves the robot: the moment it lands,
  // the wrapper hops it to a new spot. (Only on entry — the
  // effect keys on the state name, not on every render.) A
  // performance never hops: its states are the agent's plan,
  // not the idle machine's temper.
  useEffect(() => {
    if (stateName === "angry" && !performRef.current) onHopRef.current();
  }, [stateName]);
  // ---- A performance ends itself ----
  // The same contract as a stage intro (see AvatarTakeover):
  // the plan is done when the machine reaches a state with no
  // outgoing transitions (or there is no machine at all — a
  // bare hello); after a short dwell the performance ends and
  // the reply's job starts as its own pass, and a hard cap
  // ends even a looping plan. While the app thinks under the performance
  // the dwell pauses, like the stage intro's does. A tap on
  // the robot skips straight to the end (see the click
  // handler below).
  const performing = perform != null;
  const planDone =
    performing &&
    (!machine ||
      stateName == null ||
      !machine.transitions.some((t) => t.from === stateName));
  useEffect(() => {
    if (!performing) return;
    const cap = window.setTimeout(() => performRef.current?.onDone(), 20_000);
    return () => window.clearTimeout(cap);
  }, [performing]);
  useEffect(() => {
    if (!performing || thinking || !planDone) return;
    const dwell = machine ? 2200 : 5000;
    const t = window.setTimeout(() => performRef.current?.onDone(), dwell);
    return () => window.clearTimeout(t);
  }, [performing, thinking, planDone, machine]);
  const drag = useAvatarDrag({
    onDragStart,
    onDragMove,
    onDragEnd: (shaken) => {
      onDragEnd();
      // A shake outranks the plain drop: dizzy, not drag.
      fireTrigger(shaken ? "shake" : "drag");
    },
  });
  // While the finger is carrying it, the robot hangs still in
  // the hand — its state motion (a bob, a wobble) would fight
  // the finger. The motion resumes the moment it is dropped.
  const shownMotion = drag.dragging ? "" : motionClass;
  return (
      <div className="relative flex flex-col items-center">
        {/* The current state's bubble line, floating above the
            robot while it sits in that state (the wave state's
            hello). Wider than the robot, anchored to whichever
            edge keeps it on the stage (see bubbleAlign). */}
        {line && (
          <div
            key={line}
            className={`pin-card absolute bottom-full z-[1] mb-1 w-[196px] max-w-[70vw] rounded-2xl border bg-[var(--surface-raised)] px-3 py-2 text-center shadow-lg ${
              bubbleAlign === "right" ? "right-0" : "left-0"
            }`}
            style={{ borderColor: color }}
          >
            <p className="text-sm font-semibold text-[var(--text)]">{line}</p>
            <span
              aria-hidden
              className={`absolute -bottom-[6px] h-3 w-3 rotate-45 border-b border-r bg-[var(--surface-raised)] ${
                bubbleAlign === "right" ? "right-[38px]" : "left-[38px]"
              }`}
              style={{ borderColor: color }}
            />
          </div>
        )}
        {/* The lean: while reacting, the robot turns toward
            the noticed thing — a tilt and a shift in the
            thing's direction, eased, on a wrapper so the
            state motion on the button itself keeps playing. */}
        <div
          className="relative w-full"
          style={{
            transform:
              reacting && look && !drag.dragging
                ? `translate(${look.x * 7}px, ${look.y * 4}px) rotate(${look.x * 8}deg)`
                : undefined,
            transition: "transform 450ms cubic-bezier(0.22, 1.2, 0.36, 1)",
            transformOrigin: "50% 85%",
          }}
        >
        {/* The listening rings: sound-wave rings spreading
            from the robot while it accepts audio, so the
            listening state reads across the room. Purely
            visual — taps pass through to the robot. */}
        {listeningNow && (
          <>
            <span aria-hidden className="listening-ring" />
            <span aria-hidden className="listening-ring listening-ring-late" />
          </>
        )}
        <button
          type="button"
          aria-pressed={listening}
          aria-label={
            perform
              ? perform.closing
                ? "Interface robot giving its closing — tap it to wrap up"
                : perform.host
                  ? "Interface robot hosting a look — tap it to dismiss the reaction"
                  : "Interface robot performing an intro — tap it to skip to the result"
              : listening
                ? "Interface robot listening — tap it to stop listening, drag it to move it"
                : reacting
                  ? `Interface robot reacting — ${reaction.line} Tap it to talk, drag it to move it`
                  : dispName
                    ? `Interface robot, ${dispName} — tap it to talk, drag it to move it`
                    : "Interface robot — tap it to talk, drag it to move it"
          }
          {...drag.dragHandlers}
          onClick={() => {
            // The tail of a drag is not a tap.
            if (drag.consumeClickSwallow()) return;
            // While a performance runs, a tap is the skip:
            // end the intro and let the reply's held work
            // land, the same tap a stage intro takes.
            if (performRef.current) {
              performRef.current.onDone();
              return;
            }
            // A completed tap burst outranks the single tap:
            // the robot has been poked too many times. The
            // mic goes off with it — an angry robot is not
            // taking dictation.
            if (noteTap()) {
              if (listening) onTapToTalk();
              fireTrigger("tapFrenzy");
              return;
            }
            // The plain tap is the talk button: the
            // microphone lives on the avatar, so the tap
            // starts accepting audio (the words show in the
            // input bar below) and the next tap stops. A
            // reaction in progress gives way to the talk.
            if (reacting) onDismissReaction?.();
            const started = onTapToTalk();
            // A mic that could not start (unsupported
            // browser) still answers the tap: the wave,
            // beside the notice that explains. A stop
            // needs no answer — the listening look clearing
            // is the answer.
            if (!started && !listening) fireTrigger("tap");
          }}
          className={`${shownMotion} block w-full touch-none select-none outline-none [&_svg]:h-auto [&_svg]:w-full ${
            drag.dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
        >
          <AvatarFigure spec={figureSpec} idle={idle} />
        </button>
        {/* The mic badge, attached to the avatar while it
            listens — the microphone's new home, worn where
            it now lives. */}
        {listeningNow && (
          <span
            aria-hidden
            className="pointer-events-none absolute -right-1 top-[56%] flex h-7 w-7 items-center justify-center rounded-full bg-[var(--danger)] text-black shadow-lg"
            style={{ animation: "track-pulse 1.2s ease-in-out infinite" }}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <path d="M12 19v3" />
            </svg>
          </span>
        )}
        </div>
        {shownName && (
          <p
            className={`mt-0.5 font-mono text-[10px] ${
              listeningNow
                ? "font-bold text-[var(--accent)]"
                : "text-[var(--dim)]"
            }`}
          >
            {shownName}
          </p>
        )}
      </div>
  );
}
