// The avatar system: the hover cone's ring table, the idle
// field, AvatarFigure by form, the takeover constants, the
// state-machine runtime every avatar runs, and the playful-
// physical drag / tap-burst hooks. Moved verbatim from
// App.tsx's top section (2026-12-14 split).
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { subscribeVoiceEnded } from "./voice";
import {
  type AvatarSpec,
  DRAW_COLORS,
  particleRand,
} from "./app-shared";
import {
  AvatarFace,
  IntroBotFace,
} from "./avatar-face";

// The hover cone's rings, top to bottom: separate little
// circles under the avatar, each smaller than the one above
// it, sketching a wireframe cone they never connect into —
// the classic cartoon hover. The top ring stays narrower
// than the robot's torso, so the cone reads as coming out
// of its bottom and tapering down from there. One table
// for the cone's three
// renderings, so the shape is the same everywhere it plays:
// `rx`/`dy` place a ring in AvatarHoverField's 220 box
// (dy from the form's field line), `width`/`top` in the
// boot-up robot's div field, `htmlWidth`/`htmlBottom` (in %)
// in the canvas piece's HTML field. `op` is the ring's peak
// opacity — dimmer the further down the cone it sits. The
// pulse that travels down the cone is overlay-cone-ring in
// theme.css, staggered by ring index at each rendering.
export const CONE_RINGS: ReadonlyArray<{
  rx: number;
  dy: number;
  op: number;
  width: number;
  top: number;
  htmlWidth: number;
  htmlBottom: number;
}> = [
  { rx: 27, dy: -7, op: 0.95, width: 54, top: 0, htmlWidth: 42, htmlBottom: 5.4 },
  { rx: 21, dy: -2, op: 0.8, width: 42, top: 9, htmlWidth: 33, htmlBottom: 3.6 },
  { rx: 15, dy: 3, op: 0.65, width: 30, top: 17, htmlWidth: 23, htmlBottom: 1.9 },
  { rx: 9, dy: 8, op: 0.5, width: 18, top: 24, htmlWidth: 15, htmlBottom: 0.6 },
];

// ---- The hover: the avatar's idle field ----
// The avatar floats: little particles drift underneath it on
// its own field, over a soft shadow that breathes against
// the bob, so it hangs in the air instead of standing on
// nothing. The DEFAULT look is set out of the box — the
// cartoon hover cone: soft motes over little unconnected
// rings that get smaller as they go down, sketching a
// wireframe cone under it (CONE_RINGS), in the avatar's own
// color, a gentle hover — and it is what plays whenever the
// agent leaves `idle` null. The agent customizes it when
// the moment calls for a different field: on the whole
// spec, or on a single state (that state's field while it
// sits there, overriding the spec's). `resolveAvatarIdle`
// is the one resolution every avatar surface shares — perch
// robot, takeover, placed piece — so the idle look is the
// same wherever the avatar appears.
export type AvatarIdle = NonNullable<AvatarSpec["idle"]>;
const DEFAULT_AVATAR_IDLE: AvatarIdle = {
  style: "cone",
  count: 12,
  color: null,
  hover: "gentle",
};
export function resolveAvatarIdle(
  spec: AvatarSpec,
  disp: AvatarStateDef | null | undefined,
): AvatarIdle {
  return disp?.idle ?? spec.idle ?? DEFAULT_AVATAR_IDLE;
}
// The hover feel as a motion class (theme.css): the at-rest
// bob, in the flavor the idle config asks for.
const AVATAR_HOVER_CLASS: Record<AvatarIdle["hover"], string> = {
  gentle: "ov-hover",
  floaty: "ov-hover-floaty",
  bouncy: "ov-hover-bouncy",
  still: "",
};
/** The motion class for an avatar surface: a state's own
 *  motion, except "bob" — and the no-machine at-rest — wears
 *  the hover instead, in the idle config's flavor. */
