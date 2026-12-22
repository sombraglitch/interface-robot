// useTrackers — the tracker processing loops and the tracker
// mode state as one hook. Extracted verbatim from App()
// (2026-12-14 cleanup, fourth hooks slice, after useDock,
// useChat, and useCamera's feed lifecycle): the object
// processing loop (detector-first, edge fallback), the
// hand/face landmark loop, the full-body pose loop, the
// hand-occlusion layer effect, the tracking gate and the
// active-tracker mode state (off / objects / hands / body)
// with its switching implementation, and the state those
// loops produce (tracks, body parts, pose, statuses) —
// moved without behavior change.
//
// App() calls the hook right after useCamera, at the exact
// spot the processing loops sat, so effect order is
// unchanged, and destructures the returned names under
// their original identifiers. The state declarations used
// to sit scattered near the top of App(); they register
// here now, below the sections that only ever read them
// from callbacks (the scene clearing, the targeting
// applier) — those closures resolve the destructured names
// by the time they run. The one eager reader above the
// hook call, resetScene / clearSceneOnStop's dependency
// array naming setTrackingOn, dropped that entry: the
// setter is a stable useCallback, so the array's behavior
// is identical.
//
// What the trackers need from the rest of App() arrives as
// deps: the feed itself (useCamera's video / photo
// elements, source, and running flag — the loops read the
// feed exactly as they did inline), the stage geometry
// (source / processing / stage sizes, which the canvas
// layout also owns), the notice setter, and the seams into
// sections outside this hook — the reaction engine
// (useReaction, called just above this hook; the object
// loop's noticing branch reads the watcher and hands it
// new things through the handler ref), and the
// switch's clearing targets (selection, zoom, targeting)
// plus setLive, since switching to Objects starts the
// live watching and switching away puts it down.
// Everything else — the gate, the mode, the engines, the
// detection cache, occlusion — is the trackers' own and
// lives here.
import {
type Dispatch,
type RefObject,
type SetStateAction,
useCallback,
useEffect,
useRef,
useState,
} from "react";
import {
DEFAULT_DETECT,
type Track,
Tracker,
} from "./tracker";
import type { NoticedThing, NoticeWatcher } from "./notice";
import {
type BodyParts,
BodyTracker,
type BodyTrackStatus,
HAND_LINKS,
type Pt,
} from "./pose";
import {
type BodyPose,
type BodyPoseStatus,
PoseSmoother,
} from "./bodypose";
import { TrackerWorkerClient } from "./tracker-worker-client";
import {
clamp,
type Notice,
PROC_WIDTH,
type SourceKind,
TRACKER_CYCLE,
TRACKER_INFO,
type TrackerId,
} from "./app-shared";

/** Grab one feed frame as a transferable bitmap, downscaled to the
 *  processing size. Null when the source has no real frame yet
 *  (video warming up, photo not decoded) or the copy failed.
 *  createImageBitmap does the scale off the main thread's draw path,
 *  so the loop only pays for the copy, not a canvas readback. */
async function grabFrame(
  srcEl: HTMLVideoElement | HTMLImageElement,
  w: number,
  h: number,
): Promise<ImageBitmap | null> {
  try {
    if (typeof (srcEl as HTMLVideoElement).videoWidth === "number") {
      const v = srcEl as HTMLVideoElement;
      if (v.readyState < 2 || v.videoWidth === 0) return null;
      return await createImageBitmap(v, 0, 0, v.videoWidth, v.videoHeight, {
        resizeWidth: w,
        resizeHeight: h,
        resizeQuality: "low",
      });
    }
    const im = srcEl as HTMLImageElement;
    if (!im.complete || im.naturalWidth === 0) return null;
    return await createImageBitmap(im, 0, 0, im.naturalWidth, im.naturalHeight, {
      resizeWidth: w,
      resizeHeight: h,
      resizeQuality: "low",
    });
  } catch {
    return null;
  }
}

