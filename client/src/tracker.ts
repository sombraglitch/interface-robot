// On-device edge detection + rectangle tracking.
//
// Pipeline per processed frame (on a downscaled copy of the video):
//   grayscale -> 3x3 blur -> Sobel gradient magnitude -> threshold
//   -> morphological close with a wide kernel (bridges the gaps in a
//      broken outline so the edges of ONE object join into ONE contour)
//   -> connected components over the closed edge map (8-connectivity):
//      each component is a contour, and its bounding box wraps the
//      whole object that produced the outline
//   -> per-box edge-density / aspect filters (reject texture masses
//      like tree canopy and thin fragments like a lone bumper strip)
//   -> proximity merge for leftover fragments of the same object
//   -> hand boxes to the Tracker, which matches them against live
//     tracks by IoU + center distance, smooths motion, and coasts a
//     track for a while after its edges fade so boxes don't vanish
//     on wide or low-contrast scenes.
//
// If a frame yields no boxes at the chosen threshold (e.g. two black
// cars on dark asphalt — low contrast, weak gradients), detection
// retries at progressively lower thresholds before giving up, and the
// Tracker's coast window covers the remaining gaps.
//
// DETECTOR FIRST, EDGES AS FALLBACK: this edge pipeline is no
// longer the tracker's only source. The MediaPipe ObjectDetector
// (objectdetect.ts) runs FIRST — it sees whole objects and labels
// the ones it knows — and its boxes are the primary candidates.
// This edge detector is the FALLBACK for whatever the model
// doesn't recognize: a frame where it finds nothing runs on edges
// alone, and in a mixed frame the edge boxes no detector box
// covers still join in (mergeDetections below). Both sources feed
// the same Tracker, the same rectangles, and the same targeting
// system: a Track carries the detector's label when it has one,
// and nothing downstream can tell — or needs to tell — which
// source a box came from.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A frame source the on-device engines can read: the camera / picked
 * video element, a canvas, or the tracker worker's OffscreenCanvas.
 * The engines hand it straight to MediaPipe, so this is exactly the
 * DOM image-source family MediaPipe accepts.
 */
export type FrameSource =
  | HTMLVideoElement
  | HTMLCanvasElement
  | OffscreenCanvas;

/**
 * The real pixel size of a frame source, or null when it has no frame
 * yet (a video still warming up, an empty canvas). Guards on the
 * element's own shape rather than `instanceof HTMLVideoElement`,
 * which does not exist in a worker.
 */
export function frameSize(
  source: FrameSource,
): { w: number; h: number } | null {
  if (typeof (source as HTMLVideoElement).videoWidth === "number") {
    const v = source as HTMLVideoElement;
    if (v.readyState < 2 || v.videoWidth === 0) return null;
    return { w: v.videoWidth, h: v.videoHeight };
  }
  const c = source as HTMLCanvasElement | OffscreenCanvas;
  if (c.width <= 0 || c.height <= 0) return null;
  return { w: c.width, h: c.height };
}

/**
 * One candidate box fed to the Tracker. `label` is the object
 * detector's name for the thing ("car", "dog") when this
 * candidate came from it; edge-detector candidates carry none.
 */
export interface Detection extends Box {
  label?: string | null;
}

export interface Track {
  id: number;
  box: Box;
  /**
   * The object detector's name for the thing this track holds
   * ("car", "person"), or null while the track is held by edge
   * candidates alone. Set the first time a labeled candidate
   * matches, refreshed whenever a labeled candidate matches
   * again, and kept through coasts and edge-only matches — the
   * thing doesn't stop being a car because one frame's detection
   * flickered to the fallback.
   */
  label: string | null;
  /** Frames since this track was last matched to a detection. */
  misses: number;
  /** Total frames this track has been matched. */
  hits: number;
  /**
   * Wall-clock time (ms, Date.now scale) of the last frame that
   * matched this track. The coast window is measured against this,
   * NOT against the miss count: when the main thread stalls (a
   * heavy overlay snapshot, a big React render), processing ticks
   * bunch up and burn through a tick-counted window in a burst,
   * killing tracks that were only dark for a moment of real time.
   * A time-based window only expires a track after it has truly
   * been unseen for the full coast duration.
   */
  lastSeenAt: number;
}

