// On-device marker detection for the 3D room grid.
//
// Two kinds of markers anchor the grid:
//
//  - Cross markers: a sheet of paper with a bold ✚ cross drawn on
//    it. Detection is deterministic image processing on the same
//    downscaled frame the edge tracker reads: Otsu-threshold the
//    luminance, take the bright connected components (the paper),
//    and keep the ones whose interior holds a dark plus sign —
//    dark along the central vertical and horizontal bands, bright
//    in the corners. The paper's four corners come from the
//    component's extreme points.
//
//  - Natural markers: anything with distinctive detail (a poster,
//    a book cover, a patterned box). The user points at one tracked
//    rectangle and says "make that a marker"; the tracker learns a
//    small grayscale template of it and re-finds it each frame by
//    normalized cross-correlation — a local search around its last
//    spot while it's tracked, a coarse whole-frame search when it's
//    lost, so it re-attaches wherever it comes back into view.
//    Plain, featureless things (a blank wall, a bare door) produce
//    low-correlation templates and are honestly not found again —
//    that is why the cross paper is the reliable default.
//
// Pose: the four corners feed a homography solve (DLT) against the
// marker's unit square, decomposed with an approximate pinhole
// camera into a rotation + translation in OpenCV camera space
// (x right, y down, z forward). The grid layer converts that into
// Three.js space. One marker's pose is enough to hang objects on
// it and walk around them; several markers at different depths
// define the room frame (see grid3d.ts).

import type { Box } from "./tracker";
import type { Pt } from "./pose";

export type MarkerKind = "cross" | "natural";

export interface TrackedMarker {
  id: number;
  kind: MarkerKind;
  /** Corners in proc-frame pixels, ordered TL, TR, BR, BL. */
  corners: Pt[];
  center: Pt;
  /** Average side length in proc pixels — the marker's apparent size. */
  size: number;
  /** Seen in the latest detection round. */
  visible: boolean;
  misses: number;
}

interface MarkerQuad {
  corners: Pt[];
  center: Pt;
  area: number;
}

function toGray(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    gray[i] =
      0.299 * (rgba[o] ?? 0) +
      0.587 * (rgba[o + 1] ?? 0) +
      0.114 * (rgba[o + 2] ?? 0);
  }
  return gray;
}

/** Otsu's threshold over a 256-bin luminance histogram. */
function otsu(gray: Float32Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) {
    const bin = Math.min(255, Math.max(0, Math.round(gray[i] ?? 0)));
    hist[bin] = (hist[bin] ?? 0) + 1;
  }
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * (hist[i] ?? 0);
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let thresh = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i] ?? 0;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * (hist[i] ?? 0);
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      thresh = i;
    }
  }
  return thresh;
}

/**
 * Find cross-paper markers in an RGBA proc frame. Returns quads
 * (TL, TR, BR, BL corners) sorted by area, biggest first.
 */
