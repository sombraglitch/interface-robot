// On-device FULL-BODY pose tracking — the Body tracker.
//
// MediaPipe's PoseLandmarker (33 landmarks: nose, eyes, ears,
// shoulders, elbows, wrists, hips, knees, ankles, feet, hands)
// running on the device through @mediapipe/tasks-vision, the
// same package and loading pattern as the hand/face landmarkers
// in pose.ts and the object detector in objectdetect.ts.
//
// This is the third tracker in the trackers cycle (Off →
// Objects → Hands → Body): ONE tracker runs at a time, so this
// engine only loads and runs while Body is the active tracker.
// It exists for form work — drift detection and set completion
// read these joints: shoulder/hip lines, elbow and knee angles,
// how far a joint has drifted from where the rep started.
//
// If the model can't load (offline, unsupported browser) the
// engine reports status "error" and returns nothing — no fake
// skeleton, ever.

import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { Pt } from "./pose";
import type { Box } from "./tracker";

export type { Pt, Box };

export interface BodyPose {
  /** All 33 pose landmarks in frame pixel coordinates. */
  landmarks: Pt[];
  /** Bounding box around the visible landmarks. */
  box: Box;
  /** Named joints for form checks, in frame pixels. */
  joints: {
    nose: Pt | null;
    leftShoulder: Pt | null;
    rightShoulder: Pt | null;
    leftElbow: Pt | null;
    rightElbow: Pt | null;
    leftWrist: Pt | null;
    rightWrist: Pt | null;
    leftHip: Pt | null;
    rightHip: Pt | null;
    leftKnee: Pt | null;
    rightKnee: Pt | null;
    leftAnkle: Pt | null;
    rightAnkle: Pt | null;
  };
}

export type BodyPoseStatus = "idle" | "loading" | "ready" | "error";

const WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const POSE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

/** Bone pairs of the 33-point pose skeleton, for drawing guides. */
export const POSE_LINKS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8],
  [9, 10],
  [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19],
  [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [24, 26], [25, 27], [26, 28], [27, 29], [28, 30],
  [29, 31], [30, 32], [27, 31], [28, 32],
];

export const POSE_JOINT_NAMES: Record<number, string> = {
  0: "nose",
  11: "left shoulder", 12: "right shoulder",
  13: "left elbow", 14: "right elbow",
  15: "left wrist", 16: "right wrist",
  23: "left hip", 24: "right hip",
  25: "left knee", 26: "right knee",
  27: "left ankle", 28: "right ankle",
};

function boxOf(pts: Pt[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 1, h: 1 };
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  return { x: minX - w * 0.05, y: minY - h * 0.05, w: w * 1.1, h: h * 1.1 };
}

function toPose(norm: { x: number; y: number }[], w: number, h: number): BodyPose | null {
  if (norm.length < 33) return null;
  const pts: Pt[] = norm.map((p) => ({ x: p.x * w, y: p.y * h }));
  const at = (i: number): Pt | null => pts[i] ?? null;
  return {
    landmarks: pts,
    box: boxOf(pts),
    joints: {
      nose: at(0),
      leftShoulder: at(11), rightShoulder: at(12),
      leftElbow: at(13), rightElbow: at(14),
      leftWrist: at(15), rightWrist: at(16),
      leftHip: at(23), rightHip: at(24),
      leftKnee: at(25), rightKnee: at(26),
      leftAnkle: at(27), rightAnkle: at(28),
    },
  };
}

export class PoseEngine {
  status: BodyPoseStatus = "idle";
  private lm: PoseLandmarker | null = null;
  private loadPromise: Promise<boolean> | null = null;
  private lastVideoTs = -1;
  private lastImageKey: string | null = null;
  private lastImagePose: BodyPose | null = null;
  private imageCanvas: HTMLCanvasElement | null = null;

