// The tracker worker's message contract, shared by the main-thread
// client (tracker-worker-client.ts) and the worker itself
// (tracker-worker.ts). The worker owns the expensive half of
// tracking — drawing the feed frame, running the edge detector and
// the MediaPipe engines (object / hand+face / body pose) — while the
// main thread keeps the stateful, cheap half (the Tracker, the
// NoticeWatcher, the smoothers, React state) so their outputs stay
// exactly what they were before the move.
//
// Every request carries a monotonic id and one transferred
// ImageBitmap of the feed, already downscaled to the processing
// frame. Every response echoes its id, so a late reply for a frame
// the loop already dropped is simply ignored.

import type { BodyPose } from "./bodypose";
import type { MediaPipeStatus } from "./mediapipe";
import type { BodyParts } from "./pose";
import type { Detection } from "./tracker";

/** The three on-device engines the worker can run. */
export type TrackerEngine = "objects" | "hands" | "body";

interface BaseRequest {
  id: number;
  /** The feed frame, downscaled to processing size. Transferred,
   *  never copied; the worker closes it after use. */
  bitmap: ImageBitmap;
  /** Processing-frame width / height. */
  w: number;
  h: number;
}

export interface ObjectsRequest extends BaseRequest {
  kind: "objects";
  /** Sobel threshold from the app's slider. */
  threshold: number;
  /** How often the object model may run (the loop's own cadence:
   *  faster while the tracking gate is open, slower while only
   *  noticing). */
  detectorIntervalMs: number;
  /** First request of a loop run: drop the detector's cached
   *  boxes so a previous scene can never leak into this one. */
  fresh: boolean;
}

export interface HandsRequest extends BaseRequest {
  kind: "hands";
}

export interface BodyRequest extends BaseRequest {
  kind: "body";
}

export type TrackerRequest = ObjectsRequest | HandsRequest | BodyRequest;

export interface ObjectsResponse {
  kind: "objects";
  id: number;
  /** Detector-first, edge-fallback candidates in processing pixels
   *  (already merged and capped). */
  boxes: Detection[];
}

export interface HandsResponse {
  kind: "hands";
  id: number;
  /** Raw hand/face landmarks, or null while the model isn't
   *  ready / found nothing. */
  parts: BodyParts | null;
}

export interface BodyResponse {
  kind: "body";
  id: number;
  /** Raw 33-landmark pose, or null while the model isn't ready /
   *  found nothing. */
  pose: BodyPose | null;
}

export interface StatusResponse {
  kind: "status";
  engine: TrackerEngine;
  status: MediaPipeStatus;
}

export type TrackerResponse =
  | ObjectsResponse
  | HandsResponse
  | BodyResponse
  | StatusResponse;

/** Transfer list helper: a request's bitmap is moved, not copied. */
export function requestTransfer(req: TrackerRequest): Transferable[] {
  return [req.bitmap];
}