interface DetectOptions {
  /** Sobel magnitude threshold, 0-255 scale. Lower = more sensitive. */
  threshold: number;
  /** Ignore boxes smaller than this fraction of the frame area. */
  minAreaFrac: number;
  /** Ignore boxes larger than this fraction of the frame area. */
  maxAreaFrac: number;
  maxBoxes: number;
}

/**
 * The hard cap on tracked objects: at most THREE on screen at
 * once (the user's call, 2026-12-06). This is enforced in three
 * places so no path around it exists: the detector never returns
 * more candidate boxes than this (even if a caller passes a
 * larger maxBoxes), the Tracker never holds more live tracks
 * than this (a new candidate is REFUSED while all three slots
 * are taken — see Tracker.update), and the client never sends
 * more tracks than this to the agent passes.
 */
export const MAX_TRACKS = 3;

export const DEFAULT_DETECT: DetectOptions = {
  threshold: 70,
  minAreaFrac: 0.004,
  maxAreaFrac: 0.55,
  // The detector returns the three largest candidate boxes, so
  // the screen reads as a few deliberate tracks — rectangles
  // 1, 2, 3 — never a wall of ten-plus rectangles put up for
  // no reason.
  maxBoxes: MAX_TRACKS,
};

// ---------------------------------------------------------------------------
// Morphology: separable square dilation / erosion with radius r.
// A wide closing kernel is what turns a dashed object outline (roof line,
// door seams, wheel arches — separated by flat paint) into a single
// connected contour, while still being narrow enough not to bridge the
// gap between two separate objects parked side by side.
// ---------------------------------------------------------------------------

function dilateSep(
  src: Uint8Array,
  dst: Uint8Array,
  tmp: Uint8Array,
  w: number,
  h: number,
  r: number,
): void {
  // Horizontal pass.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let v = 0;
      const lo = Math.max(0, x - r);
      const hi = Math.min(w - 1, x + r);
      for (let xx = lo; xx <= hi; xx++) {
        if (src[row + xx]) {
          v = 1;
          break;
        }
      }
      tmp[row + x] = v;
    }
  }
  // Vertical pass.
  for (let y = 0; y < h; y++) {
    const lo = Math.max(0, y - r);
    const hi = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let yy = lo; yy <= hi; yy++) {
        if (tmp[yy * w + x]) {
          v = 1;
          break;
        }
      }
      dst[y * w + x] = v;
    }
  }
}

function erodeSep(
  src: Uint8Array,
  dst: Uint8Array,
  tmp: Uint8Array,
  w: number,
  h: number,
  r: number,
): void {
  // Horizontal pass.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let v = 1;
      const lo = Math.max(0, x - r);
      const hi = Math.min(w - 1, x + r);
      for (let xx = lo; xx <= hi; xx++) {
        if (!src[row + xx]) {
          v = 0;
          break;
        }
      }
      tmp[row + x] = v;
    }
  }
  // Vertical pass.
  for (let y = 0; y < h; y++) {
    const lo = Math.max(0, y - r);
    const hi = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      let v = 1;
      for (let yy = lo; yy <= hi; yy++) {
        if (!tmp[yy * w + x]) {
          v = 0;
          break;
        }
      }
      dst[y * w + x] = v;
    }
  }
}

/** Fraction of pixels inside `b` that are edges in the original edge map. */
function edgeDensity(edge: Uint8Array, w: number, b: Box): number {
  const x0 = Math.max(0, Math.floor(b.x));
  const y0 = Math.max(0, Math.floor(b.y));
  const x1 = Math.min(w - 1, Math.ceil(b.x + b.w) - 1);
  const y1 = Math.min(
    edge.length / w - 1,
    Math.ceil(b.y + b.h) - 1,
  );
  let count = 0;
  let total = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      total++;
      if (edge[row + x]) count++;
    }
  }
  return total > 0 ? count / total : 0;
}

/**
 * One detection pass at a given Sobel threshold. Returns contour boxes
 * (already filtered and fragment-merged) in frame pixel space.
 */
