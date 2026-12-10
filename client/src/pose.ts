// On-device body tracking for the AR playground — real landmarks.
//
// The edge tracker boxes objects; this finds the PERSON — a face and
// up to two hands — so AI Draw marks and HTML overlay pieces can
// anchor to body parts (glasses on a face, a robot hand on a hand)
// and ride them between agent passes.
//
// Detection is MediaPipe's HandLandmarker + FaceLandmarker running
// on the device (WASM + GPU/CPU delegate): each hand comes back as
// 21 landmarks with true fingertip positions, the face as a 478-point
// mesh. This replaced an earlier skin-tone color heuristic that
// hallucinated hands in dark rooms and read beards as hands — a
// landmark model only reports a hand when the hand's actual joint
// structure is in frame, so when nothing is found this returns
// nothing rather than guessing.
//
// The runtime and model files load lazily from the pinned CDN the
// first time tracking is asked for; if they can't load (offline,
// unsupported browser), the tracker reports status "error" and body
// parts simply stay empty — no fake hands, ever. A small smoothing
// tracker still sits on top: it lerps positions and coasts briefly
// through dropouts so overlays stick instead of flickering.

import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
} from "@mediapipe/tasks-vision";
import type { Box } from "./tracker";

export interface Pt {
  x: number;
  y: number;
}

export interface HandBox {
  box: Box;
  palm: Pt;
  wrist: Pt;
  /** The five fingertips, thumb → pinky (landmarks 4, 8, 12, 16, 20). */
  fingers: Pt[];
  /** All 21 hand landmarks, in frame pixel coordinates. */
  landmarks: Pt[];
  /** Thumb tip is touching (or nearly) the index fingertip. */
  pinching: boolean;
  /** "Left" / "Right" as the model reports it, when known. */
  handedness: string | null;
}

export interface FaceBox {
  box: Box;
  eyes: Pt[];
  nose: Pt | null;
  mouth: Pt | null;
}

export interface BodyParts {
  face: FaceBox | null;
  hands: HandBox[];
}

export type BodyTrackStatus = "idle" | "loading" | "ready" | "error";

// Pinned to the installed @mediapipe/tasks-vision version; the model
// files are Google's official MediaPipe model bundles.
const WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const HAND_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const FACE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

// Hand landmark indices (MediaPipe hand topology).
const WRIST = 0;
const FINGERTIPS = [4, 8, 12, 16, 20];
const PALM_JOINTS = [0, 5, 9, 13, 17];
const MIDDLE_MCP = 9;

/** Bone pairs of the 21-point hand skeleton, for drawing guides. */
export const HAND_LINKS: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

// Face mesh indices (478-point topology): nose tip, the eye corner
// pairs averaged into eye centers, and the inner-lip pair averaged
// into the mouth center.
const FACE_NOSE = 1;
const FACE_EYE_A = [33, 133];
const FACE_EYE_B = [362, 263];
const FACE_MOUTH = [13, 14];

interface NormPt {
  x: number;
  y: number;
}

function scalePt(p: NormPt, w: number, h: number): Pt {
  return { x: p.x * w, y: p.y * h };
}

function boxOf(pts: Pt[], padX: number, padTop: number, padBottom: number): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  return {
    x: minX - w * padX,
    y: minY - h * padTop,
    w: w * (1 + padX * 2),
    h: h * (1 + padTop + padBottom),
  };
}