/** Everything useTrackers reads or writes outside itself. */
export interface UseTrackersDeps {
  /** The feed elements and state, from useCamera: the loops
   *  read the video (camera / simulated) or the photo
   *  element directly, exactly as they did inline. */
  videoRef: RefObject<HTMLVideoElement | null>;
  imgRef: RefObject<HTMLImageElement | null>;
  source: SourceKind;
  running: boolean;
  /** Stage geometry, owned by App()'s layout: the source
   *  size the loops gate and scale by, the processing size
   *  the object loop maintains and the body loops scale
   *  coordinates by, and the stage size the occlusion
   *  layer draws into. */
  srcSize: { w: number; h: number };
  srcSizeRef: RefObject<{ w: number; h: number }>;
  procSizeRef: RefObject<{ w: number; h: number }>;
  setProcSize: Dispatch<SetStateAction<{ w: number; h: number }>>;
  stageSizeRef: RefObject<{ w: number; h: number }>;
  /** The reaction seam: while React is on, the object loop
   *  feeds the same merged detections to the NoticeWatcher
   *  even with the gate shut, and a genuinely new thing
   *  goes to the handler the reaction engine assigned.
   *  The engine itself is useReaction (use-reaction.ts). */
  reactOn: boolean;
  noticeWatcherRef: RefObject<NoticeWatcher>;
  noticedHandlerRef: RefObject<(thing: NoticedThing) => void>;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  /** The switch's clearing targets in App(): leaving
   *  Objects clears the selection, the zoom, and the
   *  targeting locks with the rectangles. The targeting
   *  setter is typed by the one config the switch sends
   *  it — the empty, inactive one. */
  setSelectedId: Dispatch<SetStateAction<number | null>>;
  setZoomId: Dispatch<SetStateAction<number | null>>;
  setTargeting: (next: { active: boolean; targets: never[] }) => void;
  /** Live watching follows the Objects tracker: the switch
   *  starts it with Objects and puts it down with every
   *  other mode. setLive itself stays in App(), beside
   *  the live state it drives. */
  setLive: (on: boolean) => void;
}

