// The avatar / show schemas: the agent appearing in person —
// its face, idle hover, state machine, intro performance and
// closing. Shared by the canvas passes and the quick lane.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { z } from "../sdk-shim";
import { drawColor } from "./shared";

// ---- Avatar takeovers: the agent takes the stage ----
// Besides answering on the canvas, the agent can sometimes
// answer AS an avatar: it returns this spec and the app
// transitions the whole screen to a big animated avatar of the
// agent's choosing, which delivers the reply (the narration
// line is its speech bubble; the voice slot is its spoken
// voice). The agent picks the avatar to fit the moment — the
// circumstances and the emotion of the reply: `form` is the
// shape (the orb is the default placeholder self; robot, blob,
// star, ghost, and heart are the other shapes it can wear, and
// `intro` is the interface robot from the app's boot-up intro —
// its true self, the very robot that greets the user when the
// app opens), `color` its coloration, `mood` the face it
// makes. `bubbles`
// are up to 3 extra short chat bubbles that pop in around it —
// a joke's second beat, a PS, a little aside. `dodge` is play:
// when true, the avatar hops away from the user's first few
// taps ("hey, look what I can do!") before settling and
// letting itself be tapped — the client caps the hops, so the
// tap that sends it away always lands eventually; the avatar
// can never block the user's way back. Null = no takeover
// (the common case — most replies stay on the canvas).
//
// THE STATE MACHINE (`machine`, optional): every avatar runs
// a little state machine — named states (each a face + a
// motion + an optional bubble line of its own) and transitions
// that move between them when a trigger fires: the user taps
// the avatar ("tap"), time passes in a state ("timer", with
// `seconds`), the reply's own mood matches ("mood", with the
// `mood` to match), the spoken line finishes playing
// ("speechEnd"), the user pinches thumb-to-finger in front
// of the camera ("pinch"), or the user's hands get physical
// with the avatar: they drag it around the stage and drop it
// ("drag"), shake it mid-drag with a fast back-and-forth
// ("shake"), or tap it over and over in a burst ("tapFrenzy").
// The agent may program the machine
// for a takeover — custom states and rules fitted to the
// moment (idle → wave on tap → dance on a happy reply →
// sleepy after ten quiet seconds) — or leave `machine` null
// and the avatar runs its built-in default: one state wearing
// the spec's mood, bobbing, tap to go back, exactly as it
// always behaved. The client guarantees the way back whatever
// the machine says: dodge hops still play first when `dodge`
// is set, a tap in a state with no tap transition sends the
// avatar away as usual, and tap-driven moves are capped, so a
// looping machine can never trap the user on the stage.
// The physical play is built into the two avatars the user
// can grab — the idle intro robot on its perch and the
// takeover avatar: both follow the finger when dragged and
// stay where dropped, a shake makes them dizzy (swirly eyes,
// a wobble, a dizzy bubble line, then recovery to idle), and a
// burst of taps makes them angry (angry face, an annoyed line)
// and hop away to a new spot before calming down. The idle
// robot's built-in machine carries those as real states
// (drag / dizzy / angry); on a takeover they play as built-in
// reactions whenever the programmed machine does not claim
// the "shake" / "tapFrenzy" trigger itself.
//
// THE HOVER (`idle`, optional): the avatar floats — little
// particles drift underneath it on its own field, and its
// at-rest bob is a hover, not a bounce. The default look
// (the cartoon hover cone — soft motes plus little
// unconnected rings tapering smaller downward, in the
// avatar's own color, a gentle hover) is
// set out of the box and is what plays whenever `idle` is
// null; the agent customizes it only when the moment calls
// for a different field — sparks and a bouncier hover for a
// celebration, slow bubbles for a sleepy state, no particles
// and a still hover for something serious. It can be set on
// the whole spec (the avatar's field wherever it appears) or
// on a single state (that state's field while it sits there,
// overriding the spec's), so an idle state can carry its own
// look inside a machine.
//
// THINKING IS A STATE TOO: while a pass is working on the
// user's ask, the avatar on screen (the idle robot, a
// takeover, a placed piece) visibly thinks — it wears its
// thinking state: the "thinking" face and a "…" bubble —
// and the green Thinking chip over the stage appears only
// when NO avatar is on screen to think with. The app drives
// it, not a transition: if the machine defines a state named
// "thinking", that state is the look worn while the app
// works; otherwise a built-in thinking look (thinking face,
// the "look" motion, a "…" line) plays over the machine's
// current state, and the machine resumes untouched when the
// reply lands — a takeover then delivers (speaks) the reply
// as it always has.
export const avatarFace = z.enum([
  "happy",
  "excited",
  "silly",
  "proud",
  "sleepy",
  "calm",
  "curious",
  // Two faces a state wears that a plain reply mood never
  // needed: the neutral at-rest face, and the dancing face
  // (closed happy eyes, open grin, music notes).
  "idle",
  "dancing",
  // The playful-physical faces: dizzy (spiral eyes, wavy
  // mouth — the shake reaction) and angry (slanted brows, a
  // frown — the tapped-too-many-times reaction).
  "dizzy",
  "angry",
  // The thinking face: eyes cast up, a hand-on-chin thinker
  // look. The app wears it itself — while a pass is working
  // on the user's ask, the avatar on screen shows its
  // thinking state (this face, a "…" bubble) instead of the
  // green Thinking chip; a machine may also name it, and a
  // machine state NAMED "thinking" is the look the app wears
  // while it works.
  "thinking",
]);