export function detectCrossMarkers(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): MarkerQuad[] {
  const gray = toGray(rgba, w, h);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i] ?? 0;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  // A flat, low-contrast frame holds no readable paper.
  if (hi - lo < 45) return [];
  const T = otsu(gray);
  const darkT = T * 0.72;
  const n = w * h;
  const bright = new Uint8Array(n);
  for (let i = 0; i < n; i++) bright[i] = (gray[i] ?? 0) > T ? 1 : 0;

  const labels = new Int32Array(n).fill(-1);
  const stack: number[] = [];
  const quads: MarkerQuad[] = [];
  let label = 0;
  for (let start = 0; start < n; start++) {
    if (!bright[start] || labels[start] !== -1) continue;
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let count = 0;
    let tl: Pt = { x: 0, y: 0 };
    let tr: Pt = { x: 0, y: 0 };
    let br: Pt = { x: 0, y: 0 };
    let bl: Pt = { x: 0, y: 0 };
    let bestTl = Infinity;
    let bestBr = -Infinity;
    let bestTr = -Infinity;
    let bestBl = Infinity;
    stack.length = 0;
    stack.push(start);
    labels[start] = label;
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const px = p % w;
      const py = (p / w) | 0;
      count++;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      const s = px + py;
      const d = px - py;
      if (s < bestTl) {
        bestTl = s;
        tl = { x: px, y: py };
      }
      if (s > bestBr) {
        bestBr = s;
        br = { x: px, y: py };
      }
      if (d > bestTr) {
        bestTr = d;
        tr = { x: px, y: py };
      }
      if (d < bestBl) {
        bestBl = d;
        bl = { x: px, y: py };
      }
      for (let dy = -1; dy <= 1; dy++) {
        const yy = py + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const xx = px + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (bright[q] && labels[q] === -1) {
            labels[q] = label;
            stack.push(q);
          }
        }
      }
    }
    label++;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const areaFrac = (bw * bh) / n;
    if (areaFrac < 0.008 || areaFrac > 0.55) continue;
    const aspect = bw / bh;
    if (aspect < 0.45 || aspect > 2.2) continue;
    // Paper is a filled quad: most of its bounding box is paper.
    if (count / (bw * bh) < 0.5) continue;

    // The cross test, run on the paper's interior (shrunk 18% so
    // the paper's own edge and any shadow rim don't count): dark
    // pixels must fill the central vertical and horizontal bands
    // (the two arms of the plus) while the four corner quadrants
    // stay mostly bright.
    const ix0 = Math.floor(minX + bw * 0.18);
    const ix1 = Math.ceil(maxX - bw * 0.18);
    const iy0 = Math.floor(minY + bh * 0.18);
    const iy1 = Math.ceil(maxY - bh * 0.18);
    const iw = Math.max(4, ix1 - ix0);
    const ih = Math.max(4, iy1 - iy0);
    const cx = (ix0 + ix1) / 2;
    const cy = (iy0 + iy1) / 2;
    const bandX = Math.max(1.5, iw * 0.075);
    const bandY = Math.max(1.5, ih * 0.075);
    let vDark = 0;
    let vTotal = 0;
    let hDark = 0;
    let hTotal = 0;
    const cornerDark = [0, 0, 0, 0];
    const cornerTotal = [0, 0, 0, 0];
    for (let y = iy0; y < iy1; y++) {
      for (let x = ix0; x < ix1; x++) {
        const dark = (gray[y * w + x] ?? 0) < darkT ? 1 : 0;
        if (Math.abs(x - cx) <= bandX) {
          vTotal++;
          vDark += dark;
        }
        if (Math.abs(y - cy) <= bandY) {
          hTotal++;
          hDark += dark;
        }
        const qi = (y < cy ? 0 : 2) + (x < cx ? 0 : 1);
        cornerTotal[qi] = (cornerTotal[qi] ?? 0) + 1;
        cornerDark[qi] = (cornerDark[qi] ?? 0) + dark;
      }
    }
    if (vTotal === 0 || hTotal === 0) continue;
    if (vDark / vTotal < 0.5 || hDark / hTotal < 0.5) continue;
    let cornersBright = true;
    for (let q = 0; q < 4; q++) {
      if ((cornerTotal[q] ?? 0) > 0 && (cornerDark[q] ?? 0) / (cornerTotal[q] ?? 1) > 0.42) {
        cornersBright = false;
        break;
      }
    }
    if (!cornersBright) continue;

    quads.push({
      corners: [tl, tr, br, bl],
      center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
      area: bw * bh,
    });
  }
  quads.sort((a, b) => b.area - a.area);
  return quads.slice(0, 4);
}

// ---------------------------------------------------------------------------
// Natural markers: a learned grayscale template re-found by
// normalized cross-correlation.
// ---------------------------------------------------------------------------

const TPL_W = 36;
const TPL_H = 27;

class NaturalMarker {
  readonly id: number;
  private tpl: Float32Array;
  private tplMean: number;
  private tplNorm: number;
  private box: Box;
  private lostFrames = 0;
  corners: Pt[];
  visible = true;
  misses = 0;

  constructor(id: number, gray: Float32Array, w: number, box: Box) {
    this.id = id;
    this.box = { ...box };
    this.corners = boxCorners(box);
    this.tpl = new Float32Array(TPL_W * TPL_H);
    let sum = 0;
    for (let ty = 0; ty < TPL_H; ty++) {
      for (let tx = 0; tx < TPL_W; tx++) {
        const gx = Math.min(
          w - 1,
          Math.max(0, Math.round(box.x + ((tx + 0.5) / TPL_W) * box.w)),
        );
        const gy = Math.min(
          gray.length / w - 1,
          Math.max(0, Math.round(box.y + ((ty + 0.5) / TPL_H) * box.h)),
        );
        const v = gray[gy * w + gx] ?? 0;
        this.tpl[ty * TPL_W + tx] = v;
        sum += v;
      }
    }
    this.tplMean = sum / this.tpl.length;
    let acc = 0;
    for (let i = 0; i < this.tpl.length; i++) {
      const d = (this.tpl[i] ?? 0) - this.tplMean;
      acc += d * d;
    }
    this.tplNorm = Math.sqrt(acc);
  }