export function avatarMotionClass(
  disp: AvatarStateDef | null | undefined,
  idle: AvatarIdle,
): string {
  if (!disp || disp.motion === "bob") return AVATAR_HOVER_CLASS[idle.hover];
  return AVATAR_MOTION_CLASS[disp.motion];
}
// Where each form's field sits: just under its lowest point
// in the 220 box, so the particles read as underneath it.
const AVATAR_FIELD_Y: Record<AvatarSpec["form"], number> = {
  intro: 207,
  robot: 182,
  orb: 200,
  blob: 198,
  star: 194,
  ghost: 188,
  heart: 196,
};
/** The hover field itself, drawn inside AvatarFigure's SVG
 *  under the form: the breathing shadow, the cone's tapering
 *  rings or the ripple rings when the style asks for them,
 *  and the drifting particles. */
function AvatarHoverField({
  form,
  idle,
  color,
}: {
  form: AvatarSpec["form"];
  idle: AvatarIdle;
  /** The avatar's own color, for when the config's is null. */
  color: string;
}) {
  // No field at all for "none"; a zero count empties the
  // particles — except on the cone, whose rings are the
  // field itself, so cone at 0 is the bare cone.
  if (idle.style === "none" || (idle.count === 0 && idle.style !== "cone"))
    return null;
  const pc = idle.color ? DRAW_COLORS[idle.color] : color;
  const fy = AVATAR_FIELD_Y[form];
  const particles = Array.from({ length: idle.count }, (_, i) => {
    // Scattered on a shallow ellipse under the body, denser
    // toward the middle where the field is strongest.
    const angle = (i / idle.count) * Math.PI * 2 + particleRand(i, 1) * 0.9;
    const radius = 0.35 + particleRand(i, 2) * 0.65;
    const x = 110 + Math.cos(angle) * 78 * radius;
    const y = fy + Math.sin(angle) * 7 * radius;
    const dur = 2.6 + particleRand(i, 3) * 2.2;
    return {
      x,
      y,
      r: 2.8 + particleRand(i, 4) * 2.4,
      dur,
      delay: -particleRand(i, 5) * dur,
      dx: (particleRand(i, 6) - 0.5) * 18,
      rise: idle.style === "bubbles" ? 22 : 13,
      op: 0.65 + particleRand(i, 7) * 0.35,
    };
  });
  return (
    <g aria-hidden>
      <ellipse
        cx={110}
        cy={fy + 3}
        rx={52}
        ry={7}
        fill={pc}
        className="ov-hover-shadow"
      />
      {idle.style === "cone" &&
        CONE_RINGS.map((ring, i) => (
          <ellipse
            key={i}
            cx={110}
            cy={fy + ring.dy}
            rx={ring.rx}
            ry={ring.rx * 0.16}
            fill="none"
            stroke={pc}
            strokeWidth={2.2}
            opacity={ring.op}
            className="ov-cone-ring"
            style={
              {
                animationDelay: `${-1.2 + i * 0.3}s`,
                "--c-op": ring.op,
              } as CSSProperties
            }
          />
        ))}
      {idle.style === "rings" &&
        [0, 1, 2].map((i) => (
          <ellipse
            key={i}
            cx={110}
            cy={fy + 3}
            rx={58}
            ry={9}
            fill="none"
            stroke={pc}
            strokeWidth={2}
            className="ov-hover-ring"
            style={{ animationDelay: `${-i * 0.93}s` }}
          />
        ))}
      {particles.map((p, i) => {
        const style = {
          animationDuration: `${p.dur}s`,
          animationDelay: `${p.delay}s`,
          "--p-dx": `${p.dx}px`,
          "--p-rise": `${p.rise}px`,
          "--p-op": p.op,
        } as CSSProperties;
        if (idle.style === "sparks")
          return (
            <g key={i} transform={`translate(${p.x} ${p.y})`}>
              <path
                d="M0 -6 L1.7 -1.7 L6 0 L1.7 1.7 L0 6 L-1.7 1.7 L-6 0 L-1.7 -1.7 Z"
                fill={pc}
                className="ov-particle"
                style={style}
                transform={`scale(${0.65 + p.r / 4})`}
              />
            </g>
          );
        if (idle.style === "bubbles")
          return (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r={p.r + 1.6}
              fill="none"
              stroke={pc}
              strokeWidth={1.6}
              className="ov-particle"
              style={style}
            />
          );
        return (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={p.r}
            fill={pc}
            className="ov-particle"
            style={style}
          />
        );
      })}
    </g>
  );
}

