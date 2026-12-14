// Placed avatars: an avatar the agent puts on the canvas as an
// ordinary piece, its programmed machine parsed (and validated)
// off the piece's data attributes, and the PlacedAvatar that
// stands there running it. Moved verbatim from App.tsx's top
// section (2026-12-14 split).
import {
  type AvatarSpec,
  DRAW_COLORS,
} from "./app-shared";
import {
  AvatarFigure,
  type AvatarIdle,
  type AvatarMachine,
  avatarMotionClass,
  type AvatarStateDef,
  type AvatarTrigger,
  resolveAvatarIdle,
  useAvatarMachine,
  useTapBurst,
} from "./avatar";

// ---- Placed avatars: the machine, parsed off the piece ----
// An avatar the agent places on the canvas through the HTML
// slot can carry its programmed machine WITH it, as a
// `data-avatar-machine` attribute holding the machine as JSON
// (the same shape the takeover spec uses). The slot HTML is
// agent-authored text, so the JSON is validated field by field
// against the same faces, motions, triggers, and limits the
// server schema enforces; anything malformed parses to null
// and the piece runs the built-in default, exactly as a placed
// avatar with no machine at all.
const AVATAR_FACE_NAMES: ReadonlyArray<AvatarSpec["mood"]> = [
  "happy",
  "excited",
  "silly",
  "proud",
  "sleepy",
  "calm",
  "curious",
  "idle",
  "dancing",
  "dizzy",
  "angry",
  "thinking",
];
const AVATAR_MOTION_NAMES: ReadonlyArray<AvatarStateDef["motion"]> = [
  "bob",
  "bounce",
  "dance",
  "wave",
  "sway",
  "spin",
  "pulse",
  "blink",
  "still",
  "wobble",
  "tremble",
  "look",
];
const AVATAR_TRIGGER_NAMES: ReadonlyArray<AvatarTrigger> = [
  "tap",
  "timer",
  "speechEnd",
  "pinch",
  "mood",
  "drag",
  "shake",
  "tapFrenzy",
];
const AVATAR_FORM_NAMES: ReadonlyArray<AvatarSpec["form"]> = [
  "orb",
  "robot",
  "blob",
  "star",
  "ghost",
  "heart",
  "intro",
];

const AVATAR_IDLE_STYLES: ReadonlyArray<AvatarIdle["style"]> = [
  "cone",
  "motes",
  "sparks",
  "rings",
  "bubbles",
  "none",
];
const AVATAR_HOVER_FEELS: ReadonlyArray<AvatarIdle["hover"]> = [
  "gentle",
  "floaty",
  "bouncy",
  "still",
];

/** A hover-field config off agent-authored JSON (a placed
 *  piece's `data-avatar-idle`, or a machine state's `idle`),
 *  validated field by field against the same limits the
 *  server schema enforces; anything malformed parses to
 *  null and the avatar wears the default field. */
function parseAvatarIdle(v: unknown): AvatarIdle | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (
    !AVATAR_IDLE_STYLES.includes(o.style as AvatarIdle["style"]) ||
    typeof o.count !== "number" ||
    !Number.isInteger(o.count) ||
    o.count < 0 ||
    o.count > 24 ||
    !(o.color === null || (typeof o.color === "string" && o.color in DRAW_COLORS)) ||
    !AVATAR_HOVER_FEELS.includes(o.hover as AvatarIdle["hover"])
  )
    return null;
  return {
    style: o.style as AvatarIdle["style"],
    count: o.count,
    color: o.color as AvatarIdle["color"],
    hover: o.hover as AvatarIdle["hover"],
  };
}