  /** Template detail: a flat patch can never be re-found honestly. */
  get hasDetail(): boolean {
    return this.tplNorm / this.tpl.length > 0.06;
  }

  /** NCC score of the template placed with its top-left at (x, y). */
  private scoreAt(gray: Float32Array, w: number, h: number, x: number, y: number): number {
    const bw = this.box.w;
    const bh = this.box.h;
    let sum = 0;
    const vals = NaturalMarker.scratch;
    for (let ty = 0; ty < TPL_H; ty++) {
      const gy = Math.min(h - 1, Math.max(0, Math.round(y + ((ty + 0.5) / TPL_H) * bh)));
      for (let tx = 0; tx < TPL_W; tx++) {
        const gx = Math.min(w - 1, Math.max(0, Math.round(x + ((tx + 0.5) / TPL_W) * bw)));
        const v = gray[gy * w + gx] ?? 0;
        vals[ty * TPL_W + tx] = v;
        sum += v;
      }
    }
    const mean = sum / vals.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < vals.length; i++) {
      const d = (vals[i] ?? 0) - mean;
      num += d * ((this.tpl[i] ?? 0) - this.tplMean);
      den += d * d;
    }
    const dn = Math.sqrt(den) * this.tplNorm;
    return dn > 0 ? num / dn : 0;
  }

  private static scratch = new Float32Array(TPL_W * TPL_H);

  /** One tracking round; updates box/corners/visible in place. */
  track(gray: Float32Array, w: number, h: number): void {
    const bw = this.box.w;
    const bh = this.box.h;
    let best = -1;
    let bx = this.box.x;
    let by = this.box.y;
    if (this.visible) {
      // Local search around the last spot — the marker hasn't
      // teleported; it slid.
      const rx = bw * 0.55 + 26;
      const ry = bh * 0.55 + 26;
      const x0 = Math.max(0, this.box.x - rx);
      const x1 = Math.min(w - bw, this.box.x + rx);
      const y0 = Math.max(0, this.box.y - ry);
      const y1 = Math.min(h - bh, this.box.y + ry);
      for (let y = y0; y <= y1; y += 3) {
        for (let x = x0; x <= x1; x += 3) {
          const s = this.scoreAt(gray, w, h, x, y);
          if (s > best) {
            best = s;
            bx = x;
            by = y;
          }
        }
      }
      if (best >= 0.5) {
        this.box = {
          x: this.box.x + (bx - this.box.x) * 0.65,
          y: this.box.y + (by - this.box.y) * 0.65,
          w: bw,
          h: bh,
        };
        this.corners = boxCorners(this.box);
        this.misses = 0;
        this.lostFrames = 0;
        return;
      }
      this.visible = false;
      this.misses++;
      this.lostFrames = 1;
      return;
    }
    // Lost: a coarse whole-frame sweep every few rounds, so the
    // marker re-attaches wherever it comes back into view without
    // burning the frame budget on every tick.
    this.misses++;
    this.lostFrames++;
    if (this.lostFrames % 4 !== 0) return;
    for (let y = 0; y <= h - bh; y += 6) {
      for (let x = 0; x <= w - bw; x += 6) {
        const s = this.scoreAt(gray, w, h, x, y);
        if (s > best) {
          best = s;
          bx = x;
          by = y;
        }
      }
    }
    if (best >= 0.58) {
      // Refine at stride 2 around the coarse hit before snapping.
      let rb = best;
      let rx2 = bx;
      let ry2 = by;
      for (let y = Math.max(0, by - 6); y <= Math.min(h - bh, by + 6); y += 2) {
        for (let x = Math.max(0, bx - 6); x <= Math.min(w - bw, bx + 6); x += 2) {
          const s = this.scoreAt(gray, w, h, x, y);
          if (s > rb) {
            rb = s;
            rx2 = x;
            ry2 = y;
          }
        }
      }
      this.box = { x: rx2, y: ry2, w: bw, h: bh };
      this.corners = boxCorners(this.box);
      this.visible = true;
      this.misses = 0;
      this.lostFrames = 0;
    }
  }

  get currentBox(): Box {
    return this.box;
  }
}

function boxCorners(b: Box): Pt[] {
  return [
    { x: b.x, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x + b.w, y: b.y + b.h },
    { x: b.x, y: b.y + b.h },
  ];
}

