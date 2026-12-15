// useLook — the look action as one hook. Extracted
// verbatim from App() (2026-12-14 cleanup, seventh hooks
// slice, after useDock, useChat, useCamera's feed
// lifecycle, useTrackers, useReaction, and useSections):
// the hidden-camera look itself — the in-flight flag the
// scan sweep wears, the autonomous-look pacing, the fresh
// stills merged over the captures query, the opening host
// beat the perch robot performs while it looks, the
// foundation that hides the feed, wakes the camera hidden
// when asked, snaps ONE still, saves it, and fires the
// placement pass over it (the recreation window), and the
// landing beats when that pass returns or fails — the
// scan ends, the still takes the robot's naming, and a
// camera that only woke for the look goes back to sleep.
// The spoken triggers' matching (parseLookCommand) and
// the eye chip / menu row's ask (requestLookAround) live
// here too; the command interpreter and the chips stay in
// App() and call in. Moved without behavior change: the
// rules stand exactly — never wakes a sleeping camera
// unasked (curiosity only looks through a camera already
// running hidden; the curious trigger in useReaction
// checks before it calls), no raw feed is ever shown.
//
// App() calls the hook right after useCamera and before
// useReaction: the foundation drives the camera through
// useCamera's refs and functions, and the reaction
// engine's curious-look branch consumes this hook's seam
// (looking + lastAutonomousLookRef, and performLookRef —
// the forward handle, still declared in App() above
// useCamera because a camera order of "look" routes
// through it there; this hook fills it in each render,
// exactly where the assignment sat inline). The state
// declarations used to sit near the top of App(), the
// host beat beside the show-response state, the photo
// merge beside the captures query, and the foundation
// after the placement mutation; they register here now.
// Nothing above the hook call read them eagerly — the
// scan sweep, the thinking label, the perch robot, and
// the chips all sit below and resolve the destructured
// names under their original identifiers. Two seams
// moved with the call site, both documented where they
// land in App.tsx: the general chain's watchdog moved up
// beside the hook (a look completing a chain step
// re-arms it, and a failed look ends the chain through
// it — it only ever needed state declared above), and
// the placement pass is reached through fireLookPassRef,
// a forward handle usePasses fills in beside the
// mutation, because the pass itself (analyze / draw /
// place) lives there (it has since moved to usePasses) —
// this hook fires it and settles its landing, it does
// not own it. The closing seal that answers the opening
// host beat likewise stays with the pass's landing in
// usePasses, gated there to the landings that owe
// one, with the server supplying a small one when the
// agent forgot — the foundation fallback that guarantees
// the host never opens a look it doesn't close.
//
// What the look needs from the rest of App() arrives as
// deps: the feed refs and camera functions from
// useCamera, the transcript entry helpers and the
// narration / notice setters its beats write, the voice
// and busy refs it arms, the chain bookkeeping it
// re-arms or ends, and the captures query's entries the
// fresh stills merge over.
import {
type Dispatch,
type RefObject,
type SetStateAction,
useCallback,
useMemo,
useRef,
useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import {
type AvatarSpec,
type Facing,
type LookReason,
type LookRequest,
type Notice,
type PlaceChain,
type SourceKind,
} from "./app-shared";
import { lookHostSpec } from "./intro-idle";
import { speakVoice } from "./voice";

/** The placement pass a look fires: the ask, its
 *  transcript / chain context when it carries one, and the
 *  still with the look context attached. App() fills
 *  fireLookPassRef with the real mutation; the pass
 *  itself stays there. */
export interface LookPassVars {
  instruction: string;
  entryId?: number;
  chainStep?: {
    chainId: number;
    index: number;
    total: number;
    original: string;
    introOpened?: boolean;
  };
  look: {
    reason: LookReason;
    triggerLabel: string | null;
    triggerReason: "entered" | "held-up" | null;
    captureId: number | null;
    imageBase64: string;
    wokeCamera: boolean;
  };
}

/** The spoken look triggers, matched against the lowered
 *  command text: "look at this", "take a look around",
 *  "what do you see?", "scan this", "take a picture".
 *  The robot looks WITHOUT showing the feed — hidden
 *  camera, one still snapped and saved, its recreation as
 *  a window — whether the camera is off (it wakes hidden,
 *  then sleeps again), running shown (the feed hides), or
 *  already hidden. The command interpreter checks this
 *  before the lens/camera switching, so "look at me with
 *  the selfie camera" is a look through that lens, not
 *  just a flip; a bare "selfie camera" / "camera on"
 *  carries no look words and falls through untouched.
 *  "Look up / look for / look into" are research, not
 *  eyes, and never match; "look at the weather" is a
 *  lookup wearing look's clothes and is turned away by
 *  name. "What is this?" is a look only when there is no
 *  shown feed to answer from (noShownFeed) — with the
 *  feed up, the scene/rectangle ask already answers it
 *  in place. Returns the lens the words name, when they
 *  name one, or null when this is not a look. */
export function parseLookCommand(
  t: string,
  noShownFeed: boolean,
): { facing?: "user" | "environment" } | null {
  const lookWords =
    /\b(take|have|get) a (good |quick )?look\b/.test(t) ||
    /\blook at (this|that|it|me|us|the|my|your|what|here)\b/.test(t) ||
    /\blook around\b/.test(t) ||
    /\bwhat (do|can) you see\b|\bwhat are you seeing\b/.test(t) ||
    /\bscan (this|that|it|the|my|me|around)\b/.test(t) ||
    /\b(take|snap|grab) a (picture|photo|pic|snapshot)\b/.test(t) ||
    /\bpicture of (this|that|me)\b/.test(t) ||
    /\bcheck (this|that) out\b/.test(t) ||
    /^(hey |ok |okay |please )?(look|scan)[.!]?$/.test(t) ||
    (/\bwhat('s| is) (this|that)\b/.test(t) &&
      noShownFeed) ||
    // "Capture this" with no shown feed has no rectangle to
    // capture — it is a look. With the feed up it stays the
    // rectangle capture below.
    (/\b(capture|snap) (this|that|it)\b/.test(t) &&
      noShownFeed);
  const lookupInDisguise =
    /\blook (at|up|for|into)\b[^.]*\b(weather|news|time|scores?|prices?|menu|schedule|calendar|map|forecast)\b/.test(
      t,
    );
  if (lookWords && !lookupInDisguise) {
    const facing = /\b(look at me|scan me|picture of me|what do i look like)\b/.test(
      t,
    )
      ? ("user" as const)
      : /\b(look around|scan the room|look at the room|scan around)\b/.test(
            t,
          )
        ? ("environment" as const)
        : undefined;
    return facing ? { facing } : {};
  }
  return null;

}

/** Everything useLook reads or writes outside itself. */
export interface UseLookDeps {
  /** performLook's forward handle, declared in App()
   *  above useCamera (a camera order of "look" routes
   *  through it there, and the reaction engine's curious
   *  look fires through it): the hook fills it in each
   *  render, exactly where the assignment sat inline. */
  performLookRef: RefObject<((req: LookRequest) => void) | null>;
  /** The placement pass's forward handle: a look fires
   *  its recreation pass through it. The pass lives in
   *  usePasses, which fills this in beside the mutation. */
  fireLookPassRef: RefObject<((vars: LookPassVars) => void) | null>;
  /** The captures query's entries: the session's fresh
   *  look stills merge over them so a just-built window
   *  hydrates its photograph at once. */
  capturesEntries:
    | ApiResponse<typeof api, "listCaptures">["entries"]
    | undefined;
  /** The feed, from useCamera: the still is snapped off
   *  whichever element is feeding the app, the feed hides
   *  before any wake, the lens points when the ask names
   *  one, and a camera that only woke for the look is put
   *  back to sleep through stopCamera. */
  videoRef: RefObject<HTMLVideoElement | null>;
  imgRef: RefObject<HTMLImageElement | null>;
  streamRef: RefObject<MediaStream | null>;
  sourceRef: RefObject<SourceKind>;
  facingRef: RefObject<Facing>;
  setFacing: Dispatch<SetStateAction<Facing>>;
  feedHiddenRef: RefObject<boolean>;
  setFeedHidden: Dispatch<SetStateAction<boolean>>;
  camErrorRef: RefObject<string | null>;
  startCamera: (opts?: { keepChat?: boolean }) => Promise<void>;
  stopCamera: () => void;
  setFacingAndRestart: (facing: Facing, keepChat: boolean) => void;
  waitForCameraRunning: (
    prevStream: MediaStream | null,
    timeoutMs: number,
  ) => Promise<boolean>;
  /** The transcript and stage lines the look's beats
   *  write: an asked look that woke the camera opens a
   *  transcript entry, a failed look settles it (or
   *  notices), and the landing's sleep word rides the
   *  notice. */
  pushChatEntry: (
    question: string,
    scope: string,
    retry: { kind: "agent" },
  ) => number;
  settleChatEntry: (
    id: number,
    patch: {
      status: "answered";
      label: string;
      answer: string;
      error: undefined;
    },
  ) => void;
  setNarration: Dispatch<SetStateAction<string | null>>;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  /** Speech and busy bookkeeping the foundation arms:
   *  the reaction speaks when the ask armed it, the
   *  placement busy flag is held for the whole look, a
   *  refused second ask marks the chat busy, and the
   *  follow-up chain flag clears as the pass fires. */
  voiceOnRef: RefObject<boolean>;
  speakResultRef: RefObject<boolean>;
  placeBusyRef: RefObject<boolean>;
  chatBusyRef: RefObject<boolean>;
  followUpChainRef: RefObject<boolean>;
  /** The general chain, when the look completes one of
   *  its steps: the step's watchdog re-arms as the pass
   *  fires, and a failed look ends the chain. */
  placeChainRef: RefObject<PlaceChain | null>;
  armChainWatchdog: (chain: PlaceChain, index: number) => void;
  endChain: () => void;
}

export function useLook(deps: UseLookDeps) {
  const {
    performLookRef,
    fireLookPassRef,
    capturesEntries,
    videoRef,
    imgRef,
    streamRef,
    sourceRef,
    facingRef,
    setFacing,
    feedHiddenRef,
    setFeedHidden,
    camErrorRef,
    startCamera,
    stopCamera,
    setFacingAndRestart,
    waitForCameraRunning,
    pushChatEntry,
    settleChatEntry,
    setNarration,
    setNotice,
    voiceOnRef,
    speakResultRef,
    placeBusyRef,
    chatBusyRef,
    followUpChainRef,
    placeChainRef,
    armChainWatchdog,
    endChain,
  } = deps;
  const queryClient = useQueryClient();

  // ---- The look action (see LookRequest in app-shared) ----
  // True from the moment a look starts (feed hiding, camera
  // waking) until its reaction lands: the stage wears the scan
  // sweep and the working line reads "Looking…" while it is up.
  const [looking, setLooking] = useState(false);
  // Autonomous looks (curiosity, an agent order from a drawing
  // pass) are paced: at most one per this window, so a busy
  // scene never turns into a look storm. Asked looks are the
  // user's call and are never paced.
  const lastAutonomousLookRef = useRef(0);
  // Look stills saved this session, id → image URL, merged over
  // the captures query so a window the look pass just built
  // hydrates its photograph immediately, before the query
  // refetch lands.
  const [freshLookPhotos, setFreshLookPhotos] = useState<
    ReadonlyMap<number, string>
  >(new Map());
  // ---- The look's opening host beat ----
  // While a look runs, the perch robot performs the small
  // in-place reaction in lookHostSpec — curious, looking
  // around, "let me look" in its bubble — the intro half of
  // hosting the look; the closing seals it when the
  // recreation lands. Foundation-played, like the scan sweep:
  // it happens on every look, asked, curious, or ordered, so
  // the avatar is never just sitting idle while a window
  // appears beside it. Cleared when the look lands or fails
  // (the closing or the honest word takes over), or tapped
  // away — dismissing the reaction never cancels the look.
  const [lookHostShow, setLookHostShow] = useState<{
    spec: AvatarSpec;
    line: string;
  } | null>(null);

  // Every saved still by id → image URL, for hydrating the
  // data-look-photo pieces windows carry (see TabOverlay). The
  // session's fresh look stills merge over the query so a just-
  // built window shows its photograph at once.
  const lookPhotos = useMemo<ReadonlyMap<number, string>>(() => {
    const map = new Map<number, string>();
    for (const e of capturesEntries ?? []) {
      if (e.imageUrl) map.set(e.id, e.imageUrl);
    }
    for (const [id, url] of freshLookPhotos) map.set(id, url);
    return map;
  }, [capturesEntries, freshLookPhotos]);

  // ---- The look action's foundation ----
  // Deterministic, exactly like the chain foundation: the app
  // does the physical part the same way every time, and the
  // agent decides the reaction. Hide the feed first (the user
  // never sees the picture — that is the whole point), wake the
  // camera hidden when it was off, point the lens when the ask
  // names one, wait for a real frame, snap ONE still, save it
  // to captures storage, then run the placement pass over the
  // still with the look context attached — the agent reacts
  // however it decides with the tools it already has, and the
  // recreation window it builds (photograph embedded by
  // reference) docks like any other window. Posture after: a
  // camera that only woke for the look goes back to sleep when
  // the reaction lands (placeMutation's landing); a camera that
  // was already running stays running with the feed hidden —
  // the robot is the eyes now, until the user asks for the
  // picture back. Curiosity only ever looks through a camera
  // that is already running hidden; waking one unasked is
  // against the charter and this foundation never does it
  // (the curious trigger checks before it calls).
  const performLook = useCallback(
    async (req: LookRequest) => {
      if (!req.continuation && placeBusyRef.current) {
        chatBusyRef.current = true;
        setNotice({
          kind: "err",
          text: "Still working on the last one — give it a moment, then ask me to look again.",
        });
        return;
      }
      if (req.reason !== "asked") {
        const now = Date.now();
        if (now - lastAutonomousLookRef.current < 30_000) return;
        lastAutonomousLookRef.current = now;
      }
      placeBusyRef.current = true;
      setLooking(true);
      // The opening host beat: the avatar reacts in place
      // while it looks — every look, asked, curious, or
      // ordered — so hosting the scene never depends on the
      // agent choosing to perform. The closing seals it when
      // the recreation lands.
      const hostLine =
        req.reason === "curious"
          ? "Ooh — what's that? Let me look…"
          : req.reason === "agent"
            ? "Let me take a look…"
            : "On it — let me look…";
      setLookHostShow({ spec: lookHostSpec(hostLine), line: hostLine });
      const wantSpeak = req.wantSpeak ?? voiceOnRef.current;
      speakResultRef.current = wantSpeak;
      const priorSource = sourceRef.current;
      const wokeCamera = priorSource === "none";
      const entryId =
        req.entryId ??
        (req.reason === "asked" && wokeCamera
          ? pushChatEntry(req.instruction, "Look", { kind: "agent" })
          : undefined);
      if (req.reason === "asked") {
        setNarration("👁 Taking a look…");
        setNotice({
          kind: "ok",
          text: wokeCamera
            ? "Looking — the camera wakes hidden, so you won't see a feed. I'll show you what I see."
            : "Looking — feed hidden. I'll show you what I see, my way.",
        });
      }
      /** One still off whatever is feeding the app right now —
       *  the live camera (selfie shot flipped to match the
       *  mirrored preview), a picked video's current frame, or
       *  a picked photo. Null when no real frame exists yet. */
      const captureLookStill = (): string | null => {
        const src = sourceRef.current;
        const el =
          src === "camera" || src === "video"
            ? videoRef.current
            : src === "photo"
              ? imgRef.current
              : null;
        if (!el) return null;
        const w =
          el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
        const h =
          el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
        if (!w || !h) return null;
        if (el instanceof HTMLVideoElement && el.readyState < 2) return null;
        const scale = Math.min(1, 1024 / w);
        const out = document.createElement("canvas");
        out.width = Math.max(8, Math.round(w * scale));
        out.height = Math.max(8, Math.round(h * scale));
        const octx = out.getContext("2d");
        if (!octx) return null;
        try {
          if (src === "camera" && facingRef.current === "user") {
            octx.translate(out.width, 0);
            octx.scale(-1, 1);
          }
          octx.drawImage(el, 0, 0, out.width, out.height);
        } catch {
          return null;
        }
        return out.toDataURL("image/jpeg", 0.82).split(",")[1] ?? null;
      };
      try {
        // Hide first, wake second: at no point does the feed
        // paint for a look.
        if (priorSource === "camera" || wokeCamera) {
          feedHiddenRef.current = true;
          setFeedHidden(true);
        }
        const prevStream = streamRef.current;
        const flip =
          req.facing != null && facingRef.current !== req.facing;
        if (flip && req.facing) {
          if (priorSource === "camera") {
            setFacingAndRestart(req.facing, true);
          } else {
            facingRef.current = req.facing;
            setFacing(req.facing);
          }
        }
        if (wokeCamera) {
          await startCamera({ keepChat: true });
        }
        if (wokeCamera || (flip && priorSource === "camera")) {
          const running = await waitForCameraRunning(prevStream, 10_000);
          if (!running) {
            throw new Error(
              camErrorRef.current ??
                "the camera isn't running — it may be blocked or unavailable",
            );
          }
        }
        let still = captureLookStill();
        for (let i = 0; i < 15 && !still; i++) {
          await new Promise((r) => window.setTimeout(r, 200));
          still = captureLookStill();
        }
        if (!still) {
          throw new Error("the camera never gave me a frame to look at");
        }
        // Save the picture before the pass, so the window the
        // agent builds can embed it by reference. A failed save
        // doesn't kill the look — the pass is told there is no
        // photograph to embed and reacts without it.
        let captureId: number | null = null;
        try {
          const clock = new Date().toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          });
          const saved = await api.saveLookCapture({
            imageBase64: still,
            mimeType: "image/jpeg",
            label:
              req.reason === "curious"
                ? `Curious look — ${clock}`
                : `Look — ${clock}`,
            note:
              req.reason === "curious"
                ? `The robot got curious${req.triggerLabel ? ` about a ${req.triggerLabel.replace(/_/g, " ")}` : ""} and looked on its own, feed hidden.`
                : `The robot looked on request, feed hidden: "${req.instruction}"`,
          });
          captureId = saved.id;
          if (saved.imageUrl) {
            const url = saved.imageUrl;
            setFreshLookPhotos((prev) => new Map(prev).set(saved.id, url));
          }
          void queryClient.invalidateQueries({ queryKey: ["captures"] });
        } catch {
          captureId = null;
        }
        followUpChainRef.current = false;
        if (req.chainStep) {
          const c = placeChainRef.current;
          if (c && c.id === req.chainStep.chainId) {
            armChainWatchdog(c, req.chainStep.index);
          }
        }
        fireLookPassRef.current?.({
          instruction: req.instruction,
          ...(entryId != null ? { entryId } : {}),
          ...(req.chainStep ? { chainStep: req.chainStep } : {}),
          look: {
            reason: req.reason,
            triggerLabel: req.triggerLabel ?? null,
            triggerReason: req.triggerReason ?? null,
            captureId,
            imageBase64: still,
            wokeCamera,
          },
        });
      } catch (e) {
        setLooking(false);
        setLookHostShow(null);
        followUpChainRef.current = false;
        placeBusyRef.current = false;
        speakResultRef.current = false;
        if (wokeCamera && sourceRef.current === "camera") stopCamera();
        const why = e instanceof Error ? e.message : "something went wrong";
        const msg = `I tried to take a look, but ${why}. Ask me again when the camera can run and I'll look right away.`;
        setNarration(msg);
        const chain =
          req.chainStep &&
          placeChainRef.current?.id === req.chainStep.chainId
            ? placeChainRef.current
            : null;
        if (chain) endChain();
        if (entryId != null) {
          settleChatEntry(entryId, {
            status: "answered",
            label: "Agent",
            answer: chain ? [...chain.reports, msg].join("\n") : msg,
            error: undefined,
          });
        } else {
          setNotice({ kind: "err", text: msg });
        }
        if (wantSpeak && voiceOnRef.current) speakVoice(msg);
      }
    },
    [startCamera, stopCamera, setFacingAndRestart, waitForCameraRunning],
  );
  performLookRef.current = (req) => {
    void performLook(req);
  };

  /** The look pass landed (called from the placement
   *  pass's onSuccess in App(), which keeps the rest of
   *  the landing — slots, closing seal, chain): settle
   *  the look's own beats. */
  const settleLookLanding = useCallback(
    (args: {
      captureId: number | null;
      wokeCamera: boolean;
      narration: string;
      camera: string;
      offer: unknown;
      tracking: string | null;
    }) => {
      // A look just landed: the scan sweep ends, the saved
      // still takes the robot's own naming of the scene (it was
      // stored under a generic label before the pass read it),
      // and a camera that only woke for this look goes back to
      // sleep — unless the agent ordered the camera kept
      // working, left an offer standing, or switched tracking
      // on, any of which means the watching continues hidden.
      setLooking(false);
      if (args.captureId != null) {
        const label =
          args.narration.length > 60
            ? `${args.narration.slice(0, 57).trimEnd()}…`
            : args.narration;
        void api
          .updateCaptureLabel({ id: args.captureId, label })
          .then(() =>
            queryClient.invalidateQueries({ queryKey: ["captures"] }),
          )
          .catch(() => undefined);
      }
      if (
        args.wokeCamera &&
        args.camera === "none" &&
        !args.offer &&
        args.tracking !== "on" &&
        sourceRef.current === "camera"
      ) {
        stopCamera();
        setNarration(args.narration);
        setNotice({
          kind: "ok",
          text: "Camera back off — it only woke up to look. The picture it took is saved, and the window docks like any other.",
        });
      } else if (sourceRef.current === "camera" && feedHiddenRef.current) {
        setNotice({
          kind: "ok",
          text: "Feed stays hidden — I'm your eyes now. Say “show the camera feed” whenever you want the picture back.",
        });
      }

    },
    [feedHiddenRef, queryClient, setNarration, setNotice, sourceRef, stopCamera],
  );

  /** The look pass failed (called from the placement
   *  pass's onError in App()): settle the look's own
   *  beats; the honest word and the chain stop stay with
   *  the pass. */
  const settleLookFailure = useCallback(
    (wokeCamera: boolean) => {
      // A failed look still ends the scan, and a camera that
      // only woke for it goes back to sleep.
      setLooking(false);
      setLookHostShow(null);
      if (wokeCamera && sourceRef.current === "camera") {
        stopCamera();
      }

    },
    [sourceRef, stopCamera],
  );

  /** The eye chip / menu row's ask: look around and show
   *  the recreation. The tap twin of saying "look at
   *  this" / "scan this". */
  const requestLookAround = useCallback(() => {
    performLookRef.current?.({
      reason: "asked",
      instruction: "Take a look around and show me what you see.",
      wantSpeak: voiceOnRef.current,
    });
  }, [performLookRef, voiceOnRef]);

  return {
    looking,
    lastAutonomousLookRef,
    lookHostShow,
    setLookHostShow,
    lookPhotos,
    requestLookAround,
    settleLookLanding,
    settleLookFailure,
  };
}
