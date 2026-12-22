// The tracker worker: the expensive half of on-device tracking, off
// the main thread. It receives a downscaled feed frame, draws it once
// into an OffscreenCanvas, and runs whichever engine the request
// names:
//
//   objects → the MediaPipe ObjectDetector (throttled) + the edge
//             detector on the same pixels, merged exactly as before
//   hands   → the HandLandmarker + FaceLandmarker
//   body    → the PoseLandmarker
//
// It deliberately holds no app state: no Tracker, no NoticeWatcher, no
// smoothing, no React. Those stay on the main thread and consume these
// raw results, so their outputs are unchanged by the move. Built as a
// classic (IIFE) worker by client/build.mjs: the MediaPipe runtime's
// wasm loader uses importScripts, which module workers don't allow.
import { PoseEngine } from "./bodypose";
import type { MediaPipeStatus } from "./mediapipe";
import { ObjectDetectorEngine } from "./objectdetect";
import { LandmarkTracker } from "./pose";
import { DEFAULT_DETECT, detectBoxes, mergeDetections } from "./tracker";
import type {
  TrackerEngine,
  TrackerRequest,
  TrackerResponse,
} from "./tracker-worker-protocol";

// The DOM lib types `self` as a Window; in a dedicated worker it is the
// worker scope. Only these two members are used.
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<TrackerRequest>) => void) | null;
  postMessage: (message: TrackerResponse) => void;
};

// One processing canvas for every engine: each request draws its frame
// there, runs its detections on it, and is done. Requests are handled
// one at a time, so they never see each other's pixels mid-run.
let procCanvas: OffscreenCanvas | null = null;
let procCtx: OffscreenCanvasRenderingContext2D | null = null;

function processingCanvas(
  w: number,
  h: number,
): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | null {
  if (!procCanvas) procCanvas = new OffscreenCanvas(w, h);
  if (procCanvas.width !== w || procCanvas.height !== h) {
    procCanvas.width = w;
    procCanvas.height = h;
  }
  procCtx ??= procCanvas.getContext("2d", { willReadFrequently: true });
  return procCtx ? { canvas: procCanvas, ctx: procCtx } : null;
}

// ---- Status relay ----
// The engines report idle → loading → ready (or error) lazily. The main
// thread shows the same notices it always did, so only changes cross.
const lastStatus: Record<TrackerEngine, MediaPipeStatus> = {
  objects: "idle",
  hands: "idle",
  body: "idle",
};

function postStatus(engine: TrackerEngine, status: MediaPipeStatus): void {
  if (lastStatus[engine] === status) return;
  lastStatus[engine] = status;
  scope.postMessage({ kind: "status", engine, status });
}

// ---- The engines ----
// Each loads lazily on first use and is reused for the worker's
// lifetime. A failed load reports error and returns nothing — never a
// guess (the engines' own contract).
let objectEngine: ObjectDetectorEngine | null = null;
let landmarkEngine: LandmarkTracker | null = null;
let poseEngine: PoseEngine | null = null;

// The object model runs a few times a second, not every tick; its last
// boxes are cached between runs exactly as the main-thread loop did.
let objectDets: ReturnType<ObjectDetectorEngine["detectVideo"]> = [];
let objectDetsAt = 0;

function runObjects(req: Extract<TrackerRequest, { kind: "objects" }>): void {
  const surface = processingCanvas(req.w, req.h);
  if (!surface) return;
  const { canvas, ctx } = surface;
  ctx.drawImage(req.bitmap, 0, 0, req.w, req.h);

  const engine = (objectEngine ??= new ObjectDetectorEngine());
  void engine.ensureLoaded((status) => postStatus("objects", status));

  if (req.fresh) {
    objectDets = [];
    objectDetsAt = 0;
  }
  const now = performance.now();
  if (
    engine.status === "ready" &&
    now - objectDetsAt >= req.detectorIntervalMs
  ) {
    const found = engine.detectVideo(canvas, req.w, req.h);
    if (found) {
      objectDets = found;
      objectDetsAt = now;
    }
  }
  const primary = objectDets ?? [];
  const data = ctx.getImageData(0, 0, req.w, req.h);
  const edgeBoxes = detectBoxes(data.data, req.w, req.h, {
    ...DEFAULT_DETECT,
    threshold: req.threshold,
  });
  const boxes =
    primary.length > 0
      ? mergeDetections(
          primary.map((d) => ({ ...d.box, label: d.label })),
          edgeBoxes,
        )
      : edgeBoxes;
  scope.postMessage({ kind: "objects", id: req.id, boxes });
}

function runHands(req: Extract<TrackerRequest, { kind: "hands" }>): void {
  const surface = processingCanvas(req.w, req.h);
  if (!surface) return;
  const { canvas, ctx } = surface;
  ctx.drawImage(req.bitmap, 0, 0, req.w, req.h);
  const engine = (landmarkEngine ??= new LandmarkTracker());
  void engine.ensureLoaded((status) => postStatus("hands", status));
  const parts = engine.detectVideo(canvas, req.w, req.h);
  scope.postMessage({ kind: "hands", id: req.id, parts });
}

function runBody(req: Extract<TrackerRequest, { kind: "body" }>): void {
  const surface = processingCanvas(req.w, req.h);
  if (!surface) return;
  const { canvas, ctx } = surface;
  ctx.drawImage(req.bitmap, 0, 0, req.w, req.h);
  const engine = (poseEngine ??= new PoseEngine());
  void engine.ensureLoaded((status) => postStatus("body", status));
  const pose = engine.detectVideo(canvas, req.w, req.h);
  scope.postMessage({ kind: "body", id: req.id, pose });
}

scope.onmessage = (event) => {
  const req = event.data;
  try {
    if (req.kind === "objects") runObjects(req);
    else if (req.kind === "hands") runHands(req);
    else runBody(req);
  } catch {
    // A dropped frame is not a lost engine: answer empty so the main
    // loop releases its in-flight slot and the next tick retries.
    if (req.kind === "objects") {
      scope.postMessage({ kind: "objects", id: req.id, boxes: [] });
    } else if (req.kind === "hands") {
      scope.postMessage({ kind: "hands", id: req.id, parts: null });
    } else {
      scope.postMessage({ kind: "body", id: req.id, pose: null });
    }
  } finally {
    req.bitmap.close();
  }
};