// ---- The avatar itself, by form ----
// One SVG per shape the agent can wear, filled with the chosen
// coloration and glowing softly in it; the face rides on top,
// and the hover field drifts underneath it. The robot is a
// blocky robot glyph with its antenna. The
// intro form is the interface robot from the boot-up intro
// itself — outlined head, ears, and a little body with a chest
// light, drawn after the robot the intro shows — wearing its
// face in its own coloration (see IntroBotFace).
export function AvatarFigure({
  spec,
  idle,
}: {
  spec: AvatarSpec;
  /** The resolved hover field (see resolveAvatarIdle);
   *  omitted = the spec's own, or the default look. */
  idle?: AvatarIdle;
}) {
  const c = DRAW_COLORS[spec.color];
  return (
    <svg
      viewBox="0 0 220 220"
      className="block h-[200px] w-[200px]"
      style={{ filter: `drop-shadow(0 0 28px ${c}59)` }}
      aria-hidden
    >
      <AvatarHoverField
        form={spec.form}
        idle={idle ?? spec.idle ?? DEFAULT_AVATAR_IDLE}
        color={c}
      />
      {spec.form === "orb" && (
        <>
          <circle cx={110} cy={112} r={72} fill={c} />
          <ellipse
            cx={84}
            cy={76}
            rx={22}
            ry={12}
            fill="#fff"
            opacity={0.35}
            transform="rotate(-24 84 76)"
          />
        </>
      )}
      {spec.form === "blob" && (
        <path
          d="M110 32c36 0 68 25 76 58 7 29-7 54-24 70-17 17-39 25-60 22-25-3-47-16-59-37C31 124 34 93 49 69 63 46 85 32 110 32Z"
          fill={c}
        />
      )}
      {spec.form === "star" && (
        <polygon
          points="110,32 129,85 185,87 141,122 157,176 110,146 63,176 79,122 35,87 91,85"
          fill={c}
          strokeLinejoin="round"
        />
      )}
      {spec.form === "ghost" && (
        <path
          d="M110 34 C141 34 163 59 163 92 L163 158 q-6.6 11 -13.25 0 q-6.6 11 -13.25 0 q-6.6 11 -13.25 0 q-6.6 11 -13.25 0 q-6.6 11 -13.25 0 q-6.6 11 -13.25 0 q-6.6 11 -13.25 0 q-6.6 11 -13.25 0 L57 92 C57 59 79 34 110 34 Z"
          fill={c}
        />
      )}
      {spec.form === "heart" && (
        <path
          d="M110 180C73 149 45 124 45 91c0-20 15-35 34-35 13 0 25 7 31 19 6-12 18-19 31-19 19 0 34 15 34 35 0 33-28 58-65 89Z"
          fill={c}
        />
      )}
      {spec.form === "robot" && (
        <g>
          <line
            x1={110}
            y1={30}
            x2={110}
            y2={50}
            stroke={c}
            strokeWidth={6}
            strokeLinecap="round"
          />
          <circle cx={110} cy={24} r={8} fill={c} />
          <rect x={36} y={86} width={11} height={32} rx={5.5} fill={c} />
          <rect x={173} y={86} width={11} height={32} rx={5.5} fill={c} />
          <rect x={47} y={50} width={126} height={106} rx={22} fill={c} />
        </g>
      )}
      {spec.form === "intro" && (
        <g>
          {/* The body first, so the head overlaps its top edge
              the way the intro robot's body tucks under its
              head; then the antenna, ears, and outlined head. */}
          <path
            d="M78 158 h64 v22 a14 14 0 0 1 -14 14 h-36 a14 14 0 0 1 -14 -14 z"
            fill="#131c14"
            stroke={c}
            strokeWidth={3.5}
          />
          <circle cx={110} cy={174} r={6} fill={c} />
          <line
            x1={110}
            y1={44}
            x2={110}
            y2={62}
            stroke={c}
            strokeWidth={5}
            strokeLinecap="round"
          />
          <circle cx={110} cy={36} r={9} fill={c} />
          <rect x={39} y={98} width={10} height={30} rx={5} fill={c} />
          <rect x={171} y={98} width={10} height={30} rx={5} fill={c} />
          <rect
            x={50}
            y={62}
            width={120}
            height={100}
            rx={24}
            fill="#131c14"
            stroke={c}
            strokeWidth={3.5}
          />
        </g>
      )}
      {spec.mood === "sleepy" && (
        <g fill={c} fontFamily="monospace" fontWeight="bold">
          <text x={166} y={68} fontSize={24}>
            Z
          </text>
          <text x={186} y={46} fontSize={16} opacity={0.7}>
            z
          </text>
        </g>
      )}
      {spec.mood === "dancing" && (
        <g fill={c} fontWeight="bold">
          <text x={164} y={64} fontSize={30}>
            ♪
          </text>
          <text x={184} y={102} fontSize={22} opacity={0.75}>
            ♫
          </text>
          <text x={22} y={88} fontSize={22} opacity={0.75}>
            ♪
          </text>
        </g>
      )}
      {spec.mood === "dizzy" && (
        <g fill={c} fontWeight="bold">
          <text x={168} y={58} fontSize={22}>
            ✦
          </text>
          <text x={188} y={96} fontSize={15} opacity={0.75}>
            ✦
          </text>
          <text x={26} y={62} fontSize={16} opacity={0.75}>
            ✦
          </text>
        </g>
      )}
      {spec.form === "intro" ? (
        <IntroBotFace mood={spec.mood} color={c} />
      ) : (
        <AvatarFace mood={spec.mood} />
      )}
    </svg>
  );
}