function summarize(id: number, kind: MarkerKind, corners: Pt[], visible: boolean, misses: number): TrackedMarker {
  const cx = corners.reduce((s, p) => s + p.x, 0) / 4;
  const cy = corners.reduce((s, p) => s + p.y, 0) / 4;
  const side = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
  const size =
    (side(corners[0] as Pt, corners[1] as Pt) +
      side(corners[1] as Pt, corners[2] as Pt) +
      side(corners[2] as Pt, corners[3] as Pt) +
      side(corners[3] as Pt, corners[0] as Pt)) /
    4;
  return { id, kind, corners, center: { x: cx, y: cy }, size, visible, misses };
}

// Cross markers coast ~1.5s at the ~110ms tick — long enough to
// ride out a motion-blurred frame, short enough that a paper
// carried away doesn't leave a ghost anchor behind.
const CROSS_MAX_MISSES = 14;

export class MarkerTracker {
  private cross: TrackedMarker[] = [];
  private naturals: NaturalMarker[] = [];
  private nextId = 1;

  updateCross(rgba: Uint8ClampedArray, w: number, h: number): void {
    const quads = detectCrossMarkers(rgba, w, h);
    const used = new Set<number>();
    for (const m of this.cross) {
      let bestQi = -1;
      let bestDist = Infinity;
      quads.forEach((q, qi) => {
        if (used.has(qi)) return;
        const d = Math.hypot(q.center.x - m.center.x, q.center.y - m.center.y);
        if (d < bestDist) {
          bestDist = d;
          bestQi = qi;
        }
      });
      const gate = Math.max(46, m.size * 0.9);
      if (bestQi >= 0 && bestDist < gate) {
        used.add(bestQi);
        const q = quads[bestQi] as MarkerQuad;
        const a = 0.5;
        const corners = m.corners.map((c, i) => {
          const t = q.corners[i] as Pt;
          return { x: c.x + (t.x - c.x) * a, y: c.y + (t.y - c.y) * a };
        });
        const s = summarize(m.id, "cross", corners, true, 0);
        m.corners = s.corners;
        m.center = s.center;
        m.size = s.size;
        m.visible = true;
        m.misses = 0;
      } else {
        m.visible = false;
        m.misses++;
      }
    }
    this.cross = this.cross.filter((m) => m.misses <= CROSS_MAX_MISSES);
    quads.forEach((q, qi) => {
      if (used.has(qi)) return;
      const s = summarize(this.nextId++, "cross", q.corners, true, 0);
      this.cross.push(s);
    });
  }

  /**
   * Learn a natural marker from a region of the current frame.
   * Returns the new marker id, or null when the region has too
   * little detail to ever be re-found (a plain, blank patch).
   */
  learnNatural(rgba: Uint8ClampedArray, w: number, h: number, box: Box): number | null {
    const gray = toGray(rgba, w, h);
    const nm = new NaturalMarker(this.nextId, gray, w, box);
    if (!nm.hasDetail) return null;
    this.nextId++;
    this.naturals.push(nm);
    return nm.id;
  }

  updateNatural(rgba: Uint8ClampedArray, w: number, h: number): void {
    if (this.naturals.length === 0) return;
    const gray = toGray(rgba, w, h);
    for (const nm of this.naturals) nm.track(gray, w, h);
  }

  remove(id: number): void {
    this.cross = this.cross.filter((m) => m.id !== id);
    this.naturals = this.naturals.filter((m) => m.id !== id);
  }

  reset(): void {
    this.cross = [];
    this.naturals = [];
  }

  list(): TrackedMarker[] {
    const out: TrackedMarker[] = [...this.cross];
    for (const nm of this.naturals) {
      out.push(summarize(nm.id, "natural", nm.corners, nm.visible, nm.misses));
    }
    out.sort((a, b) => a.id - b.id);
    return out;
  }
}

// ---------------------------------------------------------------------------
// Pose: homography from the marker's unit square to its image
// corners, decomposed into a camera-space transform.
// ---------------------------------------------------------------------------

/** Solve an 8x8 linear system by Gaussian elimination with pivoting. */
function solve8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i] ?? 0]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r]?.[col] ?? 0) > Math.abs(M[piv]?.[col] ?? 0)) piv = r;
    }
    if (Math.abs(M[piv]?.[col] ?? 0) < 1e-9) return null;
    const tmp = M[col];
    M[col] = M[piv] as number[];
    M[piv] = tmp as number[];
    const prow = M[col] as number[];
    const div = prow[col] as number;
    for (let j = col; j <= n; j++) prow[j] = (prow[j] ?? 0) / div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const row = M[r] as number[];
      const f = row[col] ?? 0;
      if (f === 0) continue;
      for (let j = col; j <= n; j++) row[j] = (row[j] ?? 0) - f * (prow[j] ?? 0);
    }
  }
  return M.map((row) => row[n] ?? 0);
}