  ensureLoaded(onStatus?: (s: BodyPoseStatus) => void): Promise<boolean> {
    if (this.status === "ready") return Promise.resolve(true);
    if (this.loadPromise) return this.loadPromise;
    this.status = "loading";
    onStatus?.("loading");
    this.loadPromise = (async () => {
      try {
        const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
        const make = async (delegate: "GPU" | "CPU") =>
          PoseLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate },
            runningMode: "VIDEO",
            numPoses: 1,
            minPoseDetectionConfidence: 0.5,
            minPosePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          });
        try { this.lm = await make("GPU"); } catch { this.lm = await make("CPU"); }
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

  private runOn(source: HTMLVideoElement | HTMLCanvasElement, outW: number, outH: number): BodyPose | null {
    if (!this.lm) return null;
    const ts = Math.max(performance.now(), this.lastVideoTs + 1);
    this.lastVideoTs = ts;
    try {
      const res = this.lm.detectForVideo(source, ts);
      const lm = res.landmarks?.[0];
      if (!lm) return null;
      return toPose(lm, outW, outH);
    } catch { return null; }
  }

  detectVideo(video: HTMLVideoElement, outW: number, outH: number): BodyPose | null {
    if (this.status !== "ready" || !this.lm) return null;
    if (video.readyState < 2 || video.videoWidth === 0) return null;
    return this.runOn(video, outW, outH);
  }

  detectImage(img: HTMLImageElement, outW: number, outH: number): BodyPose | null {
    if (this.status !== "ready" || !this.lm) return null;
    if (!img.complete || img.naturalWidth === 0) return null;
    const key = `${img.src}|${outW}x${outH}`;
    if (this.lastImageKey === key && this.lastImagePose) return this.lastImagePose;
    const canvas = this.imageCanvas ?? document.createElement("canvas");
    this.imageCanvas = canvas;
    const scale = Math.min(1, 640 / img.naturalWidth);
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const cctx = canvas.getContext("2d");
    if (!cctx) return null;
    cctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pose = this.runOn(canvas, outW, outH);
    this.lastImageKey = key;
    this.lastImagePose = pose;
    return pose;
  }
}

// Smoothing: lerp landmarks point-by-point (fixed 33-point
// topology) and coast briefly through dropouts so the skeleton
// doesn't flicker — same shape as BodyTracker in pose.ts.
const MAX_POSE_MISSES = 6;
const SMOOTH = 0.55;
function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }

export class PoseSmoother {
  private pose: BodyPose | null = null;
  private misses = 0;
  reset(): void { this.pose = null; this.misses = 0; }
  update(det: BodyPose | null): BodyPose | null {
    if (det) {
      if (this.pose && this.pose.landmarks.length === det.landmarks.length) {
        const old = this.pose;
        const landmarks = old.landmarks.map((p, i) => {
          const n = det.landmarks[i] as Pt;
          return { x: lerp(p.x, n.x, SMOOTH), y: lerp(p.y, n.y, SMOOTH) };
        });
        const smoothed = toPose(
          landmarks.map((p) => ({ x: p.x, y: p.y })),
          1, 1,
        );
        // toPose with 1x1 would rescale; build directly instead:
        void smoothed;
        const at = (i: number): Pt | null => landmarks[i] ?? null;
        this.pose = {
          landmarks,
          box: boxOf(landmarks),
          joints: {
            nose: at(0),
            leftShoulder: at(11), rightShoulder: at(12),
            leftElbow: at(13), rightElbow: at(14),
            leftWrist: at(15), rightWrist: at(16),
            leftHip: at(23), rightHip: at(24),
            leftKnee: at(25), rightKnee: at(26),
            leftAnkle: at(27), rightAnkle: at(28),
          },
        };
      } else {
        this.pose = det;
      }
      this.misses = 0;
      return this.pose;
    }
    if (this.pose) {
      this.misses++;
      if (this.misses > MAX_POSE_MISSES) { this.pose = null; return null; }
      return this.pose;
    }
    return null;
  }
}