export function useTrackers(deps: UseTrackersDeps) {
  const {
    videoRef,
    imgRef,
    source,
    running,
    srcSize,
    srcSizeRef,
    procSizeRef,
    setProcSize,
    stageSizeRef,
    reactOn,
    noticeWatcherRef,
    noticedHandlerRef,
    setNotice,
    setSelectedId,
    setZoomId,
    setTargeting,
    setLive,
  } = deps;

  const occCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const occMaskRef = useRef<HTMLCanvasElement | null>(null);
  const trackerRef = useRef<Tracker>(new Tracker());
  // The tracking worker (see tracker-worker.ts): the detectors' heavy
  // compute runs there; this handle is the one round trip per frame.
  const workerRef = useRef<TrackerWorkerClient | null>(null);

  const [threshold, setThreshold] = useState(DEFAULT_DETECT.threshold);
  const thresholdRef = useRef(threshold);
  thresholdRef.current = threshold;

  const [tracks, setTracks] = useState<Track[]>([]);
  const tracksRef = useRef<Track[]>([]);
  tracksRef.current = tracks;

  // ---- The tracking gate ----
  // In camera mode TRACKING IS OFF BY DEFAULT (the user's call,
  // 2026-12-06): when a feed starts, the tracker does not run —
  // no rectangles on screen, no live watching — until the AGENT
  // switches it on, when it is asked to look or track something
  // or when it decides it needs to look; it switches off again
  // when the looking is done (or when the user says stop). The
  // agent works the gate through the `tracking` field of its
  // passes ("on" / "off" / null), applied by applyTrackingOrder;
  // the gate's state rides along with every pass as `trackingOn`
  // so the agent always knows whether it is watching. While the
  // gate is off the processing loop below never detects, so
  // there are no tracks at all; the passes still receive their
  // frame snapshots (captured straight off the feed element), so
  // the agent can answer a quick question from a snapshot without
  // switching tracking on. A fresh scene resets the gate to off
  // (resetScene / stopCamera below), like the targeting config.
  const [trackingOn, setTrackingOnState] = useState(false);
  const trackingOnRef = useRef(false);
  const setTrackingOn = useCallback((on: boolean) => {
    trackingOnRef.current = on;
    setTrackingOnState(on);
  }, []);
  // ---- The active tracker (one at a time) ----
  // Which of the trackers is running right now. The real
  // switching implementation is assigned below in this hook
  // (where the body/pose refs it clears also live) and
  // reached through this ref — the same forward-ref pattern as
  // applyTrackingOrder below. trackingOn above is now just the
  // Objects tracker's gate, kept in sync by the implementation:
  // it is on exactly while activeTracker is "objects".
  const [activeTracker, setActiveTrackerState] = useState<TrackerId>("off");
  const activeTrackerRef = useRef<TrackerId>("off");
  const setActiveTrackerRef = useRef<(next: TrackerId) => void>(() => {});
  const setActiveTracker = useCallback((next: TrackerId) => {
    setActiveTrackerRef.current(next);
  }, []);
  /** Apply a tracker order from a landed agent pass: the
   *  `tracker` field names the tracker to run (one at a time),
   *  null leaves it exactly as it stands. */
  const applyTrackerOrder = useCallback(
    (next: TrackerId | null | undefined) => {
      if (next) setActiveTrackerRef.current(next);
    },
    [],
  );
  /** The manual toggle: advance to the next tracker in the
   *  cycle (Off → Objects → Hands → Body → Off). */
  const cycleTracker = useCallback(() => {
    const idx = TRACKER_CYCLE.indexOf(activeTrackerRef.current);
    const next = TRACKER_CYCLE[(idx + 1) % TRACKER_CYCLE.length] ?? "off";
    setActiveTrackerRef.current(next);
  }, []);
  /** Apply a tracking order from a landed agent pass (or a local
   *  control): "on" starts the tracker and the live watching,
   *  "off" puts the whole watching layer away — rectangles,
   *  labels, and targeting locks with it — and null leaves the
   *  gate exactly as it stands. The real implementation is
   *  assigned below in this hook; it drives setLive, which
   *  arrives as a dep. This ref indirection is the same
   *  pattern as analyzeMutateRef — the pass handlers call
   *  the wrapper, never the implementation. */
  const applyTrackingOrderRef = useRef<
    (order: "on" | "off" | null) => void
  >(() => {});
  const applyTrackingOrder = useCallback(
    (order: "on" | "off" | null) => {
      applyTrackingOrderRef.current(order);
    },
    [],
  );

  // ---- Body tracking ----
  // A real on-device landmark model (MediaPipe HandLandmarker +
  // FaceLandmarker, loaded lazily by LandmarkTracker) spots the
  // user's face and hands with true fingertip positions; drawing
  // marks and HTML pieces anchor to them so an overlay (glasses, a
  // robot hand) rides the body part live between agent passes.
  // When the model
  // can't load, bodyStatus says so and no body parts are reported —
  // the old skin-tone guesser and its phantom hands are gone.
  const [bodyParts, setBodyParts] = useState<BodyParts>({
    face: null,
    hands: [],
  });
  const bodyPartsRef = useRef<BodyParts>({ face: null, hands: [] });
  bodyPartsRef.current = bodyParts;
  const bodyTrackerRef = useRef<BodyTracker>(new BodyTracker());
  const [bodyStatus, setBodyStatus] = useState<BodyTrackStatus>("idle");
  const bodyErrorNoticeRef = useRef(false);

  // ---- Full-body pose tracking (the Body tracker) ----
  // MediaPipe's PoseLandmarker (33 landmarks) via PoseEngine in
  // bodypose.ts; the smoother carries the skeleton between
  // passes. Runs ONLY while Body is the active tracker (one
  // tracker at a time). When the model can't load, poseStatus
  // says so and no skeleton is reported — never a fake one.
  const [poseParts, setPoseParts] = useState<BodyPose | null>(null);
  const posePartsRef = useRef<BodyPose | null>(null);
  posePartsRef.current = poseParts;
  const poseSmootherRef = useRef<PoseSmoother>(new PoseSmoother());
  const [poseStatus, setPoseStatus] = useState<BodyPoseStatus>("idle");
  const poseErrorNoticeRef = useRef(false);

  // ---- Object detection (the tracker's primary source) ----
  // MediaPipe's ObjectDetector runs FIRST in the processing loop:
  // whole objects with labels for the things it knows. The edge
  // detector is the fallback for everything it doesn't recognize
  // (mergeDetections in tracker.ts). Both now run in the tracker
  // worker (tracker-worker.ts) on the same downscaled frame; this
  // ref only remembers whether the one honest "couldn't load"
  // notice was already shown. If the model can't load, the worker
  // reports it and the tracker carries on with edges alone.
  const objErrorNoticeRef = useRef(false);

  // ---- Hand occlusion ----
  // When on (the default), a tracked hand passes IN FRONT of the
  // overlay layer and the world-anchored cards — pieces stuck to
  // things in the room look like they sit behind the hand. The
  // occlusion canvas lets touches through, so tools the user
  // operates in the overlay stay usable either way. The drawing
  // itself lives in the occlusion-layer effect below.
  const [handOcclusion, setHandOcclusion] = useState(true);
  const handOcclusionRef = useRef(true);
  handOcclusionRef.current = handOcclusion;

  // The tracking gate's real switch (see the gate state above,
  // where the ref and the wrapper live).
  // ON: the tracker starts detecting (the processing loop's gate
  // opens) and the live watching starts with it — watching is
  // what tracking on MEANS. OFF: the whole watching layer goes
  // away — the track store resets, the rectangles clear, the
  // live layer clears (through setLive), and the targeting
  // locks go with them, since a lock names a track that no
  // longer exists.
  // The tracker switch (see the active-tracker state above,
  // beside the tracking gate): exactly ONE tracker runs at a time.
  // Switching replaces the running tracker — the previous
  // tracker's layer clears (rectangles + targeting for Objects,
  // hand/face parts for Hands, the skeleton for Body) — and
  // trackingOn / Live AI follow the Objects tracker, since the
  // live watching passes read the rectangles.
  setActiveTrackerRef.current = (next) => {
    const prev = activeTrackerRef.current;
    if (prev === next) return;
    activeTrackerRef.current = next;
    setActiveTrackerState(next);
    if (prev === "objects" || next !== "objects") {
      if (trackingOnRef.current) setTrackingOn(false);
      trackerRef.current.reset();
      setTracks([]);
      setSelectedId(null);
      setZoomId(null);
      setTargeting({ active: false, targets: [] });
      setLive(false);
    }
    if (next === "objects") {
      setTrackingOn(true);
      setLive(true);
    }
    if (next !== "hands" && prev === "hands") {
      bodyTrackerRef.current.reset();
      setBodyParts({ face: null, hands: [] });
    }
    if (next !== "body" && prev === "body") {
      poseSmootherRef.current.reset();
      setPoseParts(null);
    }
    setNotice({
      kind: "ok",
      text: `Tracker · ${TRACKER_INFO[next].label} — ${TRACKER_INFO[next].blurb}`,
    });
  };
  applyTrackingOrderRef.current = (order) => {
    if (order === "on") setActiveTrackerRef.current("objects");
    else if (order === "off") setActiveTrackerRef.current("off");
  };

  // ---- the tracking worker ----
  // The detectors' heavy compute (drawing the frame, edge detection,
  // MediaPipe object / hand+face / pose inference) runs in
  // tracker-worker.ts, off the main thread. This effect owns its
  // lifetime and relays its status changes into the same state and
  // notices the in-thread engines used to drive. The stateful, cheap
  // half of tracking (the Tracker, the NoticeWatcher, the smoothers,
  // every React value) stays on this thread, so the outputs are
  // exactly what they were before the move.
  useEffect(() => {
    const client = new TrackerWorkerClient({
      onStatus: (engine, status) => {
        if (engine === "objects") {
          if (status === "error" && !objErrorNoticeRef.current) {
            objErrorNoticeRef.current = true;
            setNotice({
              kind: "err",
              text: trackingOnRef.current
                ? "Object recognition couldn't load on this device — tracking keeps working on edge detection alone, so things still get boxes; they just won't come pre-labeled."
                : "Object recognition couldn't load on this device — the robot keeps noticing on edge detection alone, so new things still get spotted; they just won't come pre-labeled.",
            });
          }
          return;
        }
        if (engine === "hands") {
          setBodyStatus(status);
          if (status === "error" && !bodyErrorNoticeRef.current) {
            bodyErrorNoticeRef.current = true;
            setNotice({
              kind: "err",
              text: "Hand and face tracking couldn't load on this device — everything else still works, but overlays can't stick to your hands right now.",
            });
          }
          return;
        }
        setPoseStatus(status);
        if (status === "error" && !poseErrorNoticeRef.current) {
          poseErrorNoticeRef.current = true;
          setNotice({
            kind: "err",
            text: "Body tracking couldn't load on this device — the pose model didn't come down, so no skeleton right now. Everything else still works.",
          });
        }
      },
      onError: (message) => {
        setNotice({
          kind: "err",
          text: `The tracking engine couldn't start (${message}) — the camera still works, but nothing can be tracked right now.`,
        });
      },
    });
    workerRef.current = client;
    return () => {
      client.dispose();
      if (workerRef.current === client) workerRef.current = null;
    };
  }, [setNotice]);

  // ---- processing loop ----
  useEffect(() => {
    if (!running || source === "none" || srcSize.w === 0) return;
    const pw = PROC_WIDTH;
    const ph = clamp(Math.round((PROC_WIDTH * srcSize.h) / srcSize.w), 160, 440);
    // The processing size is still the app's (the payload builders and
    // the hand/pose loops scale by it), and the object loop is still
    // what maintains it. Only the pixels moved off this thread.
    if (procSizeRef.current.w !== pw || procSizeRef.current.h !== ph) {
      setProcSize({ w: pw, h: ph });
    }
    const srcEl = (source === "camera" || source === "video") ? videoRef.current : imgRef.current;
    if (!srcEl) return;

    // THE TRACKING GATE: with tracking off (its default in
    // camera mode — the agent switches it on when it needs to
    // look), the sizing above still runs, because the body
    // landmark loop scales its coordinates by procSize and hand
    // tracking is not the object tracker — but detection never
    // does: no boxes found, no tracks kept, nothing drawn on
    // the feed. The feed just plays, clean.
    //
    // THE ONE EXCEPTION is noticing (the reaction foundation):
    // while React is on and a moving feed runs, detection runs
    // for the NoticeWatcher even with the gate shut — quietly.
    // No rectangles, no tracks, no Live AI; the watcher reads
    // the same merged detections and only a genuinely new
    // thing ever surfaces, as the robot's reaction. A photo
    // is never noticed (nothing enters a still), and the
    // watcher-only loop ticks slower — noticing needs
    // persistence, not frame rate.
    const noticing =
      reactOn && (source === "camera" || source === "video");
    if (!trackingOn && !noticing) return;
    const client = workerRef.current;
    if (!client) return;

    let cancelled = false;
    // One frame in flight at a time: a slow detection drops the next
    // tick instead of queueing frames behind it (the in-thread loop
    // blocked the thread, which had the same effect).
    let inFlight = false;
    // A fresh loop (new feed, gate reopened) tells the worker to drop
    // its cached detector boxes, so a previous scene can never leak
    // into this one.
    let fresh = true;
    const tick = () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      const nowMs = performance.now();
      void grabFrame(srcEl, pw, ph).then(async (bitmap) => {
        if (!bitmap) {
          inFlight = false;
          return;
        }
        try {
          // DETECTOR FIRST, EDGES AS FALLBACK happens in the worker;
          // what comes back is the same merged, capped candidate list
          // the Tracker and the NoticeWatcher consumed in-thread.
          const res = await client.objects({
            bitmap,
            w: pw,
            h: ph,
            threshold: thresholdRef.current,
            detectorIntervalMs: trackingOn ? 200 : 300,
            fresh,
          });
          fresh = false;
          if (cancelled) return;
          const boxes = res.boxes;
          if (trackingOn) {
            const next = trackerRef.current.update(boxes);
            setTracks([...next]);
          }
          // Noticing reads the same detections whether or not
          // the rectangles are up: a new thing prompts the
          // avatar's reaction (see useReaction).
          if (noticing) {
            const thing = noticeWatcherRef.current.update(
              boxes,
              pw,
              ph,
              nowMs,
            );
            if (thing) noticedHandlerRef.current(thing);
          }
        } catch {
          // The worker failed; its client reported it once. The next
          // tick retries, exactly like a dropped in-thread frame.
        } finally {
          inFlight = false;
        }
      });
    };
    tick();
    const id = window.setInterval(tick, trackingOn ? 110 : 250);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [running, source, srcSize, trackingOn, reactOn]);

  // ---- body landmark loop ----
  // The landmark engine reads the frame in the worker, ~8 times a
  // second; the smoothing tracker carries the positions between
  // passes so body-anchored overlays and the body guides move
  // continuously. Runs whenever the feed runs, in both modes. The
  // model loads lazily on first use; if it can't load, one honest
  // notice says so and body parts stay empty.
  useEffect(() => {
    // ONE TRACKER AT A TIME: the hand/face landmarks run only
    // while Hands is the active tracker.
    if (!running || source === "none" || srcSize.w === 0) return;
    if (activeTracker !== "hands") return;
    const srcEl = (source === "camera" || source === "video") ? videoRef.current : imgRef.current;
    if (!srcEl) return;
    const client = workerRef.current;
    if (!client) return;
    let cancelled = false;
    let inFlight = false;
    const tick = () => {
      if (cancelled || inFlight) return;
      const { w: pw, h: ph } = procSizeRef.current;
      if (pw === 0 || ph === 0) return;
      inFlight = true;
      void grabFrame(srcEl, pw, ph).then(async (bitmap) => {
        if (!bitmap) {
          inFlight = false;
          return;
        }
        try {
          const res = await client.hands({ bitmap, w: pw, h: ph });
          if (!cancelled && res.parts) {
            setBodyParts(bodyTrackerRef.current.update(res.parts));
          }
        } catch {
          // Reported once by the worker client; next tick retries.
        } finally {
          inFlight = false;
        }
      });
    };
    tick();
    const id = window.setInterval(tick, 120);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [running, source, srcSize, activeTracker]);

  // ---- body pose loop (the Body tracker) ----
  // The PoseLandmarker reads the frame in the worker, ~8 times a
  // second, ONLY while Body is the active tracker; the smoother
  // carries the skeleton between passes. The model loads lazily on
  // first use; if it can't load, one honest notice says so and the
  // skeleton stays empty.
  useEffect(() => {
    if (!running || source === "none" || srcSize.w === 0) return;
    if (activeTracker !== "body") return;
    const srcEl = (source === "camera" || source === "video") ? videoRef.current : imgRef.current;
    if (!srcEl) return;
    const client = workerRef.current;
    if (!client) return;
    let cancelled = false;
    let inFlight = false;
    const tick = () => {
      if (cancelled || inFlight) return;
      const { w: pw, h: ph } = procSizeRef.current;
      if (pw === 0 || ph === 0) return;
      inFlight = true;
      void grabFrame(srcEl, pw, ph).then(async (bitmap) => {
        if (!bitmap) {
          inFlight = false;
          return;
        }
        try {
          const res = await client.body({ bitmap, w: pw, h: ph });
          if (!cancelled) {
            // Null still advances the smoother's coast, exactly as
            // the in-thread loop did.
            setPoseParts(poseSmootherRef.current.update(res.pose));
          }
        } catch {
          // Reported once by the worker client; next tick retries.
        } finally {
          inFlight = false;
        }
      });
    };
    tick();
    const id = window.setInterval(tick, 120);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [running, source, srcSize, activeTracker]);

  // ---- Hand occlusion layer ----
  // A second canvas stacked between the world-anchored overlay
  // pieces (z-15) and the user's tools (z-17). Each frame it draws
  // the live camera picture clipped to the silhouette of each
  // tracked hand — a filled palm polygon plus thick round strokes
  // along the finger bones, built from the 21 landmarks — so
  // wherever a hand passes, the real hand shows through ON TOP of
  // the cards and clips beneath it: they look like they sit behind
  // the hand. The hand skeleton is redrawn over the hand picture
  // so the guides stay visible. Everything is read through refs so
  // the loop never restarts (and never flickers) on re-renders;
  // when occlusion is off or no hand is tracked, the canvas clears
  // and the stage looks exactly as before.
  useEffect(() => {
    if (source === "none") return;
    const FINGER_CHAINS: number[][] = [
      [0, 1, 2, 3, 4],
      [0, 5, 6, 7, 8],
      [0, 9, 10, 11, 12],
      [0, 13, 14, 15, 16],
      [0, 17, 18, 19, 20],
      [5, 9],
      [9, 13],
      [13, 17],
      [0, 17],
    ];
    const PALM: number[] = [0, 2, 5, 9, 13, 17];
    const FINGERTIP_IDX: number[] = [4, 8, 12, 16, 20];
    let raf = 0;
    let drawn = false;
    let lastPhotoSig = "";
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = occCanvasRef.current;
      const stage = stageSizeRef.current;
      const src = srcSizeRef.current;
      if (!canvas || stage.w === 0 || stage.h === 0 || src.w === 0)
        return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.round(stage.w * dpr);
      const H = Math.round(stage.h * dpr);
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      const clear = () => {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, W, H);
        drawn = false;
      };
      const hands = bodyPartsRef.current.hands.filter(
        (h) => h.landmarks.length === 21,
      );
      if (!handOcclusionRef.current || hands.length === 0) {
        if (drawn) clear();
        return;
      }
      const srcEl =
        (source === "camera" || source === "video") ? videoRef.current : imgRef.current;
      if (!srcEl) return;
      if (source === "camera" || source === "video") {
        const v = videoRef.current;
        if (!v || v.readyState < 2) return;
      }
      // Cover-fit transform, recomputed from refs (the same math
      // as `fit` / `procToStage`, kept local so this loop is
      // stable): proc coords → stage coords.
      const proc = procSizeRef.current;
      if (proc.w === 0 || proc.h === 0) return;
      const scale = Math.max(stage.w / src.w, stage.h / src.h);
      const ox = (stage.w - src.w * scale) / 2;
      const oy = (stage.h - src.h * scale) / 2;
      const kx = (src.w / proc.w) * scale;
      const ky = (src.h / proc.h) * scale;
      const stageHands: Pt[][] = [];
      for (const hand of hands) {
        const sp: Pt[] = hand.landmarks.map((lm) => ({
          x: ox + lm.x * kx,
          y: oy + lm.y * ky,
        }));
        if (sp.length === 21) stageHands.push(sp);
      }
      if (stageHands.length === 0) {
        if (drawn) clear();
        return;
      }
      // A photo never moves: skip the redraw when the hands are
      // exactly where the last draw put them.
      if (source === "photo") {
        const sig = stageHands
          .flat()
          .map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`)
          .join("|");
        if (drawn && sig === lastPhotoSig) return;
        lastPhotoSig = sig;
      }
      const at = (sp: Pt[], i: number): Pt => sp[i] ?? { x: 0, y: 0 };
      // -- Silhouette mask: palm fill + thick finger strokes --
      const mask = occMaskRef.current ?? document.createElement("canvas");
      occMaskRef.current = mask;
      if (mask.width !== W || mask.height !== H) {
        mask.width = W;
        mask.height = H;
      }
      const mctx = mask.getContext("2d");
      if (!mctx) return;
      mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mctx.clearRect(0, 0, stage.w, stage.h);
      mctx.fillStyle = "#ffffff";
      mctx.strokeStyle = "#ffffff";
      mctx.lineCap = "round";
      mctx.lineJoin = "round";
      for (const sp of stageHands) {
        const wrist = at(sp, 0);
        const mid = at(sp, 9);
        const size = Math.hypot(mid.x - wrist.x, mid.y - wrist.y);
        if (size < 8) continue;
        mctx.beginPath();
        PALM.forEach((idx, i) => {
          const p = at(sp, idx);
          if (i === 0) mctx.moveTo(p.x, p.y);
          else mctx.lineTo(p.x, p.y);
        });
        mctx.closePath();
        mctx.fill();
        // Slightly generous width so the card never peeks out at
        // the silhouette's edge mid-motion.
        mctx.lineWidth = size * 0.38;
        for (const chain of FINGER_CHAINS) {
          mctx.beginPath();
          let started = false;
          for (const idx of chain) {
            const p = at(sp, idx);
            if (!started) {
              mctx.moveTo(p.x, p.y);
              started = true;
            } else {
              mctx.lineTo(p.x, p.y);
            }
          }
          if (started) mctx.stroke();
        }
      }
      // -- The hand's own camera picture, clipped to the mask --
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      try {
        ctx.drawImage(srcEl, ox, oy, src.w * scale, src.h * scale);
      } catch {
        return;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(mask, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      drawn = true;
      // -- Skeleton guides over the hand picture, so the tracked
      // hand still reads as tracked (same guides the main canvas
      // draws underneath the cutout) --
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const sp of stageHands) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,176,46,0.55)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (const [a, b] of HAND_LINKS) {
          const pa = at(sp, a);
          const pb = at(sp, b);
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
        }
        ctx.stroke();
        ctx.fillStyle = "#ffb02e";
        for (const idx of FINGERTIP_IDX) {
          const p = at(sp, idx);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      const canvas = occCanvasRef.current;
      const c2 = canvas?.getContext("2d");
      if (canvas && c2) {
        c2.setTransform(1, 0, 0, 1, 0, 0);
        c2.clearRect(0, 0, canvas.width, canvas.height);
      }
    };
  }, [source]);

  return {
    occCanvasRef,
    trackerRef,
    threshold,
    setThreshold,
    thresholdRef,
    tracks,
    setTracks,
    tracksRef,
    trackingOn,
    trackingOnRef,
    setTrackingOn,
    activeTracker,
    activeTrackerRef,
    setActiveTrackerState,
    setActiveTracker,
    applyTrackerOrder,
    cycleTracker,
    applyTrackingOrder,
    applyTrackingOrderRef,
    bodyParts,
    bodyPartsRef,
    setBodyParts,
    bodyTrackerRef,
    bodyStatus,
    poseParts,
    posePartsRef,
    setPoseParts,
    poseSmootherRef,
    poseStatus,
    handOcclusion,
    handOcclusionRef,
    setHandOcclusion,
  };
}