/**
 * Camera-space pose of a marker from its four image corners
 * (TL, TR, BR, BL in proc pixels). The marker is the unit square
 * with x right and y DOWN on the paper (matching image order);
 * the result is a column-major 4x4 in OpenCV camera coordinates
 * (x right, y down, z forward, translation in marker units).
 * Returns null when the quad is degenerate.
 */
export function poseFromCorners(corners: Pt[], w: number, h: number): number[] | null {
  if (corners.length !== 4) return null;
  // Object points on the unit square, y down on the paper.
  const obj: Pt[] = [
    { x: -0.5, y: -0.5 },
    { x: 0.5, y: -0.5 },
    { x: 0.5, y: 0.5 },
    { x: -0.5, y: 0.5 },
  ];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const o = obj[i] as Pt;
    const im = corners[i] as Pt;
    A.push([o.x, o.y, 1, 0, 0, 0, -im.x * o.x, -im.x * o.y]);
    b.push(im.x);
    A.push([0, 0, 0, o.x, o.y, 1, -im.y * o.x, -im.y * o.y]);
    b.push(im.y);
  }
  const hs = solve8(A, b);
  if (!hs) return null;
  const [h11 = 0, h12 = 0, h13 = 0, h21 = 0, h22 = 0, h23 = 0, h31 = 0, h32 = 0] = hs;
  const H = [
    [h11, h12, h13],
    [h21, h22, h23],
    [h31, h32, 1],
  ];
  // Approximate pinhole intrinsics for the proc frame. The exact
  // focal length varies by phone; a factor of 1.0 on the width
  // (~53° horizontal FOV) keeps depths and tilts plausible across
  // devices, which is all the grid illusion needs.
  const f = w * 1.0;
  const cx = w / 2;
  const cy = h / 2;
  // B = K^-1 * H, column by column.
  const col = (j: number): number[] => {
    const c0 = (H[0]?.[j] ?? 0) - cx * (H[2]?.[j] ?? 0);
    const c1 = (H[1]?.[j] ?? 0) - cy * (H[2]?.[j] ?? 0);
    const c2 = H[2]?.[j] ?? 0;
    return [c0 / f, c1 / f, c2];
  };
  const b1 = col(0);
  const b2 = col(1);
  const b3 = col(2);
  const n1 = Math.hypot(b1[0] ?? 0, b1[1] ?? 0, b1[2] ?? 0);
  if (n1 < 1e-9) return null;
  let lambda = 1 / n1;
  // The marker must sit in front of the camera (t.z > 0).
  if (lambda * (b3[2] ?? 0) < 0) lambda = -lambda;
  const r1 = b1.map((v) => v * lambda);
  let r2 = b2.map((v) => v * lambda);
  const t = b3.map((v) => v * lambda);
  // Orthonormalize: r1 stays, r2 loses its r1 component, r3 = r1 x r2.
  const rn = Math.hypot(r1[0] ?? 0, r1[1] ?? 0, r1[2] ?? 0);
  if (rn < 1e-9) return null;
  const u1 = r1.map((v) => v / rn);
  const dot = (r2[0] ?? 0) * (u1[0] ?? 0) + (r2[1] ?? 0) * (u1[1] ?? 0) + (r2[2] ?? 0) * (u1[2] ?? 0);
  r2 = r2.map((v, i) => v - dot * (u1[i] ?? 0));
  const rn2 = Math.hypot(r2[0] ?? 0, r2[1] ?? 0, r2[2] ?? 0);
  if (rn2 < 1e-9) return null;
  const u2 = r2.map((v) => v / rn2);
  const u3 = [
    (u1[1] ?? 0) * (u2[2] ?? 0) - (u1[2] ?? 0) * (u2[1] ?? 0),
    (u1[2] ?? 0) * (u2[0] ?? 0) - (u1[0] ?? 0) * (u2[2] ?? 0),
    (u1[0] ?? 0) * (u2[1] ?? 0) - (u1[1] ?? 0) * (u2[0] ?? 0),
  ];
  // Column-major 4x4: columns are u1, u2, u3, t.
  return [
    u1[0] ?? 0, u1[1] ?? 0, u1[2] ?? 0, 0,
    u2[0] ?? 0, u2[1] ?? 0, u2[2] ?? 0, 0,
    u3[0] ?? 0, u3[1] ?? 0, u3[2] ?? 0, 0,
    t[0] ?? 0, t[1] ?? 0, t[2] ?? 0, 1,
  ];
}
