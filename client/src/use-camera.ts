// useCamera — the camera source control / feed lifecycle as
// one hook. Extracted verbatim from App() (2026-12-14 cleanup,
// third hooks slice, after useDock and useChat; first
// useCamera sub-slice): the feed elements and stream refs,
// the source / facing / torch / feed-hidden state, and the
// source-control functions App() used to hold inline —
// start / stop / flip the camera, the flashlight, mirror
// mode, the agent's camera orders, waiting for the feed to
// run, picked photo / simulated video feeds, pause / resume
// — moved without behavior change. The tracker processing
// loop, the analyze / draw passes, the reaction engine, the
// look action, and the section engine stayed in App() at
// this slice (the reaction, section, and look engines have
// since moved to useReaction / useSections / useLook) and
// read this hook's
// refs and state exactly as they read the inline
// declarations.
//
// App() calls the hook at the source-control section, where
// the functions sat, so effect order is unchanged (the one
// effect here is the unmount stream teardown), and
// destructures the returned names under their original
// identifiers. The state declarations used to sit near the
// top of App(); they register here now, below the sections
// that only ever read them from callbacks (the proof-photo
// capture, the scenario offer) — those closures resolve the
// destructured names by the time they run. The one
// render-time reader above this section, the effect that
// collapses the camera chip when the canvas or the feed
// changes, moved down beside the hook call in App.tsx; it
// reads nothing else, so its later registration changes
// nothing observable.
//
// What the feed needs from the rest of App() arrives as
// deps: the two scene-clearing callbacks (a fresh feed and
// a stopped feed clear the tracker / live / targeting /
// offer / drawings / body state — that state belongs to
// sections still in App(), so the clearing stays there and
// the feed calls it at the exact seam where it used to run
// inline), the notice setter, and the forward handles the
// chain runner and the look action reach the camera
// through. Everything else — source, facing, torch, mirror
// mode, the stream itself — is the feed's own and lives
// here.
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
type Facing,
type LookRequest,
type Notice,
type SourceKind,
} from "./app-shared";

/** Everything useCamera reads or writes outside itself. */
export interface UseCameraDeps {
  /** Clear the scene for a fresh feed (keepChat keeps the
   *  transcript): the tracker / live / targeting / offer /
   *  drawings / body reset, defined in App() beside the hook
   *  call because that state still lives there. */
  resetScene: (keepChat?: boolean) => void;
  /** The scene half of stopping the camera, same story:
   *  stopCamera's feed teardown is here, its scene clearing
   *  is this callback in App(). */
  clearSceneOnStop: () => void;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  /** startCamera's forward handle: the chain handoff above
   *  this section wakes the camera for the proof photo
   *  through it; the hook fills it in each render, exactly
   *  where the assignment sat inline. */
  startCameraRef: RefObject<
    ((opts?: { keepChat?: boolean }) => Promise<void>) | null
  >;
  /** The proof-lens director's forward handle, filled in
   *  the same way. */
  prepareProofCameraRef: RefObject<
    ((camera: "selfie" | "rear" | "current") => void) | null
  >;
  /** The look action's forward handle: a camera order of
   *  "look" from a drawing pass routes through it. The look
   *  action itself lives in useLook, called right after
   *  this hook in App(). */
  performLookRef: RefObject<((req: LookRequest) => void) | null>;
}