// The hover field under the avatar (see the note above):
// what drifts underneath it, how much of it, in what color,
// and how the at-rest bob feels. Null anywhere it appears =
// the default look: the cone, a dozen motes over its rings,
// the avatar's own color, a gentle hover.
export const avatarIdle = z.object({
  // "cone" the cartoon hover (the default): soft motes over
  // little unconnected rings that taper smaller downward,
  // sketching a wireframe cone; "motes" the soft glowing
  // dots alone, "sparks" little four-point glints, "rings"
  // expanding ripples on the field, "bubbles" slow hollow
  // circles rising, "none" no particles at all.
  style: z.enum(["cone", "motes", "sparks", "rings", "bubbles", "none"]),
  // How many particles drift under it (0 = no particles;
  // the cone's rings stay, so cone at 0 is the bare cone).
  count: z.number().int().min(0).max(24),
  // The particles' coloration; null = the avatar's own color.
  color: drawColor.nullable(),
  // The hover feel of the at-rest bob: "gentle" (the
  // default), "floaty" (slow, high, drifting), "bouncy"
  // (springy, playful), "still" (no bob — it hangs there).
  hover: z.enum(["gentle", "floaty", "bouncy", "still"]),
});

export const avatarStateDef = z.object({
  name: z.string().min(1).max(24),
  face: avatarFace,
  motion: z.enum([
    "bob",
    "bounce",
    "dance",
    "wave",
    "sway",
    "spin",
    "pulse",
    "blink",
    "still",
    // The playful-physical motions: "wobble" is the woozy
    // dizzy rock; "tremble" is the fast, tight angry shake.
    "wobble",
    "tremble",
    // The thinking motion: a slow side-to-side look, like
    // the avatar is turning the question over.
    "look",
  ]),
  // A line of its own for the speech bubble while the avatar
  // is in this state; null = the reply's line stays up.
  line: z.string().min(1).max(120).nullable(),
  // This state's own hover field (see avatarIdle), worn
  // while the avatar sits in this state and overriding the
  // spec's. Null = the spec's field, or the default look.
  idle: avatarIdle.nullable().default(null),
});

export const avatarTransitionDef = z.object({
  from: z.string().min(1).max(24),
  to: z.string().min(1).max(24),
  // "drag" / "shake" / "tapFrenzy" are the physical triggers:
  // the user dragged the avatar and dropped it somewhere new,
  // shook it mid-drag, or tapped it in a fast burst. They fire
  // on the avatars the user can grab (the idle robot and
  // takeovers); a placed piece can be tap-frenzied but not
  // dragged, so "drag" / "shake" simply never fire there.
  on: z.enum([
    "tap",
    "timer",
    "speechEnd",
    "pinch",
    "mood",
    "drag",
    "shake",
    "tapFrenzy",
  ]),
  // For "timer": how long the avatar sits in `from` before
  // moving on. Null on every other trigger.
  seconds: z.number().int().min(1).max(120).nullable(),
  // For "mood": the reply mood that fires the move. Null on
  // every other trigger.
  mood: avatarFace.nullable(),
});

export const avatarMachine = z.object({
  start: z.string().min(1).max(24),
  states: z.array(avatarStateDef).min(1).max(10),
  transitions: z.array(avatarTransitionDef).max(16),
});

export const avatarSpec = z.object({
  form: z.enum(["orb", "robot", "blob", "star", "ghost", "heart", "intro"]),
  color: drawColor,
  mood: avatarFace,
  bubbles: z.array(z.string().min(1).max(120)).max(3),
  dodge: z.boolean(),
  machine: avatarMachine.nullable(),
  // The avatar's hover field (see avatarIdle): the particles
  // drifting underneath it and the feel of its at-rest bob.
  // Null = the default look, set out of the box; a state's
  // own `idle` overrides this while that state plays.
  idle: avatarIdle.nullable().default(null),
});

