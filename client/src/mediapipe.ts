// Shared MediaPipe plumbing for the on-device trackers: the
// object detector, hand/face landmarkers, and full-body pose all
// load lazily from the pinned CDN, GPU delegate first with a CPU
// fallback. That state machine lives here once; each engine
// keeps its own model and configuration and hands the loader a
// `make` that builds its task(s). A model that can't load
// reports "error" and the engine returns nothing — never a guess.

import { FilesetResolver } from "@mediapipe/tasks-vision";

export type MediaPipeStatus = "idle" | "loading" | "ready" | "error";

type VisionFileset = Awaited<
  ReturnType<typeof FilesetResolver.forVisionTasks>
>;

// Pinned to the installed @mediapipe/tasks-vision version.
const WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";

/**
 * One engine's lazy load: idle → loading → ready (or error, from
 * which a later call retries). Concurrent calls share the load
 * in flight; once ready it resolves true immediately.
 */
export class MediaPipeLoader<T> {
  status: MediaPipeStatus = "idle";
  /** The built task(s); null until the load succeeds. */
  task: T | null = null;
  private loadPromise: Promise<boolean> | null = null;

  ensureLoaded(
    make: (fileset: VisionFileset, delegate: "GPU" | "CPU") => Promise<T>,
    onStatus?: (status: MediaPipeStatus) => void,
  ): Promise<boolean> {
    if (this.status === "ready") return Promise.resolve(true);
    if (this.loadPromise) return this.loadPromise;
    this.status = "loading";
    onStatus?.("loading");
    this.loadPromise = (async () => {
      try {
        const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
        try {
          this.task = await make(fileset, "GPU");
        } catch {
          this.task = await make(fileset, "CPU");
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
}

/**
 * The reused scratch canvas a still photo is drawn to before
 * feeding a VIDEO-mode task, capped at 640px wide (the model
 * downscales internally; a huge photo shouldn't cost a huge
 * upload to the delegate).
 */
export class ImageScratchCanvas {
  private canvas: HTMLCanvasElement | null = null;

  /** Draw the image; null when no 2D context is available. */
  draw(img: HTMLImageElement): HTMLCanvasElement | null {
    const canvas = this.canvas ?? document.createElement("canvas");
    this.canvas = canvas;
    const scale = Math.min(1, 640 / img.naturalWidth);
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
}
