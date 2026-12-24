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
  /** The worker itself failed (script missing, runtime crash). The
   *  client respawns it when it had been alive and delivering, so
   *  this is a heads-up, not a death sentence. */
  onError?: (message: string) => void;
  /** Per-frame reply bound: a wedged inference rejects instead of
   *  hanging the caller's loop forever. Default 5s (frames tick at
   *  ~110ms; even a slow CPU delegate answers well inside this). */
  timeoutMs?: number;
}

export const TRACKER_REQUEST_TIMEOUT_MS = 5000;
/** A worker that dies younger than this without ever delivering is
 *  treated as unloadable (404/broken bundle), not respawned in a
 *  hot loop; requests then reject fast instead of hanging. */
const RESPAWN_MIN_LIFE_MS = 2000;

interface Pending {
  resolve: (response: TrackerResponse) => void;
  reject: (error: Error) => void;
}

export class TrackerWorkerClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private disposed = false;
  private unavailable = false;
  private spawnedAt = 0;
  private delivered = false;
  private readonly timeoutMs: number;

  constructor(private options: TrackerWorkerOptions) {
    this.timeoutMs = options.timeoutMs ?? TRACKER_REQUEST_TIMEOUT_MS;
    this.worker = this.spawnWorker();
  }

  private spawnWorker(): Worker {
    this.spawnedAt = Date.now();
    this.delivered = false;
    const worker = new Worker(TRACKER_WORKER_URL);
    worker.onmessage = (event: MessageEvent<TrackerResponse>) => {
      const msg = event.data;
      this.delivered = true;
      if (msg.kind === "status") {
        this.options.onStatus(msg.engine, msg.status);
        return;
      }
      const pending = this.pending.get(msg.id);
      if (!pending) return; // A frame the loop already stopped waiting for.
      this.pending.delete(msg.id);
      pending.resolve(msg);
    };
    worker.onerror = (event) => {
      this.recoverFromFailure(
        new Error(event.message || "the tracking worker couldn't start"),
      );
    };
    worker.onmessageerror = () => {
      this.recoverFromFailure(
        new Error("the tracking worker sent a message it couldn't read"),
      );
    };
    return worker;
  }

  /** A dead worker fails its in-flight frames, then either respawns
   *  (it had been alive and delivering) or stays unavailable
   *  (instant death = unloadable script; respawning would spin).
   *  Either way no caller is left awaiting a promise that never
   *  settles — loops drop the frame and tick again. */
  private recoverFromFailure(error: Error): void {
    this.failAll(error);
    if (this.disposed) return;
    const livedAndDelivered =
      this.delivered || Date.now() - this.spawnedAt > RESPAWN_MIN_LIFE_MS;
    try {
      this.worker.terminate();
    } catch {}
    if (livedAndDelivered) {
      this.worker = this.spawnWorker();
    } else {
      this.unavailable = true;
    }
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
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const p of pending) {
      p.reject(new Error("the tracking worker is closed"));
    }
    this.worker.terminate();
  }

  private request<T extends TrackerResponse>(req: TrackerRequest): Promise<T> {
    if (this.disposed) {
      req.bitmap.close();
      return Promise.reject(new Error("the tracking worker is closed"));
    }
    if (this.unavailable) {
      req.bitmap.close();
      return Promise.reject(new Error("the tracking worker is unavailable"));
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(req.id)) return;
        reject(new Error("the tracking frame timed out"));
      }, this.timeoutMs);
      this.pending.set(req.id, {
        resolve: (response) => {
          clearTimeout(timer);
          resolve(response as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        this.worker.postMessage(req, requestTransfer(req));
      } catch (error) {
        this.pending.delete(req.id);
        clearTimeout(timer);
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