export function useCamera(deps: UseCameraDeps) {
  const {
    resetScene,
    clearSceneOnStop,
    setNotice,
    startCameraRef,
    prepareProofCameraRef,
    performLookRef,
  } = deps;


  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  // The one Media picker: a single hidden file input accepting
  // photos AND videos, opened by the Media button in the camera
  // chip's menu (and the deck). The phone's native file picker
  // does the choosing; the picked file's type decides whether it
  // becomes a still frame (photo) or a playing feed (video).
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  // The simulated feed's object URL when the user picked their
  // own video file (revoked when the feed changes).
  const simObjectUrlRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [source, setSource] = useState<SourceKind>("none");
  const sourceRef = useRef<SourceKind>("none");
  sourceRef.current = source;
  // The pinch zoom belongs to the OVERLAY, not to the feed:
  // the canvas persists across camera restarts (it is the
  // agent's saved workbench), so a source change does NOT snap
  // the view home — the overlay keeps its zoom until the user
  // taps Reset canvas. (Earlier, when the zoom moved the whole
  // picture, a new source reset it; decoupled, the feed changing
  // is no reason to move the agent's pieces.)
  // Rear camera by default; the selfie (front) camera is a switch
  // away. The front feed is shown mirrored, like a selfie preview.
  const [facing, setFacing] = useState<Facing>("environment");
  const facingRef = useRef<Facing>("environment");
  facingRef.current = facing;
  const mirrored = source === "camera" && facing === "user";
  // Phone flashlight (torch): a constraint on the live video track.
  // Support is per-camera and per-browser, detected in startCamera.
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const torchOnRef = useRef(false);
  torchOnRef.current = torchOn;
  const torchSupportedRef = useRef(false);
  torchSupportedRef.current = torchSupported;
  // Camera-hidden (mirror) mode: the camera keeps RUNNING — the
  // edge tracker, the hand tracker, the live loop, and the
  // agent's snapshots all keep reading the video element exactly
  // as usual — but the feed wrapper is not painted, so the stage
  // shows only the agent's overlay on the blank stage: no feed,
  // no tracking rectangles, no camera picture. Built for
  // mirroring the phone to a TV or projector: the camera watches
  // the user's hand in front of the big screen so hand tracking
  // can drive what's on it, and hiding the picture avoids the
  // infinite mirror loop of a camera recording the screen that
  // is showing its own feed. A per-session display preference:
  // it survives camera restarts (a mirrored setup stays hidden
  // when the camera comes back) and clears only when the user
  // or the agent shows the feed again.
  const [feedHidden, setFeedHidden] = useState(false);
  const feedHiddenRef = useRef(false);
  feedHiddenRef.current = feedHidden;
  // The mode only paints (or rather, doesn't) while the live
  // camera is the source — a picked photo is not a feed.
  const feedHiddenActive = feedHidden && source === "camera";
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  // Simulated feed: a video the user picked from their files,
  // playing in the SAME video element the camera uses, so the
  // edge tracker, the hand tracker, the live loop, and every
  // agent pass read it exactly like the live camera. `simName`
  // is what the stage chip and the deck call it.
  const [simName, setSimName] = useState("");
  const [running, setRunning] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  // Ref mirror of the camera error, read by the follow-up
  // chain's wait loop (below) while it polls for the camera to
  // come up after an agent camera order.
  const camErrorRef = useRef<string | null>(null);
  camErrorRef.current = camError;

  // ---- source control ----
  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => stopStream, [stopStream]);

  const startCamera = useCallback(
    async (opts?: { keepChat?: boolean }) => {
      setCamError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamError(
          "This browser can't open a camera here. Try the Media button in the camera menu instead.",
        );
        return;
      }
      try {
        stopStream();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: facingRef.current,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (simObjectUrlRef.current) {
          URL.revokeObjectURL(simObjectUrlRef.current);
          simObjectUrlRef.current = null;
        }
        setSimName("");
        const video = videoRef.current;
        if (video) {
          video.removeAttribute("src");
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        setPhotoUrl(null);
        setSource("camera");
        resetScene(opts?.keepChat ?? false);
        // Does this camera let the page drive its flashlight? The
        // capability only exists on some (mostly rear) cameras.
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities() as
          | (MediaTrackCapabilities & { torch?: boolean })
          | undefined;
        setTorchSupported(Boolean(caps?.torch));
        setRunning(true);
      } catch {
        setCamError(
          "Camera access was blocked or no camera is available. Allow camera permission, or pick a photo or video with the Media button instead.",
        );
      }
    },
    [stopStream, resetScene],
  );
  startCameraRef.current = startCamera;

  // Switch between the rear and selfie (front) cameras. Setting the
  // ref before restarting matters: startCamera reads the facing from
  // the ref when it asks for the stream.
  const setFacingAndRestart = useCallback(
    (f: Facing, keepChat = false) => {
      facingRef.current = f;
      setFacing(f);
      void startCamera({ keepChat });
    },
    [startCamera],
  );

  // Direct a chain script's proof lens (see
  // prepareProofCameraRef): 'current' leaves the camera
  // exactly as it stands; 'selfie'/'rear' point it ahead of
  // time — flipping a live camera now, while the timer starts,
  // so the finish-moment snap is already on the right lens,
  // or just setting the facing while the camera is off so the
  // wake-up snap uses it. A picked photo/video feed is the
  // user's chosen picture and is never hijacked for a script.
  prepareProofCameraRef.current = (camera) => {
    if (camera === "current") return;
    if (sourceRef.current === "photo" || sourceRef.current === "video") {
      return;
    }
    const target: Facing = camera === "selfie" ? "user" : "environment";
    if (facingRef.current === target) return;
    if (sourceRef.current === "camera") {
      setFacingAndRestart(target, true);
    } else {
      facingRef.current = target;
      setFacing(target);
    }
  };

  const flipCamera = useCallback(
    (keepChat = false) => {
      setFacingAndRestart(
        facingRef.current === "user" ? "environment" : "user",
        keepChat,
      );
    },
    [setFacingAndRestart],
  );

  // Turn the phone's flashlight on or off through the live video
  // track's torch constraint. Where the camera or browser doesn't
  // expose it, the tap gets an honest notice instead of silence.
  const setTorch = useCallback(
    async (on: boolean) => {
      const track = streamRef.current?.getVideoTracks()[0];
      if (!track) {
        setNotice({
          kind: "err",
          text: "No camera running — start the camera first, then the flashlight.",
        });
        return;
      }
      if (on && !torchSupported) {
        setNotice({
          kind: "err",
          text: "This camera doesn't expose a flashlight the page can control — the rear camera usually does.",
        });
        return;
      }
      try {
        await track.applyConstraints({
          advanced: [{ torch: on } as MediaTrackConstraintSet],
        });
        setTorchOn(on);
        setNotice({
          kind: "ok",
          text: on ? "Flashlight on." : "Flashlight off.",
        });
      } catch {
        setNotice({
          kind: "err",
          text: "This camera or browser doesn't let the page control the flashlight.",
        });
      }
    },
    [torchSupported],
  );

  // ---- The hybrid: the camera is a tool, not a requirement ----
  // Turning the camera off stops the stream and blanks the stage,
  // but the conversation, the canvas, and the voice all stay live:
  // the agent keeps answering, building, and speaking with no
  // feed, and turns the camera back on when it needs to see. Only
  // feed-scoped state clears — the transcript (the conversation)
  // and the overlay slots (the agent's canvas) deliberately
  // survive, and Live AI stays armed so the loop resumes by
  // itself when a feed returns.
  const stopCamera = useCallback(() => {
    stopStream();
    // A simulated feed lives in the same video element: pause
    // it, unload it, and release the picked file's object URL.
    if (simObjectUrlRef.current) {
      URL.revokeObjectURL(simObjectUrlRef.current);
      simObjectUrlRef.current = null;
    }
    setSimName("");
    if (sourceRef.current === "video") {
      const vid = videoRef.current;
      if (vid) {
        vid.pause();
        vid.removeAttribute("src");
        vid.load();
      }
    }
    setPhotoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setSource("none");
    setRunning(false);
    setTorchOn(false);
    setTorchSupported(false);
    clearSceneOnStop();
  }, [stopStream, clearSceneOnStop]);

  /** Hide or show the camera picture (mirror mode). The stream
   *  is never touched — only the feed wrapper's painting changes
   *  — so tracking, hand tracking, and the agent's snapshots run
   *  on exactly as before. Shared by the deck button, the chat /
   *  voice commands, and the agent's camera orders. */
  const applyFeedHidden = useCallback((hidden: boolean) => {
    if (feedHiddenRef.current === hidden) return;
    setFeedHidden(hidden);
    setNotice({
      kind: "ok",
      text: hidden
        ? "Feed hidden — the camera keeps running: your hand still drives the screen and I can still see, but the stage shows only the canvas. No mirror loop on the TV. I keep watching while it's hidden — if I spot a next step I'll offer it on the blank stage and say it out loud. Say “show the camera feed” to bring the picture back."
        : "Camera feed back on screen.",
    });
  }, []);

  /** Carry out a camera order — from the agent's `camera` field
   *  on a pass, or from a chat command: the agent works the camera
   *  hardware through the same functions the buttons drive. Only
   *  real changes announce themselves; asking for the state things
   *  are already in is a quiet no-op. */
  const applyCameraAction = useCallback(
    async (action: string) => {
      if (action === "on") {
        if (sourceRef.current !== "camera") {
          await startCamera({ keepChat: true });
          setNotice({ kind: "ok", text: "Camera on." });
        }
      } else if (action === "off") {
        if (sourceRef.current !== "none") {
          stopCamera();
          setNotice({
            kind: "ok",
            text: "Camera off — the chat, the canvas, and my voice stay live. Say “camera on” when you want eyes again.",
          });
        }
      } else if (action === "selfie" || action === "rear") {
        const f: Facing = action === "selfie" ? "user" : "environment";
        if (sourceRef.current !== "camera" || facingRef.current !== f) {
          setFacingAndRestart(f, true);
          setNotice({
            kind: "ok",
            text:
              f === "user"
                ? "Selfie camera — front camera on."
                : "Rear camera on.",
          });
        }
      } else if (action === "flashOn") {
        // The flash lives on the camera: light it up, starting
        // the camera first when it's off. setTorch reports back
        // honestly when this lens has no torch to give.
        if (sourceRef.current !== "camera") {
          await startCamera({ keepChat: true });
        }
        await setTorch(true);
      } else if (action === "flashOff") {
        if (sourceRef.current === "camera" && torchOnRef.current) {
          await setTorch(false);
        }
      } else if (action === "hideFeed") {
        applyFeedHidden(true);
      } else if (action === "showFeed") {
        applyFeedHidden(false);
      } else if (action === "look") {
        // The agent ordered a look from a pass that carries no
        // ask of its own (a drawing pass): the foundation hides
        // the feed, snaps, saves, and the look pass reacts.
        // Placement asks order looks through the look chain in
        // placeMutation instead, so the original words ride
        // along; this generic door is for the rest.
        performLookRef.current?.({
          reason: "agent",
          instruction:
            "You decided to take a look at your surroundings. React to what you see, however you decide.",
        });
      }
    },
    [startCamera, stopCamera, setFacingAndRestart, setTorch, applyFeedHidden],
  );

  /** Wait until the camera is genuinely running — a NEW stream
   *  live on the video element with real frames flowing — or
   *  report failure (a camera error surfaced, or the timeout
   *  ran out). The follow-up pass waits on this: asking the
   *  agent to look before the first real frame exists would
   *  photograph a black warm-up frame and call it the room.
   *  `prevStream` is the stream that was live before the order,
   *  so a lens flip only counts once the NEW lens's stream has
   *  replaced the old one. */
  const waitForCameraRunning = useCallback(
    async (
      prevStream: MediaStream | null,
      timeoutMs: number,
    ): Promise<boolean> => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (camErrorRef.current) return false;
        const v = videoRef.current;
        const stream = streamRef.current;
        if (
          sourceRef.current === "camera" &&
          stream &&
          stream !== prevStream &&
          v &&
          v.videoWidth > 0 &&
          v.readyState >= 2
        ) {
          // One beat more, so the follow-up photographs the
          // scene as it is, not the first half-exposed frame.
          await new Promise((r) => window.setTimeout(r, 450));
          return sourceRef.current === "camera" && !camErrorRef.current;
        }
        if (Date.now() >= deadline) return false;
        await new Promise((r) => window.setTimeout(r, 200));
      }
    },
    [],
  );

  const onPhotoPicked = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      stopStream();
      if (simObjectUrlRef.current) {
        URL.revokeObjectURL(simObjectUrlRef.current);
        simObjectUrlRef.current = null;
      }
      setSimName("");
      if (sourceRef.current === "video") {
        const vid = videoRef.current;
        if (vid) {
          vid.pause();
          vid.removeAttribute("src");
          vid.load();
        }
      }
      setPhotoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(file);
      });
      setSource("photo");
      setCamError(null);
      resetScene();
      setRunning(true);
    },
    [stopStream, resetScene],
  );

  /** Play a video AS the camera feed (simulated-feed testing):
   *  the picked file goes into the same video element the live
   *  camera uses and loops there, so the edge tracker draws its
   *  rectangles on it, the hand tracker reads it, the Live AI
   *  loop audits it, and questions are answered about it — the
   *  whole interaction, testable with no camera, and the picked
   *  videos double as the test videos for tracking. It is never
   *  the live camera: the stage carries a SIMULATED FEED chip
   *  the whole time, and one tap (or "live camera") switches
   *  back to the real thing. */
  const startSimulated = useCallback(
    (url: string, name: string, owned: boolean, keepChat = false) => {
      stopStream();
      if (simObjectUrlRef.current) {
        URL.revokeObjectURL(simObjectUrlRef.current);
        simObjectUrlRef.current = null;
      }
      simObjectUrlRef.current = owned ? url : null;
      setPhotoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      const video = videoRef.current;
      if (video) {
        video.srcObject = null;
        video.src = url;
        video.loop = true;
        void video.play().catch(() => undefined);
      }
      setSimName(name);
      setSource("video");
      setCamError(null);
      setTorchSupported(false);
      setTorchOn(false);
      resetScene(keepChat);
      setRunning(true);
      setNotice({
        kind: "ok",
        text: `Simulated feed — playing ${name} as the camera. The tracker, the hand tracking, and Live AI all treat it like the live feed; tap “Live camera” on the stage to switch back to the real camera.`,
      });
    },
    [stopStream, resetScene],
  );

  const onVideoPicked = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      startSimulated(URL.createObjectURL(file), file.name, true, true);
    },
    [startSimulated],
  );

  /** The Media button's one handler: whatever the phone's file
   *  picker hands back is analyzed like a feed — a video plays
   *  as the feed for the tracker and the live loop exactly like
   *  the camera feed, and a photo is read as a single still
   *  frame the tracker and the agent can analyze. */
  const onMediaPicked = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      if (file.type.startsWith("video/")) {
        onVideoPicked(file);
      } else {
        onPhotoPicked(file);
      }
    },
    [onVideoPicked, onPhotoPicked],
  );

  /** Restart the simulated video from the beginning. */
  const restartSimulated = useCallback(() => {
    const video = videoRef.current;
    if (video) {
      video.currentTime = 0;
      void video.play().catch(() => undefined);
    }
    setRunning(true);
  }, []);

  const setRunningBoth = useCallback(
    (next: boolean) => {
      setRunning(next);
      const video = videoRef.current;
      // Read sourceRef (kept current every render), never the `source`
      // state captured at creation: the capability bridge holds this
      // callback from its mount-time registration effect, and a stale
      // "none" source would skip video.pause()/play() after the feed
      // starts.
      if ((sourceRef.current === "camera" || sourceRef.current === "video") && video) {
        if (next) void video.play().catch(() => undefined);
        else video.pause();
      }
    },
    [],
  );

  const toggleRunning = useCallback(() => {
    setRunningBoth(!running);
  }, [running, setRunningBoth]);

  return {
    videoRef,
    imgRef,
    mediaInputRef,
    streamRef,
    source,
    sourceRef,
    facing,
    setFacing,
    facingRef,
    mirrored,
    torchOn,
    setTorchOn,
    torchOnRef,
    torchSupportedRef,
    feedHidden,
    setFeedHidden,
    feedHiddenRef,
    feedHiddenActive,
    photoUrl,
    simName,
    running,
    camError,
    camErrorRef,
    startCamera,
    setFacingAndRestart,
    flipCamera,
    setTorch,
    stopCamera,
    applyFeedHidden,
    applyCameraAction,
    waitForCameraRunning,
    onMediaPicked,
    restartSimulated,
    setRunningBoth,
    toggleRunning,
  };
}