function toHand(norm: NormPt[], handedness: string | null, w: number, h: number): HandBox | null {
  if (norm.length < 21) return null;
  const pts = norm.map((p) => scalePt(p, w, h));
  const wrist = pts[WRIST] as Pt;
  const fingers = FINGERTIPS.map((i) => pts[i] as Pt);
  let px = 0;
  let py = 0;
  for (const i of PALM_JOINTS) {
    const p = pts[i] as Pt;
    px += p.x;
    py += p.y;
  }
  const palm: Pt = { x: px / PALM_JOINTS.length, y: py / PALM_JOINTS.length };
  // Pinch: thumb-to-index gap relative to hand size (wrist → middle
  // knuckle), computed in normalized space so frame aspect can't
  // distort it.
  const thumb = norm[4] as NormPt;
  const index = norm[8] as NormPt;
  const w0 = norm[WRIST] as NormPt;
  const m9 = norm[MIDDLE_MCP] as NormPt;
  const gap = Math.hypot(thumb.x - index.x, thumb.y - index.y);
  const size = Math.hypot(w0.x - m9.x, w0.y - m9.y);
  const pinching = size > 0.01 && gap / size < 0.35;
  return {
    box: boxOf(pts, 0.1, 0.1, 0.1),
    palm,
    wrist,
    fingers,
    landmarks: pts,
    pinching,
    handedness,
  };
}

function toFace(norm: NormPt[], w: number, h: number): FaceBox | null {
  if (norm.length < 100) return null;
  const pts = norm.map((p) => scalePt(p, w, h));
  const at = (i: number): Pt | null => pts[i] ?? null;
  const avg = (idx: number[]): Pt | null => {
    let x = 0;
    let y = 0;
    let n = 0;
    for (const i of idx) {
      const p = pts[i];
      if (!p) return null;
      x += p.x;
      y += p.y;
      n++;
    }
    return n > 0 ? { x: x / n, y: y / n } : null;
  };
  const eyeA = avg(FACE_EYE_A);
  const eyeB = avg(FACE_EYE_B);
  const eyes = [eyeA, eyeB].filter((p): p is Pt => p != null);
  // The mesh stops at the hairline; pad the top so the box covers
  // the forehead — hats and crowns anchor relative to this box.
  return {
    box: boxOf(pts, 0.08, 0.3, 0.08),
    eyes,
    nose: at(FACE_NOSE),
    mouth: avg(FACE_MOUTH),
  };
}

// ---------------------------------------------------------------------------
// The landmark engine: owns the two MediaPipe tasks, loads them
// lazily, and turns a video frame or a still image into BodyParts in
// the caller's pixel space (the app passes its 320px processing
// frame size, so results line up with the edge tracker's boxes).
// ---------------------------------------------------------------------------

export class LandmarkTracker {
  status: BodyTrackStatus = "idle";
  private handLm: HandLandmarker | null = null;
  private faceLm: FaceLandmarker | null = null;
  private loadPromise: Promise<boolean> | null = null;
  private lastVideoTs = -1;
  private lastImageKey: string | null = null;
  private lastImageParts: BodyParts | null = null;
  private imageCanvas: HTMLCanvasElement | null = null;

