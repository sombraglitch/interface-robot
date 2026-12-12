// Noticing — the reaction foundation (step 1 of the scanner
// build the owner outlined 2026-12-11: react first, scanner app
// template next, minimize-and-label with autonomous tabs after
// that).
//
// The camera notices ANYTHING — an object entering the feed or
// being held up to it — and the avatar gets prompted to react:
// it turns toward the thing, shows a bubble line, and names
// what it sees. This module is the noticing half, kept pure
// and separate so the later steps can build on the same
// "something was noticed" event: feed it the merged detections
// (object detector first, edge fallback — the same candidates
// the rectangle tracker eats) and it answers, at most once per
// cooldown, with the one thing that is genuinely NEW.
//
// What counts as new is the whole design. A room is full of
// things the edge detector can box; reacting to the furniture
// would be noise, not noticing. So:
//
//   BASELINE — for the first couple of seconds after the feed
//   starts (or the watcher resets), everything seen is the
//   scene as it stands: inventory, not news. Only what shows
//   up AFTER the baseline can be noticed. A scene change (the
//   camera swings to a new room and everything is suddenly
//   "new" at once) re-baselines the same way instead of
//   firing a reaction at the whole room.
//
//   ENTERED — a thing that appears after the baseline and
//   PERSISTS (about two-thirds of a second of steady
//   detection, longer for an unnamed edge box) is noticed.
//   Flicker never reacts.
//
//   HELD UP — a known thing brought close to the camera grows
//   fast against its settled size; that growth is noticed
//   too, even though the thing was already in the scene. If
//   EVERYTHING grows at once the camera moved, not the thing,
//   and nothing reacts.
//
//   COOLDOWNS — one reaction at a time, a few seconds apart at
//   least; the same label does not re-react for a while (the
//   cup put down and picked back up is not news twice), and
//   unnamed things — the noisiest source — wait longest
//   between reactions.
//
// The watcher never invents a name: a labeled detection
// carries the detector's label, an edge-only box carries
// null, and naming that one is the agent's job (the
// reactToNoticed pass reads a crop of the box). The local
// line below is the instant reaction — what the bubble says
// the moment the thing is noticed, before the agent's naming
// lands.

import { iou, type Box, type Detection } from "./tracker";

export type NoticeReason = "entered" | "held-up";

/** One noticed thing: the event the avatar reacts to, and the
 *  seed the later scanner steps will lock onto. Box and center
 *  are in processing-frame coordinates (the same space the
 *  tracker rectangles live in); center is also given as frame
 *  fractions so the avatar can turn toward it. */
export interface NoticedThing {
  /** The watcher's own id for this thing (stable while it
   *  stays in view; the reaction uses it to ignore stale
   *  naming results). */
  id: number;
  /** The detector's name for it ("cup", "person"), or null
   *  when only the edge fallback saw it — unnamed until the
   *  agent reads its crop. */
  label: string | null;
  box: Box;
  /** Box center as frame fractions, 0–1, unmirrored. */
  center: { x: number; y: number };
  /** Box area as a fraction of the frame. */
  areaFrac: number;
  reason: NoticeReason;
  /** When it was noticed (the update's `now`). */
  at: number;
}

interface NoticeEntry {
  id: number;
  box: Box;
  label: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  hits: number;
  /** Part of the scene as it stands — baseline inventory, or
   *  a thing already reacted to. Baseline things are never
   *  "entered" news; they can still be held up. */
  baseline: boolean;
  /** The size this thing sits at when nothing is happening,
   *  for held-up growth. Adapts slowly so camera drift and a
   *  thing settling do not read as growth. */
  settledArea: number;
  /** Held-up growth is armed; firing disarms it until the
   *  thing shrinks back toward its settled size. */
  growthArmed: boolean;
  reactedAt: number | null;
}

