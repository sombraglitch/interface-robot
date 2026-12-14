// Avatar takeover: the agent taking the stage in person
// (AvatarTakeover), and the intro robot as a canvas piece
// (introBotHTML). Moved verbatim from App.tsx's top section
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
  particleRand,
} from "./app-shared";
import {
  AVATAR_EXTRA_SPOTS,
  AVATAR_MAX_HOPS,
  AVATAR_REACTION_LINES,
  AVATAR_TEASES,
  AvatarFigure,
  avatarMotionClass,
  CONE_RINGS,
  INTRO_ENTER_FADE_AT,
  resolveAvatarIdle,
  useAvatarDrag,
  useAvatarMachine,
  useTapBurst,
} from "./avatar";

export function AvatarTakeover({
  spec,
  line,
  intro = false,
  pinching,
  thinking,
  onDone,
}: {
  spec: AvatarSpec;
  line: string;
  /** True when this takeover is a show response's INTRO: the
   *  avatar is performing a short movement plan as the reply's
   *  opening act, with the reply's real work held underneath.
   *  An intro never dodges, and it ends ITSELF: when the plan
   *  reaches its final state (one with no outgoing
   *  transitions) the avatar steps aside a beat later, and a
   *  hard cap ends even a looping plan — the user can always
   *  tap to skip straight to the result. */
  intro?: boolean;
  /** True while the hand tracker sees a thumb-to-finger
   *  pinch — the state machine's "pinch" trigger input. */
  pinching: boolean;
  /** True while the app works on a further ask under this
   *  takeover: the avatar wears its thinking state. */
  thinking: boolean;
  onDone: () => void;
}) {
  const color = DRAW_COLORS[spec.color];
  const [pos, setPos] = useState({ x: 50, y: 42 });
  const [hops, setHops] = useState(0);
  const dodging = !intro && spec.dodge && hops < AVATAR_MAX_HOPS;

  // ---- The state machine's runtime ----
  // The shared hook above (useAvatarMachine) — the same one
  // placed-canvas avatars run, so a machine behaves identically
  // on both stages. No machine at all means no current state —
  // the default behavior below.
  const { machine, stateName, disp, fireTrigger, hasTapMove, tryTapMove } =
    useAvatarMachine(spec, pinching, thinking);

  // ---- An intro ends itself ----
  // The movement plan is done when the machine arrives at a
  // state with no outgoing transitions (or there is no machine
  // at all — a bare hello): the avatar then steps aside on its
  // own after a short dwell, and the held work lands. The hard
  // cap runs regardless, so even a plan that loops forever
  // gives the stage back. While the app is thinking under the
  // intro (a further ask in flight), the dwell pauses — the
  // machine's own timers pause the same way.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const planDone =
    intro &&
    (!machine ||
      stateName == null ||
      !machine.transitions.some((t) => t.from === stateName));
  useEffect(() => {
    if (!intro) return;
    const cap = window.setTimeout(() => onDoneRef.current(), 20_000);
    return () => window.clearTimeout(cap);
  }, [intro]);
  useEffect(() => {
    if (!intro || thinking || !planDone) return;
    const dwell = machine ? 2200 : 5000;
    const t = window.setTimeout(() => onDoneRef.current(), dwell);
    return () => window.clearTimeout(t);
  }, [intro, thinking, planDone, machine]);

  // ---- The intro entrance: no snap ----
  // An intro never pops into its big stage form. The stage
  // dims in gradually and this figure crossfades in AT FULL
  // SIZE at the center spot, timed to the perch robot's own
  // stretched merge glide (see IntroIdleBot's slow merge):
  // the robot the user was already looking at travels from
  // wherever it sits — perch or a spot they dragged it to —
  // growing the whole way, and this figure takes over from it
  // at matched size and spot as it arrives, so the eye can
  // follow the motion the whole way. `entered` flips a frame
  // after mount so the transitions actually run.
  const [entered, setEntered] = useState(!intro);
  useEffect(() => {
    if (!intro) return;
    const r = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(r);
  }, [intro]);

  // ---- The built-in physical reactions ----
  // When a shake or a tap burst is NOT claimed by the machine,
  // the avatar reacts on its own for a few seconds: a face, a
  // motion, and a bubble line of its own (see the header
  // comment). The reaction layer sits over the machine's
  // current state while it lasts, then clears on its timer.
  const [reaction, setReaction] = useState<"dizzy" | "angry" | null>(null);
  const reactionTimerRef = useRef<number | null>(null);
  const showReaction = useCallback((r: "dizzy" | "angry") => {
    setReaction(r);
    if (reactionTimerRef.current)
      window.clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = window.setTimeout(() => setReaction(null), 4000);
  }, []);
  useEffect(
    () => () => {
      if (reactionTimerRef.current)
        window.clearTimeout(reactionTimerRef.current);
    },
    [],
  );
  const noteTap = useTapBurst();

  /** Hop somewhere clearly new — a real move, not a shuffle —
   *  but always well inside the stage, so the avatar is never
   *  pushed out of reach. Shared by the dodge and the angry
   *  reaction. */
  const hopAway = useCallback(() => {
    setPos((p) => {
      let nx = p.x;
      let ny = p.y;
      for (let i = 0; i < 8; i++) {
        nx = 20 + Math.random() * 60;
        ny = 18 + Math.random() * 52;
        if (Math.hypot(nx - p.x, ny - p.y) > 30) break;
      }
      return { x: nx, y: ny };
    });
  }, []);

  // ---- Dragging: the avatar follows the finger ----
  // The drag rides `pos` (percent of the takeover's own box),
  // clamped so the figure always stays reachable; the glide
  // transition pauses while the finger is down (see `glide`
  // below) so the avatar tracks the hand instead of chasing
  // it. A drop fires the machine's "drag" trigger; a shake
  // fires "shake" and falls back to the built-in dizziness
  // when the machine does not claim it.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const drag = useAvatarDrag({
    onDragStart: () => {},
    onDragMove: (dxPx, dyPx) => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      setPos((p) => ({
        x: Math.min(86, Math.max(14, p.x + (dxPx / rect.width) * 100)),
        y: Math.min(88, Math.max(12, p.y + (dyPx / rect.height) * 100)),
      }));
    },
    onDragEnd: (shaken) => {
      if (shaken) {
        if (!fireTrigger("shake")) showReaction("dizzy");
      } else {
        fireTrigger("drag");
      }
    },
  });

  // The figure wears the displayed state's face; with no
  // machine (or an unresolved state) it wears the spec as
  // delivered. A built-in reaction overrides both while it
  // plays, and while the finger is carrying the avatar it
  // hangs still. While the app thinks, the displayed state
  // is the thinking state — face, motion, and the "…"
  // bubble all come from it.
  const figureSpec: AvatarSpec = reaction
    ? { ...spec, mood: reaction }
    : disp
      ? { ...spec, mood: disp.face }
      : spec;
  const idle = resolveAvatarIdle(spec, disp);
  const motionClass = drag.dragging
    ? ""
    : reaction === "dizzy"
      ? "ov-wobble"
      : reaction === "angry"
        ? "ov-tremble"
        : avatarMotionClass(disp, idle);

  const bubble = thinking
    ? (disp?.line ?? "…")
    : reaction
      ? AVATAR_REACTION_LINES[reaction]
      : hops === 0
        ? (disp?.line ?? line)
        : hops < AVATAR_MAX_HOPS
          ? (AVATAR_TEASES[hops - 1] ?? line)
          : "Okay, okay — you got me! Tap me to go back.";

  const handleTap = () => {
    // The tail of a drag is not a tap.
    if (drag.consumeClickSwallow()) return;
    // A completed tap burst outranks everything else on the
    // tap: the machine's tapFrenzy transition gets it first;
    // unclaimed, the built-in angry reaction plays and the
    // avatar hops away. Either way the burst tap is spent —
    // it never also dismisses.
    if (noteTap()) {
      if (fireTrigger("tapFrenzy")) return;
      showReaction("angry");
      hopAway();
      return;
    }
    if (!dodging) {
      // A programmed machine gets the tap first: a tap
      // transition out of the current state moves the machine
      // instead of leaving — until the state has none (or the
      // tap-move cap runs out), when the tap dismisses as
      // it always has.
      if (tryTapMove()) return;
      onDone();
      return;
    }
    hopAway();
    setHops(hops + 1);
  };

  const glide = drag.dragging
    ? "none"
    : "left 480ms cubic-bezier(0.22, 1.2, 0.36, 1), top 480ms cubic-bezier(0.22, 1.2, 0.36, 1)";
  return (
    <div
      ref={rootRef}
      className={
        intro
          ? "absolute inset-0 z-[30] overflow-hidden"
          : "absolute inset-0 z-[30] overflow-hidden bg-[rgba(4,8,5,0.92)]"
      }
      style={
        intro
          ? {
              // The dim fades in over the entrance beat instead
              // of snapping on with the takeover.
              backgroundColor: entered
                ? "rgba(4,8,5,0.92)"
                : "rgba(4,8,5,0)",
              transition: "background-color 1500ms ease-out",
            }
          : undefined
      }
    >
      {/* A soft wash of the avatar's own color behind it,
          gliding along when it hops. */}
      <div
        aria-hidden
        className="absolute h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-25 blur-3xl"
        style={{
          left: `${pos.x}%`,
          top: `${pos.y}%`,
          background: color,
          transition: intro
            ? `${glide}, opacity 260ms ease-out ${INTRO_ENTER_FADE_AT}ms`
            : glide,
          ...(intro ? { opacity: entered ? 0.25 : 0 } : {}),
        }}
      />
      <div
        className="absolute"
        style={{
          left: `${pos.x}%`,
          top: `${pos.y}%`,
          transform: "translate(-50%, -50%)",
          transition: glide,
        }}
      >
        <div
          className={
            intro
              ? "relative flex flex-col items-center"
              : "avatar-in relative flex flex-col items-center"
          }
          style={
            intro
              ? {
                  // No avatar-in pop on an intro: the figure
                  // crossfades in at full size as the perch
                  // robot arrives at the same spot (see the
                  // entrance note above).
                  opacity: entered ? 1 : 0,
                  transition: `opacity 260ms ease-out ${INTRO_ENTER_FADE_AT}ms`,
                }
              : undefined
          }
        >
          {/* The speech bubble: the reply line first, then the
              teases while it dodges, then its surrender. Keyed
              by the line so each new one pops in. */}
          <div
            key={bubble}
            className="pin-card relative mb-3 max-w-[260px] rounded-2xl border bg-[var(--surface-raised)] px-4 py-2.5 text-center shadow-lg"
            style={{ borderColor: color }}
          >
            <p className="text-base font-semibold text-[var(--text)]">
              {bubble}
            </p>
            <span
              aria-hidden
              className="absolute -bottom-[7px] left-1/2 h-3.5 w-3.5 -translate-x-1/2 rotate-45 border-b border-r bg-[var(--surface-raised)]"
              style={{ borderColor: color }}
            />
          </div>
          <button
            type="button"
            aria-label="Avatar — tap it to go back, drag it to move it"
            {...drag.dragHandlers}
            onClick={handleTap}
            className={`${motionClass} touch-none select-none rounded-full outline-none ${
              drag.dragging ? "cursor-grabbing" : "cursor-grab"
            }`}
          >
            <AvatarFigure spec={figureSpec} idle={idle} />
          </button>
          {/* Extra bubbles the agent added, popping in around
              the avatar one by one. They ride along when it
              hops — they're part of the act. */}
          {spec.bubbles.map((b, i) => (
            <div
              key={i}
              className="absolute max-w-[132px] rounded-xl border border-[var(--accent-dim)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text)] shadow-lg"
              style={{
                ...(AVATAR_EXTRA_SPOTS[i] ?? AVATAR_EXTRA_SPOTS[0]),
                animation: `pin-drop 220ms ease-out ${650 + i * 500}ms both`,
              }}
            >
              {b}
            </div>
          ))}
        </div>
      </div>
      <p
        className="absolute inset-x-0 bottom-3 text-center font-mono text-xs text-[var(--dim)]"
        style={
          intro
            ? {
                opacity: entered ? 1 : 0,
                transition: `opacity 300ms ease-out ${INTRO_ENTER_FADE_AT + 150}ms`,
              }
            : undefined
        }
      >
        {drag.dragging
          ? "Drop it anywhere — it stays there"
          : thinking
            ? "thinking · working on it…"
            : reaction === "dizzy"
              ? "dizzy · give it a second"
              : reaction === "angry"
                ? "angry · it moved away — tap it to go back"
                : intro
                  ? planDone
                    ? "intro · here comes the real thing…"
                    : "intro · tap to skip to the result"
                  : dodging
                    ? "Catch the avatar to go back"
                  : machine && stateName
                    ? hasTapMove
                      ? `${stateName} · tap the avatar`
                      : `${stateName} · tap the avatar to go back`
                    : "Tap the avatar to go back"}
      </p>
    </div>
  );
}