// ---- Avatar takeover: the agent takes the stage ----
// A full-screen transition over the stage: the feed dims away
// and the avatar the agent chose springs up in the middle,
// delivering the reply — its speech bubble carries the line,
// and any extra bubbles the agent wrote pop in around it,
// staggered. Tapping the avatar sends it away and returns to
// the view as it was. When the agent set `dodge`, the avatar
// plays first: each of the first few taps makes it hop to a
// new spot with a teasing bubble ("Hey! Look what I can do!",
// "Too slow!", "Can't catch me!") — then it settles, says so,
// and the next tap lands like normal. The hop cap is the
// guarantee: the avatar is playful, never a barrier, and the
// way back is always a few taps at most. Pure client chrome —
// session state only, nothing persisted.
//
// THE STATE MACHINE: every avatar runs one. With no machine
// in the spec, the built-in default runs — a single state
// wearing the spec's mood, bobbing, exactly the behavior
// above. When the agent programs a machine (spec.machine),
// the avatar starts in the machine's start state and moves
// between its named states as triggers fire: a tap on the
// avatar, a timer running out in the current state, the
// reply's mood matching a transition's mood (checked once,
// just after it appears), the spoken line finishing, or a
// hand pinch in front of the camera. Each state wears its own
// face and motion, and may carry its own bubble line. The way
// back is guaranteed whatever the machine says: dodge hops
// still play first, a tap in a state with no tap transition
// (or after the tap-move cap) sends the avatar away as usual,
// and the bottom hint names the current state while a machine
// runs so the performance is legible.
//
// PLAYFUL AND PHYSICAL: the takeover avatar can be grabbed
// like the idle robot. Dragging moves it (it follows the
// finger and stays where dropped — the drag rides the same
// `pos` the dodge hops use, with the glide paused so it
// tracks the finger), and dropping it fires the machine's
// "drag" trigger. Shaking it mid-drag fires "shake"; tapping
// it in a fast burst fires "tapFrenzy". When the programmed
// machine claims one of those triggers, the machine's own
// dizzy/angry states play; when it does not (or there is no
// machine at all), the built-in reactions below play instead:
// dizzy (spiral eyes, a wobble, its line) for a shake, angry
// (brows, a tremble, its line, and a hop away) for a burst —
// each for a few seconds, then the avatar is itself again. A
// burst tap is spent on the reaction, never on dismissing:
// the way back is the NEXT tap, exactly like a dodge hop.
//
// THINKING: a takeover can be on stage while a further ask
// is in flight (the follow-up pass that follows a camera
// order runs under it). While the app thinks, the avatar
// wears its thinking state — the thinking face, the slow
// look-around, a "…" bubble in place of the reply line —
// and the Thinking chip stays away; when the reply lands
// the avatar is itself again, delivering (speaking) it.
export const AVATAR_TEASES = [
  "Hey! Look what I can do!",
  "Too slow!",
  "Can't catch me!",
];
// The built-in physical reactions' bubble lines (see above).
export const AVATAR_REACTION_LINES = {
  dizzy: "Whoa… everything's spinning…",
  angry: "Hey! Enough poking — I'm moving!",
} as const;
export const AVATAR_MAX_HOPS = 4;
// Cap on tap-driven state moves per takeover: after this many
// taps spent moving the machine, taps go back to dismissing —
// a machine that loops on taps can never trap the user.
const AVATAR_MAX_TAP_MOVES = 8;