// The scene-settling window after a start/reset/scene change.
const BASELINE_MS = 2200;
// How long a new thing must persist before it is news. An
// unnamed edge box — the flickeriest source — must persist
// longer than a detector-labeled thing.
const PERSIST_MS = 650;
const UNKNOWN_PERSIST_MS = 1000;
const MIN_HITS = 3;
// A thing unseen this long has left the scene (the tracker's
// coast window, matched on purpose).
const EXPIRE_MS = 2600;
// Reaction pacing: a global floor between reactions, a longer
// one between unnamed reactions, and how long the same label
// stays un-news after reacting once.
const GLOBAL_COOLDOWN_MS = 6000;
const UNKNOWN_COOLDOWN_MS = 12000;
const LABEL_SUPPRESS_MS = 25000;
// Held-up growth: this multiple of the settled area, at a
// size worth reacting to.
const GROWTH_MULTIPLE = 2.2;
const GROWTH_MIN_AREA_FRAC = 0.02;
// Size sanity for an entered thing: specks and frame-filling
// washes are not things being shown to the camera.
const MIN_AREA_FRAC = 0.006;
const UNKNOWN_MIN_AREA_FRAC = 0.01;
const MAX_AREA_FRAC = 0.55;
const PERSON_MAX_AREA_FRAC = 0.65;

export class NoticeWatcher {
  private entries: NoticeEntry[] = [];
  private nextId = 1;
  private baselineUntil: number | null = null;
  private lastReactionAt = Number.NEGATIVE_INFINITY;
  private lastUnknownReactionAt = Number.NEGATIVE_INFINITY;
  private labelReactedAt = new Map<string, number>();
  /** How many reactions have fired since the last reset —
   *  the local line rotates on it so repeats vary. */
  reactionCount = 0;

  /** Forget the scene: the next feed starts from a fresh
   *  baseline (camera start, lens flip, toggle off/on). */
  reset(): void {
    this.entries = [];
    this.baselineUntil = null;
    this.lastReactionAt = Number.NEGATIVE_INFINITY;
    this.lastUnknownReactionAt = Number.NEGATIVE_INFINITY;
    this.labelReactedAt.clear();
    this.reactionCount = 0;
  }