// ---- The intro robot as a canvas piece ----
// The agent can also put the intro robot ON THE CANVAS without
// a takeover: an empty element carrying `data-intro-bot` in the
// HTML slot is a placeholder the slot runner fills with the
// robot itself (see the hydration in the slot-runner effect) —
// the same interface robot as the boot-up intro, awake and
// hovering over its cone field, drawn with plain divs
// and spans like RobotIntro's,
// sized in % of the placeholder so it scales to whatever width
// the agent gave the piece. The attribute's value names its
// coloration (a DRAW_COLORS name; empty = home green). The
// robot is bilaterally symmetric, so the selfie un-mirror flip
// leaves it reading correctly like every other piece.
// A placeholder that carries a programmed machine
// (`data-avatar-machine`) takes the other path instead: the
// runner mounts a PlacedAvatar into it (see placedAvatarSpec),
// which runs the state-machine runtime — so the robot below is
// the no-machine rendering, exactly as it has always been.
export function introBotHTML(hex: string): string {
  const raised = "#131c14";
  // The default hover field under the robot: the hover cone
  // — little unconnected rings tapering smaller downward,
  // soft motes drifting over them, a breathing shadow
  // beneath — the same idle look the perch robot wears, in
  // plain spans. The robot hovers (overlay-hover) inside the
  // top of a slightly taller box; the field lives in the
  // strip below it, outside the bob, so the rings pulse and
  // the particles drift on their own. A ring centers itself
  // by its left edge (no translateX — the pulse animation
  // owns the transform).
  let field =
    `<span style="position:absolute;left:50%;bottom:2%;width:62%;height:5%;transform:translateX(-50%);border-radius:50%;background:${hex};opacity:.28;filter:blur(3px);animation:overlay-hover-shadow 3.2s ease-in-out infinite"></span>`;
  for (let i = 0; i < CONE_RINGS.length; i++) {
    const ring = CONE_RINGS[i];
    if (!ring) continue;
    field +=
      `<span style="position:absolute;left:${(50 - ring.htmlWidth / 2).toFixed(1)}%;bottom:${ring.htmlBottom}%;` +
      `width:${ring.htmlWidth}%;aspect-ratio:6/1;border:2px solid ${hex};border-radius:50%;` +
      `opacity:${ring.op};--c-op:${ring.op};` +
      `animation:overlay-cone-ring 2.4s ease-in-out ${(-1.2 + i * 0.3).toFixed(1)}s infinite"></span>`;
  }
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2 + particleRand(i, 1) * 0.9;
    const radius = 0.35 + particleRand(i, 2) * 0.65;
    const dur = 2.6 + particleRand(i, 3) * 2.2;
    const left = 50 + Math.cos(angle) * 40 * radius;
    const bottom = 3.5 + Math.sin(angle) * 2.6 * radius;
    const size = 2.2 + particleRand(i, 4) * 2.2;
    field +=
      `<span style="position:absolute;left:${left.toFixed(1)}%;bottom:${bottom.toFixed(1)}%;` +
      `width:${size.toFixed(1)}%;aspect-ratio:1;border-radius:50%;background:${hex};` +
      `box-shadow:0 0 6px ${hex};--p-dx:${((particleRand(i, 6) - 0.5) * 16).toFixed(1)}px;` +
      `--p-rise:14px;--p-op:${(0.45 + particleRand(i, 7) * 0.5).toFixed(2)};` +
      `animation:overlay-particle ${dur.toFixed(2)}s ease-in-out ${(-particleRand(i, 5) * dur).toFixed(2)}s infinite"></span>`;
  }
  return (
    `<div style="position:relative;width:100%;aspect-ratio:128/164">` +
    field +
    `<div style="position:absolute;left:0;right:0;top:0;height:91.5%;animation:overlay-hover 3.2s ease-in-out infinite">` +
    `<span style="position:absolute;left:50%;top:0;width:8.6%;aspect-ratio:1;transform:translateX(-50%);border-radius:50%;background:${hex};animation:track-pulse 1.6s ease-in-out infinite"></span>` +
    `<span style="position:absolute;left:50%;top:7%;width:2.4%;height:8.5%;transform:translateX(-50%);background:${hex}"></span>` +
    `<span style="position:absolute;left:0.5%;top:41%;width:4.7%;height:16%;border-radius:999px;background:${hex}"></span>` +
    `<span style="position:absolute;right:0.5%;top:41%;width:4.7%;height:16%;border-radius:999px;background:${hex}"></span>` +
    `<div style="position:absolute;left:5%;top:15.5%;width:90%;height:61%;box-sizing:border-box;border:3px solid ${hex};border-radius:22px;background:${raised};display:flex;flex-direction:column;align-items:center;justify-content:center">` +
    `<div style="width:100%;display:flex;justify-content:center;gap:17%">` +
    `<span style="display:block;width:12%;aspect-ratio:14/17;border-radius:50%;background:${hex}"></span>` +
    `<span style="display:block;width:12%;aspect-ratio:14/17;border-radius:50%;background:${hex}"></span>` +
    `</div>` +
    `<span style="display:block;width:27%;height:11%;margin-top:9%;border-bottom:3px solid ${hex};border-radius:0 0 999px 999px"></span>` +
    `</div>` +
    `<div style="position:absolute;left:50%;top:76.5%;width:50%;height:23.5%;transform:translateX(-50%);box-sizing:border-box;border:3px solid ${hex};border-top:none;border-radius:0 0 16px 16px;background:${raised};display:flex;justify-content:center">` +
    `<span style="display:block;width:13%;aspect-ratio:1;margin-top:9%;border-radius:50%;background:${hex}"></span>` +
    `</div>` +
    `</div></div>`
  );
}