// The intro entrance beat: an intro avatar never snaps or
// pops into its big stage form. The perch robot's merge glide
// stretches to this beat and the takeover figure crossfades in
// over its last stretch (starting at INTRO_ENTER_FADE_AT), so
// the robot the user was already looking at travels — growing
// the whole way, easing from wherever it sits — and the stage
// figure takes over from it at matched size and spot. The eye
// can follow it the whole way. The beat is deliberately SLOW
// (the owner: the trip to the middle should linger, not jump):
// the glide out, the crossfade, and the glide back home all
// take their time.
// HOW FAR an intro travels is the intro's mode (see the
// server's SHOW_GUIDE): "stage" is this full trip; "drift"
// inches the perch robot a little way from its spot on the
// linger beat below and performs there; "stay" performs right
// where the robot sits, no travel at all.
export const INTRO_ENTER_MS = 1750;
export const INTRO_ENTER_FADE_AT = 1250;
// The linger beat: a drift performance's glide out to its
// linger spot and back home, slow enough to read as inching
// over and hanging around rather than hopping.
export const INTRO_LINGER_MS = 1500;

export type AvatarMachine = NonNullable<AvatarSpec["machine"]>;
export type AvatarStateDef = AvatarMachine["states"][number];
export type AvatarTrigger = AvatarMachine["transitions"][number]["on"];

// Each state motion is one of the overlay animation classes
// (theme.css); "still" wears none.
const AVATAR_MOTION_CLASS: Record<AvatarStateDef["motion"], string> = {
  bob: "ov-bob",
  bounce: "ov-bounce",
  dance: "ov-dance",
  wave: "ov-wave",
  sway: "ov-sway",
  spin: "ov-spin",
  pulse: "ov-pulse",
  blink: "ov-blink",
  still: "",
  wobble: "ov-wobble",
  tremble: "ov-tremble",
  look: "ov-look",
};