function detectAtThreshold(
  mag: Float32Array,
  w: number,
  h: number,
  thresh: number,
  opts: DetectOptions,
): Box[] {
  const n = w * h;
  const frameArea = w * h;

  // Binary edge map at this threshold.
  const edgeOrig = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if ((mag[i] ?? 0) > thresh) edgeOrig[i] = 1;
  }

  // Close: dilate then erode with the same wide radius. Gaps in an
  // object's outline up to ~2r px are bridged; the erosion restores
  // roughly the original extent so boxes hug the object, not a halo.
  const closeR = Math.min(7, Math.max(3, Math.round(w * 0.018)));
  const dilated = new Uint8Array(n);
  const closed = new Uint8Array(n);
  const tmp = new Uint8Array(n);
  dilateSep(edgeOrig, dilated, tmp, w, h, closeR);
  erodeSep(dilated, closed, tmp, w, h, closeR);

  // Connected components over the closed map, 8-connectivity: each
  // component is one contour — one object's joined outline.
  const labels = new Int32Array(n).fill(-1);
  const raw: { box: Box; count: number }[] = [];
  const stack: number[] = [];
  let label = 0;
  for (let start = 0; start < n; start++) {
    if (!closed[start] || labels[start] !== -1) continue;
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let count = 0;
    stack.length = 0;
    stack.push(start);
    labels[start] = label;
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const px = p % w;
      const py = (p / w) | 0;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      count++;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = py + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const xx = px + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (closed[q] && labels[q] === -1) {
            labels[q] = label;
            stack.push(q);
          }
        }
      }
    }
    label++;
    // A real outline has some substance; specks are noise.
    if (count >= 30) {
      raw.push({
        box: {
          x: minX,
          y: minY,
          w: maxX - minX + 1,
          h: maxY - minY + 1,
        },
        count,
      });
    }
  }

  const pad = Math.max(2, Math.round(w * 0.012));
  let boxes = raw
    .map(({ box: b, count }) => ({
      box: {
        x: Math.max(0, b.x - pad),
        y: Math.max(0, b.y - pad),
        w: Math.min(w - Math.max(0, b.x - pad), b.w + pad * 2),
        h: Math.min(h - Math.max(0, b.y - pad), b.h + pad * 2),
      },
      count,
    }))
    .filter(({ box: b }) => {
      const area = b.w * b.h;
      if (area < opts.minAreaFrac * frameArea) return false;
      if (area > opts.maxAreaFrac * frameArea) return false;
      if (b.w < 16 || b.h < 12) return false;
      // Whole objects are compact-ish. Very wide-thin strips (a bumper
      // line, a horizon edge) and very tall-thin strips (a trunk, a
      // pole fragment) are fragments, not objects.
      const aspect = b.w / b.h;
      if (aspect < 0.28 || aspect > 5.5) return false;
      // Edge density separates outlines from texture. A whole object's
      // box is mostly flat interior (paint, glass) with edges around
      // the rim and a few seams: density roughly 2%-30%. Tree canopy
      // and foliage are edge EVERYWHERE (density well above that);
      // a near-empty box means the "contour" was a few stray specks
      // stretched across open space.
      const density = edgeDensity(edgeOrig, w, b);
      if (density < 0.018 || density > 0.34) return false;
      return true;
    })
    .map(({ box }) => box);

  // Merge leftover fragments of the SAME object: a small piece sitting
  // right against a bigger box with strongly overlapping projection
  // (roof fragment above the body box, a wheel-arch piece below).
  // Two whole objects are never merged this way: the small-fragment
  // size cap and the union density check keep separate cars separate.
  const gapThresh = Math.max(6, Math.round(w * 0.03));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i] as Box;
        const b = boxes[j] as Box;
        const u = union(a, b);
        if (u.w * u.h > opts.maxAreaFrac * frameArea) continue;
        let shouldMerge =
          iou(a, b) > 0.35 || contains(a, b) || contains(b, a);
        if (!shouldMerge) {
          const gapX = Math.max(
            0,
            Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)),
          );
          const gapY = Math.max(
            0,
            Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h)),
          );
          if (gapX <= gapThresh && gapY <= gapThresh) {
            const overlapX =
              Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
            const overlapY =
              Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
            const projRatio = Math.max(
              overlapX / Math.min(a.w, b.w),
              overlapY / Math.min(a.h, b.h),
            );
            const smaller = Math.min(a.w * a.h, b.w * b.h);
            if (
              projRatio > 0.45 &&
              smaller < 0.035 * frameArea &&
              edgeDensity(edgeOrig, w, u) >= 0.018
            ) {
              shouldMerge = true;
            }
          }
        }
        if (shouldMerge) {
          boxes[i] = u;
          boxes.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }

  boxes.sort((a, b) => b.w * b.h - a.w * a.h);
  // The cap is clamped to MAX_TRACKS here, not just defaulted:
  // no caller-supplied option can raise it.
  return boxes.slice(0, Math.min(opts.maxBoxes, MAX_TRACKS));
}

