// The boot-up intro: retro sound effects, the hover field as
// plain divs, and RobotIntro — the interface robot waking,
// showing off its tools, and assembling its first interface.
// Moved verbatim from App.tsx's top section (2026-12-14 split).
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  speakVoice,
  stopVoice,
} from "./voice";
import { particleRand } from "./app-shared";
import {
  WallpaperLayer,
  type WallpaperSpec,
} from "./wallpaper";
import { CONE_RINGS } from "./avatar";

// ---- Retro sound effects for the intro ----
// Tiny 8-bit blips synthesized with Web Audio: square-wave notes
// with a fast decay — the classic boot-up / power-up / coin
// vocabulary. No audio files, nothing persisted. The context can
// only actually sound once the browser allows audio (a user
// gesture — the same rule the voice slot lives by); until then
// the notes simply stay silent and the intro is visual only.
function sfxNote(
  ctx: AudioContext,
  freq: number,
  delay: number,
  dur: number,
  opts?: { vol?: number; slideTo?: number },
): void {
  if (ctx.state !== "running") return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "square";
  osc.frequency.setValueAtTime(freq, t0);
  if (opts?.slideTo) {
    osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t0 + dur);
  }
  const vol = opts?.vol ?? 0.04;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

// ---- Intro animation: the interface robot boots up ----
// Shown once per session, over the stage, the moment the app
// opens — before anything else. The agent here IS an interface
// robot (it builds interfaces on demand), so the intro is the
// robot booting up, saying hello, dancing through a few of its
// tools, and then assembling its first little interface: boot
// dots light (with a retro blip each), the robot wakes and
// speaks its greeting through the voice slot — Muse's voice,
// like every other spoken reply — over a power-up jingle, then
// it does a slight little dance while a timer, a game, and a
// card pop in beside it, a chirp at each shift, showing off
// what it can do before it settles and the card, star, and
// button pop into place around it inside a dashed frame. The
// whole thing runs about seven seconds and fades out on its
// own; any tap (or Enter/Space while it is focused) ends the
// show early and settles the robot straight onto its perch —
// the hint says "settle in", not "skip", because the robot
// stays either way — and settling early stops the voice and
// the sound effects with it. Pure client chrome — no action, nothing
// persisted — and it lives only in App state, so camera
// restarts and agent passes never replay it; a fresh app open
// is a fresh session.

// The dance steps: the tool the robot shows off at each beat,
// where its chip pops in (a null glyph renders the mini card
// instead of an emoji), and the bubble line that goes with it.
const INTRO_TOOLS: ReadonlyArray<{
  glyph: string | null;
  label: string;
  spot: string;
}> = [
  { glyph: "⏱️", label: "I can run a timer!", spot: "right-4 top-5" },
  { glyph: "🎮", label: "I can play a game!", spot: "left-4 top-5" },
  { glyph: null, label: "I can build cards and screens!", spot: "right-4 top-5" },
];

/** The default hover field as plain divs, for the boot-up
 *  robot (the SVG avatars draw theirs in AvatarHoverField):
 *  the cartoon hover cone — little unconnected rings
 *  tapering smaller downward under it, soft motes drifting
 *  over them and a breathing shadow beneath — so it floats
 *  from the moment it wakes and settles onto its perch
 *  already hovering. */
function HoverParticles({ color }: { color: string }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute left-1/2 top-full mt-1 h-9 w-[150px] -translate-x-1/2"
    >
      <div
        className="ov-hover-shadow absolute left-1/2 top-2 h-2.5 w-24 -translate-x-1/2 rounded-full blur-[3px]"
        style={{ background: color }}
      />
      {CONE_RINGS.map((ring, i) => (
        <span
          key={i}
          className="ov-cone-ring absolute left-1/2 -translate-x-1/2 rounded-full"
          style={
            {
              top: ring.top,
              width: ring.width,
              height: ring.width * 0.17,
              border: `2px solid ${color}`,
              opacity: ring.op,
              animationDelay: `${-1.2 + i * 0.3}s`,
              "--c-op": ring.op,
            } as CSSProperties
          }
        />
      ))}
      {Array.from({ length: 12 }, (_, i) => {
        const angle = (i / 12) * Math.PI * 2 + particleRand(i, 1) * 0.9;
        const radius = 0.35 + particleRand(i, 2) * 0.65;
        const dur = 2.6 + particleRand(i, 3) * 2.2;
        const size = 3 + particleRand(i, 4) * 3.5;
        return (
          <span
            key={i}
            className="ov-particle absolute rounded-full"
            style={
              {
                left: `${50 + Math.cos(angle) * 42 * radius}%`,
                top: `${45 + Math.sin(angle) * 38 * radius}%`,
                width: size,
                height: size,
                background: color,
                boxShadow: `0 0 6px ${color}`,
                animationDuration: `${dur}s`,
                animationDelay: `${-particleRand(i, 5) * dur}s`,
                "--p-dx": `${(particleRand(i, 6) - 0.5) * 16}px`,
                "--p-rise": "15px",
                "--p-op": 0.45 + particleRand(i, 7) * 0.5,
              } as CSSProperties
            }
          />
        );
      })}
    </div>
  );
}