function parseAvatarMachine(raw: string | null): AvatarMachine | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const m = v as { start?: unknown; states?: unknown; transitions?: unknown };
  if (typeof m.start !== "string" || m.start.length < 1 || m.start.length > 24)
    return null;
  if (!Array.isArray(m.states) || m.states.length < 1 || m.states.length > 10)
    return null;
  if (!Array.isArray(m.transitions) || m.transitions.length > 16) return null;
  const states: AvatarStateDef[] = [];
  for (const s of m.states as Array<Record<string, unknown>>) {
    if (!s || typeof s !== "object") return null;
    if (
      typeof s.name !== "string" ||
      s.name.length < 1 ||
      s.name.length > 24 ||
      !AVATAR_FACE_NAMES.includes(s.face as AvatarSpec["mood"]) ||
      !AVATAR_MOTION_NAMES.includes(s.motion as AvatarStateDef["motion"]) ||
      !(
        s.line === null ||
        (typeof s.line === "string" && s.line.length >= 1 && s.line.length <= 120)
      )
    )
      return null;
    states.push({
      name: s.name,
      face: s.face as AvatarStateDef["face"],
      motion: s.motion as AvatarStateDef["motion"],
      line: s.line as string | null,
      // A state's own hover field; absent or malformed = the
      // spec's field / the default look, never a broken piece.
      idle: parseAvatarIdle(s.idle),
    });
  }
  const transitions: AvatarMachine["transitions"] = [];
  for (const t of m.transitions as Array<Record<string, unknown>>) {
    if (!t || typeof t !== "object") return null;
    if (
      typeof t.from !== "string" ||
      t.from.length < 1 ||
      t.from.length > 24 ||
      typeof t.to !== "string" ||
      t.to.length < 1 ||
      t.to.length > 24 ||
      !AVATAR_TRIGGER_NAMES.includes(t.on as AvatarTrigger) ||
      !(
        t.seconds === null ||
        (typeof t.seconds === "number" &&
          Number.isInteger(t.seconds) &&
          t.seconds >= 1 &&
          t.seconds <= 120)
      ) ||
      !(
        t.mood === null ||
        AVATAR_FACE_NAMES.includes(t.mood as AvatarSpec["mood"])
      )
    )
      return null;
    transitions.push({
      from: t.from,
      to: t.to,
      on: t.on as AvatarTrigger,
      seconds: t.seconds as number | null,
      mood: t.mood as AvatarStateDef["face"] | null,
    });
  }
  return { start: m.start, states, transitions };
}

/** The spec for an avatar placed on the canvas as a piece,
 *  read off the placeholder element the agent wrote in the
 *  HTML slot: `data-avatar` names the form (any takeover form),
 *  `data-avatar-color` its coloration, `data-avatar-mood` the
 *  face it wears at rest (and the mood its machine's mood
 *  transitions match against), `data-avatar-machine` its
 *  optional programmed machine as JSON, and
 *  `data-avatar-idle` its optional hover field as JSON (the
 *  particles underneath it; absent = the default field). A `data-intro-bot`
 *  placeholder carrying a machine resolves here too, as the
 *  intro form in its named coloration. Returns null when the
 *  element is not an avatar placeholder at all. */
export function placedAvatarSpec(el: HTMLElement): AvatarSpec | null {
  const formAttr = el.getAttribute("data-avatar");
  const introColor = el.getAttribute("data-intro-bot");
  if (formAttr === null && introColor === null) return null;
  const form = AVATAR_FORM_NAMES.includes(formAttr as AvatarSpec["form"])
    ? (formAttr as AvatarSpec["form"])
    : "intro";
  const colorAttr =
    formAttr !== null ? el.getAttribute("data-avatar-color") : introColor;
  const color = (
    colorAttr && colorAttr in DRAW_COLORS ? colorAttr : "green"
  ) as AvatarSpec["color"];
  const moodAttr = el.getAttribute("data-avatar-mood");
  const mood = AVATAR_FACE_NAMES.includes(moodAttr as AvatarSpec["mood"])
    ? (moodAttr as AvatarSpec["mood"])
    : "happy";
  let idle: AvatarIdle | null = null;
  try {
    idle = parseAvatarIdle(
      JSON.parse(el.getAttribute("data-avatar-idle") ?? "null"),
    );
  } catch {
    idle = null;
  }
  return {
    form,
    color,
    mood,
    bubbles: [],
    dodge: false,
    machine: parseAvatarMachine(el.getAttribute("data-avatar-machine")),
    idle,
  };
}