// ---- Thinking is a state of the machine ----
// While the app works on the user's ask, the avatar on
// screen visibly thinks instead of the green Thinking chip
// floating over the stage: it wears its thinking state —
// the thinking face and a "…" bubble — and the moment the
// reply lands it goes back to whatever it was doing (a
// takeover then delivers the reply, speaking, as it always
// has). The app drives it, not a transition: a machine that
// defines a state NAMED "thinking" wears that state while
// the app works (the agent styling its own thinking look);
// any other avatar wears this built-in one over its current
// state. The machine itself never moves — its state, its
// timers, its tap bookkeeping are exactly as they were when
// the ask started — and the chip is only the fallback for
// when no avatar is on screen at all.
const AVATAR_THINKING_STATE: AvatarStateDef = {
  name: "thinking",
  face: "thinking",
  motion: "look",
  line: "…",
  idle: null,
};
export const AVATAR_EXTRA_SPOTS: Record<number, CSSProperties> = {
  0: { left: -108, top: 58 },
  1: { right: -108, top: 118 },
  2: { left: -76, bottom: -4 },
};

// ---- The state machine runtime (shared) ----
// One runtime, two stages: the full-screen takeover below and
// avatars placed on the canvas as ordinary pieces (PlacedAvatar
// further down) both run their machine through this hook, so a
// programmed machine behaves the same wherever the avatar
// stands. It owns the current state and every trigger — timer
// (re-armed on each state entry), mood (checked once, a beat
// after the avatar appears, against the spec's mood), speechEnd
// (subscribed to the voice module's end-of-reply event), and
// pinch (the rising edge of a hand pinch) — plus the tap-move
// bookkeeping: `tryTapMove` fires the current state's tap
// transition if one exists and the tap-move cap has not run
// out, and reports whether it fired, so the caller decides
// what a tap that did NOT move the machine means (the takeover
// dismisses; a placed piece simply stays).
//
// THINKING rides on top of the same runtime: while the app
// works on the user's ask (`thinking`), the hook's `disp`
// (the state to DISPLAY) is the avatar's thinking state —
// the machine's own state named "thinking" when it defines
// one, the built-in AVATAR_THINKING_STATE otherwise — no
// matter what state the machine itself sits in, and `cur`
// stays the machine's real state underneath. The machine
// does not move for thinking: no transition fires, and its
// timers pause (below), so when the reply lands the avatar
// resumes exactly where it was — or, for a takeover, goes
// on to deliver (speak) the reply as it always has.
export function useAvatarMachine(
  spec: AvatarSpec,
  pinching: boolean,
  thinking = false,
) {
  const machine = spec.machine;
  const stateByName = useMemo(() => {
    const map = new Map<string, AvatarStateDef>();
    for (const s of machine?.states ?? []) {
      if (!map.has(s.name)) map.set(s.name, s);
    }
    return map;
  }, [machine]);
  const startName = machine
    ? stateByName.has(machine.start)
      ? machine.start
      : (machine.states[0]?.name ?? null)
    : null;
  const [stateName, setStateName] = useState<string | null>(startName);
  const stateNameRef = useRef(stateName);
  stateNameRef.current = stateName;
  const tapMovesRef = useRef(0);
  const cur = stateName ? stateByName.get(stateName) : undefined;

  /** Fire the first transition out of the CURRENT state whose
   *  trigger matches (a "mood" transition also needs the
   *  reply's mood to equal its named mood). Returns whether a
   *  transition fired. Reads through refs so timers and the
   *  voice/pinch listeners can call it without re-subscribing. */
  const fireTrigger = useCallback(
    (on: AvatarTrigger): boolean => {
      if (!machine) return false;
      const from = stateNameRef.current;
      if (!from) return false;
      const t = machine.transitions.find(
        (tr) =>
          tr.from === from &&
          tr.on === on &&
          stateByName.has(tr.to) &&
          (on !== "mood" || tr.mood === spec.mood),
      );
      if (!t) return false;
      setStateName(t.to);
      return true;
    },
    [machine, stateByName, spec.mood],
  );

  // Timer trigger: while the avatar sits in a state that has a
  // timer transition, count it down; entering any state re-arms
  // (or clears) the countdown. While the app is thinking the
  // countdown is suspended — the effect's cleanup clears it
  // and the re-run when thinking ends re-arms it in full — so
  // a long ask never times the avatar out of the state it was
  // sitting in underneath its thinking look.
  useEffect(() => {
    if (!machine || !stateName || thinking) return;
    const t = machine.transitions.find(
      (tr) =>
        tr.from === stateName && tr.on === "timer" && stateByName.has(tr.to),
    );
    if (!t) return;
    const id = window.setTimeout(
      () => fireTrigger("timer"),
      (t.seconds ?? 6) * 1000,
    );
    return () => window.clearTimeout(id);
  }, [machine, stateName, stateByName, fireTrigger, thinking]);

  // Mood trigger: checked once, a beat after the avatar
  // appears, so the start state registers first — a happy
  // reply whose machine says "dance on happy" starts dancing.
  const moodCheckedRef = useRef(false);
  useEffect(() => {
    if (!machine || moodCheckedRef.current) return;
    moodCheckedRef.current = true;
    const id = window.setTimeout(() => fireTrigger("mood"), 900);
    return () => window.clearTimeout(id);
  }, [machine, fireTrigger]);

  // Speech-end trigger: the spoken line finishing playing.
  // Subscribed (not the single-slot listener) so a takeover
  // and placed pieces can all hear the same reply end.
  useEffect(() => {
    if (!machine) return;
    return subscribeVoiceEnded(() => fireTrigger("speechEnd"));
  }, [machine, fireTrigger]);

  // Pinch trigger: the rising edge of a pinch the hand tracker
  // sees — one move per pinch, not one per frame it lasts.
  const wasPinchingRef = useRef(false);
  useEffect(() => {
    const rising = pinching && !wasPinchingRef.current;
    wasPinchingRef.current = pinching;
    if (rising) fireTrigger("pinch");
  }, [pinching, fireTrigger]);

  const hasTapMove =
    !!machine &&
    !!stateName &&
    tapMovesRef.current < AVATAR_MAX_TAP_MOVES &&
    machine.transitions.some(
      (tr) => tr.from === stateName && tr.on === "tap",
    );

  /** A tap on the avatar, offered to the machine first: fires
   *  the current state's tap transition (counted against the
   *  tap-move cap) and returns true when it did. */
  const tryTapMove = useCallback((): boolean => {
    if (tapMovesRef.current >= AVATAR_MAX_TAP_MOVES) return false;
    if (!fireTrigger("tap")) return false;
    tapMovesRef.current += 1;
    return true;
  }, [fireTrigger]);

  // The state to DISPLAY: while the app thinks, the thinking
  // state (the machine's own state named "thinking" when it
  // defines one, the built-in look otherwise); otherwise the
  // machine's real current state. `dispName` is its name —
  // what the state captions and hints narrate.
  const thinkingState = stateByName.get("thinking") ?? AVATAR_THINKING_STATE;
  const disp = thinking ? thinkingState : cur;
  const dispName = thinking ? thinkingState.name : stateName;

  return {
    machine,
    stateName,
    cur,
    disp,
    dispName,
    thinking,
    fireTrigger,
    hasTapMove,
    tryTapMove,
  };
}