/**
 * Detect object-like bounding boxes in an RGBA frame.
 * Coordinates are in the frame's own pixel space.
 */
export function detectBoxes(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  opts: DetectOptions,
): Box[] {
  const n = w * h;
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    gray[i] =
      0.299 * (rgba[o] ?? 0) + 0.587 * (rgba[o + 1] ?? 0) + 0.114 * (rgba[o + 2] ?? 0);
  }
  // 3x3 box blur to suppress sensor noise before differentiating.
  const blur = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += gray[yy * w + xx] ?? 0;
          cnt++;
        }
      }
      blur[y * w + x] = sum / cnt;
    }
  }
  // Sobel gradient magnitude (kept as magnitudes so the threshold
  // retries below don't recompute gradients).
  const mag = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -(blur[i - w - 1] ?? 0) -
        2 * (blur[i - 1] ?? 0) -
        (blur[i + w - 1] ?? 0) +
        (blur[i - w + 1] ?? 0) +
        2 * (blur[i + 1] ?? 0) +
        (blur[i + w + 1] ?? 0);
      const gy =
        -(blur[i - w - 1] ?? 0) -
        2 * (blur[i - w] ?? 0) -
        (blur[i - w + 1] ?? 0) +
        (blur[i + w - 1] ?? 0) +
        2 * (blur[i + w] ?? 0) +
        (blur[i + w + 1] ?? 0);
      mag[i] = Math.abs(gx) + Math.abs(gy);
    }
  }

  const baseThresh = opts.threshold * 4; // Sobel sums run ~4x the pixel scale.
  // Low-contrast scenes (black cars on asphalt, wide shots) can produce
  // zero contours at the chosen threshold. Retry softer before
  // returning an empty frame; the Tracker coast covers the rest.
  for (const scale of [1, 0.62, 0.42]) {
    const boxes = detectAtThreshold(mag, w, h, baseThresh * scale, opts);
    if (boxes.length > 0) return boxes;
  }
  return [];
}

export function iou(a: Box, b: Box): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const iw = x2 - x1;
  const ih = y2 - y1;
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  const unionArea = a.w * a.h + b.w * b.h - inter;
  return unionArea > 0 ? inter / unionArea : 0;
}

/** Area of the overlap between two boxes (0 when they don't touch). */
function intersectionArea(a: Box, b: Box): number {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return iw > 0 && ih > 0 ? iw * ih : 0;
}

/**
 * Merge one frame's candidates from the two detection sources:
 * the object detector's boxes FIRST (whole objects, labeled —
 * the primary source), then the edge detector's boxes that no
 * detector box already covers (the fallback — unknown and weird
 * things the model has no class for still get a box). A fallback
 * box counts as covered when it overlaps a detector box
 * substantially (IoU) or sits mostly inside one — a wheel-arch
 * fragment inside the car's box is part of the car, not a second
 * thing. The merged list is capped at MAX_TRACKS, detector boxes
 * first in line for the slots and largest first within each
 * source, so the Tracker spawns the same deliberate few either
 * way. When the detector found nothing, the fallback list passes
 * through untouched: edges alone, exactly as before.
 */
export function mergeDetections(
  primary: Detection[],
  fallback: Box[],
): Detection[] {
  const prim = [...primary]
    .sort((a, b) => b.w * b.h - a.w * a.h)
    .slice(0, MAX_TRACKS);
  if (prim.length === 0) return fallback.slice(0, MAX_TRACKS);
  const out: Detection[] = [...prim];
  for (const b of fallback) {
    if (out.length >= MAX_TRACKS) break;
    const area = b.w * b.h;
    const covered = prim.some(
      (p) =>
        iou(p, b) > 0.25 ||
        (area > 0 && intersectionArea(p, b) / area > 0.55),
    );
    if (!covered) out.push({ ...b });
  }
  return out;
}

function contains(a: Box, b: Box): boolean {
  return (
    b.x >= a.x - 2 &&
    b.y >= a.y - 2 &&
    b.x + b.w <= a.x + a.w + 2 &&
    b.y + b.h <= a.y + a.h + 2
  );
}

function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

