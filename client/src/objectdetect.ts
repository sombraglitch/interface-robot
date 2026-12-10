// On-device object detection — the PRIMARY object tracker.
//
// MediaPipe's ObjectDetector (EfficientDet-Lite0, Google's COCO
// model bundle) running on the device through the same
// @mediapipe/tasks-vision package the hand/face landmarkers in
// pose.ts use. Where the edge detector (tracker.ts) sees outlines
// and guesses at objects, this sees WHOLE objects and names the
// ones it knows — "car", "dog", "cup", "person" — so its boxes
// are the tracker's primary candidates. It only knows its
// trained classes, though, so the edge detector stays as the
// fallback for everything else: the two sources merge in
// tracker.ts (mergeDetections) and feed the same Tracker, the
// same rectangles, and the same targeting system.
//
// Loading mirrors LandmarkTracker exactly: lazy, from the pinned
// CDN, GPU delegate with a CPU fallback. If the model can't load
// (offline, unsupported browser), the engine reports status
// "error" and the tracker simply runs on the edge fallback
// alone — no fake objects, ever.

import { FilesetResolver, ObjectDetector } from "@mediapipe/tasks-vision";
import type { Box } from "./tracker";

export interface DetectedObject {
  /** Bounding box in the caller's (processing-frame) pixel space. */
  box: Box;
  /** The model's name for the thing: "car", "dog", "laptop", … */
  label: string;
  /** Model confidence, 0-1. */
  score: number;
}

export type ObjectDetectStatus = "idle" | "loading" | "ready" | "error";

// Pinned to the installed @mediapipe/tasks-vision version; the
// model file is Google's official MediaPipe model bundle (the
// same storage bucket as the hand/face models in pose.ts).
const WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const OBJECT_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite";

// Below this confidence a "detection" is a guess the tracker is
// better off without — the edge fallback covers the thing
// anonymously instead of the screen wearing a wrong name.
const SCORE_THRESHOLD = 0.35;
// The model may report more candidates than the tracker can use
// (the cap of three is enforced downstream); a handful of extras
// lets the merge pick the best-covered set.
const MAX_RESULTS = 10;
// Specks are not objects: a box under this fraction of the frame
// is dropped before it can fight for one of the three slots.
const MIN_AREA_FRAC = 0.003;

/** Overlap area of two boxes (0 when they don't touch). */
function intersectionArea(a: Box, b: Box): number {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return iw > 0 && ih > 0 ? iw * ih : 0;
}

function boxIou(a: Box, b: Box): number {
  const inter = intersectionArea(a, b);
  if (inter <= 0) return 0;
  const unionArea = a.w * a.h + b.w * b.h - inter;
  return unionArea > 0 ? inter / unionArea : 0;
}

export class ObjectDetectorEngine {
  status: ObjectDetectStatus = "idle";
  private detector: ObjectDetector | null = null;
  private loadPromise: Promise<boolean> | null = null;
  private lastVideoTs = -1;
  private lastImageKey: string | null = null;
  private lastImageDets: DetectedObject[] | null = null;
  private imageCanvas: HTMLCanvasElement | null = null;

  /** Load the WASM runtime + the model. Safe to call repeatedly. */
  ensureLoaded(
    onStatus?: (status: ObjectDetectStatus) => void,
  ): Promise<boolean> {
    if (this.status === "ready") return Promise.resolve(true);
    if (this.loadPromise) return this.loadPromise;
    this.status = "loading";
    onStatus?.("loading");
    this.loadPromise = (async () => {
      try {
        const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
        const make = async (delegate: "GPU" | "CPU") =>
          ObjectDetector.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: OBJECT_MODEL_URL, delegate },
            runningMode: "VIDEO",
            scoreThreshold: SCORE_THRESHOLD,
            maxResults: MAX_RESULTS,
          });
        try {
          this.detector = await make("GPU");
        } catch {
          this.detector = await make("CPU");
        }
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

  /**
   * Run one detection pass over a video-frame source whose native
   * pixel size is srcW × srcH, and return the objects in the
   * caller's outW × outH space (the app passes its 320px
   * processing-frame size, so results line up with the edge
   * tracker's boxes).
   */
  private runOn(
    source: HTMLVideoElement | HTMLCanvasElement,
    srcW: number,
    srcH: number,
    outW: number,
    outH: number,
  ): DetectedObject[] {
    if (!this.detector || srcW <= 0 || srcH <= 0) return [];
    // detectForVideo needs strictly increasing timestamps.
    const ts = Math.max(performance.now(), this.lastVideoTs + 1);
    this.lastVideoTs = ts;
    let raw: DetectedObject[] = [];
    try {
      const res = this.detector.detectForVideo(source, ts);
      const sx = outW / srcW;
      const sy = outH / srcH;
      const frameArea = outW * outH;
      for (const det of res.detections ?? []) {
        const bb = det.boundingBox;
        const cat = det.categories?.[0];
        if (!bb || !cat || !cat.categoryName) continue;
        const box: Box = {
          x: Math.max(0, bb.originX * sx),
          y: Math.max(0, bb.originY * sy),
          w: Math.min(outW, (bb.originX + bb.width) * sx) -
            Math.max(0, bb.originX * sx),
          h: Math.min(outH, (bb.originY + bb.height) * sy) -
            Math.max(0, bb.originY * sy),
        };
        if (box.w < 4 || box.h < 4) continue;
        if (box.w * box.h < MIN_AREA_FRAC * frameArea) continue;
        raw.push({ box, label: cat.categoryName, score: cat.score });
      }
    } catch {
      // A dropped frame is not a lost model; next pass retries.
      return [];
    }
    // The model mostly de-duplicates itself, but the same thing
    // can come back twice under one label (or two labels on one
    // box): keep the stronger claim, so one object never enters
    // the tracker as two candidates.
    raw.sort((a, b) => b.score - a.score);
    const kept: DetectedObject[] = [];
    for (const d of raw) {
      const dupe = kept.some(
        (k) =>
          (k.label === d.label && boxIou(k.box, d.box) > 0.5) ||
          boxIou(k.box, d.box) > 0.75,
      );
      if (!dupe) kept.push(d);
    }
    return kept;
  }

  /**
   * Detect on the live camera (or the picked video playing in the
   * same element). Returns null when the model isn't ready or the
   * video has no frame yet — the caller keeps whatever it is
   * already holding.
   */
  detectVideo(
    video: HTMLVideoElement,
    outW: number,
    outH: number,
  ): DetectedObject[] | null {
    if (this.status !== "ready" || !this.detector) return null;
    if (video.readyState < 2 || video.videoWidth === 0) return null;
    return this.runOn(video, video.videoWidth, video.videoHeight, outW, outH);
  }

  /**
   * Detect on a still image (the photo source). The task runs in
   * VIDEO mode, so the photo is drawn to a scratch canvas and fed
   * through the same video path. A photo doesn't move, so results
   * are cached per image + size and the same objects come back
   * until the photo changes.
   */
  detectImage(
    img: HTMLImageElement,
    outW: number,
    outH: number,
  ): DetectedObject[] | null {
    if (this.status !== "ready" || !this.detector) return null;
    if (!img.complete || img.naturalWidth === 0) return null;
    const key = `${img.src}|${outW}x${outH}`;
    if (this.lastImageKey === key && this.lastImageDets) {
      return this.lastImageDets;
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
    const dets = this.runOn(canvas, canvas.width, canvas.height, outW, outH);
    this.lastImageKey = key;
    this.lastImageDets = dets;
    return dets;
  }
}