// ---- Playful and physical: dragging, shaking, tap bursts ----
// The two avatars the user can grab — the idle robot on its
// perch and the takeover avatar — are physical: press and
// move and the avatar follows the finger; drop it and it
// stays where it landed. This hook owns the gesture bookkeeping
// for both. It reports incremental pixel deltas while a drag
// is under way (the owner converts them into its own position
// units), and on release it reports how the drag ended: a
// plain drag, or a SHAKE — the finger reversing horizontal
// direction at least three times inside a second with real
// travel behind each reversal, the unmistakable signature of
// shaking the avatar rather than carrying it somewhere. A
// press that never travels past the slop threshold is not a
// drag at all: the hook leaves it alone so the click lands as
// an ordinary tap, and a drag that did happen swallows the
// click the browser fires on release (`consumeClickSwallow`).
// Every handler stops propagation: an avatar drag is the
// avatar's business, never a stage tap, a canvas pan, or a
// deck swipe underneath it.
const AVATAR_DRAG_SLOP_PX = 9;
// A tap burst: this many taps inside the window is "tapping
// it too many times" — the tapFrenzy trigger.
const AVATAR_FRENZY_TAPS = 5;
const AVATAR_FRENZY_WINDOW_MS = 2600;

export function useAvatarDrag(opts: {
  /** The drag crossed the slop threshold and is under way. */
  onDragStart: () => void;
  /** Incremental finger movement, in pixels, while dragging. */
  onDragMove: (dxPx: number, dyPx: number) => void;
  /** The drag ended; `shaken` says a shake was detected in it. */
  onDragEnd: (shaken: boolean) => void;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const [dragging, setDragging] = useState(false);
  const stRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
    travelX: number;
    travelY: number;
    moved: boolean;
    lastDir: number;
    reversals: number[];
    shaken: boolean;
  } | null>(null);
  const swallowClickRef = useRef(false);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
    if (stRef.current) return;
    stRef.current = {
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
      travelX: 0,
      travelY: 0,
      moved: false,
      lastDir: 0,
      reversals: [],
      shaken: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Capture is a nicety; the moves still land while the
      // finger stays over the avatar.
    }
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const st = stRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - st.lastX;
    const dy = e.clientY - st.lastY;
    st.lastX = e.clientX;
    st.lastY = e.clientY;
    st.travelX += Math.abs(dx);
    st.travelY += Math.abs(dy);
    if (!st.moved) {
      if (Math.hypot(st.travelX, st.travelY) < AVATAR_DRAG_SLOP_PX) return;
      st.moved = true;
      setDragging(true);
      optsRef.current.onDragStart();
    }
    optsRef.current.onDragMove(dx, dy);
    // Shake detection: count horizontal direction reversals
    // with real steps behind them, inside a rolling second.
    if (Math.abs(dx) >= 3) {
      const dir = dx > 0 ? 1 : -1;
      if (st.lastDir !== 0 && dir !== st.lastDir) {
        const now = performance.now();
        st.reversals = st.reversals.filter((t) => now - t < 1000);
        st.reversals.push(now);
        if (st.reversals.length >= 3) st.shaken = true;
      }
      st.lastDir = dir;
    }
  }, []);

  const endDrag = useCallback((e: React.PointerEvent) => {
    const st = stRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    e.stopPropagation();
    stRef.current = null;
    if (!st.moved) return;
    setDragging(false);
    swallowClickRef.current = true;
    // The click this swallows fires immediately after release;
    // if it never lands on the avatar (capture lost, finger
    // released off the figure), don't let the flag linger and
    // eat the next genuine tap instead.
    window.setTimeout(() => {
      swallowClickRef.current = false;
    }, 400);
    optsRef.current.onDragEnd(st.shaken);
  }, []);

  /** True (once) when the click arriving now is just the tail
   *  of a drag that already ended — the caller returns early
   *  instead of treating it as a tap. */
  const consumeClickSwallow = useCallback((): boolean => {
    if (!swallowClickRef.current) return false;
    swallowClickRef.current = false;
    return true;
  }, []);

  return {
    dragging,
    consumeClickSwallow,
    dragHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
    },
  };
}

/** A tap-burst counter: call `noteTap` on every tap; it
 *  returns true exactly when this tap completes a burst —
 *  AVATAR_FRENZY_TAPS taps inside the rolling window — and
 *  resets, so the next burst has to be earned again. */
export function useTapBurst() {
  const tapsRef = useRef<number[]>([]);
  return useCallback((): boolean => {
    const now = performance.now();
    tapsRef.current = tapsRef.current.filter(
      (t) => now - t < AVATAR_FRENZY_WINDOW_MS,
    );
    tapsRef.current.push(now);
    if (tapsRef.current.length < AVATAR_FRENZY_TAPS) return false;
    tapsRef.current = [];
    return true;
  }, []);
}