// Coast window: ~2.6s of WALL-CLOCK time since a track was last
// matched — long enough for a box to ride out the frames where its
// object's edges fade (wide scenes, motion blur, a dark car crossing
// dark asphalt) instead of the whole frame blinking empty. It is
// deliberately time-based, not a count of missed ticks: when the
// main thread stalls (the composite snapshot rasterizing the HTML
// overlay is the big one), ticks arrive in a burst afterwards and a
// tick-counted window expires tracks that were only briefly unseen,
// so boxes die and respawn under new numbers — the "won't lock on"
// regression. Coasting tracks render dimmed (see App overlay), so a
// held box reads as "holding", and it snaps back to full strength
// the moment it's matched again.
const COAST_MS = 2600;

export class Tracker {
  private tracks: Track[] = [];
  private nextId = 1;

  /**
   * Feed one frame of detections; returns the live tracks.
   * `now` is the frame's wall-clock time in ms (Date.now scale);
   * it defaults to the current time and exists so the coast can be
   * measured in real time rather than in ticks.
   */
  update(detections: Detection[], now: number = Date.now()): Track[] {
    const used = new Set<number>();
    const scored: { t: Track; d: number; score: number }[] = [];
    for (const t of this.tracks) {
      for (let d = 0; d < detections.length; d++) {
        const det = detections[d] as Box;
        const overlap = iou(t.box, det);
        const cx = t.box.x + t.box.w / 2 - (det.x + det.w / 2);
        const cy = t.box.y + t.box.h / 2 - (det.y + det.h / 2);
        const dist = Math.hypot(cx, cy);
        const gate = Math.max(t.box.w, t.box.h) * 0.9 + 24;
        if (overlap > 0.08 || dist < gate) {
          scored.push({ t, d, score: overlap * 1000 - dist });
        }
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const matchedTracks = new Set<number>();
    for (const s of scored) {
      if (matchedTracks.has(s.t.id) || used.has(s.d)) continue;
      matchedTracks.add(s.t.id);
      used.add(s.d);
      const det = detections[s.d] as Detection;
      const a = 0.45; // smoothing: follow real motion, damp jitter
      s.t.box = {
        x: s.t.box.x + (det.x - s.t.box.x) * a,
        y: s.t.box.y + (det.y - s.t.box.y) * a,
        w: s.t.box.w + (det.w - s.t.box.w) * a,
        h: s.t.box.h + (det.h - s.t.box.h) * a,
      };
      s.t.misses = 0;
      s.t.hits++;
      s.t.lastSeenAt = now;
      // A labeled match (re)names the track; an edge-only match
      // leaves the name it already earned standing.
      if (det.label) s.t.label = det.label;
    }
    for (const t of this.tracks) {
      if (!matchedTracks.has(t.id)) t.misses++;
    }
    // Expire by elapsed real time, never by miss count (see
    // COAST_MS): a burst of catch-up ticks after a main-thread
    // stall must not age a track faster than the clock did.
    this.tracks = this.tracks.filter((t) => now - t.lastSeenAt <= COAST_MS);
    // THE CAP, enforced at the track level: a new candidate only
    // becomes a track while a slot is free. Detections arrive
    // largest-first (detectBoxes sorts by area), so the biggest
    // candidates claim the slots; a fourth candidate is REFUSED
    // — it gets no track, no rectangle, no number — until a live
    // track expires and frees its slot. Coasting tracks hold
    // their slots: they are still on screen, still counted.
    for (let d = 0; d < detections.length; d++) {
      if (used.has(d)) continue;
      if (this.tracks.length >= MAX_TRACKS) break;
      const det = detections[d] as Detection;
      this.tracks.push({
        id: this.nextId++,
        box: { ...det },
        label: det.label ?? null,
        misses: 0,
        hits: 1,
        lastSeenAt: now,
      });
    }
    // Defensive trim: the spawn gate above is the enforcement,
    // but the invariant "never more than MAX_TRACKS live tracks"
    // is guaranteed here regardless of how this list was reached
    // — the most recently seen tracks keep their slots.
    if (this.tracks.length > MAX_TRACKS) {
      const keep = new Set(
        [...this.tracks]
          .sort(
            (a, b) =>
              b.lastSeenAt - a.lastSeenAt ||
              b.box.w * b.box.h - a.box.w * a.box.h,
          )
          .slice(0, MAX_TRACKS)
          .map((t) => t.id),
      );
      this.tracks = this.tracks.filter((t) => keep.has(t.id));
    }
    return this.tracks;
  }

  reset(): void {
    this.tracks = [];
  }
}