export function RobotIntro({
  onDone,
  voiceOn,
  wallpaper,
}: {
  onDone: () => void;
  voiceOn: boolean;
  /** The intro's wallpaper (see WallpaperLayer): raining
   *  ones and zeros by default, restyled only when the user
   *  asked the agent to change it. */
  wallpaper: WallpaperSpec;
}) {
  const [phase, setPhase] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const sfxRef = useRef<AudioContext | null>(null);
  const greetedRef = useRef(false);

  const later = useCallback((ms: number, fn: () => void) => {
    timersRef.current.push(window.setTimeout(fn, ms));
  }, []);

  // Stop every scheduled beat and close the sound-effects
  // context, so nothing keeps chirping after the intro ends.
  const stopSounds = useCallback(() => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
    const ctx = sfxRef.current;
    sfxRef.current = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }, []);

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    stopSounds();
    // Settling early (or the natural end) also cuts the greeting short
    // if it is still speaking or still rendering.
    stopVoice();
    setLeaving(true);
    window.setTimeout(onDone, 320);
  }, [onDone, stopSounds]);

  // The sound-effects context: created once for the intro and
  // closed when it ends. resume() is attempted right away; if
  // the browser holds it suspended until a gesture, the notes
  // just stay silent (sfxNote checks the state before playing).
  useEffect(() => {
    let ctx: AudioContext | null = null;
    try {
      const AC =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AC) {
        ctx = new AC();
        sfxRef.current = ctx;
        void ctx.resume().catch(() => undefined);
      }
    } catch {
      ctx = null;
    }
    return () => {
      if (sfxRef.current === ctx) sfxRef.current = null;
      if (ctx) void ctx.close().catch(() => undefined);
    };
  }, []);

  // The show's cue sheet: phases and sound effects on one
  // timeline. Boot blips at 0.2–0.7s, wake + greeting +
  // power-up jingle at 1.1s, the dance (three tool shifts,
  // a chirp each) from 2.8s to 5.8s, the settle jingle as the
  // interface assembles at 5.8s, and the fade at 7.2s.
  useEffect(() => {
    const sfx = (fn: (ctx: AudioContext) => void) => () => {
      const ctx = sfxRef.current;
      if (ctx) fn(ctx);
    };
    later(180, sfx((c) => sfxNote(c, 392, 0, 0.09)));
    later(430, sfx((c) => sfxNote(c, 523, 0, 0.09)));
    later(680, sfx((c) => sfxNote(c, 659, 0, 0.1)));
    later(1100, () => setPhase(1));
    later(
      1100,
      sfx((c) => {
        sfxNote(c, 523, 0, 0.1);
        sfxNote(c, 659, 0.09, 0.1);
        sfxNote(c, 784, 0.18, 0.1);
        sfxNote(c, 1047, 0.27, 0.24);
      }),
    );
    later(2800, () => setPhase(2));
    later(2800, sfx((c) => sfxNote(c, 587, 0, 0.15, { slideTo: 880 })));
    later(3800, () => setPhase(3));
    later(3800, sfx((c) => sfxNote(c, 698, 0, 0.15, { slideTo: 1047 })));
    later(4800, () => setPhase(4));
    later(4800, sfx((c) => sfxNote(c, 784, 0, 0.15, { slideTo: 1175 })));
    later(5800, () => setPhase(5));
    later(
      5800,
      sfx((c) => {
        sfxNote(c, 784, 0, 0.09);
        sfxNote(c, 1047, 0.08, 0.2);
      }),
    );
    later(7200, finish);
    return () => {
      for (const t of timersRef.current) window.clearTimeout(t);
      timersRef.current = [];
    };
  }, [finish, later]);

  // The greeting: spoken once, as the robot wakes, through the
  // voice slot in Muse's voice. Silent on failure — before the
  // first tap the browser may still refuse autoplay, and the
  // same line is already up in the speech bubble.
  useEffect(() => {
    if (phase !== 1 || greetedRef.current) return;
    greetedRef.current = true;
    if (voiceOn) {
      speakVoice("Hi! I'm your interface robot.", { silent: true });
    }
  }, [phase, voiceOn]);

  const awake = phase >= 1;
  const dancing = phase >= 2 && phase <= 4;
  const tool = dancing ? INTRO_TOOLS[phase - 2] : undefined;
  // Asleep the robot is dim grey-green; awake it lights up in
  // the app's neon green. The color swap transitions smoothly.
  const line = awake ? "var(--accent)" : "var(--dim)";
  const bubble =
    phase === 1
      ? "Hi! I'm your interface robot."
      : tool
        ? tool.label
        : phase >= 5
          ? "Ask me to build something — I'll put it right here."
          : null;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Tap to settle the robot in"
      onClick={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          finish();
        }
      }}
      className="absolute inset-0 z-[26] flex cursor-pointer flex-col items-center justify-center overflow-hidden bg-[var(--bg)] px-6 outline-none transition-opacity duration-300"
      style={{ opacity: leaving ? 0 : 1 }}
    >
      {/* The intro's wallpaper, behind the whole show. */}
      <WallpaperLayer spec={wallpaper} />
      <div className="relative z-10 flex flex-col items-center">
      {/* Speech bubble: appears when the robot wakes, and its
          line changes as the dance shows off each tool and when
          the pieces land. Keyed by phase so each new line pops
          in with the pin-card animation. The fixed-height slot
          keeps the robot from jumping when the bubble appears. */}
      <div className="flex h-20 items-end justify-center">
        {awake && bubble && (
          <div
            key={phase}
            className="pin-card relative max-w-[280px] rounded-2xl border border-[var(--accent-dim)] bg-[var(--surface-raised)] px-4 py-2.5 text-center shadow-lg"
          >
            <p className="text-base font-semibold text-[var(--text)]">
              {bubble}
            </p>
            <span
              aria-hidden
              className="absolute -bottom-[7px] left-1/2 h-3.5 w-3.5 -translate-x-1/2 rotate-45 border-b border-r border-[var(--accent-dim)] bg-[var(--surface-raised)]"
            />
          </div>
        )}
      </div>

      {/* The little stage the robot dances on and then
          assembles its first interface on: during the dance a
          tool chip pops in beside it with a couple of music
          notes; at the settle a dashed frame draws in and the
          card, star, and button pop into place around it. */}
      <div className="relative mt-2 h-[248px] w-[300px] max-w-full">
        {dancing && tool && (
          <div
            key={`tool-${phase}`}
            aria-hidden
            className={`intro-piece absolute ${tool.spot}`}
          >
            {tool.glyph ? (
              <span className="ov-bob block text-6xl">{tool.glyph}</span>
            ) : (
              <div className="w-[84px] rounded-lg border border-[var(--accent-dim)] bg-[var(--surface-raised)] p-2 shadow-lg">
                <div className="h-2 w-10 rounded bg-[var(--accent)]" />
                <div className="mt-1.5 h-1.5 w-full rounded bg-[var(--border)]" />
                <div className="mt-1 h-1.5 w-3/4 rounded bg-[var(--border)]" />
              </div>
            )}
          </div>
        )}
        {dancing && (
          <>
            <span
              aria-hidden
              className="intro-piece absolute bottom-6 left-5 text-2xl text-[var(--accent)]"
            >
              ♪
            </span>
            <span
              aria-hidden
              className="intro-piece absolute bottom-10 right-6 text-3xl text-[var(--accent)]"
              style={{ animationDelay: "150ms" }}
            >
              ♫
            </span>
          </>
        )}
        {phase >= 5 && (
          <div
            aria-hidden
            className="intro-frame absolute inset-0 rounded-3xl border-2 border-dashed border-[var(--accent-dim)]"
          />
        )}
        {phase >= 5 && (
          <>
            <div
              aria-hidden
              className="intro-piece absolute left-3 top-4 w-[74px] rounded-lg border border-[var(--accent-dim)] bg-[var(--surface-raised)] p-2 shadow-lg"
              style={{ animationDelay: "60ms" }}
            >
              <div className="h-2 w-9 rounded bg-[var(--accent)]" />
              <div className="mt-1.5 h-1.5 w-full rounded bg-[var(--border)]" />
              <div className="mt-1 h-1.5 w-3/4 rounded bg-[var(--border)]" />
            </div>
            <div
              aria-hidden
              className="intro-piece absolute right-3 top-3"
              style={{ animationDelay: "220ms" }}
            >
              <span className="ov-bob block text-4xl">⭐</span>
            </div>
            <div
              aria-hidden
              className="intro-piece absolute bottom-4 right-4 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-bold text-black shadow-lg"
              style={{ animationDelay: "380ms" }}
            >
              Tap me!
            </div>
          </>
        )}

        {/* The robot itself: antenna, ears, eyes, mouth, and a
            little body with a chest light — plain shapes in
            the app's own neon-on-dark style. It hovers once
            awake — the cone of tapering rings and drifting
            motes under it, the default idle look — and dances while it shows
            off its tools. */}
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className="intro-bot relative">
            <div
              className={
                dancing
                  ? "intro-dance flex flex-col items-center"
                  : awake
                    ? "ov-hover flex flex-col items-center"
                    : "flex flex-col items-center"
              }
            >
              <span
                aria-hidden
                className="block h-2.5 w-2.5 rounded-full transition-colors duration-500"
                style={{
                  background: line,
                  animation: awake
                    ? "track-pulse 1.6s ease-in-out infinite"
                    : undefined,
                }}
              />
              <span
                aria-hidden
                className="block h-3 w-[3px] transition-colors duration-500"
                style={{ background: line }}
              />
              <div
                className="relative flex h-[92px] w-[116px] items-center justify-center rounded-[24px] border-2 bg-[var(--surface-raised)] shadow-lg transition-colors duration-500"
                style={{ borderColor: line }}
              >
                <span
                  aria-hidden
                  className="absolute -left-[9px] top-1/2 h-6 w-[6px] -translate-y-1/2 rounded-full transition-colors duration-500"
                  style={{ background: line }}
                />
                <span
                  aria-hidden
                  className="absolute -right-[9px] top-1/2 h-6 w-[6px] -translate-y-1/2 rounded-full transition-colors duration-500"
                  style={{ background: line }}
                />
                <div className="flex flex-col items-center gap-2.5">
                  <div
                    className={
                      awake
                        ? "intro-eyes flex items-center gap-5"
                        : "flex items-center gap-5"
                    }
                  >
                    <span
                      aria-hidden
                      className="block h-4 w-3.5 rounded-full transition-all duration-300"
                      style={{
                        background: line,
                        transform: awake ? undefined : "scaleY(0.18)",
                      }}
                    />
                    <span
                      aria-hidden
                      className="block h-4 w-3.5 rounded-full transition-all duration-300"
                      style={{
                        background: line,
                        transform: awake ? undefined : "scaleY(0.18)",
                      }}
                    />
                  </div>
                  {awake ? (
                    <span
                      aria-hidden
                      className="block h-3 w-8 rounded-b-full border-b-[3px] transition-colors duration-500"
                      style={{ borderColor: line }}
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="block h-[3px] w-6 rounded-full transition-colors duration-500"
                      style={{ background: line }}
                    />
                  )}
                </div>
              </div>
              <div
                className="flex h-9 w-16 items-start justify-center rounded-b-2xl border-2 border-t-0 pt-1.5 transition-colors duration-500"
                style={{ borderColor: line }}
              >
                <span
                  aria-hidden
                  className="block h-2 w-2 rounded-full transition-colors duration-500"
                  style={{ background: line }}
                />
              </div>
            </div>
            {awake && <HoverParticles color={line} />}
          </div>
        </div>
      </div>

      {/* Boot line while it wakes; the settle-in hint after. */}
      {phase === 0 ? (
        <p className="mt-4 flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-[var(--dim)]">
          Booting up
          <span className="flex gap-1">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                aria-hidden
                className="intro-boot-dot inline-block h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                style={{ animationDelay: `${i * 220}ms` }}
              />
            ))}
          </span>
        </p>
      ) : (
        <p className="mt-4 font-mono text-xs uppercase tracking-widest text-[var(--dim)]">
          Tap anywhere to settle in
        </p>
      )}
      </div>
    </div>
  );
}