// ---- The show response: an intro, then the work ----
// A placement reply may open as a little show (see SHOW_GUIDE):
// the agent returns this intro — a SHORT line plus an avatar
// carrying a MOVEMENT PLAN (its state machine, choreographed
// fresh for the ask) — and the app performs the intro FIRST:
// the avatar runs its plan and says the line (spoken aloud;
// the line is also the short answer that lands in the chat
// bubble at once). HOW FAR the performance travels is the
// intro's `mode`, chosen fresh each time: "stay" — the robot
// performs right where it sits, no travel at all; "drift" —
// it inches a little way from its spot, grows a touch, and
// lingers there while it performs, then settles back; "stage"
// — the full trip to the middle of the screen at full size,
// now a slow, lingering glide rather than a quick jump. The
// intro is its OWN task: an intro pass carries nothing of the
// job itself — the job goes back in the pass's `steps`, and
// the moment the intro wraps up (the user taps the avatar
// away, the plan reaches its final state — a state with no
// outgoing transitions — and the avatar steps aside on its
// own, or a hard cap ends a looping plan) the app runs the
// job as a separate pass, its own inquiry, and the build
// lands from THAT pass. Null = no intro (the common case):
// the reply lands all at once, exactly as it always has. An
// intro is an alternative to an avatar takeover on the same
// pass, never a companion to one — the intro is the everyday
// opening bow; the takeover stays the rare in-person moment.
export const introSpec = z.object({
  // The easy short response: what the agent heard and what's
  // coming, one or two short sentences, written to be spoken.
  line: z.string().min(1).max(240),
  // How far the performance travels (see SHOW_GUIDE): "stay"
  // performs in place, "drift" inches over and lingers,
  // "stage" takes the full trip to the middle of the screen.
  // Defaults to "stage" when left out, so a plan written
  // without it still lands the way intros always have.
  mode: z.enum(["stay", "drift", "stage"]).default("stage"),
  // The avatar performing the intro, with the movement plan
  // in its machine: two to four states chained by timers,
  // ending in a state with no outgoing transitions.
  avatar: avatarSpec,
});

// ---- The show response's closing: the avatar answers again ----
// When the job an intro opened completes, the completing pass
// returns this closing — a SHORT line plus a TINY avatar plan —
// and the app has the robot perform it IN PLACE, wherever it
// sits, the moment the build lands, speaking the line aloud:
// the intro opens the interaction, the build delivers it, the
// closing answers it. A LOOK seals the same way (2026-12-12,
// the owner: the recreation landed but the avatar never hosted
// it — it sat idle while the window appeared): the app plays
// a small opening reaction while it looks, and the look pass
// returns a closing presenting what it saw. The handler only
// lets a closing through where a host beat is owed — the
// final step of a chain that opened with an intro (or with a
// look), or a look pass that completes its ask — and when
// the agent forgets one there, the handler supplies the
// small fallback below, so the seal happens either way: the
// host reaction is foundation, not the agent's choice to skip.
export const closingSpec = z.object({
  // The closing line: "here it is", in one or two short
  // sentences, written to be spoken.
  line: z.string().min(1).max(240),
  // The avatar performing the closing, with a tiny plan in
  // its machine: one or two states (a bounce, a wave, a proud
  // present), ending in a state with no outgoing transitions.
  avatar: avatarSpec,
});

/** The foundation's own closing, supplied by the handler when
 *  a host beat is owed (an intro-opened job completing, a
 *  look landing) and the agent returned none: the intro
 *  robot, in place, a proud wave settling to a happy bob,
 *  saying the agent's own spoken line (its voice slot, else
 *  its narration) so nothing it meant to say is lost — only
 *  the presenting was missing, and this supplies exactly
 *  that. Small on purpose: a seal, not a second show. */
export function fallbackClosing(
  voice: string | undefined,
  narration: string,
): z.infer<typeof closingSpec> {
  const raw = (voice?.trim() || narration.trim() || "Here it is!")
    .replace(/\s+/g, " ")
    .trim();
  const line =
    raw.length <= 240
      ? raw
      : `${raw.slice(0, 237).replace(/\s+\S*$/, "")}…`;
  return {
    line,
    avatar: {
      form: "intro",
      color: "green",
      mood: "proud",
      bubbles: [],
      dodge: false,
      idle: null,
      machine: {
        start: "present",
        states: [
          { name: "present", face: "proud", motion: "wave", line: null, idle: null },
          { name: "settle", face: "happy", motion: "bob", line: null, idle: null },
        ],
        transitions: [
          { from: "present", to: "settle", on: "timer", seconds: 1, mood: null },
        ],
      },
    },
  };
}