  /** Load the WASM runtime + both models. Safe to call repeatedly. */
  ensureLoaded(
    onStatus?: (status: BodyTrackStatus) => void,
  ): Promise<boolean> {
    if (this.status === "ready") return Promise.resolve(true);
    if (this.loadPromise) return this.loadPromise;
    this.status = "loading";
    onStatus?.("loading");
    this.loadPromise = (async () => {
      try {
        const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
        const make = async (delegate: "GPU" | "CPU") => {
          const hand = await HandLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          });
          const face = await FaceLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
            runningMode: "VIDEO",
            numFaces: 1,
            minFaceDetectionConfidence: 0.5,
            minFacePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          });
          return { hand, face };
        };
        let pair: { hand: HandLandmarker; face: FaceLandmarker };
        try {
          pair = await make("GPU");
        } catch {
          pair = await make("CPU");
        }
        this.handLm = pair.hand;
        this.faceLm = pair.face;
        this.status = "ready";
        onStatus?.("ready");
        return true;
      } catch {
        this.status = "error";
        this.loadPromise = null;
        onStatus?.("error");
        return false;
      }
    })();
    return this.loadPromise;
  }

  private runVideo(
    video: HTMLVideoElement | HTMLCanvasElement,
    ts: number,
    outW: number,
    outH: number,
  ): BodyParts {
    const parts: BodyParts = { face: null, hands: [] };
    if (this.faceLm) {
      try {
        const res = this.faceLm.detectForVideo(video, ts);
        const mesh = res.faceLandmarks?.[0];
        if (mesh) parts.face = toFace(mesh, outW, outH);
      } catch {
        // A dropped frame is not a lost model; next pass retries.
      }
    }
    if (this.handLm) {
      try {
        const res = this.handLm.detectForVideo(video, ts);
        const hands: HandBox[] = [];
        (res.landmarks ?? []).forEach((lm, i) => {
          const cat = res.handedness?.[i]?.[0]?.categoryName ?? null;
          const hand = toHand(lm, cat, outW, outH);
          if (hand) hands.push(hand);
        });
        hands.sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
        parts.hands = hands.slice(0, 2);
      } catch {
        // Same: transient failures just yield no hands this pass.
      }
    }
    return parts;
  }

  /**
   * Detect on the live camera element. Returns null when the model
   * isn't ready or the video has no frame yet — the caller keeps
   * whatever the smoothing tracker is already holding.
   */
  detectVideo(
    video: HTMLVideoElement,
    outW: number,
    outH: number,
  ): BodyParts | null {
    if (this.status !== "ready" || !this.handLm || !this.faceLm) {
      return null;
    }
    if (video.readyState < 2 || video.videoWidth === 0) return null;
    // detectForVideo needs strictly increasing timestamps.
    const ts = Math.max(performance.now(), this.lastVideoTs + 1);
    this.lastVideoTs = ts;
    return this.runVideo(video, ts, outW, outH);
  }

  /**
   * Detect on a still image (the photo source). The tasks run in
   * VIDEO mode, so the photo is drawn to a scratch canvas and fed
   * through the same video path. A photo doesn't move, so results
   * are cached per image + size and the same parts come back until
   * the photo changes.
   */
  detectImage(
    img: HTMLImageElement,
    outW: number,
    outH: number,
  ): BodyParts | null {
    if (this.status !== "ready" || !this.handLm || !this.faceLm) {
      return null;
    }
    if (!img.complete || img.naturalWidth === 0) return null;
    const key = `${img.src}|${outW}x${outH}`;
    if (this.lastImageKey === key && this.lastImageParts) {
      return this.lastImageParts;
    }
    const canvas = this.imageCanvas ?? document.createElement("canvas");
    this.imageCanvas = canvas;
    // The model downscales internally; cap the scratch canvas so a
    // huge photo doesn't cost a huge upload to the delegate.
    const scale = Math.min(1, 640 / img.naturalWidth);
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const cctx = canvas.getContext("2d");
    if (!cctx) return null;
    cctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const ts = Math.max(performance.now(), this.lastVideoTs + 1);
    this.lastVideoTs = ts;
    const parts = this.runVideo(canvas, ts, outW, outH);
    this.lastImageKey = key;
    this.lastImageParts = parts;
    return parts;
  }
}

// ---------------------------------------------------------------------------
// Smoothing tracker: landmark detections arrive a few times a
// second; between agent passes the overlay positions come from
// here, so a mark anchored to a face or hand follows the person
// continuously. Coasts ~6 detection rounds (~1s) through dropouts.
// ---------------------------------------------------------------------------

const MAX_BODY_MISSES = 6;
const SMOOTH = 0.55;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpBox(a: Box, b: Box, t: number): Box {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    w: lerp(a.w, b.w, t),
    h: lerp(a.h, b.h, t),
  };
}