  /**
   * Feed one frame of merged detections (processing-frame
   * coordinates, frameW × frameH) at time `now` (ms, any
   * monotonic clock). Returns the one thing noticed this
   * frame, or null — almost always null; noticing is an
   * event, not a stream.
   */
  update(
    detections: Detection[],
    frameW: number,
    frameH: number,
    now: number,
  ): NoticedThing | null {
    if (frameW <= 0 || frameH <= 0) return null;
    const frameArea = frameW * frameH;
    if (this.baselineUntil == null) {
      this.baselineUntil = now + BASELINE_MS;
    }
    const inBaseline = now < this.baselineUntil;

    // Match detections to known entries: overlap first, then
    // center distance, the tracker's own matching shape. A
    // label conflict (both named, differently) only matches
    // on strong overlap — the detector changing its mind
    // about the same box, not two things swapping places.
    const scored: { e: NoticeEntry; d: number; score: number }[] = [];
    for (let d = 0; d < detections.length; d++) {
      const det = detections[d];
      if (!det) continue;
      for (const e of this.entries) {
        const overlap = iou(e.box, det);
        const dist = Math.hypot(
          e.box.x + e.box.w / 2 - (det.x + det.w / 2),
          e.box.y + e.box.h / 2 - (det.y + det.h / 2),
        );
        const gate = Math.max(e.box.w, e.box.h) * 0.9 + 24;
        const labelConflict =
          e.label != null && det.label != null && e.label !== det.label;
        if (labelConflict && overlap <= 0.5) continue;
        if (overlap > 0.08 || dist < gate) {
          scored.push({ e, d, score: overlap * 1000 - dist });
        }
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const matchedEntries = new Set<number>();
    const usedDets = new Set<number>();
    for (const s of scored) {
      if (matchedEntries.has(s.e.id) || usedDets.has(s.d)) continue;
      const det = detections[s.d];
      if (!det) continue;
      matchedEntries.add(s.e.id);
      usedDets.add(s.d);
      const a = 0.45;
      s.e.box = {
        x: s.e.box.x + (det.x - s.e.box.x) * a,
        y: s.e.box.y + (det.y - s.e.box.y) * a,
        w: s.e.box.w + (det.w - s.e.box.w) * a,
        h: s.e.box.h + (det.h - s.e.box.h) * a,
      };
      if (det.label) s.e.label = det.label;
      s.e.lastSeenAt = now;
      s.e.hits += 1;
      const area = s.e.box.w * s.e.box.h;
      if (inBaseline) {
        // The settled size is whatever the scene settles at.
        s.e.settledArea = s.e.settledArea * 0.7 + area * 0.3;
      } else if (area < s.e.settledArea * 1.4) {
        // Slow adaptation while nothing dramatic happens, so
        // a thing left a little closer than before becomes
        // the new normal instead of a held-up event waiting
        // to happen.
        s.e.settledArea = s.e.settledArea * 0.98 + area * 0.02;
      }
      // Shrunk back down: held-up can fire again next time.
      if (area < s.e.settledArea * 1.3) s.e.growthArmed = true;
    }

    // Unmatched detections are new entries — baseline
    // inventory while the scene settles, candidates after.
    for (let d = 0; d < detections.length; d++) {
      if (usedDets.has(d)) continue;
      const det = detections[d];
      if (!det) continue;
      this.entries.push({
        id: this.nextId++,
        box: { x: det.x, y: det.y, w: det.w, h: det.h },
        label: det.label ?? null,
        firstSeenAt: now,
        lastSeenAt: now,
        hits: 1,
        baseline: inBaseline,
        settledArea: det.w * det.h,
        growthArmed: true,
        reactedAt: null,
      });
    }

    // Things unseen for a while have left.
    this.entries = this.entries.filter(
      (e) => now - e.lastSeenAt <= EXPIRE_MS,
    );

    if (inBaseline) return null;

    // Scene change: several brand-new things at once, with
    // the old scene gone, is the camera swinging to a new
    // room — re-baseline instead of reacting to the room.
    const fresh = this.entries.filter(
      (e) => !e.baseline && now - e.firstSeenAt < 1200,
    );
    const oldSceneGone = !this.entries.some(
      (e) => e.baseline && now - e.lastSeenAt < 600,
    );
    if (fresh.length >= 3 && oldSceneGone) {
      for (const e of this.entries) e.baseline = true;
      this.baselineUntil = now + BASELINE_MS - 700;
      return null;
    }

    // Held-up candidates: a known thing grown well past its
    // settled size. If more than one thing is growing at
    // once, the camera moved — nobody reacts.
    const growing = this.entries.filter((e) => {
      if (!e.baseline || !e.growthArmed || e.label === "person") {
        return false;
      }
      if (now - e.lastSeenAt > 600) return false;
      const area = e.box.w * e.box.h;
      return (
        e.settledArea > 0 &&
        area >= e.settledArea * GROWTH_MULTIPLE &&
        area / frameArea >= GROWTH_MIN_AREA_FRAC
      );
    });
    // The camera-move guard reads growth at a LOWER multiple
    // than the firing one: box smoothing means a second thing
    // growing alongside the first crosses the firing line a
    // tick later, and the reaction must not beat it there.
    const swelling = this.entries.filter((e) => {
      if (!e.baseline || e.label === "person") return false;
      if (now - e.lastSeenAt > 600) return false;
      const area = e.box.w * e.box.h;
      return e.settledArea > 0 && area >= e.settledArea * 1.6;
    });
    const heldUp =
      growing.length === 1 && swelling.length === 1
        ? growing[0]
        : undefined;

    // Entered candidates: persisted, sized like a thing, and
    // not a label that already reacted recently (that one is
    // absorbed into the scene instead of popping later).
    let entered: NoticeEntry | undefined;
    for (const e of this.entries) {
      if (e.baseline) continue;
      if (now - e.lastSeenAt > 600) continue;
      const areaFrac = (e.box.w * e.box.h) / frameArea;
      const aspect = e.box.h > 0 ? e.box.w / e.box.h : 0;
      if (aspect < 0.22 || aspect > 4.5) continue;
      const maxFrac =
        e.label === "person" ? PERSON_MAX_AREA_FRAC : MAX_AREA_FRAC;
      const minFrac = e.label ? MIN_AREA_FRAC : UNKNOWN_MIN_AREA_FRAC;
      if (areaFrac < minFrac || areaFrac > maxFrac) continue;
      const persist = e.label ? PERSIST_MS : UNKNOWN_PERSIST_MS;
      if (now - e.firstSeenAt < persist || e.hits < MIN_HITS) continue;
      if (e.label) {
        const last = this.labelReactedAt.get(e.label);
        if (last != null && now - last < LABEL_SUPPRESS_MS) {
          e.baseline = true;
          e.settledArea = e.box.w * e.box.h;
          continue;
        }
      }
      if (
        !entered ||
        e.box.w * e.box.h > entered.box.w * entered.box.h
      ) {
        entered = e;
      }
    }

    // A deliberate hold-up outranks a thing that merely
    // entered; either way, one reaction, then cooldowns.
    const pick = heldUp ?? entered;
    if (!pick) return null;
    if (now - this.lastReactionAt < GLOBAL_COOLDOWN_MS) return null;
    if (
      pick.label == null &&
      now - this.lastUnknownReactionAt < UNKNOWN_COOLDOWN_MS
    ) {
      // An unnamed thing that has waited out its welcome is
      // scenery now, not a reaction deferred forever.
      if (now - pick.firstSeenAt > UNKNOWN_COOLDOWN_MS) {
        pick.baseline = true;
        pick.settledArea = pick.box.w * pick.box.h;
      }
      return null;
    }

    const reason: NoticeReason = heldUp ? "held-up" : "entered";
    pick.reactedAt = now;
    pick.baseline = true;
    pick.settledArea = pick.box.w * pick.box.h;
    pick.growthArmed = false;
    this.lastReactionAt = now;
    if (pick.label == null) this.lastUnknownReactionAt = now;
    else this.labelReactedAt.set(pick.label, now);
    this.reactionCount += 1;
    return {
      id: pick.id,
      label: pick.label,
      box: { ...pick.box },
      center: {
        x: (pick.box.x + pick.box.w / 2) / frameW,
        y: (pick.box.y + pick.box.h / 2) / frameH,
      },
      areaFrac: (pick.box.w * pick.box.h) / frameArea,
      reason,
      at: now,
    };
  }
}

/** "cup" → "a cup", "apple" → "an apple", COCO's underscores
 *  ("dining_table") read as spaces. */
function namedThing(label: string): string {
  const name = label.replace(/_/g, " ").trim().toLowerCase();
  const article = /^[aeiou]/.test(name) ? "an" : "a";
  return `${article} ${name}`;
}

/**
 * The instant bubble line, the moment a thing is noticed —
 * before the agent's naming pass lands (and the whole line
 * when that pass can't run). It names what the detector
 * named and honestly asks about what it didn't. Rotates on
 * the watcher's reaction count so repeats don't read canned.
 */
export function localReactionLine(
  thing: Pick<NoticedThing, "label" | "reason">,
  reactionCount: number,
): string {
  const pick = (lines: string[]): string =>
    lines[Math.abs(reactionCount) % lines.length] ?? lines[0] ?? "";
  if (thing.label === "person") {
    return pick([
      "Oh — a person! Hey.",
      "Wait, who's this? Hey there.",
      "A person just showed up. Hi.",
    ]);
  }
  if (thing.label) {
    const named = namedThing(thing.label);
    return thing.reason === "held-up"
      ? pick([
          `Whoa — close-up! ${cap(named)}.`,
          `Okay okay, I see it — ${named}, right up close.`,
          `${cap(named)}, front and center. Nice.`,
        ])
      : pick([
          `Ooh — ${named}!`,
          `Wait — is that ${named}?`,
          `Hey, ${named} just showed up.`,
        ]);
  }
  return thing.reason === "held-up"
    ? pick([
        "Whoa, close-up — what's that?",
        "Okay, that's right in my face. What is it?",
        "Hold on, let me look at that…",
      ])
    : pick([
        "Ooh — what's that?",
        "Hold on — what's that thing?",
        "New thing alert. What is that?",
      ]);
}

function cap(s: string): string {
  return s.length > 0 ? s[0]?.toUpperCase() + s.slice(1) : s;
}
