// usePasses — the agent pass machinery as one hook.
// Extracted verbatim from App() (2026-12-14 cleanup,
// eighth hooks slice, after useDock, useChat, useCamera's
// feed lifecycle, useTrackers, useReaction, useSections,
// and useLook): the composite snapshot (the camera frame
// with the rendered overlay on top — the agent's eyes on
// its own work) and the payload builders every pass
// sends, the analyzeFrame / drawFrame / placeOverlay
// mutations with their landings, the named-piece removal
// pass, the chain execution (the camera follow-up runner
// and the general chain's step runner), the show
// response's intro / closing beats (the avatar takeover,
// the closing performance, the held reveal that keeps
// the job behind the intro), the next-step offer, the
// targeting applier, the quickReply fast lane, and the
// place / remove wrappers the command interpreter fires
// — moved without behavior change: the intro and the job
// stay separate inquiries, a look still fires its
// recreation pass through fireLookPassRef (filled in
// beside the placement mutation, exactly where the
// assignment sat inline), and the history caps, slot
// CSS, and script repair the passes rely on stay
// server-side, untouched.
//
// App() calls the hook at the exact spot the live loop's
// snapshot helper sat, after the overlay drawing effect
// and before the live loop's own effect, which stays in
// App() right after the call: it stands down in sections
// mode through useSections' analysisModeRef, called
// after it, so the effect keeps its forward-closure seam
// and its registration order. The state declarations
// that were this machinery's own — the offer, the avatar
// show, the closing, the held reveal, the chain
// progress, the placement-chat flag, the draw and chain
// runner refs — register here now; they used to sit near
// the top of App(), and nothing between those spots and
// the hook call read them eagerly (the scene clearing
// and the chain watchdog above read the offer and chain
// progress setters from closures, which resolve the
// destructured names when they run). The state the rest
// of App() consumes eagerly above the call — live mode
// and narration, targeting, drawings, slots, the busy
// and chain refs useLook / useReaction take as deps —
// stays in App() and arrives as deps, with the setters
// and refs the landings write. The transcript retry
// stays in App() too: it re-runs whichever lane an entry
// came from, including the region / scene asks that are
// not passes, and reaches the fast lane and the agent
// pass through the mutate refs returned here.
//
// What the passes need from the rest of App() arrives as
// deps: the feed and stage geometry the snapshot reads,
// the tracker / body / pose refs the payloads snapshot,
// the camera functions and order appliers the landings
// drive, the transcript helpers the replies settle
// through, the canvas-memory writers, and the dock /
// library / wallpaper result appliers a landing carries.
import {
type Dispatch,
type RefObject,
type SetStateAction,
useCallback,
useRef,
useState,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { toCanvas as domToCanvas } from "html-to-image";
import { api, type ApiResponse } from "./api";
import {
type AvatarSpec,
clamp,
type DrawAnnotation,
type Facing,
isDetailedQuestion,
type LiveLabel,
type LookReason,
type LookRequest,
type MediaAnalysisPayload,
type Notice,
type OverlaySlots,
type PlaceChain,
type SourceKind,
stampLookPhoto,
type TrackerId,
withAskTimeout,
} from "./app-shared";
import type { CapabilityPlacementOp } from "./capability-bridge";
import { type BodyPose } from "./bodypose";
import { applySlotEdits } from "./dock";
import { type LibraryAction } from "./library";
import { type BodyParts, type Pt } from "./pose";
import { MAX_TRACKS, type Box, type Track } from "./tracker";
import { type LookPassVars } from "./use-look";
import { speakVoice } from "./voice";
import { type WallpaperOrder } from "./wallpaper";

/** The targeting config as a pass returns it (the state
 *  itself, with its cap, stays in App(): the tracker
 *  switch and the overlay drawing read it above this
 *  hook's call). */
type TargetingState = NonNullable<
  ApiResponse<typeof api, "analyzeFrame">["targeting"]
>;

/** One canvas-memory build-log entry, as App() holds
 *  them; a removal that empties the canvas re-reads the
 *  log and hands it back through setCreations. */
interface CanvasCreation {
  id: number;
  summary: string;
  createdAt: string;
}

/** Everything usePasses reads or writes outside itself. */
export interface UsePassesDeps {
  /** The feed and stage as they stand, for the snapshot
   *  helpers: which element is feeding the app, its size,
   *  and the stage's shape the composite cover-fits into.
   *  liveMode gates the place / remove wrappers' turning
   *  the watching on. */
  source: SourceKind;
  srcSize: { w: number; h: number };
  stageSize: { w: number; h: number };
  liveMode: boolean;
  /** Stage and feed elements and geometry refs: the 2D
   *  layer and overlay root the composite stacks, the
   *  processing size the payload grids divide by, and the
   *  selection / zoom the passes focus on. */
  canvasRef: RefObject<HTMLCanvasElement | null>;
  stageSizeRef: RefObject<{ w: number; h: number }>;
  procSizeRef: RefObject<{ w: number; h: number }>;
  selectedIdRef: RefObject<number | null>;
  zoomIdRef: RefObject<number | null>;
  ovRootRef: RefObject<HTMLDivElement | null>;
  videoRef: RefObject<HTMLVideoElement | null>;
  imgRef: RefObject<HTMLImageElement | null>;
  /** The camera hardware, from useCamera: the source and
   *  facing the payloads name, the mirror-mode and torch
   *  state buildCameraState sends, the stream the
   *  follow-up runner waits to change, and the order
   *  applier every landing drives. */
  sourceRef: RefObject<SourceKind>;
  facingRef: RefObject<Facing>;
  feedHiddenRef: RefObject<boolean>;
  torchOnRef: RefObject<boolean>;
  torchSupportedRef: RefObject<boolean>;
  streamRef: RefObject<MediaStream | null>;
  applyCameraAction: (action: string) => Promise<void>;
  waitForCameraRunning: (
    prevStream: MediaStream | null,
    timeoutMs: number,
  ) => Promise<boolean>;
  /** The trackers, from useTrackers: the tracks, body
   *  parts, and pose the payloads snapshot, the occlusion
   *  layer the composite stacks, the gate and active
   *  tracker sent with every pass, and the order appliers
   *  a landing drives (applyTargeting switches the gate
   *  through the ref when a config lands active). */
  tracksRef: RefObject<Track[]>;
  bodyPartsRef: RefObject<BodyParts>;
  posePartsRef: RefObject<BodyPose | null>;
  handOcclusionRef: RefObject<boolean>;
  occCanvasRef: RefObject<HTMLCanvasElement | null>;
  trackingOnRef: RefObject<boolean>;
  activeTrackerRef: RefObject<TrackerId>;
  /** The terminal window is open in front of the user: sent
   *  with every build pass as standing context so terminal
   *  work needs no magic word (see terminalLines server-side). */
  terminalOpenRef: RefObject<boolean>;
  applyTrackingOrderRef: RefObject<
    (order: "on" | "off" | null) => void
  >;
  applyTrackingOrder: (order: "on" | "off" | null) => void;
  applyTrackerOrder: (next: TrackerId | null | undefined) => void;
  /** The targeting state that stays in App(): the config
   *  sent with every pass, and its capped setter. */
  targetingRef: RefObject<TargetingState>;
  setTargeting: (next: TargetingState) => void;
  /** The live watching state that stays in App() (the
   *  overlay drawing and setLive read it above the call):
   *  the narration and labels a landing writes, the focus,
   *  and the loop's busy / failure bookkeeping the passes
   *  share with the frame loop and useSections. */
  setNarration: Dispatch<SetStateAction<string | null>>;
  setLiveMode: Dispatch<SetStateAction<boolean>>;
  setLiveError: Dispatch<SetStateAction<string | null>>;
  setFocusId: Dispatch<SetStateAction<number | null>>;
  setLiveLabels: Dispatch<
    SetStateAction<Record<number, LiveLabel>>
  >;
  liveBusyRef: RefObject<boolean>;
  liveFailRef: RefObject<number>;
  lastLiveOkRef: RefObject<number>;
  setLive: (on: boolean) => void;
  /** Voice and busy bookkeeping: whether a landing
   *  speaks, the placement / ask busy flags the wrappers
   *  and landings hold, the refused-send flag the chat
   *  form reads, and the draw instruction waiting for
   *  its pass (the scene clearing above the call drops
   *  it, so it stays in App()). */
  voiceOnRef: RefObject<boolean>;
  speakResultRef: RefObject<boolean>;
  placeBusyRef: RefObject<boolean>;
  askBusyRef: RefObject<boolean>;
  chatBusyRef: RefObject<boolean>;
  pendingInstructionRef: RefObject<string | null>;
  /** The canvas the passes build on: the slots and marks
   *  as they stand, their setters, the memory writers a
   *  landing persists through, and the build log the
   *  removal vocabulary reads. */
  drawingsRef: RefObject<DrawAnnotation[]>;
  setDrawings: Dispatch<SetStateAction<DrawAnnotation[]>>;
  slotsRef: RefObject<OverlaySlots>;
  setSlots: Dispatch<SetStateAction<OverlaySlots>>;
  persistSlots: (next: OverlaySlots, summary?: string) => void;
  buildMemoryPayload: () => string[];
  creationsRef: RefObject<CanvasCreation[]>;
  setCreations: Dispatch<SetStateAction<CanvasCreation[]>>;
  lastPersistedRef: RefObject<OverlaySlots | null>;
  explicitEmptySaveRef: RefObject<boolean>;
  /** The transcript the replies settle in, and the notice
   *  and ask-error lines a failed pass writes. */
  pushChatEntry: (
    question: string,
    scope: string,
    retry: { kind: "agent" } | { kind: "quick" },
  ) => number;
  settleChatEntry: (
    id: number,
    patch: {
      status?: "pending" | "answered" | "failed";
      label?: string;
      answer?: string;
      error?: string | undefined;
    },
  ) => void;
  conversationHistory: (
    excludeId?: number,
  ) => { question: string; answer: string }[];
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  setAskError: Dispatch<SetStateAction<string | null>>;
  /** The chain state that stays in App() (useLook takes
   *  it as deps above the call): the follow-up and
   *  general chain flags the landings hold the busy flag
   *  through, and the watchdog / endChain beside useLook
   *  that the step runner and landings drive. */
  followUpChainRef: RefObject<boolean>;
  placeChainRef: RefObject<PlaceChain | null>;
  clearChainWatchdog: () => void;
  armChainWatchdog: (chain: PlaceChain, index: number) => void;
  endChain: () => void;
  /** The look seams: performLookRef fires an agent-ordered
   *  look from a landing, fireLookPassRef is filled in
   *  beside the placement mutation for useLook to fire
   *  its recreation pass through, and the settle beats
   *  close a look's landing or failure. */
  performLookRef: RefObject<((req: LookRequest) => void) | null>;
  fireLookPassRef: RefObject<((vars: LookPassVars) => void) | null>;
  setLookHostShow: Dispatch<
    SetStateAction<{ spec: AvatarSpec; line: string } | null>
  >;
  settleLookLanding: (args: {
    captureId: number | null;
    wokeCamera: boolean;
    narration: string;
    camera: string;
    offer: unknown;
    tracking: string | null;
  }) => void;
  settleLookFailure: (wokeCamera: boolean) => void;
  /** The result appliers a landing carries: dock,
   *  library, and wallpaper orders ride the same reply
   *  as the build. */
  applyDockResult: (data: {
    dockThumb: {
      id: number;
      glyph: string;
      color: string;
      anim: string;
    } | null;
    dockOpenId: number | null;
    dockSave: { list: "windows" | "library" } | null;
  }) => void;
  applyLibraryResult: (data: {
    libraryOpenId?: string | null;
    libraryAction?: LibraryAction | null;
  }) => void;
  /** Take (and clear) the last library operation's reported line,
   *  for the next instructed pass — the result loop: the app's own
   *  outcome reaches the brain exactly once, on the pass after it
   *  happened. Optional so other mounts (standalone pages) pass
   *  nothing. */
  takeLibraryResult?: () => string | null;
  applyTerminalResult: (data: {
    terminalAction?: {
      op: string;
      id?: string;
      text?: string;
      submit?: boolean;
      command?: string;
      title?: string;
    } | null;
  }) => void;
  applyWallpaperResult: (data: {
    wallpaper?: WallpaperOrder | null;
  }) => void;
  /** A menu arrangement order: persisted through saveMenuArrangement. */
  applyMenuResult: (data: {
    menu?: { version?: 1; tabs?: Record<string, string[]> } | null;
  }) => void;
  /** A capability placement order: place/remove controls on the freeform
   *  canvas, persisted in shell_layout.capabilities.placements. */
  applyCapabilityPlacementResult: (data: {
    capabilityPlacements?: CapabilityPlacementOp[] | null;
  }) => void;
  /** Robot overlay-widget ops that applied server-side: the widget layer's
   *  query invalidates immediately (polling is only a backup). */
  applyOverlayWidgetResult: (data: {
    overlayWidgetOps?: unknown[] | null;
  }) => void;
  /** A shell layout order: applied to the live shell, then persisted. */
  applyLayoutResult: (data: {
    layout?: {
      chat?: { page?: "canvas" | "chat"; transcriptHidden?: boolean };
      canvas?: { hidden?: boolean };
      terminal?: {
        fullscreen?: boolean;
        termux?: boolean;
        fontSize?: number;
        cwd?: string;
      };
      dock?: { mode?: "windows" | "library" };
      avatar?: { skin?: "orb" | "retro" | "3d"; scale?: number };
      chromePieces?: unknown[];
    } | null;
  }) => void;
}

export function usePasses(deps: UsePassesDeps) {
  const {
    source,
    srcSize,
    stageSize,
    liveMode,
    canvasRef,
    stageSizeRef,
    procSizeRef,
    selectedIdRef,
    zoomIdRef,
    ovRootRef,
    videoRef,
    imgRef,
    sourceRef,
    facingRef,
    feedHiddenRef,
    torchOnRef,
    torchSupportedRef,
    streamRef,
    applyCameraAction,
    waitForCameraRunning,
    tracksRef,
    bodyPartsRef,
    posePartsRef,
    handOcclusionRef,
    occCanvasRef,
    trackingOnRef,
    activeTrackerRef,
    terminalOpenRef,
    applyTrackingOrderRef,
    applyTrackingOrder,
    applyTrackerOrder,
    targetingRef,
    setTargeting,
    setNarration,
    setLiveMode,
    setLiveError,
    setFocusId,
    setLiveLabels,
    liveBusyRef,
    liveFailRef,
    lastLiveOkRef,
    setLive,
    voiceOnRef,
    speakResultRef,
    placeBusyRef,
    askBusyRef,
    chatBusyRef,
    pendingInstructionRef,
    drawingsRef,
    setDrawings,
    slotsRef,
    setSlots,
    persistSlots,
    buildMemoryPayload,
    creationsRef,
    setCreations,
    lastPersistedRef,
    explicitEmptySaveRef,
    pushChatEntry,
    settleChatEntry,
    conversationHistory,
    setNotice,
    setAskError,
    followUpChainRef,
    placeChainRef,
    clearChainWatchdog,
    armChainWatchdog,
    endChain,
    performLookRef,
    fireLookPassRef,
    setLookHostShow,
    settleLookLanding,
    settleLookFailure,
    applyDockResult,
    applyLibraryResult,
    takeLibraryResult,
    applyTerminalResult,
    applyWallpaperResult,
    applyMenuResult,
    applyLayoutResult,
    applyCapabilityPlacementResult,
    applyOverlayWidgetResult,
  } = deps;
  /** Apply a targeting update from a landed agent pass: null
   *  means the agent left the system exactly as it stands. An
   *  ACTIVE config landing while the gate is off switches
   *  tracking on with it — aiming the tracker is an activation,
   *  and its locks need live rectangles to bind to. */
  const applyTargeting = useCallback(
    (next: TargetingState | null) => {
      if (!next) return;
      if (next.active && !trackingOnRef.current) {
        applyTrackingOrderRef.current("on");
      }
      setTargeting(next);
    },
    [setTargeting],
  );
  /** The current targeting config, sent with every agent pass
   *  so the agent maintains its own instruction set. */
  const buildTargetingPayload = useCallback(
    () => targetingRef.current,
    [],
  );

  // ---- Next-step offers ----
  // The agent's camera job: when a live pass spots a scenario
  // underway (something cooking, a game mid-play, a room
  // mid-cleanup), it returns an offer — the scenario named, the
  // tool it calls for, and the build order — instead of building
  // the tool unasked. The offer renders as a small card on the
  // stage: "Put it up" sends the instruction through the normal
  // placement path; "No thanks" dismisses it and the pairing is
  // remembered in declinedOffersRef for the rest of the session,
  // so the agent never nags with the same offer twice. A pass
  // that returns no offer clears the card (the scenario ended,
  // or the agent withdrew it). Session-only UI state.
  // FEED-HIDDEN AUTHORING: none of this changes in mirror mode —
  // the card is stage UI, outside the hidden feed wrapper, so it
  // appears on the blank stage exactly the same, and the audit
  // pass is told the feed is hidden (cameraState) so it keeps
  // offering from the frame it still receives. The one addition
  // there: a new offer is announced out loud (see applyOffer),
  // since the user may be watching the TV, not the phone.
  type ScenarioOffer = NonNullable<
    ApiResponse<typeof api, "analyzeFrame">["offer"]
  >;
  const [offer, setOffer] = useState<ScenarioOffer | null>(null);
  const offerRef = useRef<ScenarioOffer | null>(null);
  const declinedOffersRef = useRef<Set<string>>(new Set());
  const offerKey = (o: ScenarioOffer) =>
    `${o.scenario.trim().toLowerCase()}|${o.tool.trim().toLowerCase()}`;
  /** Take an offer from a landed live pass: show it unless the
   *  user already declined this scenario+tool pairing, and keep
   *  an identical showing offer untouched so the card never
   *  flickers or re-animates between passes. In mirror mode
   *  (feed hidden) a NEW offer is also announced out loud —
   *  what the agent saw and what it is offering, in the same
   *  words the card shows — because the user is watching a TV
   *  or projector, not reading the phone; the identical-offer
   *  early return above keeps repeat passes from re-announcing,
   *  and the Voice toggle still governs it. */
  const applyOffer = useCallback((next: ScenarioOffer | null) => {
    if (!next) {
      offerRef.current = null;
      setOffer(null);
      return;
    }
    if (declinedOffersRef.current.has(offerKey(next))) {
      offerRef.current = null;
      setOffer(null);
      return;
    }
    if (offerRef.current && offerKey(offerRef.current) === offerKey(next)) {
      return;
    }
    offerRef.current = next;
    setOffer(next);
    if (feedHiddenRef.current && voiceOnRef.current) {
      const seen = next.scenario.trim().replace(/[.!\s]+$/, "");
      speakVoice(`${seen}. Want ${next.tool} on the screen?`);
    }
  }, []);
  // ---- Avatar takeovers ----
  // When a reply lands with an avatar spec, the agent takes
  // the stage: the takeover shows the avatar it chose with the
  // reply's narration as its line, until the user taps it away.
  // Session-only UI state, like the offers. `intro` marks the
  // show response's opening act (see the held reveal below):
  // the avatar is performing the reply's intro — a short line
  // plus a movement plan — while the reply's real work waits
  // underneath to land as the intro ends. An intro's `mode`
  // says how far the performance travels: "stage" takes the
  // full trip to the middle of the screen (the takeover
  // below), while "stay" and "drift" are performed in place by
  // the perch robot (see IntroIdleBot's `perform` prop) — no
  // stage, no dim, at most a slow inch to a linger spot.
  const [avatarShow, setAvatarShow] = useState<{
    spec: AvatarSpec;
    line: string;
    intro?: boolean;
    mode?: "stay" | "drift" | "stage";
  } | null>(null);
  // ---- The show response's closing ----
  // When a job an intro opened completes, the completing pass
  // returns a closing — a short line plus a tiny avatar plan —
  // and the perch robot performs it IN PLACE as the build
  // lands: the avatar answering once more ("here it is") to
  // close the loop the intro opened. It rides the same
  // in-place performance channel as a stay/drift intro (see
  // IntroIdleBot's `perform` prop); it holds nothing back and
  // ends itself the same way, and any newer show clears it.
  const [closingShow, setClosingShow] = useState<{
    spec: AvatarSpec;
    line: string;
  } | null>(null);
  // The look's opening host beat state lives in useLook
  // (use-look.ts), called after useCamera far below; the
  // perch robot's perform prop and the pass landing
  // resolve it from the destructure there.
  // ---- The show response's held reveal ----
  // The intro and the job are two separate tasks. When a
  // placement reply carries an intro, that pass IS only the
  // intro — the avatar performs its movement plan and says
  // the short line, and the chat bubble gets that line at
  // once — and the job rides the reply's chain steps, not
  // this pass's slots. What is held here is the landing's
  // completion as a closure: above all, firing the job's
  // first chain step, which runs as its OWN pass the moment
  // the intro ends. The reveal runs when the intro ends: the
  // user taps the avatar away, the plan reaches its final
  // state and the avatar steps aside on its own, or the
  // fallback timer below fires — the job is never hostage to
  // the show. A newer reply landing flushes a held reveal
  // first, so a waiting job always starts before newer work.
  const heldRevealRef = useRef<(() => void) | null>(null);
  const heldRevealTimerRef = useRef<number | null>(null);
  const flushHeldReveal = () => {
    if (heldRevealTimerRef.current != null) {
      window.clearTimeout(heldRevealTimerRef.current);
      heldRevealTimerRef.current = null;
    }
    // A flush means something newer is landing or starting:
    // a closing performance from an earlier job is over.
    setClosingShow(null);
    const reveal = heldRevealRef.current;
    heldRevealRef.current = null;
    reveal?.();
  };
  const armHeldRevealFallback = () => {
    if (heldRevealTimerRef.current != null) {
      window.clearTimeout(heldRevealTimerRef.current);
    }
    heldRevealTimerRef.current = window.setTimeout(() => {
      heldRevealTimerRef.current = null;
      flushHeldReveal();
    }, 25_000);
  };

  // ---- Draw and chain bookkeeping ----
  const drawBusyRef = useRef(false);
  const drawFailRef = useRef(0);

  // True while a draw pass that carries a user instruction is in
  // flight: that pass's voice slot speaks its reply when it lands
  // (the automatic loop passes stay silent — only the narration
  // line shows for those).
  const drawVoiceArmedRef = useRef(false);

  // The slots each in-flight pass was SENT (captured in its
  // request builder). At landing, comparing them with the live
  // slots detects the conflict the server cannot see: the canvas
  // changed (user edit, another pass, an external write) while
  // the pass was in flight, so its edits land on newer code than
  // the model was shown. Signaled via slot notes, never silent.
  const sentSlotsRef = useRef<OverlaySlots | null>(null);
  const sameSlots = (a: OverlaySlots, b: OverlaySlots) =>
    a.html === b.html && a.css === b.css && a.js === b.js;
  /** Merge one landing's slot notes (server-cleaned + landing-time)
   *  and surface them: an error notice now, and a suffix on the
   *  build-log summary so the next pass's memory tells the truth
   *  about what landed. Returns the de-duplicated notes. */
  const slotLandingNotes = (
    serverNotes: string[] | undefined,
    landingNotes: string[],
    conflict: boolean,
  ): string[] => {
    const all = [
      ...(serverNotes ?? []),
      ...landingNotes,
      ...(conflict
        ? [
            "The canvas changed while this pass was in flight — edits landed on the newer slots.",
          ]
        : []),
    ];
    return [...new Set(all)].slice(0, 6);
  };
  const withSlotNotes = (summary: string, notes: string[]): string =>
    notes.length > 0
      ? `${summary} [slot edits: ${notes.join(" ")}]`.slice(0, 400)
      : summary;

  // The chain runner is defined after the placement mutation
  // (it fires that mutation for the follow-up pass); the
  // mutation's onSuccess reaches it through this ref.
  const runFollowUpRef = useRef<
    | ((args: {
        instruction: string;
        entryId?: number;
        order: string;
        wantSpeak: boolean;
        chainStep?: {
          chainId: number;
          index: number;
          total: number;
          original: string;
          introOpened?: boolean;
        };
      }) => void)
    | null
  >(null);

  const chainSeqRef = useRef(0);
  // The step runner is defined after the placement mutation
  // (it fires that mutation for each step); the mutation's
  // onSuccess reaches it through this ref, the same pattern
  // as the follow-up runner above.
  const runChainStepRef = useRef<(() => void) | null>(null);

  // Progress for the working line while a chain is between
  // step passes ("Step 2 of 3…").
  const [chainProgress, setChainProgress] = useState<{
    step: number;
    total: number;
  } | null>(null);
  // True while the in-flight placement is a feed-less chat message
  // (its reply lands in the transcript) — the chat bar's working
  // line reads "Thinking…" for those instead of "Putting that on
  // the screen…".
  const placeChatRef = useRef(false);

  // ---- Live AI loop: snapshot the whole frame, audit the rectangles ----
  const captureFrame = useCallback((): string | null => {
    const srcEl = (source === "camera" || source === "video") ? videoRef.current : imgRef.current;
    if (!srcEl || srcSize.w === 0) return null;
    const scale = Math.min(1, 640 / srcSize.w);
    const out = document.createElement("canvas");
    out.width = Math.max(8, Math.round(srcSize.w * scale));
    out.height = Math.max(8, Math.round(srcSize.h * scale));
    const octx = out.getContext("2d");
    if (!octx) return null;
    try {
      octx.drawImage(srcEl, 0, 0, out.width, out.height);
    } catch {
      return null;
    }
    const url = out.toDataURL("image/jpeg", 0.72);
    const base64 = url.split(",")[1];
    return base64 ?? null;
  }, [source, srcSize]);

  // The reaction engine (noticed → react → name) lives in
  // useReaction (use-reaction.ts), called above beside
  // useCamera / useTrackers; the rasterizer below is the
  // passes' composite snapshot helper, unchanged.

  // Rasterize the HTML overlay root (#ov-root) into a canvas, in
  // IMAGE space (unmirrored), so it composites onto the raw camera
  // frame in the same coordinates the agent authors in. The root
  // is mounted whenever the slots hold code, so the composite
  // shows the agent its pieces exactly as the user sees them
  // (that is what lets it see, and remove, a piece it is asked
  // to take off). The live root is never touched: a clone is parked
  // off-screen with the selfie mirror removed (the mirror is a
  // display correction only — the root's own coordinate space is
  // already image space, and without the mirror class the
  // automatic per-piece un-flip doesn't apply, so pieces render
  // exactly where the agent put them, text reading correctly).
  // Live
  // control values and any <canvas> bitmaps (a pencil pad's
  // strokes) are copied into the clone first, since cloneNode
  // doesn't carry them. Returns null whenever there's nothing to
  // show or rasterizing fails — the composite then just leaves
  // the overlay out.
  const rasterizeOverlay = useCallback(
    async (targetW: number): Promise<HTMLCanvasElement | null> => {
      const root = ovRootRef.current;
      if (!root) return null;
      if (!slotsRef.current.html.trim()) return null;
      const rect = root.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return null;
      const clone = root.cloneNode(true) as HTMLDivElement;
      clone.classList.remove("ov-mirrored");
      clone.style.removeProperty("transform");
      clone.style.position = "fixed";
      clone.style.left = "-10000px";
      clone.style.top = "0";
      clone.style.width = `${rect.width}px`;
      clone.style.height = `${rect.height}px`;
      clone.style.margin = "0";
      const live = root.querySelectorAll("canvas, textarea, input");
      const copies = clone.querySelectorAll("canvas, textarea, input");
      live.forEach((el, i) => {
        const c = copies[i];
        if (!c) return;
        if (
          el instanceof HTMLCanvasElement &&
          c instanceof HTMLCanvasElement
        ) {
          if (el.width > 0 && el.height > 0) {
            c.width = el.width;
            c.height = el.height;
            c.getContext("2d")?.drawImage(el, 0, 0);
          }
        } else if (
          el instanceof HTMLTextAreaElement &&
          c instanceof HTMLTextAreaElement
        ) {
          c.textContent = el.value;
        } else if (
          el instanceof HTMLInputElement &&
          c instanceof HTMLInputElement
        ) {
          c.setAttribute("value", el.value);
          if (el.type === "checkbox" || el.type === "radio") {
            if (el.checked) c.setAttribute("checked", "");
            else c.removeAttribute("checked");
          }
        }
      });
      document.body.appendChild(clone);
      try {
        return await domToCanvas(clone, {
          // Cap at CSS resolution: the composite is for the agent's
          // eyes, not print, and rasterizing at the full 640px-wide
          // target ratio costs ~2.7x the pixels of main-thread work
          // for no legibility gain — work the edge tracker then
          // doesn't get, which is how the snapshot starved it.
          pixelRatio: Math.min(1, targetW / rect.width),
          skipFonts: true,
        });
      } catch {
        return null;
      } finally {
        clone.remove();
      }
    },
    [],
  );

  // ---- Composite snapshot: the camera frame WITH the rendered
  // overlay on top — the agent's eyes on its own work. The plain
  // captureFrame only shows the agent the camera; the passes that
  // BUILD (drawing passes, placements) get this composite instead:
  // the camera frame cover-fit into the stage's shape (the framing
  // the user sees), then the 2D layer (tracking boxes, drawn
  // marks, body guides), then the rasterized HTML overlay, then
  // the hand-occlusion layer — the same stack, in the same order,
  // as the stage itself. Everything is drawn in image space, the
  // coordinates the agent's tracks and slots already use. Any
  // failure falls back to the plain frame, so a pass never dies
  // because the snapshot couldn't be composed.
  const captureComposite = useCallback(async (): Promise<string | null> => {
    const srcEl = (source === "camera" || source === "video") ? videoRef.current : imgRef.current;
    if (!srcEl || srcSize.w === 0 || stageSize.w === 0 || stageSize.h === 0) {
      return captureFrame();
    }
    try {
      const W = 640;
      const H = Math.max(8, Math.round((W * stageSize.h) / stageSize.w));
      const out = document.createElement("canvas");
      out.width = W;
      out.height = H;
      const octx = out.getContext("2d");
      if (!octx) return captureFrame();
      const scale = Math.max(W / srcSize.w, H / srcSize.h);
      const ox = (W - srcSize.w * scale) / 2;
      const oy = (H - srcSize.h * scale) / 2;
      octx.drawImage(srcEl, ox, oy, srcSize.w * scale, srcSize.h * scale);
      const layer = canvasRef.current;
      if (layer && layer.width > 0) {
        octx.drawImage(layer, 0, 0, W, H);
      }
      // Yield before the expensive part: rasterizing the overlay
      // is the heaviest main-thread work in the app, and the edge
      // tracker's interval ticks queue behind it. Handing the
      // thread back for a beat lets a queued tracker tick (and the
      // body loop) run first, so a snapshot pass every few seconds
      // doesn't freeze the boxes it is about to photograph.
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      const raster = await rasterizeOverlay(W);
      if (raster) {
        octx.drawImage(raster, 0, 0, W, H);
      }
      if (handOcclusionRef.current) {
        const occ = occCanvasRef.current;
        if (occ && occ.width > 0) {
          octx.drawImage(occ, 0, 0, W, H);
        }
      }
      const url = out.toDataURL("image/jpeg", 0.72);
      return url.split(",")[1] ?? captureFrame();
    } catch {
      return captureFrame();
    }
  }, [source, srcSize, stageSize, captureFrame, rasterizeOverlay]);

  // The biggest current tracks in the 0-1000 grid both Live AI
  // actions expect. Each carries `num`: its on-screen display
  // number (1, 2, 3… in the order the rectangles appear, taken
  // from the full list BEFORE this size sort), so the agent can
  // call a rectangle by the number the user actually sees on it
  // while the internal `id` stays the anchoring identity. A track
  // the object detector recognized also carries its `label` (what
  // the detector calls the thing), so the agent can aim the
  // targeting system at "the car" without guessing which
  // rectangle holds it; an edge-only track carries none — the
  // payload shape is the same either way. The Tracker already
  // caps live tracks at MAX_TRACKS; the slice here is the same
  // cap at the payload boundary, so a pass never sees — and can
  // never label or bind — a fourth rectangle.
  const buildTracksPayload = useCallback(() => {
    const pw = procSizeRef.current.w;
    const ph = procSizeRef.current.h;
    const all = tracksRef.current;
    return [...all]
      .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)
      .slice(0, MAX_TRACKS)
      .map((t) => ({
        id: t.id,
        num: all.indexOf(t) + 1,
        ...(t.label ? { label: t.label.slice(0, 40) } : {}),
        x: clamp((t.box.x / pw) * 1000, 0, 1000),
        y: clamp((t.box.y / ph) * 1000, 0, 1000),
        w: clamp((t.box.w / pw) * 1000, 0, 1000),
        h: clamp((t.box.h / ph) * 1000, 0, 1000),
      }));
  }, []);

  // Payload shapes shared by the drawing pass and the overlay
  // placement call: the current marks, the current overlay
  // elements, and the body parts in the 0-1000 grid.
  const mapDrawingsPayload = useCallback(
    () =>
      drawingsRef.current.map((a) => ({
        id: a.id.slice(0, 40),
        shape: a.shape,
        color: a.color,
        label: a.label.slice(0, 60),
        note: a.note.slice(0, 200),
        anchorTrackIds: a.anchorTrackIds,
        bodyPart: a.bodyPart,
        bodyIndex: a.bodyIndex,
        x: a.x,
        y: a.y,
        w: a.w,
        h: a.h,
      })),
    [],
  );

  // The slots ride every pass, so they must never be able to
  // lock the chat out: a restored window can carry a missing
  // slot field, and a long-lived window's slots can grow past
  // the server caps through applied edits (the save caps stop
  // persistence, not the live in-memory copy). Coerce missing
  // fields to "" and trim over-cap slots to the caps for the
  // PASS PAYLOAD only — the client's real slots stay untouched,
  // and a "keep" edit preserves them as they are.
  const mapSlotsPayload = useCallback(
    () => ({
      // Keep in step with server SLOT_CAPS (shared.ts): 36k/24k/48k.
      html: (slotsRef.current.html ?? "").slice(0, 36_000),
      css: (slotsRef.current.css ?? "").slice(0, 24_000),
      js: (slotsRef.current.js ?? "").slice(0, 48_000),
    }),
    [],
  );

  const buildBodyPayload = useCallback(() => {
    const bp = bodyPartsRef.current;
    const toGrid = (b: Box) => ({
      x: clamp((b.x / procSizeRef.current.w) * 1000, 0, 1000),
      y: clamp((b.y / procSizeRef.current.h) * 1000, 0, 1000),
      w: clamp((b.w / procSizeRef.current.w) * 1000, 0, 1000),
      h: clamp((b.h / procSizeRef.current.h) * 1000, 0, 1000),
    });
    const toGridPt = (p: Pt) => ({
      x: clamp((p.x / procSizeRef.current.w) * 1000, 0, 1000),
      y: clamp((p.y / procSizeRef.current.h) * 1000, 0, 1000),
    });
    const pose = posePartsRef.current;
    const poseJoint = (pt: Pt | null) => (pt ? toGridPt(pt) : null);
    return {
      face: bp.face ? toGrid(bp.face.box) : null,
      pose: pose
        ? {
            ...toGrid(pose.box),
            joints: {
              nose: poseJoint(pose.joints.nose),
              leftShoulder: poseJoint(pose.joints.leftShoulder),
              rightShoulder: poseJoint(pose.joints.rightShoulder),
              leftElbow: poseJoint(pose.joints.leftElbow),
              rightElbow: poseJoint(pose.joints.rightElbow),
              leftWrist: poseJoint(pose.joints.leftWrist),
              rightWrist: poseJoint(pose.joints.rightWrist),
              leftHip: poseJoint(pose.joints.leftHip),
              rightHip: poseJoint(pose.joints.rightHip),
              leftKnee: poseJoint(pose.joints.leftKnee),
              rightKnee: poseJoint(pose.joints.rightKnee),
              leftAnkle: poseJoint(pose.joints.leftAnkle),
              rightAnkle: poseJoint(pose.joints.rightAnkle),
            },
          }
        : null,
      hands: bp.hands.map((hd) => ({
        ...toGrid(hd.box),
        // Real fingertip positions (thumb → pinky) and the pinch
        // state, so the agent can anchor pieces to a fingertip.
        fingertips: hd.fingers.map(toGridPt),
        pinching: hd.pinching,
      })),
    };
  }, []);

  // The camera hardware's state, sent with the building passes:
  // the agent knows whether it has eyes right now, which way they
  // face (the facing field rides separately), and whether the
  // flashlight is lit or even exists — and its response may carry
  // a camera order the client then carries out.
  const buildCameraState = useCallback(
    () => ({
      feed: sourceRef.current,
      feedHidden: feedHiddenRef.current,
      torchOn: torchOnRef.current,
      torchSupported: torchSupportedRef.current,
    }),
    [],
  );

  // The stage's real size in CSS pixels (the overlay root's
  // box), sent with every build pass so the agent sizes what it
  // creates to fit the stage — it built the Snake game without
  // knowing the stage's size and the game ran taller than the
  // stage, clipping its arrow pad at the edge.
  const buildStagePayload = useCallback(
    () => ({
      w: Math.round(stageSizeRef.current.w),
      h: Math.round(stageSizeRef.current.h),
    }),
    [],
  );

  // Land a live watching pass's result — shared by the frame
  // pass (analyzeFrame) and the section pass (analyzeSection),
  // whose responses have the same shape on purpose: the
  // narration, the offer, the tracking-gate order, the
  // targeting maintenance, the focus, and the rectangle labels
  // all land exactly the same way whichever mode read the feed.
  const applyLivePassResult = useCallback(
    (data: ApiResponse<typeof api, "analyzeFrame">) => {
      liveFailRef.current = 0;
      lastLiveOkRef.current = Date.now();
      setNarration(data.narration);
      // The next-step job: this pass may carry an offer (a
      // scenario it spotted + the tool it calls for). Show it,
      // or clear the card when the pass offers nothing.
      applyOffer(data.offer);
      // The tracking gate: this pass may have ordered tracking
      // switched on or off. Null = no change.
      applyTrackingOrder(data.tracking);
      applyTrackerOrder(data.tracker);
      // The targeting system: this pass may have re-bound the
      // active targets to their current tracks, dropped one, or
      // (rarely) activated the system itself. Null = no change.
      applyTargeting(data.targeting);
      setFocusId(data.focusTrackId);
      setLiveLabels((prev) => {
        const next = { ...prev };
        for (const l of data.labels) {
          next[l.trackId] = {
            label: l.label,
            note: l.note,
            relevance: l.relevance,
          };
        }
        return next;
      });
    },
    [applyOffer, applyTrackingOrder, applyTargeting, applyTrackerOrder],
  );

  const analyzeMutation = useMutation({
    mutationFn: async () => {
      const base64 = captureFrame();
      if (!base64) {
        throw new Error("Couldn't capture a frame from the feed.");
      }
      return api.analyzeFrame({
        imageBase64: base64,
        mimeType: "image/jpeg",
        tracks: buildTracksPayload(),
        // The targeting config as it stands: while the system is
        // active this pass maintains it — re-binding each target
        // to the rectangle holding its thing now.
        targeting: buildTargetingPayload(),
        // The tracking gate as it stands, so the pass knows
        // whether the agent is currently watching — and can
        // order the gate switched in its response.
        trackingOn: trackingOnRef.current,
        activeTracker: activeTrackerRef.current,
        // The camera's state — above all whether the feed is
        // hidden (mirror mode), so the pass knows it is doing
        // feed-hidden authoring: it keeps watching and offering
        // from the frame it receives, while the user sees only
        // the canvas and the offer card.
        cameraState: buildCameraState(),
        // The agent's point of view: selfie camera means the
        // person in frame is most likely the user; rear camera
        // means it's watching what the user sees. Only a live
        // camera has a facing — a still photo sends none.
        facing:
          sourceRef.current === "camera" ? facingRef.current : undefined,
      });
    },
    onSuccess: (data) => {
      applyLivePassResult(data);
    },
    onError: () => {
      liveFailRef.current += 1;
      if (liveFailRef.current >= 2) {
        setLiveMode(false);
        setLiveError(
          "Live analysis stopped — it couldn't read the feed twice in a row. Tap Live AI to try again.",
        );
      }
    },
    onSettled: () => {
      liveBusyRef.current = false;
    },
  });
  const analyzeMutateRef = useRef(analyzeMutation.mutate);
  analyzeMutateRef.current = analyzeMutation.mutate;

  // The section pass (analyzeSection) lives in useSections
  // (use-sections.ts), called beside the live loop in
  // App() right after this hook; the analyze pass above
  // and the drawing passes below are this hook's.

  // ---- AI drawing passes: user-requested only (a chat/voice
  // draw order, or the Redraw now button). The live loop never
  // fires one — automatic passes cluttered the canvas, so the
  // loop only watches (the audit pass above)
  // and offers. Each requested pass gets the current marks back
  // so the agent can keep or adjust them rather than starting
  // over. ----
  const drawMutation = useMutation({
    mutationFn: async () => {
      const base64 = await captureComposite();
      if (!base64) {
        throw new Error("Couldn't capture a frame from the feed.");
      }
      const instruction = pendingInstructionRef.current ?? undefined;
      pendingInstructionRef.current = null;
      drawVoiceArmedRef.current = instruction != null;
      // Consume the library result only on an instructed pass:
      // automatic live passes must not spend it (or narrate it
      // unprompted) — it waits for the user's next ask.
      const libraryResult =
        instruction != null ? takeLibraryResult?.() : null;
      const sentSlots = mapSlotsPayload();
      sentSlotsRef.current = sentSlots;
      return api.drawFrame({
        imageBase64: base64,
        mimeType: "image/jpeg",
        tracks: buildTracksPayload(),
        targeting: buildTargetingPayload(),
        trackingOn: trackingOnRef.current,
        activeTracker: activeTrackerRef.current,
        terminalOpen: terminalOpenRef.current,
        annotations: mapDrawingsPayload(),
        slots: sentSlots,
        memory: buildMemoryPayload(),
        cameraState: buildCameraState(),
        stage: buildStagePayload(),
        focusTrackId: zoomIdRef.current ?? selectedIdRef.current ?? null,
        bodyParts: buildBodyPayload(),
        facing: facingRef.current,
        ...(libraryResult ? { libraryResult } : {}),
        ...(instruction ? { instruction } : {}),
      });
    },
    onSuccess: (data) => {
      drawFailRef.current = 0;
      lastLiveOkRef.current = Date.now();
      // A held intro reveal lands before this reply's work —
      // held work always precedes newer work.
      flushHeldReveal();
      setNarration(data.narration);
      // Same next-step job on drawing passes: an uninstructed
      // pass (Redraw now) may offer a scenario's tool instead of
      // building it.
      applyOffer(data.offer);
      // The tracking gate: this pass may have ordered tracking
      // switched on or off. Null = no change.
      applyTrackingOrder(data.tracking);
      applyTrackerOrder(data.tracker);
      // An instructed pass may also have aimed the targeting
      // system (a track / lock-on order rides this path too).
      applyTargeting(data.targeting);
      // An instructed pass may deliver its reply in person, as
      // an avatar takeover (the server nulls the avatar on
      // automatic passes, so the live loop never barges in).
      if (data.avatar) {
        setAvatarShow({ spec: data.avatar, line: data.narration });
      }
      setDrawings(data.annotations);
      // Persist any slot change to the agent's canvas memory,
      // with the narration as its build-log entry — what it made
      // this pass, remembered for the next ones.
      const prevSlots = slotsRef.current;
      const appliedDraw = applySlotEdits(prevSlots, data.slots);
      const nextSlots = appliedDraw.slots;
      const sentDraw = sentSlotsRef.current;
      sentSlotsRef.current = null;
      const drawNotes = slotLandingNotes(
        data.slotNotes,
        appliedDraw.notes,
        !!sentDraw && !sameSlots(sentDraw, prevSlots),
      );
      setSlots(nextSlots);
      if (
        nextSlots.html !== prevSlots.html ||
        nextSlots.css !== prevSlots.css ||
        nextSlots.js !== prevSlots.js ||
        drawNotes.length > 0
      ) {
        persistSlots(nextSlots, withSlotNotes(data.narration, drawNotes));
      }
      if (drawNotes.length > 0) {
        setNotice({ kind: "err", text: `Slot edits: ${drawNotes.join(" ")}` });
      }
      // A user-instructed pass speaks whatever the agent wrote
      // into the voice slot (its choice of channel); automatic
      // passes stay silent. An avatar speaks its own line when
      // the voice slot is empty — the avatar IS the speaker.
      if (drawVoiceArmedRef.current) {
        drawVoiceArmedRef.current = false;
        if (voiceOnRef.current && data.voice) speakVoice(data.voice);
        else if (voiceOnRef.current && data.avatar) {
          speakVoice(data.narration);
        }
      }
      // The agent may have ordered the camera worked with this
      // pass (off, flipped, flash) — carry it out.
      if (data.camera !== "none") void applyCameraAction(data.camera);
      // The pass may also have acted on the dock: a saved
      // window's thumbnail changed at the user's request, a
      // saved window opened by its thumbnail title, or the
      // current window saved into the dock list the user named.
      applyDockResult(data);
      // And on the library: an app opened by name, or an app
      // operated on the user's behalf (a calculation, a timer
      // set, a note written, the weather checked, a video
      // loaded into the player).
      applyLibraryResult(data);
      applyTerminalResult(data);
      // And a wallpaper restyle, when the user asked for one
      // (the server nulls the order on automatic passes).
      applyWallpaperResult(data);
      // And a menu reorder, under the same rule.
      applyMenuResult(data);
      applyLayoutResult(data);
      applyCapabilityPlacementResult(data);
      applyOverlayWidgetResult(data);
    },
    onError: () => {
      drawVoiceArmedRef.current = false;
      drawFailRef.current += 1;
      if (drawFailRef.current >= 2) {
        setLiveMode(false);
        setLiveError(
          "Drawing stopped — it couldn't read the feed twice in a row. Tap Live AI to try again.",
        );
      }
    },
    onSettled: () => {
      drawBusyRef.current = false;
    },
  });
  const drawMutateRef = useRef(drawMutation.mutate);
  drawMutateRef.current = drawMutation.mutate;

  /** Fire one drawing pass right now (Redraw button, draw commands). */
  const requestDraw = useCallback(() => {
    if (drawBusyRef.current) return;
    drawBusyRef.current = true;
    drawMutateRef.current();
  }, []);

  // The general chain's watchdog and endChain live above
  // useLook now (a look completing a chain step re-arms
  // the watchdog; a failed look ends the chain).

  // ---- HTML overlay placement: "put this on the screen" ----
  // One dedicated call per request: the agent sees the frame, the
  // current marks and elements, and the user's own words, and
  // returns the full updated overlay. The response lands on screen
  // (narration + slots); if the agent wrote the reply into the
  // voice slot too, it speaks through the voice channel at the
  // same time, while voice replies are on (the default).
  const placeMutation = useMutation({
    mutationFn: async (vars: {
      instruction: string;
      entryId?: number;
      followUp?: boolean;
      // Set when the user's own wording explicitly asks for a
      // detailed explanation (see isDetailedQuestion): the
      // pass opens it as the balance guide's tier two — intro
      // first, the full answer as the second inquiry.
      detailHint?: boolean;
      // Set when this pass is one step of a general multi-step
      // chain: which chain, which step, and the original
      // request the plan came from.
      chainStep?: {
        chainId: number;
        index: number;
        total: number;
        original: string;
        introOpened?: boolean;
      };
      // Set when this pass IS a look (see performLook): the
      // still the robot snapped, already saved, rides as the
      // pass image — the raw frame, never the composite, and
      // never shown to the user. wokeCamera says the foundation
      // woke a sleeping camera for this look, so the landing
      // puts it back to sleep unless the agent orders otherwise.
      look?: {
        reason: LookReason;
        triggerLabel: string | null;
        triggerReason: "entered" | "held-up" | null;
        captureId: number | null;
        imageBase64: string;
        wokeCamera: boolean;
      };
    }) => {
      // The hybrid: with no feed there is no frame to capture —
      // the pass runs feed-less, on the words, the conversation,
      // the slots, and the build log alone. With a feed, a failed
      // capture is still an error, exactly as before.
      const base64 = vars.look
        ? vars.look.imageBase64
        : sourceRef.current === "none"
          ? null
          : await captureComposite();
      if (!vars.look && sourceRef.current !== "none" && !base64) {
        throw new Error("Couldn't capture a frame from the feed.");
      }
      placeChatRef.current = vars.entryId != null;
      const libraryResult = takeLibraryResult?.() ?? null;
      const sentSlots = mapSlotsPayload();
      sentSlotsRef.current = sentSlots;
      return withAskTimeout(
        api.placeOverlay({
        ...(base64
          ? { imageBase64: base64, mimeType: "image/jpeg" }
          : { mimeType: "image/jpeg" }),
        tracks: buildTracksPayload(),
        targeting: buildTargetingPayload(),
        trackingOn: trackingOnRef.current,
        activeTracker: activeTrackerRef.current,
        terminalOpen: terminalOpenRef.current,
        annotations: mapDrawingsPayload(),
        slots: sentSlots,
        memory: buildMemoryPayload(),
        history: conversationHistory(),
        cameraState: buildCameraState(),
        stage: buildStagePayload(),
        focusTrackId: zoomIdRef.current ?? selectedIdRef.current ?? null,
        bodyParts: buildBodyPayload(),
        facing:
          sourceRef.current === "camera" ? facingRef.current : undefined,
        ...(libraryResult ? { libraryResult } : {}),
        instruction: vars.instruction.slice(0, 1000),
        ...(vars.look
          ? {
              look: {
                reason: vars.look.reason,
                triggerLabel: vars.look.triggerLabel,
                triggerReason: vars.look.triggerReason,
                captureId: vars.look.captureId,
              },
            }
          : {}),
        ...(vars.followUp ? { followUp: true } : {}),
        ...(vars.detailHint ? { detailHint: true } : {}),
        ...(vars.chainStep
          ? {
              chainStep: vars.chainStep.index,
              chainTotal: vars.chainStep.total,
              chainOriginal: vars.chainStep.original,
              ...(vars.chainStep.introOpened ? { chainIntro: true } : {}),
            }
          : {}),
        }),
      );
    },
    onSuccess: (data, vars) => {
      drawFailRef.current = 0;
      lastLiveOkRef.current = Date.now();
      // A held intro reveal from an earlier reply lands before
      // this reply is processed — held work always precedes
      // newer work.
      flushHeldReveal();
      // The look landed: its opening host reaction gives way
      // to the closing that seals it (below).
      if (vars.look) setLookHostShow(null);
      setNarration(data.narration);
      // The tracking gate: the pass may have ordered tracking
      // switched on (a look / track ask while the gate was off)
      // or off (the watching is done). Null = no change.
      applyTrackingOrder(data.tracking);
      applyTrackerOrder(data.tracker);
      // The targeting system: a tracking request ("track the
      // red car", "lock onto my dog", "stop tracking") is worked
      // through this field — the pass may have activated the
      // system, re-aimed it, or switched it off. Null = the
      // agent left it exactly as it stands.
      applyTargeting(data.targeting);
      // ---- The follow-up pass: the first multi-step chain ----
      // This pass ran without the view it needed and ordered the
      // camera on (or flipped the lens) so it could look. Saying
      // "let me turn on the camera and see" is the setup step,
      // not the answer — so when the order actually changes what
      // the camera shows, the chain continues on its own: the
      // order is carried out, the app waits for the camera to
      // really be running, and a follow-up pass re-runs this
      // same ask with the feed live and delivers the real
      // answer. A follow-up pass never chains again — one
      // follow-up per ask.
      const order = data.camera;
      const targetFacing =
        order === "selfie"
          ? "user"
          : order === "rear"
            ? "environment"
            : null;
      const viewWillChange =
        (order === "on" && sourceRef.current !== "camera") ||
        (targetFacing != null &&
          !(
            sourceRef.current === "camera" &&
            facingRef.current === targetFacing
          ));
      // ---- The general chain, met at this landing ----
      // Which chain this pass belongs to: a chain step (or its
      // camera follow-up) carries the chain's id; the pass that
      // STARTS a chain is recognized below, from the plan it
      // returns. A step whose chain is already gone — the
      // watchdog stopped it while this pass was still in
      // flight — is stale: its work still lands (slots, marks,
      // narration), but it must not resume the chain, speak
      // over the failure word, or re-settle the entry.
      if (vars.chainStep) clearChainWatchdog();
      const liveChain =
        vars.chainStep &&
        placeChainRef.current?.id === vars.chainStep.chainId
          ? placeChainRef.current
          : null;
      const staleChainStep = vars.chainStep != null && liveChain == null;
      // The camera follow-up fires at most once per ask: a
      // pass that IS the follow-up never re-fires it, and
      // inside a general chain it spends the chain's one
      // follow-up budget.
      const camChain =
        viewWillChange &&
        !vars.followUp &&
        !(liveChain?.followUpUsed ?? false);
      // The agent ordered a LOOK instead of answering blind:
      // this pass is the setup ("taking a look…"), the look
      // pass that follows — feed hidden, still snapped — is the
      // answer, exactly like the camera follow-up chain. A look
      // pass never orders another look (the server normalizes
      // it too), and inside a general chain the look spends the
      // same one-follow-up budget.
      const lookChain =
        data.camera === "look" &&
        !vars.look &&
        !(liveChain?.followUpUsed ?? false);
      // Whether this ask's reply should speak — captured now,
      // before the speech block below consumes the flag, so the
      // follow-up pass can be armed with the same choice.
      const wantSpeak = speakResultRef.current;
      if (camChain || lookChain) followUpChainRef.current = true;
      // A placement landing settles any showing offer — most
      // often it IS the accepted offer's tool arriving.
      applyOffer(null);
      // ---- The show response: an intro, then the work ----
      // This reply may carry an intro (see SHOW_GUIDE): the
      // avatar performs it FIRST — a short line plus a movement
      // plan — and the pass's build is held (completeLanding
      // below) until the intro ends. An intro is honored only
      // on the pass that opens an ask: never on a chain step,
      // never on a stale step, never when the camera follow-up
      // is firing (that pass is only a setup — the follow-up
      // delivers the real answer and may intro there), and
      // never on a failed step. The server already drops
      // intros for chain steps and failures; this is the
      // client's own guard on top.
      const intro =
        data.intro &&
        !vars.chainStep &&
        !staleChainStep &&
        !camChain &&
        !lookChain &&
        !data.stepFailed
          ? data.intro
          : null;
      if (intro) {
        setAvatarShow({
          spec: intro.avatar,
          line: intro.line,
          intro: true,
          mode: intro.mode,
        });
      } else if (data.avatar && !staleChainStep) {
        // The agent may deliver this reply in person: an avatar
        // takeover — the stage becomes the avatar it chose for
        // the moment, speaking this reply, until the user taps
        // it away. (A stale chain step's work lands, but it does
        // not take the stage — its chain already ended.)
        setAvatarShow({ spec: data.avatar, line: data.narration });
      }
      // A placement is a creation: persist the resulting slots to
      // the agent's canvas memory with the narration as its
      // build-log entry whenever the pass changed the canvas —
      // slots rewritten or patched, or marks added/moved/dropped.
      // On an intro pass this is the held work: it runs inside
      // completeLanding, when the intro ends.
      const applyBuild = () => {
        const prevSlots = slotsRef.current;
        const appliedRes = applySlotEdits(prevSlots, data.slots);
        const applied = appliedRes.slots;
        const sentPlace = sentSlotsRef.current;
        sentSlotsRef.current = null;
        const placeNotes = slotLandingNotes(
          data.slotNotes,
          appliedRes.notes,
          !!sentPlace && !sameSlots(sentPlace, prevSlots),
        );
        // Stamp this look's still into the photo pieces the
        // agent wrote for it, so the slots carry the reference
        // and the window keeps its photograph through docking
        // and reopening. On any other pass an unstamped piece
        // has no still behind it and comes out.
        const nextSlots = {
          ...applied,
          html: stampLookPhoto(applied.html, vars.look?.captureId ?? null),
        };
        const marksChanged =
          JSON.stringify(data.annotations) !==
          JSON.stringify(drawingsRef.current);
        setDrawings(data.annotations);
        setSlots(nextSlots);
        if (
          marksChanged ||
          nextSlots.html !== prevSlots.html ||
          nextSlots.css !== prevSlots.css ||
          nextSlots.js !== prevSlots.js ||
          placeNotes.length > 0
        ) {
          persistSlots(nextSlots, withSlotNotes(data.narration, placeNotes));
        }
        if (placeNotes.length > 0) {
          setNotice({
            kind: "err",
            text: `Slot edits: ${placeNotes.join(" ")}`,
          });
        }
      };
      // Will this landing be sealed by a closing? The
      // completing pass of a host-opened job — or a look
      // landing — carries one (the handler gated it to
      // exactly those passes): the robot performs it in
      // place and speaks ITS line, so the voice slot, if the
      // agent wrote one anyway, does not also speak over it.
      // A closing seals this landing when the job ends here:
      // an intro-opened (or look-opened) chain on its final
      // step, or a look completing its ask in this pass. The
      // server gates the closing to exactly those landings
      // and supplies a small one when the agent forgot, so
      // its presence is the signal — this guard only keeps
      // it from sealing a job that is still continuing (a
      // look that handed back steps seals at the chain's
      // end instead) or speaking over a takeover.
      const jobContinues =
        camChain ||
        lookChain ||
        (liveChain != null && liveChain.remaining.length > 0) ||
        (!vars.chainStep && data.chainSteps.length > 0);
      const closingPlanned =
        data.closing != null &&
        !data.avatar &&
        !staleChainStep &&
        !jobContinues &&
        !data.stepFailed;
      if (speakResultRef.current) {
        speakResultRef.current = false;
        // The agent chose this reply's channels: the response is
        // on screen (narration + slots), and if it also wrote the
        // reply into the dedicated voice slot, that speaks through
        // the voice channel at the same time. An avatar takeover
        // with an empty voice slot speaks its own line instead —
        // the avatar is the speaker. A stale chain step stays
        // silent: the chain's failure word already spoke for it.
        if (!staleChainStep) {
          // On an intro pass the spoken line is the intro line
          // (the voice slot is meant to be empty then; if the
          // agent wrote one anyway, it wins — it is the line it
          // chose to say out loud).
          if (intro) speakVoice(data.voice || intro.line);
          else if (data.voice && !closingPlanned) speakVoice(data.voice);
          else if (data.avatar) speakVoice(data.narration);
        }
      }
      // ---- The general chain: plan, then work the plan ----
      // A pass that is not itself a chain step may come back
      // with the rest of a plan (chainSteps): step one just
      // landed, so the chain starts here and the remaining
      // steps run one at a time, each reported as it lands.
      // When the camera follow-up is firing for this same pass,
      // planning waits for it — the follow-up re-runs the whole
      // request with the frame in hand and plans from there.
      let chain = liveChain;
      if (
        !vars.chainStep &&
        !camChain &&
        !lookChain &&
        !staleChainStep &&
        !data.stepFailed &&
        data.chainSteps.length > 0 &&
        placeChainRef.current == null
      ) {
        chainSeqRef.current += 1;
        chain = {
          id: chainSeqRef.current,
          ...(vars.entryId != null ? { entryId: vars.entryId } : {}),
          original: vars.instruction,
          remaining: [...data.chainSteps],
          total: data.chainSteps.length + 1,
          reports: [data.narration],
          wantSpeak,
          followUpUsed: vars.followUp === true,
          // A chain a look opened counts as host-opened, like
          // an intro-opened one: the opening reaction played
          // while it looked, so the chain's final step owes
          // the closing seal (chainIntro carries that to the
          // server, which gates and, if needed, supplies it).
          introOpened: intro != null || vars.look != null,
        };
        placeChainRef.current = chain;
      } else if (chain && !camChain && !lookChain) {
        // A chain step — or its camera follow-up, landing as
        // the same step — just finished: record its report.
        // (When the follow-up is firing FOR this step, the step
        // is not done yet: the follow-up's landing records the
        // report instead, so a step reports exactly once.)
        chain.reports.push(data.narration);
        if (vars.followUp) chain.followUpUsed = true;
      }
      // The chain ends at this landing when the agent reported
      // its step could not be done (its narration says why), or
      // when no steps remain. Otherwise it continues — and the
      // transcript entry stays pending until it ends.
      const chainDone =
        chain != null &&
        !camChain &&
        !lookChain &&
        (data.stepFailed || chain.remaining.length === 0);
      const continues =
        camChain || lookChain || (chain != null && !chainDone);
      // ---- Completing the landing ----
      // Everything that makes this reply's work VISIBLE and
      // moves its chain on: the build itself, the transcript's
      // final settle, the dock and library results, and the
      // chain's next step. With no intro it runs right now, as
      // it always has. On an intro pass it is HELD instead (see
      // the held reveal by the avatar state): the intro plays
      // first, and this runs the moment the intro ends — on an
      // intro pass there is no build in the pass to land (the
      // job rides the chain), so what actually waits is the
      // chain's first step: the job pass itself.
      const completeLanding = () => {
        applyBuild();
        // A feed-less chat message gets its reply in the transcript
        // too — the narration is the answer, and the exchange joins
        // the session's conversation memory for follow-ups. When
        // a chain is continuing, the entry stays pending: this
        // pass's narration was only one step of it, and the pass
        // that ends the chain settles the entry with every step's
        // report, in order.
        if (vars.entryId != null && !continues && !staleChainStep) {
          settleChatEntry(vars.entryId, {
            status: "answered",
            label: "Agent",
            answer:
              chainDone && chain
                ? chain.reports.join("\n")
                : data.narration,
            error: undefined,
          });
        }
        // The pass may have acted on the dock — a saved window's
        // thumbnail changed at the user's request, a saved
        // window opened by its thumbnail title, or the current
        // window saved into the dock list the user named — now
        // that the pass's own work has landed.
        applyDockResult(data);
        // And on the library: an app opened by name, or an app
        // operated on the user's behalf (a calculation, a timer
        // set, a note written, the weather checked, a video
        // loaded into the player).
        applyLibraryResult(data);
      applyTerminalResult(data);
        // And a wallpaper restyle, when the user asked for
        // one — it lands with the job, behind the intro like
        // everything else the job carries.
        applyWallpaperResult(data);
        // And a menu reorder, under the same rule.
        applyMenuResult(data);
        applyLayoutResult(data);
        applyCapabilityPlacementResult(data);
        applyOverlayWidgetResult(data);
        // The closing beat: the avatar responds once more —
        // the completing pass's closing, performed in place
        // by the perch robot as the build sits on screen, its
        // line spoken — sealing the loop the intro (or the
        // look's opening reaction) opened. The handler gated
        // the closing to exactly the landings that owe one
        // and supplies a small one when the agent forgot, so
        // the seal is guaranteed; a failed step carries none.
        const performClosing = () => {
          if (!data.closing || data.stepFailed || data.avatar) return;
          setClosingShow({
            spec: data.closing.avatar,
            line: data.closing.line,
          });
          if (wantSpeak && voiceOnRef.current) {
            speakVoice(data.closing.line);
          }
        };
        // Work the plan: end the chain, or run its next step.
        if (chain && !camChain && !lookChain) {
          if (chainDone) {
            performClosing();
            endChain();
          } else {
            runChainStepRef.current?.();
          }
        } else if (!chain && vars.look && !continues) {
          // A look that completed its ask in this one pass:
          // no chain to end, but the host still seals what
          // it saw as the recreation lands.
          performClosing();
        }
      };
      // The agent may have ordered the camera worked with this
      // reply — most importantly turning it on when it needs to
      // see. Carry the order out on the hardware. When the order
      // changes the view and the follow-up budget is unspent,
      // the follow-up runner carries it out instead and then
      // runs the follow-up pass — the ask completes instead of
      // stopping at "let me look". Inside a general chain the
      // follow-up carries the step's context, so its landing
      // completes the step and the chain moves on. (An intro
      // never rides a pass whose camera order changes the view
      // — camChain excluded it above — so this never waits on
      // the show.)
      if (lookChain) {
        if (chain) {
          chain.followUpUsed = true;
          // The look's opening reaction is about to play
          // inside this chain, so the chain counts as
          // host-opened from here: its final step owes the
          // closing seal even when no intro opened it.
          chain.introOpened = true;
        }
        performLookRef.current?.({
          reason: "agent",
          instruction: vars.instruction.slice(0, 1000),
          ...(vars.entryId != null ? { entryId: vars.entryId } : {}),
          wantSpeak,
          ...(vars.chainStep ? { chainStep: vars.chainStep } : {}),
          continuation: true,
        });
      } else if (data.camera !== "none") {
        if (camChain) {
          if (chain) chain.followUpUsed = true;
          runFollowUpRef.current?.({
            instruction: vars.instruction.slice(0, 1000),
            ...(vars.entryId != null ? { entryId: vars.entryId } : {}),
            order: data.camera,
            wantSpeak,
            ...(vars.chainStep ? { chainStep: vars.chainStep } : {}),
          });
        } else {
          void applyCameraAction(data.camera);
        }
      }
      if (intro) {
        // The show opens: the bubble gets the SHORT response
        // right away — the intro line is the chat answer while
        // the performance plays (the blueprint's split: the
        // bubble carries the short answer, the card carries
        // the experience). The reveal settles the entry again
        // with the completion report when the work lands —
        // or, when a chain continues, the chain's own end
        // settles it with every step's report, as usual.
        heldRevealRef.current = completeLanding;
        armHeldRevealFallback();
        if (vars.entryId != null && !staleChainStep) {
          settleChatEntry(vars.entryId, {
            status: "answered",
            label: "Agent",
            answer: intro.line,
            error: undefined,
          });
        }
      } else {
        completeLanding();
      }
      // A look just landed: its own beats settle in
      // useLook (scan ends, still named, look-only camera
      // back to sleep).
      if (vars.look) {
        settleLookLanding({
          captureId: vars.look.captureId,
          wokeCamera: vars.look.wokeCamera,
          narration: data.narration,
          camera: data.camera,
          offer: data.offer,
          tracking: data.tracking,
        });
      }
    },
    onError: (e, vars) => {
      speakResultRef.current = false;
      if (vars.chainStep) clearChainWatchdog();
      // A failed look still ends the scan, and a camera
      // that only woke for it goes back to sleep
      // (useLook's settleLookFailure).
      if (vars.look) settleLookFailure(vars.look.wokeCamera);
      const message =
        e instanceof Error ? e.message : "Couldn't put that on the screen.";
      setNotice({
        kind: "err",
        text: message,
      });
      // A chain step that fails stops the chain: the entry
      // settles with the steps that did land plus the honest
      // word on the one that didn't, and nothing further runs.
      // A stale step (its chain already ended at the watchdog)
      // leaves the settled entry alone.
      if (vars.chainStep) {
        const c = placeChainRef.current;
        if (c && c.id === vars.chainStep.chainId) {
          endChain();
          if (vars.entryId != null) {
            settleChatEntry(vars.entryId, {
              status: "answered",
              label: "Agent",
              answer: [
                ...c.reports,
                `Step ${vars.chainStep.index} of ${vars.chainStep.total} didn't go through — ${message} The chain stops there; the steps before it are done.`,
              ].join("\n"),
              error: undefined,
            });
          }
        }
        return;
      }
      if (vars.entryId != null) {
        settleChatEntry(vars.entryId, { status: "failed", error: message });
      }
    },
    onSettled: () => {
      // While a chain (the camera follow-up's, or the general
      // chain's) is between passes the ask is still in flight:
      // the busy flag stays up until the chain's last pass
      // settles (or the chain reports failure).
      if (!followUpChainRef.current && !placeChainRef.current) {
        placeBusyRef.current = false;
      }
    },
  });
  const placeMutateRef = useRef(placeMutation.mutate);
  placeMutateRef.current = placeMutation.mutate;
  // The look action fires its recreation pass through
  // this forward handle (useLook, called far above this
  // hook): the pass lives here, the look settles its
  // landing.
  fireLookPassRef.current = (vars) => placeMutateRef.current(vars);

  // ---- The follow-up pass runner ----
  // Step two of the chain: carry the first pass's camera order
  // out, wait for the camera to actually be running (a new
  // stream, real frames — not just the order issued), then
  // re-run the SAME ask as a follow-up pass. The follow-up now
  // carries a real frame, so the agent looks and answers; its
  // result lands exactly like a normal placement reply — the
  // transcript entry settles with the answer, the narration
  // shows, and the voice slot speaks. If the camera never comes
  // up, the chain says so honestly — in the transcript and out
  // loud — instead of hanging on the setup step.
  const runCameraFollowUp = useCallback(
    async (args: {
      instruction: string;
      entryId?: number;
      order: string;
      wantSpeak: boolean;
      // Set when the pass that ordered the camera is a step of
      // a general chain: the follow-up completes that step, so
      // it carries the step's context and its landing moves
      // the chain on.
      chainStep?: {
        chainId: number;
        index: number;
        total: number;
        original: string;
        introOpened?: boolean;
      };
    }) => {
      const prevStream = streamRef.current;
      await applyCameraAction(args.order);
      const running = await waitForCameraRunning(prevStream, 10_000);
      if (!running) {
        followUpChainRef.current = false;
        placeBusyRef.current = false;
        const msg =
          "I tried to turn the camera on to take a look, but the camera isn't running — it may be blocked, unavailable, or was turned back off. Ask me again when the camera can run and I'll look right away.";
        setNarration(msg);
        // Inside a general chain, the failed look stops the
        // chain too: the entry settles with the steps that did
        // land plus this word, and the chain is over.
        const chain =
          args.chainStep &&
          placeChainRef.current?.id === args.chainStep.chainId
            ? placeChainRef.current
            : null;
        if (chain) endChain();
        if (args.entryId != null) {
          settleChatEntry(args.entryId, {
            status: "answered",
            label: "Agent",
            answer: chain ? [...chain.reports, msg].join("\n") : msg,
            error: undefined,
          });
        } else {
          setNotice({ kind: "err", text: msg });
        }
        if (args.wantSpeak && voiceOnRef.current) speakVoice(msg);
        return;
      }
      followUpChainRef.current = false;
      speakResultRef.current = args.wantSpeak;
      // A chain step's follow-up is still that step running:
      // re-arm its watchdog for the follow-up pass.
      if (args.chainStep) {
        const c = placeChainRef.current;
        if (c && c.id === args.chainStep.chainId) {
          armChainWatchdog(c, args.chainStep.index);
        }
      }
      placeMutateRef.current({
        instruction: args.instruction,
        ...(args.entryId != null ? { entryId: args.entryId } : {}),
        followUp: true,
        ...(args.chainStep ? { chainStep: args.chainStep } : {}),
      });
    },
    [applyCameraAction, waitForCameraRunning],
  );
  runFollowUpRef.current = (args) => {
    void runCameraFollowUp(args);
  };

  // The look action's foundation lives in useLook
  // (use-look.ts), called after useCamera far above this
  // hook; it fires its recreation pass through
  // fireLookPassRef, filled in beside the placement
  // mutation above.

  // ---- The general chain's step runner ----
  // Fires the chain's next step as its own placement pass: the
  // step's standalone instruction, the original request as
  // context, and the ask's speech choice re-armed so the step
  // reports out loud exactly like the first pass did. A short
  // beat between steps lets each step's report register — on
  // the stage, in the voice, in the working line — before the
  // next one starts moving.
  const runChainStep = useCallback(() => {
    const chain = placeChainRef.current;
    if (!chain) return;
    const stepText = chain.remaining.shift();
    if (stepText == null) return;
    const index = chain.total - chain.remaining.length;
    setChainProgress({ step: index, total: chain.total });
    window.setTimeout(() => {
      // The chain may have ended during the beat (a reset of
      // the ask, a failure elsewhere) — never fire into a
      // chain that is no longer this one.
      if (placeChainRef.current?.id !== chain.id) return;
      speakResultRef.current = chain.wantSpeak;
      armChainWatchdog(chain, index);
      placeMutateRef.current({
        instruction: stepText,
        ...(chain.entryId != null ? { entryId: chain.entryId } : {}),
        chainStep: {
          chainId: chain.id,
          index,
          total: chain.total,
          original: chain.original,
          introOpened: chain.introOpened === true,
        },
      });
    }, 700);
  }, []);
  runChainStepRef.current = runChainStep;

  // ---- Named-piece removal: "remove the laser" ----
  // A removal is a slot-editing job, so it rides the placeOverlay
  // action — the one path that receives the composite snapshot
  // (the piece visible in it), the current slot code, and the
  // build log, and can return edits that take the piece out. It
  // is NOT a question: it never lands in the read-only ask paths.
  // When the removal empties the canvas, that is an explicit
  // clear: the empty slots are saved to the agent's canvas memory
  // with the removal as the build-log entry, and the saved canvas
  // is re-read before confirming — the piece has to be gone from
  // memory too, not just off the screen, or it would come back
  // the next time the app opens.
  const removeMutation = useMutation({
    mutationFn: async (vars: { instruction: string }) => {
      // Removals work feed-less too: the piece lives in the slots,
      // not the room, so with the camera off the pass runs on the
      // slot code and the build log alone.
      const base64 =
        sourceRef.current === "none" ? null : await captureComposite();
      if (sourceRef.current !== "none" && !base64) {
        throw new Error("Couldn't capture a frame from the feed.");
      }
      placeChatRef.current = false;
      const libraryResult = takeLibraryResult?.() ?? null;
      const sentSlots = mapSlotsPayload();
      sentSlotsRef.current = sentSlots;
      const data = await withAskTimeout(
        api.placeOverlay({
          ...(base64
            ? { imageBase64: base64, mimeType: "image/jpeg" }
            : { mimeType: "image/jpeg" }),
          tracks: buildTracksPayload(),
          targeting: buildTargetingPayload(),
          trackingOn: trackingOnRef.current,
          activeTracker: activeTrackerRef.current,
          terminalOpen: terminalOpenRef.current,
          annotations: mapDrawingsPayload(),
          slots: sentSlots,
          memory: buildMemoryPayload(),
          history: conversationHistory(),
          cameraState: buildCameraState(),
          stage: buildStagePayload(),
          focusTrackId: zoomIdRef.current ?? selectedIdRef.current ?? null,
          bodyParts: buildBodyPayload(),
          facing:
            sourceRef.current === "camera" ? facingRef.current : undefined,
          ...(libraryResult ? { libraryResult } : {}),
          instruction: vars.instruction.slice(0, 1000),
        }),
      );
      const prevSlots = slotsRef.current;
      const appliedRemove = applySlotEdits(prevSlots, data.slots);
      const nextSlots = appliedRemove.slots;
      const sentRemove = sentSlotsRef.current;
      sentSlotsRef.current = null;
      const removeNotes = slotLandingNotes(
        data.slotNotes,
        appliedRemove.notes,
        !!sentRemove && !sameSlots(sentRemove, prevSlots),
      );
      const emptied =
        !nextSlots.html &&
        !nextSlots.css &&
        !nextSlots.js &&
        (!!prevSlots.html || !!prevSlots.css || !!prevSlots.js);
      let confirmed: boolean | null = null;
      let savedCreations: CanvasCreation[] | null = null;
      if (emptied) {
        explicitEmptySaveRef.current = true;
        await api.saveCanvasMemory({
          slots: nextSlots,
          summary: withSlotNotes(data.narration, removeNotes),
        });
        const reread = await api.getCanvasMemory({});
        const saved = reread.slots;
        confirmed = !!saved && !saved.html && !saved.css && !saved.js;
        savedCreations = reread.creations;
      }
      return { data, nextSlots, emptied, confirmed, savedCreations, removeNotes };
    },
    onSuccess: (res) => {
      drawFailRef.current = 0;
      lastLiveOkRef.current = Date.now();
      setNarration(res.data.narration);
      // A removal pass shares the placement response: keep the
      // tracking gate and the targeting config in step with
      // whatever it returned.
      applyTrackingOrder(res.data.tracking);
      applyTrackerOrder(res.data.tracker);
      applyTargeting(res.data.targeting);
      const marksChanged =
        JSON.stringify(res.data.annotations) !==
        JSON.stringify(drawingsRef.current);
      setDrawings(res.data.annotations);
      if (res.emptied) {
        // The empty canvas is already saved (and re-read) inside
        // the mutation; pointing lastPersistedRef at it keeps the
        // debounced persist effect from saving a second time.
        lastPersistedRef.current = res.nextSlots;
        explicitEmptySaveRef.current = false;
        setSlots(res.nextSlots);
        if (res.savedCreations) setCreations(res.savedCreations);
        setNotice(
          res.confirmed
            ? {
                kind: "ok",
                text: `${res.data.narration} The canvas is empty now, and the empty canvas is what's saved — it won't come back.`,
              }
            : {
                kind: "err",
                text: `${res.data.narration} It's off the screen, but the saved copy didn't clear — say “clear overlay” to wipe it for good.`,
              },
        );
      } else {
        const prevSlots = slotsRef.current;
        setSlots(res.nextSlots);
        if (
          marksChanged ||
          res.nextSlots.html !== prevSlots.html ||
          res.nextSlots.css !== prevSlots.css ||
          res.nextSlots.js !== prevSlots.js ||
          res.removeNotes.length > 0
        ) {
          persistSlots(
            res.nextSlots,
            withSlotNotes(res.data.narration, res.removeNotes),
          );
        }
        if (res.removeNotes.length > 0) {
          setNotice({
            kind: "err",
            text: `Slot edits: ${res.removeNotes.join(" ")}`,
          });
        } else {
          setNotice({ kind: "ok", text: res.data.narration });
        }
      }
      if (speakResultRef.current) {
        speakResultRef.current = false;
        if (res.data.voice) speakVoice(res.data.voice);
      }
      if (res.data.camera !== "none") {
        void applyCameraAction(res.data.camera);
      }
    },
    onError: (e) => {
      speakResultRef.current = false;
      setNotice({
        kind: "err",
        text:
          e instanceof Error
            ? e.message
            : "Couldn't take that off the screen.",
      });
    },
    onSettled: () => {
      placeBusyRef.current = false;
    },
  });
  const removeMutateRef = useRef(removeMutation.mutate);
  removeMutateRef.current = removeMutation.mutate;

  // Media analysis bridge for slot scripts: the Media library
  // app's script grabs stills from the file the user opened and
  // sends them through here to the analyzeMedia action — slot
  // scripts have no other way to reach the server. Defined
  // here (where `api` is the actions client, not the slot
  // api) and handed into the slot api object in App().
  const analyzeMediaForSlot = useCallback(
    (payload: MediaAnalysisPayload) => api.analyzeMedia(payload),
    [],
  );
  // The tracks bridge for slot scripts: `label` normalized to
  // null (the pass payload omits it when the detector doesn't
  // know the thing), so scripts can rely on the key always
  // being present. Stable identity — it rides in every tab's
  // runner-effect deps, and a fresh closure per render would
  // re-run every open tab's script.
  const buildTracksForSlot = useCallback(
    () =>
      buildTracksPayload().map((t) => ({ ...t, label: t.label ?? null })),
    [buildTracksPayload],
  );

  // ---- The fast lane: a simple message, a simple answer ----
  // A simple conversational message (see isSimpleChatMessage)
  // rides the quickReply action instead of the placement pass:
  // one inference call, and the answer arrives IN PERSON — the
  // pass returns the same intro a show response opens with,
  // and the avatar performs it as the reply lands (the code
  // below hands it to the exact machinery a placement intro
  // uses), saying the intro line, the short form of the
  // answer, while the full answer text settles into the
  // transcript. That performance is the WHOLE response: no
  // chain, no second inquiry, no closing, no canvas work —
  // nothing is held for the intro to reveal, so when it ends
  // the avatar simply steps aside and the exchange is done.
  // (It used to land as audio alone — bubble plus voice, the
  // avatar never moving — which the user called a regression
  // next to the show responses; the intro is the fix, and a
  // plain "how fast can you respond" still feels instant next
  // to a build's full chain.)
  const quickMutation = useMutation({
    mutationFn: async (vars: {
      question: string;
      entryId: number;
      history: { question: string; answer: string }[];
    }) =>
      withAskTimeout(
        api.quickReply({ message: vars.question, history: vars.history }),
      ),
    onSuccess: (data, vars) => {
      // A held intro reveal from an earlier reply lands before
      // this reply is processed — held work always precedes
      // newer work (the same rule the placement landing runs).
      flushHeldReveal();
      setNarration(data.answer);
      settleChatEntry(vars.entryId, {
        status: "answered",
        label: "Agent",
        answer: data.answer,
        error: undefined,
      });
      // The intro performs as the reply lands — the same call
      // the placement landing makes for its intro. Nothing is
      // held underneath it: no held reveal is armed, so the
      // performance's end (a tap away, the plan's final state)
      // just clears the show — no job pass runs, no closing
      // follows.
      setAvatarShow({
        spec: data.intro.avatar,
        line: data.intro.line,
        intro: true,
        mode: data.intro.mode,
      });
      if (speakResultRef.current) {
        speakResultRef.current = false;
        // The avatar is the speaker: the line it performs is
        // what gets said aloud, exactly as on a placement
        // intro pass. The full answer text is in the
        // transcript, settled above.
        speakVoice(data.intro.line);
      }
    },
    onError: (e, vars) => {
      speakResultRef.current = false;
      const message =
        e instanceof Error ? e.message : "Something went wrong. Try again.";
      setAskError(message);
      settleChatEntry(vars.entryId, { status: "failed", error: message });
    },
    onSettled: () => {
      askBusyRef.current = false;
    },
  });
  const quickMutateRef = useRef(quickMutation.mutate);
  quickMutateRef.current = quickMutation.mutate;

  const askQuick = (q: string, viaVoice: boolean) => {
    if (askBusyRef.current || placeBusyRef.current) {
      // Same no-silent-drop rule as every other ask path.
      chatBusyRef.current = true;
      setNotice({
        kind: "err",
        text: "Still working on the last one — give it a moment, then send that again.",
      });
      return;
    }
    askBusyRef.current = true;
    speakResultRef.current = viaVoice || voiceOnRef.current;
    const history = conversationHistory();
    const entryId = pushChatEntry(q, "Chat", { kind: "quick" });
    quickMutateRef.current({ question: q, entryId, history });
  };

  /** Ask the agent to put something on the screen, in its words. */
  const placeOverlay = useCallback(
    (instruction: string, viaVoice: boolean) => {
      if (placeBusyRef.current || askBusyRef.current) {
        // Never drop the message silently: say so, and flag it so
        // the chat form keeps the typed text for a resend.
        chatBusyRef.current = true;
        setNotice({
          kind: "err",
          text: "Still working on the last one — give it a moment, then send that again.",
        });
        return;
      }
      // Placing turns the Live AI loop on if needed, so later
      // passes keep the piece managed, then fires the call.
      if (!liveMode) setLive(true);
      placeBusyRef.current = true;
      speakResultRef.current = viaVoice || voiceOnRef.current;
      // With no feed, a chat message IS the conversation: it lands
      // in the transcript like an ask, so the reply has a home on
      // screen and the exchange joins the session's conversation
      // memory — follow-ups keep working with the camera off.
      const entryId =
        sourceRef.current === "none"
          ? pushChatEntry(instruction, "Chat", { kind: "agent" })
          : undefined;
      placeMutateRef.current({
        instruction,
        ...(entryId != null ? { entryId } : {}),
        ...(isDetailedQuestion(instruction) ? { detailHint: true } : {}),
      });
      setNotice({
        kind: "ok",
        text:
          sourceRef.current === "none"
            ? "On it…"
            : "Putting that on the screen…",
      });
    },
    [liveMode, setLive],
  );

  /** "Remove the laser": a named-piece removal. Rides the same
   *  slot-editing action as a placement (see removeMutation).
   *  Shares the
   *  placement busy flag: a removal and a placement never run
   *  over each other, and a refused send keeps its text. */
  const removeOverlayPiece = useCallback(
    (instruction: string, viaVoice: boolean) => {
      if (placeBusyRef.current || askBusyRef.current) {
        chatBusyRef.current = true;
        setNotice({
          kind: "err",
          text: "Still working on the last one — give it a moment, then send that again.",
        });
        return;
      }
      if (!liveMode) setLive(true);
      placeBusyRef.current = true;
      speakResultRef.current = viaVoice || voiceOnRef.current;
      removeMutateRef.current({ instruction });
      setNotice({ kind: "ok", text: "Taking that off the screen…" });
    },
    [liveMode, setLive],
  );

  /** Does this command name something that lives on the canvas?
   *  The vocabulary is every content word in the agent's build
   *  log and in the current slot code — "laser", "ufo", "robot",
   *  "timer" — so a removal phrased anywhere in the sentence
   *  ("can you take the laser off?", "that UFO has to go") still
   *  counts as talking about a canvas piece. Common English and
   *  code tokens are stopworded out so ordinary questions don't
   *  trip it. */
  const canvasPieceNamed = useCallback((t: string): boolean => {
    const stop = new Set([
      "the", "and", "for", "with", "from", "that", "this", "what",
      "when", "then", "than", "into", "over", "your", "you", "can",
      "off", "out", "all", "any", "are", "was", "has", "had", "not",
      "but", "one", "two", "get", "got", "put", "now", "see", "way",
      "div", "span", "class", "style", "root", "function", "return",
      "const", "let", "var", "new", "document", "window", "api",
      "every", "after", "http", "https", "www", "com", "html",
      "body", "head", "px", "em", "rem", "rgb", "rgba", "solid",
      "block", "flex", "none", "auto", "bold", "text", "center",
      "left", "right", "width", "height", "color", "background",
      "border", "radius", "padding", "margin", "font", "size",
      "line", "position", "absolute", "relative", "display",
      "content", "screen", "thing", "stuff", "little", "please",
    ]);
    const vocab = new Set<string>();
    const addWords = (s: string) => {
      for (const w of s.toLowerCase().split(/[^a-z0-9]+/)) {
        if (w.length >= 3 && !stop.has(w)) vocab.add(w);
      }
    };
    for (const c of creationsRef.current) addWords(c.summary);
    addWords(slotsRef.current.html);
    addWords(slotsRef.current.css);
    addWords(slotsRef.current.js);
    if (vocab.size === 0) return false;
    return t
      .split(/[^a-z0-9]+/)
      .some((w) => w.length >= 3 && vocab.has(w));
  }, []);

  return {
    offer,
    offerRef,
    setOffer,
    declinedOffersRef,
    offerKey,
    avatarShow,
    setAvatarShow,
    closingShow,
    setClosingShow,
    flushHeldReveal,
    chainProgress,
    setChainProgress,
    placeChatRef,
    captureFrame,
    buildTracksPayload,
    buildTargetingPayload,
    buildCameraState,
    buildBodyPayload,
    applyLivePassResult,
    analyzeMutateRef,
    drawMutation,
    requestDraw,
    placeMutation,
    placeMutateRef,
    removeMutation,
    analyzeMediaForSlot,
    buildTracksForSlot,
    quickMutation,
    quickMutateRef,
    askQuick,
    placeOverlay,
    removeOverlayPiece,
    canvasPieceNamed,
  };
}