// ---- A placed avatar: the agent, standing on the canvas ----
// An avatar placed as an ordinary canvas piece, rendered by
// React into the placeholder element the agent wrote in the
// HTML slot (a portal — see the slot runner, which mounts one
// of these per placeholder). It runs the SAME state-machine
// runtime as the takeover: with a programmed machine it wears
// each state's face and motion, shows the state's bubble line
// above itself while it sits in that state, names the current
// state in a small caption, and moves on tap, timer, mood,
// speech end, pinch, and tap bursts (tapFrenzy) exactly as a
// takeover avatar does. (Drag and shake never fire here: a
// placed piece sits where the agent put it — only the idle
// robot and the takeover avatar can be grabbed.)
// The one difference is the way out: a placed piece has no
// view to return to, so a tap the machine does not claim
// simply does nothing — the piece stays where the agent put
// it, and removing it is a slot edit like any other piece.
// With no machine it is the avatar at rest: the spec's mood,
// a gentle bob, no bubble, no caption — a placed avatar
// behaving exactly as placed avatars always have.
// While the app works on an ask, a placed avatar thinks
// like every other avatar: the thinking face and the "…"
// bubble (its machine's own "thinking" state when it defines
// one) — and while it does, the app's Thinking chip stays
// away, because an avatar is visibly doing the thinking.
export function PlacedAvatar({
  spec,
  pinching,
  thinking,
}: {
  spec: AvatarSpec;
  pinching: boolean;
  /** True while the app works on the user's ask: the avatar
   *  wears its thinking state (see useAvatarMachine). */
  thinking: boolean;
}) {
  const { machine, stateName, disp, dispName, fireTrigger, tryTapMove } =
    useAvatarMachine(spec, pinching, thinking);
  const noteTap = useTapBurst();
  const color = DRAW_COLORS[spec.color];
  const figureSpec: AvatarSpec = disp ? { ...spec, mood: disp.face } : spec;
  const idle = resolveAvatarIdle(spec, disp);
  const motionClass = avatarMotionClass(disp, idle);
  const line = disp?.line ?? null;
  return (
    <div className="relative flex w-full flex-col items-center">
      {line && (
        <div
          key={line}
          className="pin-card relative z-[1] mb-1 max-w-full rounded-xl border bg-[var(--surface-raised)] px-2.5 py-1.5 text-center shadow-lg"
          style={{ borderColor: color }}
        >
          <p className="text-xs font-semibold text-[var(--text)]">{line}</p>
          <span
            aria-hidden
            className="absolute -bottom-[5px] left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45 border-b border-r bg-[var(--surface-raised)]"
            style={{ borderColor: color }}
          />
        </div>
      )}
      <button
        type="button"
        aria-label={
          thinking
            ? "Avatar on the canvas, thinking"
            : machine && stateName
              ? `Avatar on the canvas, ${stateName} — tap it`
              : "Avatar on the canvas"
        }
        onClick={() => {
          // A completed tap burst outranks the single tap:
          // the machine's tapFrenzy transition gets it first.
          // (No built-in angry reaction here — a placed piece
          // has no spot of its own to hop away from; if the
          // machine does not claim the burst, it falls through
          // to the ordinary tap below.)
          if (noteTap() && fireTrigger("tapFrenzy")) return;
          // The machine gets the tap first, same as the
          // takeover; a tap it does not claim leaves the
          // piece exactly where it is.
          tryTapMove();
        }}
        className={`${motionClass} block w-full cursor-pointer outline-none [&_svg]:h-auto [&_svg]:w-full`}
      >
        <AvatarFigure spec={figureSpec} idle={idle} />
      </button>
      {((machine && stateName) || thinking) && dispName && (
        <p className="mt-0.5 font-mono text-[10px] text-[var(--dim)]">
          {dispName}
        </p>
      )}
    </div>
  );
}