function lerpPt(a: Pt, b: Pt, t: number): Pt {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

function centerDist(a: Box, b: Box): number {
  return Math.hypot(
    a.x + a.w / 2 - (b.x + b.w / 2),
    a.y + a.h / 2 - (b.y + b.h / 2),
  );
}

interface FaceState {
  face: FaceBox;
  misses: number;
}

interface HandState {
  hand: HandBox;
  misses: number;
}

export class BodyTracker {
  private faceState: FaceState | null = null;
  private handStates: HandState[] = [];

  reset(): void {
    this.faceState = null;
    this.handStates = [];
  }

  /** Feed one detection pass; returns the smoothed body parts. */
  update(det: BodyParts): BodyParts {
    // Face.
    if (det.face) {
      const df = det.face;
      const prev = this.faceState;
      const gate = prev
        ? Math.max(prev.face.box.w, prev.face.box.h) * 1.1 + 40
        : 0;
      if (prev && centerDist(prev.face.box, df.box) < gate) {
        const old = prev.face;
        const eyes =
          old.eyes.length === 2 && df.eyes.length === 2
            ? old.eyes.map((e, i) => lerpPt(e, df.eyes[i] as Pt, SMOOTH))
            : df.eyes.length > 0
              ? df.eyes
              : old.eyes;
        prev.face = {
          box: lerpBox(old.box, df.box, SMOOTH),
          eyes,
          nose:
            old.nose && df.nose
              ? lerpPt(old.nose, df.nose, SMOOTH)
              : (df.nose ?? old.nose),
          mouth:
            old.mouth && df.mouth
              ? lerpPt(old.mouth, df.mouth, SMOOTH)
              : (df.mouth ?? old.mouth),
        };
        prev.misses = 0;
      } else {
        this.faceState = { face: df, misses: 0 };
      }
    } else if (this.faceState) {
      this.faceState.misses++;
      if (this.faceState.misses > MAX_BODY_MISSES) this.faceState = null;
    }

    // Hands: match by center distance, smooth, coast the rest.
    // Landmark order is fixed by the model (21 joints, fingertips
    // at known indices), so point-by-point smoothing is exact —
    // no finger ever swaps with another.
    const usedDet = new Set<number>();
    for (const st of this.handStates) {
      let bestIdx = -1;
      let bestDist = Infinity;
      det.hands.forEach((hd, i) => {
        if (usedDet.has(i)) return;
        const d = centerDist(st.hand.box, hd.box);
        const gate = Math.max(st.hand.box.w, st.hand.box.h) * 1.2 + 30;
        if (d < gate && d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      });
      if (bestIdx >= 0) {
        usedDet.add(bestIdx);
        const nd = det.hands[bestIdx] as HandBox;
        const old = st.hand;
        const smoothPts = (a: Pt[], b: Pt[]): Pt[] =>
          a.length === b.length && b.length > 0
            ? a.map((p, i) => lerpPt(p, b[i] as Pt, SMOOTH))
            : b;
        st.hand = {
          box: lerpBox(old.box, nd.box, SMOOTH),
          palm: lerpPt(old.palm, nd.palm, SMOOTH),
          wrist: lerpPt(old.wrist, nd.wrist, SMOOTH),
          fingers: smoothPts(old.fingers, nd.fingers),
          landmarks: smoothPts(old.landmarks, nd.landmarks),
          pinching: nd.pinching,
          handedness: nd.handedness ?? old.handedness,
        };
        st.misses = 0;
      } else {
        st.misses++;
      }
    }
    this.handStates = this.handStates.filter(
      (s) => s.misses <= MAX_BODY_MISSES,
    );
    det.hands.forEach((hd, i) => {
      if (!usedDet.has(i)) this.handStates.push({ hand: hd, misses: 0 });
    });
    // Biggest hand first, consistently, so "hand 1" is stable.
    const hands = [...this.handStates]
      .sort(
        (a, b) => b.hand.box.w * b.hand.box.h - a.hand.box.w * a.hand.box.h,
      )
      .map((s) => s.hand);
    return { face: this.faceState?.face ?? null, hands };
  }
}
