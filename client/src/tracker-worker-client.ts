// Main-thread client for the tracker worker (tracker-worker.ts).
//
// It owns the Worker handle and a promise per request id, so a loop can
// simply await its frame's result instead of blocking on detection.
// Status messages (a lazy MediaPipe model going loading → ready / error)
// are relayed to the caller's callback, which is where the app's
// existing notices and status state still live.
//
// The worker is built as its own classic-worker entry by
// client/build.mjs; the URL below is rewritten there to the emitted
// content-hashed file name (so the service worker's cache-first rule for
// unhashed static files can never pin an old engine).
import type { MediaPipeStatus } from "./mediapipe";
import type {
  BodyRequest,
  BodyResponse,
  HandsRequest,
  HandsResponse,
  ObjectsRequest,
  ObjectsResponse,
  TrackerEngine,
  TrackerRequest,
  TrackerResponse,
} from "./tracker-worker-protocol";
import { requestTransfer } from "./tracker-worker-protocol";

const TRACKER_WORKER_URL = "/tracker-worker.js";

export interface TrackerWorkerOptions {
  /** A model's load state changed (idle / loading / ready / error). */
  onStatus: (engine: TrackerEngine, status: MediaPipeStatus) => void;
  /** The worker itself failed (script missing, runtime crash): no
   *  further results will arrive. */
  onError?: (message: string) => void;
}

interface Pending {
  resolve: (response: TrackerResponse) => void;
  reject: (error: Error) => void;
}

export class TrackerWorkerClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private disposed = false;

  constructor(private options: TrackerWorkerOptions) {
    this.worker = new Worker(TRACKER_WORKER_URL);
    this.worker.onmessage = (event: MessageEvent<TrackerResponse>) => {
      const msg = event.data;
      if (msg.kind === "status") {
        this.options.onStatus(msg.engine, msg.status);
        return;
      }
      const pending = this.pending.get(msg.id);
      if (!pending) return; // A frame the loop already stopped waiting for.
      this.pending.delete(msg.id);
      pending.resolve(msg);
    };
    this.worker.onerror = (event) => {
      this.failAll(
        new Error(event.message || "the tracking worker couldn't start"),
      );
    };
    this.worker.onmessageerror = () => {
      this.failAll(new Error("the tracking worker sent a message it couldn't read"));
    };
  }

  /** Detector + edge candidates for one frame, merged exactly as the
   *  main thread used to merge them. */
  objects(
    req: Omit<ObjectsRequest, "kind" | "id">,
  ): Promise<ObjectsResponse> {
    return this.request<ObjectsResponse>({
      kind: "objects",
      id: this.nextId++,
      ...req,
    });
  }

  /** Hand + face landmarks for one frame (null while not ready). */
  hands(req: Omit<HandsRequest, "kind" | "id">): Promise<HandsResponse> {
    return this.request<HandsResponse>({
      kind: "hands",
      id: this.nextId++,
      ...req,
    });
  }

  /** Full-body pose for one frame (null while not ready). */
  body(req: Omit<BodyRequest, "kind" | "id">): Promise<BodyResponse> {
    return this.request<BodyResponse>({
      kind: "body",
      id: this.nextId++,
      ...req,
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pending.clear();
    this.worker.terminate();
  }

  private request<T extends TrackerResponse>(req: TrackerRequest): Promise<T> {
    if (this.disposed) {
      req.bitmap.close();
      return Promise.reject(new Error("the tracking worker is closed"));
    }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(req.id, {
        resolve: resolve as (response: TrackerResponse) => void,
        reject,
      });
      try {
        this.worker.postMessage(req, requestTransfer(req));
      } catch (error) {
        this.pending.delete(req.id);
        req.bitmap.close();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private failAll(error: Error): void {
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const p of pending) p.reject(error);
    this.options.onError?.(error.message);
  }
}
