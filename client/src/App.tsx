// Interface Robot — the App component and everything it wires
// together. What used to be this file's top section (everything
// before App(), ~5,700 lines) now lives in domain modules beside
// this file, moved verbatim in the 2026-12-14 split — same
// playbook as the server actions.ts split:
//   app-shared.tsx      shared types/helpers (slots, avatar spec,
//                       balance matchers, clamp, particleRand)
//   tab-chains.ts       open-window tabs + autonomous tab chains
//   dock.ts             orb dock + library, slot edits, OV CSS
//   voice-input.ts      Web Speech API types/detection
//   settings.ts         on-device settings, section shapes
//   wallpaper.tsx       intro + blank-canvas wallpapers
//   avatar-face.tsx     avatar/intro-bot faces by mood
//   avatar.tsx          hover field, AvatarFigure, state machine,
//                       drag/tap-burst hooks, cone rings
//   intro.tsx           boot-up intro (RobotIntro, sfx)
//   placed-avatar.tsx   avatars placed on the canvas as pieces
//   intro-idle.tsx      the perch robot (IntroIdleBot)
//   avatar-takeover.tsx AvatarTakeover + introBotHTML
//   tab-overlay.tsx     one open tab's mounted overlay
//   menu-rows.tsx       menu sheet row pieces
// App() itself was not refactored in that pass.
import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toCanvas as domToCanvas } from "html-to-image";
import {
  api,
  type ApiResponse,
} from "./api";
import { RobotMap } from "./robotmap";
import {
  CONTROL_REGISTRY,
  type ControlDef,
  MENU_TABS,
  type MenuTabId,
} from "./registry";
import {
  LIBRARY_APPS,
  type LibraryAction,
} from "./library";
import {
  primeVoice,
  setVoiceFailureListener,
  speakVoice,
  stopVoice,
  subscribeVoiceEnded,
} from "./voice";
import {
  type Box,
  DEFAULT_DETECT,
  detectBoxes,
  MAX_TRACKS,
  mergeDetections,
  type Track,
  Tracker,
} from "./tracker";
import {
  type DetectedObject,
  ObjectDetectorEngine,
} from "./objectdetect";
import {
  localReactionLine,
  type NoticedThing,
  NoticeWatcher,
} from "./notice";
import {
  type BodyParts,
  BodyTracker,
  type BodyTrackStatus,
  HAND_LINKS,
  LandmarkTracker,
  type Pt,
} from "./pose";
import {
  type BodyPose,
  type BodyPoseStatus,
  POSE_LINKS,
  PoseEngine,
  PoseSmoother,
} from "./bodypose";
import {
  AnswerSources,
  type AskSource,
  type AvatarSpec,
  clamp,
  type Crop,
  DRAW_COLORS,
  type DrawAnnotation,
  EMPTY_SLOTS,
  type Facing,
  FIELDS,
  isDetailedQuestion,
  isSimpleChatMessage,
  type LiveLabel,
  type LookReason,
  type LookRequest,
  type MediaAnalysisPayload,
  type Notice,
  type OverlaySlots,
  type Pin,
  PROC_WIDTH,
  QUICK_QUESTIONS,
  type SourceKind,
  stampLookPhoto,
  TRACKER_CYCLE,
  TRACKER_INFO,
  type TrackerId,
  withAskTimeout,
} from "./app-shared";
import {
  type CanvasTab,
  type ChainProofPhoto,
  defaultChainScript,
  normalizeChainScript,
  type ProofNotice,
  scriptProofCamera,
  type TabChain,
  type TaskDoneReport,
} from "./tab-chains";
import {
  applySlotEdits,
  cleanWindowName,
  deriveDockThumb,
  DOCK_ANIMS,
  type DockAnim,
  type DockThumb,
  isDockStatusSummary,
  type LibraryApp,
} from "./dock";
import {
  getSRCtor,
  type SpeechRecognitionLike,
} from "./voice-input";
import {
  type AnalysisMode,
  type ChipSpots,
  clampSectionSecs,
  displayNumber,
  loadChipSpots,
  loadDockMode,
  loadReactSetting,
  loadSectionSettings,
  lockOnTitle,
  saveChipSpots,
  saveDockMode,
  saveReactSetting,
  saveSectionSettings,
  SECTION_DEFAULT_SECS,
  SECTION_MAX_SECS,
  SECTION_MIN_SECS,
  type SectionAudioMeter,
  type SectionAudioSummary,
  type SectionPayload,
  spokenTrackNumber,
} from "./settings";
import {
  DEFAULT_CANVAS_WALLPAPER,
  DEFAULT_INTRO_WALLPAPER,
  WallpaperLayer,
  type WallpaperOrder,
  type WallpaperSpec,
} from "./wallpaper";
import { RobotIntro } from "./intro";
import {
  type AvatarReaction,
  IntroIdleBot,
  lookHostSpec,
} from "./intro-idle";
import { AvatarTakeover } from "./avatar-takeover";
import { TabOverlay } from "./tab-overlay";
import {
  MenuActionRow,
  MenuNavRow,
  MenuRowShell,
  MenuSegmentedRow,
  MenuSwitch,
} from "./menu-rows";

export function App() {
  const queryClient = useQueryClient();

  // ---- stage / source elements ----
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const occCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const occMaskRef = useRef<HTMLCanvasElement | null>(null);
  const procCanvasRef = useRef<HTMLCanvasElement | null>(null);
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
  const trackerRef = useRef<Tracker>(new Tracker());

  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const stageSizeRef = useRef(stageSize);
  stageSizeRef.current = stageSize;

  // ---- canvas pinch zoom & pan (the OVERLAY only) ----
  // Two touchscreen fingers zoom and pan the agent's HTML
  // overlay — the games, cards, and tools it built — and
  // NOTHING else: the zoom is DECOUPLED from the camera feed.
  // The feed stays put at full size, and the tracked rectangles
  // stay with the feed (they mark things in the camera view);
  // only the overlay pieces move and resize, sliding over the
  // steady picture underneath — so a game the agent built too
  // big can be shrunk to fit, or a piece dragged off the edge
  // can be panned back into reach, without the world moving.
  // The overlay root lives inside a wrapper div that carries
  // this transform; the feed layers (video, tracking canvas,
  // label/pin cards, hand-occlusion layer) live in their own
  // untransformed wrapper. Nothing outside the stage ever
  // scales or moves either: the menu sheet, the panels, the
  // transcript, and the chat bar are separate layout, and a
  // page-level guard (below) stops the browser's own pinch
  // zoom from scaling them. The stage's own UI (narration
  // strip, camera chip, Thinking chip) sits outside
  // both wrappers, unscaled, so the controls stay put and stay
  // tappable. This is a touchscreen gesture on the glass —
  // separate from the hand tracker's camera pinch, which is
  // untouched. The transform lives in a ref and is written
  // straight to the overlay wrapper's style during a gesture
  // (no re-render per move); `viewZoomed` only mirrors whether
  // a Reset canvas chip should show.
  const feedWrapRef = useRef<HTMLDivElement | null>(null);
  const ovViewRef = useRef<HTMLDivElement | null>(null);
  // The pinch goes BOTH ways: in to 4x, and out to 0.25x so a
  // piece the agent built too big or off the edge of the stage
  // can be pulled back into reach. Exactly 1 is home.
  const MIN_VIEW_SCALE = 0.25;
  const MAX_VIEW_SCALE = 4;
  const viewRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const [viewZoomed, setViewZoomed] = useState(false);
  const [viewScalePct, setViewScalePct] = useState(100);
  const stagePointersRef = useRef(
    new Map<number, { x: number; y: number }>(),
  );
  // Pointers that landed on something that owns its own touch
  // — an overlay control (a game's tap surface, a button, a
  // text field) or stage UI outside the feed/overlay wrappers.
  // Such a pointer never resolves as a tap-to-select and never
  // pans on its own (the control keeps its drag), but it still
  // counts toward a pinch: a second finger landing anywhere
  // turns the pair into a canvas pinch, even over a game.
  const controlPointersRef = useRef(new Set<number>());
  const pinchRef = useRef<{
    startDist: number;
    startScale: number;
    anchorX: number;
    anchorY: number;
  } | null>(null);
  const tapRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    moved: boolean;
  } | null>(null);
  const panRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
  } | null>(null);

  const applyView = useCallback(() => {
    const v = viewRef.current;
    const el = ovViewRef.current;
    if (el) {
      el.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale})`;
    }
    const zoomed = v.scale !== 1 || v.tx !== 0 || v.ty !== 0;
    setViewZoomed((prev) => (prev === zoomed ? prev : zoomed));
    const pct = Math.round(v.scale * 100);
    setViewScalePct((prev) => (prev === pct ? prev : pct));
  }, []);

  // Keep the overlay from being dragged off into the void. At
  // exactly scale 1 it snaps home. Zoomed IN, the translation
  // stays within the scaled content plus a small margin, so
  // the overlay always covers the stage. Zoomed OUT the
  // overlay is smaller than the stage: it may slide anywhere
  // as long as a margin of it stays inside the stage bounds,
  // so an oversized or off-screen piece can always be reached
  // but the overlay can never be lost off an edge.
  const clampView = useCallback(() => {
    const v = viewRef.current;
    if (v.scale === 1) {
      v.tx = 0;
      v.ty = 0;
      return;
    }
    const { w, h } = stageSizeRef.current;
    if (w > 0 && h > 0) {
      const margin = 72;
      if (v.scale > 1) {
        v.tx = clamp(v.tx, w - w * v.scale - margin, margin);
        v.ty = clamp(v.ty, h - h * v.scale - margin, margin);
      } else {
        v.tx = clamp(v.tx, margin - w * v.scale, w - margin);
        v.ty = clamp(v.ty, margin - h * v.scale, h - margin);
      }
    }
  }, []);

  const resetView = useCallback(() => {
    viewRef.current = { scale: 1, tx: 0, ty: 0 };
    applyView();
  }, [applyView]);
  const [srcSize, setSrcSize] = useState({ w: 0, h: 0 });
  const srcSizeRef = useRef(srcSize);
  srcSizeRef.current = srcSize;
  const [procSize, setProcSize] = useState({ w: PROC_WIDTH, h: 240 });
  const procSizeRef = useRef(procSize);
  procSizeRef.current = procSize;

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
  const [threshold, setThreshold] = useState(DEFAULT_DETECT.threshold);
  const thresholdRef = useRef(threshold);
  thresholdRef.current = threshold;

  const [tracks, setTracks] = useState<Track[]>([]);
  const tracksRef = useRef<Track[]>([]);
  tracksRef.current = tracks;

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selectedIdRef = useRef<number | null>(null);
  selectedIdRef.current = selectedId;

  const [cropUrl, setCropUrl] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{
    label: string;
    answer: string;
    sources: AskSource[];
  } | null>(null);
  // Whole-scene answers ("what is that?" with no rectangle picked):
  // same interaction as the pinned region answers, but about the
  // whole frame, so the two modes share one way of asking.
  const [sceneAnswer, setSceneAnswer] = useState<{
    label: string;
    answer: string;
    sources: AskSource[];
  } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  // ---- Chat transcript ----
  // The conversation itself, rendered right above the chat bar:
  // every question the user asks about the feed (a rectangle or the
  // whole scene) lands here the moment it is sent, and its answer
  // lands under it — so a sent question can never just vanish, and
  // an answer never hides in a deck panel or a card riding a
  // rectangle the user isn't looking at. A failed or timed-out ask
  // stays here too, with a Retry that re-runs it. Session-only;
  // the durable record is still History.
  type ChatRetry =
    | { kind: "region"; trackId: number }
    | { kind: "scene" }
    // A feed-less chat exchange: the reply came from the agent
    // pass (placeOverlay), and a retry re-runs that pass.
    | { kind: "agent" }
    // A simple conversational exchange: the reply came from
    // the quickReply fast lane, and a retry re-runs that lane.
    | { kind: "quick" };
  type ChatEntry = {
    id: number;
    question: string;
    scope: string;
    status: "pending" | "answered" | "failed";
    label?: string;
    answer?: string;
    // Web sources when the agent looked the answer up instead of
    // (or as well as) reading it off the frame.
    sources?: AskSource[];
    error?: string;
    retry: ChatRetry;
  };
  const [chatLog, setChatLog] = useState<ChatEntry[]>([]);
  // The transcript can be minimized so the answers stop eating
  // the screen and the feed goes full height — same idea as the
  // collapsible panel deck, but for the chat itself. It starts
  // hidden (the clean layout: canvas + chat bar only) and once
  // hidden it STAYS hidden: questions and answers land in it
  // (and answers are spoken) without popping it back open — the
  // user brings it back from the menu button by the chat box,
  // its slim bar, or by saying "show transcript".
  const [transcriptHidden, setTranscriptHidden] = useState(true);
  const chatSeqRef = useRef(0);
  const chatLogRef = useRef<HTMLDivElement | null>(null);
  // One ask in flight at a time: a second ask while one is working
  // is refused with a notice (and the chat form keeps the typed
  // text), never silently dropped and never queued behind a
  // possibly-stuck call.
  const askBusyRef = useRef(false);
  const pushChatEntry = (
    question: string,
    scope: string,
    retry: ChatRetry,
  ): number => {
    chatSeqRef.current += 1;
    const id = chatSeqRef.current;
    // No setTranscriptHidden(false) here on purpose: a hidden
    // transcript stays hidden when a question is sent and when
    // its answer lands. The exchange is recorded either way.
    setChatLog((log) => [
      ...log.slice(-11),
      { id, question, scope, status: "pending" as const, retry },
    ]);
    return id;
  };
  const settleChatEntry = (id: number, patch: Partial<ChatEntry>) => {
    setChatLog((log) =>
      log.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    );
  };
  // The agent's conversation memory: this session's answered
  // exchanges, oldest first, sent along with each new ask so
  // follow-ups resolve against what was already said. It lives
  // only in this session's transcript state — nothing is stored
  // server-side, so the memory clears when the session ends.
  // (excludeId drops the entry being retried, whose earlier
  // answer — if any — is being replaced.)
  const conversationHistory = (excludeId?: number) =>
    chatLog
      .filter(
        (e) => e.status === "answered" && !!e.answer && e.id !== excludeId,
      )
      .slice(-8)
      .map((e) => ({ question: e.question, answer: e.answer ?? "" }));
  // Keep the newest exchange in view as entries land — and when
  // the transcript is brought back from minimized.
  useEffect(() => {
    const el = chatLogRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatLog, transcriptHidden]);
  const [pins, setPins] = useState<Pin[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showCaptures, setShowCaptures] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  // ---- Collapsible control deck ----
  // The panels under the stage (AI drawings, controls, threshold,
  // hints, selection/zoom sheets) live behind the menu button by
  // the chat box: closed, they render nothing at all and the
  // screen is just the canvas and the chat bar. Open them from
  // the menu (or by saying "show panels"); closing them — from
  // the menu or by voice — returns the screen to the button.
  // Notices and live-loop errors still surface on their own even
  // while the deck is closed, so a failure is never silent.
  const [deckOpen, setDeckOpen] = useState(false);

  // ---- App menu ----
  // The one menu button beside the chat box opens the sheet:
  // status line on top, then the four tabs (Controls / Camera /
  // Windows / Settings) rendered from the control registry
  // (registry.ts) — one home per control, unavailable controls
  // greyed with their reason instead of hidden. The stage chips
  // and the camera dropdown are shortcuts onto the same
  // controls. Closed, the sheet is gone and the screen is clean
  // again — canvas + chat bar only. The open tab is remembered
  // for the session, so the sheet reopens where it was left.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<MenuTabId>("controls");
  // The Windows tab's Advanced collapsible (code slots, canvas
  // memory, targeting JSON) and the Settings reset's two-tap
  // confirm arm.
  const [menuAdvancedOpen, setMenuAdvancedOpen] = useState(false);
  const [resetArmed, setResetArmed] = useState(false);

  // ---- Canvas clipboard (native long-press menu) ----
  // Off by default on the canvas: holding a key or button on a
  // game must just hold the key, not pop the phone's native
  // selection / clipboard menu (select, copy, paste…). The
  // stage carries .canvas-no-clipboard + a contextmenu guard
  // while this is off. The menu sheet has a toggle for it so
  // the user can turn the canvas clipboard back on when they
  // actually want it. The chat bar / search input is outside
  // the stage and always keeps its clipboard menu, whatever
  // this is set to. Session-only UI state, like the menu.
  const [canvasClipboardOn, setCanvasClipboardOn] = useState(false);

  // ---- Auto label (targeting lock-on titles) ----
  // On by default: a targeting lock-on's plate wears the target's
  // title plus the detector's own label for the thing it is bound
  // to ("TARGET 1 · CAR"), read live off the bound track — the
  // detector names what it knows, edge-only tracks carry no label
  // and their plates keep the plain title. The hamburger menu has
  // the toggle: off, every plate (and the Targeting panel's list)
  // shows the generic title alone, no detector labels anywhere.
  // Session-only UI state, like the clipboard toggle above.
  const [autoLabelOn, setAutoLabelOn] = useState(true);

  // ---- React to the camera (the reaction foundation) ----
  // On by default, persisted on the device (see
  // loadReactSetting): while the camera (or a picked video,
  // the simulated feed) runs, the NoticeWatcher reads the
  // merged detections and anything genuinely new — entering,
  // or held up close — prompts the avatar to react: turn
  // toward it, bubble line, name it. The reaction the perch
  // robot is currently wearing lives here; the watcher and
  // the busy/pending bookkeeping ride refs because the
  // processing loop and the naming pass reach them from
  // callbacks. Noticing draws no rectangles and starts no
  // Live AI — the tracking gate is untouched either way.
  const [reactOn, setReactOnState] = useState<boolean>(loadReactSetting);
  const reactOnRef = useRef(reactOn);
  reactOnRef.current = reactOn;
  const [reaction, setReaction] = useState<AvatarReaction | null>(null);
  const reactionRef = useRef<AvatarReaction | null>(null);
  reactionRef.current = reaction;
  const noticeWatcherRef = useRef<NoticeWatcher>(new NoticeWatcher());
  // True while the avatar is otherwise occupied (intro still
  // booting, a takeover or in-place performance up, an ask in
  // flight): a noticed thing waits as pending instead of
  // barging in, and drops if the moment passes. Updated each
  // render beside thinkingLabel, where all its inputs live.
  const reactionBusyRef = useRef(true);
  const pendingNoticeRef = useRef<{
    thing: NoticedThing;
    at: number;
  } | null>(null);
  // The processing loop's door into the reaction engine,
  // assigned beside the naming pass below (it needs the crop
  // helper, which lives further down) — the same forward-ref
  // pattern as applyTrackingOrder.
  const noticedHandlerRef = useRef<(thing: NoticedThing) => void>(() => {});
  const flushPendingNoticeRef = useRef<() => void>(() => {});

  // ---- The look action (see LookRequest above) ----
  // True from the moment a look starts (feed hiding, camera
  // waking) until its reaction lands: the stage wears the scan
  // sweep and the working line reads "Looking…" while it is up.
  const [looking, setLooking] = useState(false);
  // performLook's forward handle: the camera-order executor and
  // the reaction engine reach it before its definition (it
  // needs the placement mutation, far below) — the same
  // forward-ref pattern as startCameraRef.
  const performLookRef = useRef<((req: LookRequest) => void) | null>(null);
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
  const setReactOn = useCallback((on: boolean) => {
    reactOnRef.current = on;
    setReactOnState(on);
    saveReactSetting(on);
    if (!on) {
      // Off means off now: no reaction up, nothing pending,
      // and the scene forgotten — turning it back on starts
      // from a fresh baseline, not a backlog.
      setReaction(null);
      pendingNoticeRef.current = null;
      noticeWatcherRef.current.reset();
    }
  }, []);

  // ---- Collapsed start controls ----
  // Once the agent has anything on the stage, the full-size start
  // buttons (Start camera / Selfie camera / Media) tuck away
  // into one small camera chip in the stage corner so nothing
  // overlaps what the agent built; tapping the chip expands them
  // back, and starting a feed (or clearing the stage) collapses
  // them again.
  const [startMenuOpen, setStartMenuOpen] = useState(false);

  // ---- Two pages: canvas and chat ----
  // The app is two separate pages and a chip switches between
  // them. The canvas page is the original app, exactly as it
  // was — stage, deck, chat bar, nothing changed to make room
  // for the chat page. The chat page is a whole new page that
  // renders over it (the canvas page stays mounted underneath,
  // camera and all, so switching back lands exactly where the
  // user left it): a plain, scrollable chat with its own
  // instruction set (the chatReply action), read-only toward
  // the canvas — it answers questions about the app and the
  // platform and has no connection to the canvas side yet.
  // What it holds is the robot's wiring map (robotmap.tsx),
  // built into chat 2026-12-12 after first shipping as its own
  // Space: ask how the robot works and the reply opens the
  // diagram docked over the conversation, lighting the pieces
  // the answer is about. Its history is
  // session-only state below: never persisted, so every
  // session starts fresh and nothing builds up. Plain
  // component state; switching pages touches nothing else.
  const [page, setPage] = useState<"canvas" | "chat">("canvas");
  // The chat page's root element — the bounds the chat chip
  // drags within while the chat page is up (on the canvas page
  // the chip drags within the stage, like the other chips).
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  // ---- Movable chips: drag the dock / camera / chat chips anywhere ----
  // All three stage chips (the dock chip on the left, the camera
  // chip on the right, the chat chip mirroring the dock on the
  // right edge) can be dragged to wherever the user wants them
  // on the stage; the landing spot is saved (see loadChipSpots)
  // and restored on the next open. A plain tap still does what
  // it always did — the drag only takes over once the finger has
  // actually moved, and the click a drag ends with is swallowed
  // so dropping a chip never also opens what it sits on. The
  // stage's own gesture bookkeeping already treats chip fingers
  // as control pointers, so a chip drag never pans, zooms, or
  // selects a rectangle underneath. The chat chip also rides
  // the chat page (it is the way back), dragging within that
  // page's bounds there; the spot it saves is the same spot.
  const [chipSpots, setChipSpots] = useState<ChipSpots>(loadChipSpots);
  const chipSpotsRef = useRef(chipSpots);
  chipSpotsRef.current = chipSpots;
  // Which chip is mid-drag right now (its ring lights up).
  const [chipDragging, setChipDragging] = useState<
    "dock" | "camera" | "chat" | null
  >(null);
  const chipDragRef = useRef<{
    which: "dock" | "camera" | "chat";
    pointerId: number;
    // Pointer position minus the chip's center, in stage px —
    // the grab offset, so the chip doesn't jump to the finger.
    offX: number;
    offY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  // Set when a drag ends: the click the browser fires right
  // after pointerup belongs to the drag, not to a tap.
  const chipClickGuardRef = useRef<"dock" | "camera" | "chat" | null>(
    null,
  );

  // The element a chip drag is measured against: the chat chip
  // on the chat page drags within that page; everything else
  // drags within the stage.
  const chipBoundsEl = (which: "dock" | "camera" | "chat") =>
    which === "chat" && page === "chat"
      ? pageRootRef.current
      : stageRef.current;

  const chipPointerDown =
    (which: "dock" | "camera" | "chat") =>
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      // A fresh press makes any leftover drag-click guard moot.
      if (chipClickGuardRef.current === which) {
        chipClickGuardRef.current = null;
      }
      const stage = chipBoundsEl(which)?.getBoundingClientRect();
      const chip = e.currentTarget.getBoundingClientRect();
      if (!stage || stage.width === 0 || stage.height === 0) return;
      chipDragRef.current = {
        which,
        pointerId: e.pointerId,
        offX: e.clientX - (chip.left + chip.width / 2),
        offY: e.clientY - (chip.top + chip.height / 2),
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    };

  const chipPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = chipDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const stage = chipBoundsEl(drag.which)?.getBoundingClientRect();
    if (!stage || stage.width === 0 || stage.height === 0) return;
    if (
      !drag.moved &&
      Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 6
    ) {
      drag.moved = true;
      setChipDragging(drag.which);
    }
    if (!drag.moved) return;
    // Keep the whole chip on the stage: its center stays at
    // least a chip-half (plus a small margin) from every edge.
    const half = 24;
    const cx = clamp(
      e.clientX - stage.left - drag.offX,
      half,
      stage.width - half,
    );
    const cy = clamp(
      e.clientY - stage.top - drag.offY,
      half,
      stage.height - half,
    );
    const spot = {
      x: (cx / stage.width) * 100,
      y: (cy / stage.height) * 100,
    };
    setChipSpots((prev) =>
      drag.which === "dock"
        ? { ...prev, dock: spot }
        : drag.which === "camera"
          ? { ...prev, camera: spot }
          : { ...prev, chat: spot },
    );
  };

  const chipPointerEnd = (
    e: ReactPointerEvent<HTMLButtonElement>,
    cancelled: boolean,
  ) => {
    const drag = chipDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    chipDragRef.current = null;
    setChipDragging(null);
    if (!drag.moved) return;
    // The drop is the save: the chip stays where it landed,
    // across sessions.
    saveChipSpots(chipSpotsRef.current);
    if (!cancelled) chipClickGuardRef.current = drag.which;
    setNotice({
      kind: "ok",
      text:
        drag.which === "dock"
          ? "Dock chip moved — it will stay there."
          : drag.which === "camera"
            ? "Camera chip moved — it will stay there."
            : "Chat chip moved — it will stay there.",
    });
  };

  /** True (once) when this chip's click is really the tail of
   *  a drag that just ended — the caller swallows the click. */
  const chipClickWasDrag = (
    which: "dock" | "camera" | "chat",
  ): boolean => {
    if (chipClickGuardRef.current !== which) return false;
    chipClickGuardRef.current = null;
    return true;
  };

  // ---- Chat page state ----
  // The chat page's own conversation: exchanges in the same
  // shape as the canvas transcript, but a separate list that
  // lives only in this session's component state — nothing is
  // written to the database, to history, or to storage, so the
  // chat starts empty every session and never builds up. Its
  // memory works like the canvas conversation memory: the
  // answered exchanges ride along with each new message.
  type PageChatEntry = {
    id: number;
    question: string;
    status: "pending" | "answered" | "failed";
    answer?: string;
    error?: string;
    // The wiring-map channel: when the answer lit pieces on the
    // diagram, the entry keeps their ids + labels so its
    // "Show on the map" button can re-light exactly those.
    showMap?: boolean;
    mapFocus?: string[];
    mapFocusLabels?: string[];
  };
  // The wiring map docked in the chat page: open or not,
  // expanded over the messages or sharing the page with them,
  // and the pieces the latest answer lit (nonce bumps per
  // lighting so the same pieces can be re-centered).
  const [chatMapOpen, setChatMapOpen] = useState(false);
  const [chatMapExpanded, setChatMapExpanded] = useState(false);
  const [chatMapFocus, setChatMapFocus] = useState<{
    ids: string[];
    nonce: number;
  }>({ ids: [], nonce: 0 });
  const lightChatMap = useCallback((ids: string[]) => {
    setChatMapFocus((f) => ({ ids, nonce: f.nonce + 1 }));
    setChatMapOpen(true);
  }, []);
  const [pageChat, setPageChat] = useState<PageChatEntry[]>([]);
  const [pageChatInput, setPageChatInput] = useState("");
  const [pageChatError, setPageChatError] = useState<string | null>(
    null,
  );
  const pageChatSeqRef = useRef(0);
  const pageChatBusyRef = useRef(false);
  const pageChatScrollRef = useRef<HTMLDivElement | null>(null);
  // Automatic audio responses for the chat page: its own
  // toggle, separate from the canvas Voice toggle. On, every
  // reply is spoken aloud in Muse's default voice (the same
  // speakReply voice slot the canvas uses) as it lands, along
  // with the text; off, replies are text only. Off by default —
  // the toggle sits in the chat page's header. Session-only.
  const [chatAudioOn, setChatAudioOnState] = useState(false);
  const chatAudioOnRef = useRef(false);
  const setChatAudio = useCallback((on: boolean) => {
    chatAudioOnRef.current = on;
    setChatAudioOnState(on);
    if (on) {
      // Prime from inside this tap, like the canvas Voice
      // toggle, so the first reply is allowed to play.
      primeVoice();
    } else {
      stopVoice();
    }
  }, []);

  // Keep the newest exchange in view as the chat page's
  // messages land.
  useEffect(() => {
    const el = pageChatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [pageChat, page, chatMapOpen, chatMapExpanded]);

  const settlePageChatEntry = (
    id: number,
    patch: Partial<PageChatEntry>,
  ) => {
    setPageChat((log) =>
      log.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    );
  };

  const chatReplyMutation = useMutation({
    mutationFn: async (vars: {
      message: string;
      entryId: number;
      history: { question: string; answer: string }[];
    }) =>
      withAskTimeout(
        api.chatReply({ message: vars.message, history: vars.history }),
      ),
    onSuccess: (data, vars) => {
      settlePageChatEntry(vars.entryId, {
        status: "answered",
        answer: data.reply,
        error: undefined,
        showMap: data.showMap,
        mapFocus: data.mapFocus,
        mapFocusLabels: data.mapFocusLabels,
      });
      // The answer is about the robot's workings: the diagram
      // opens over the conversation and lights its pieces as
      // the reply lands (the text stays readable below it).
      if (data.showMap) lightChatMap(data.mapFocus);
      // The automatic audio response: spoken in Muse's
      // default voice along with the text, when the chat
      // page's toggle is on.
      if (chatAudioOnRef.current) speakVoice(data.reply);
    },
    onError: (e, vars) => {
      const message =
        e instanceof Error ? e.message : "Something went wrong. Try again.";
      settlePageChatEntry(vars.entryId, { status: "failed", error: message });
    },
    onSettled: () => {
      pageChatBusyRef.current = false;
    },
  });

  /** Send one chat-page message (or resend one for a retry).
   *  Returns true when the send started. A send while a reply
   *  is still coming is refused with a line under the input,
   *  never silently dropped, and the form keeps its text. */
  const sendPageChat = (raw: string, retryEntryId?: number): boolean => {
    const text = raw.trim();
    if (!text) {
      setPageChatError("Type a message first.");
      return false;
    }
    if (pageChatBusyRef.current) {
      setPageChatError(
        "Still answering the last one — give it a second, then send that again.",
      );
      return false;
    }
    setPageChatError(null);
    // Asking for the map by name opens it right away — the
    // deterministic half — while the reply (which lights the
    // pieces it means) is still coming.
    if (/\b(map|diagram|wiring)\b/i.test(text)) setChatMapOpen(true);
    pageChatBusyRef.current = true;
    // The session's answered exchanges so far are the memory
    // this reply builds on (the retried entry excluded — its
    // answer is being replaced).
    const history = pageChat
      .filter(
        (e) => e.status === "answered" && !!e.answer && e.id !== retryEntryId,
      )
      .slice(-8)
      .map((e) => ({ question: e.question, answer: e.answer ?? "" }));
    let entryId: number;
    if (retryEntryId != null) {
      entryId = retryEntryId;
      settlePageChatEntry(entryId, {
        status: "pending",
        error: undefined,
      });
    } else {
      pageChatSeqRef.current += 1;
      entryId = pageChatSeqRef.current;
      setPageChat((log) => [
        ...log,
        { id: entryId, question: text, status: "pending" as const },
      ]);
    }
    chatReplyMutation.mutate({ message: text, entryId, history });
    return true;
  };

  /** The chat chip's tap: switch pages. Any voice still
   *  playing stops — each page speaks for itself. */
  const togglePage = useCallback(() => {
    stopVoice();
    setPage((p) => (p === "chat" ? "canvas" : "chat"));
  }, []);

  /** The chat chip — the page toggle, built exactly like the
   *  other chips: a 40px icon-only circle the user can drag
   *  anywhere (its spot is saved like theirs). No words on it:
   *  the icon shows the page a tap will switch TO — a speech
   *  bubble on the canvas page (tap for chat), the stage frame
   *  on the chat page (tap for the canvas). It renders on both
   *  pages, in the same saved spot: mid-right edge until moved,
   *  mirroring the dock chip's mid-left home. On the canvas
   *  page it appears once the intro settles, like the dock
   *  chip. */
  const renderChatChip = () => (
    <button
      type="button"
      aria-label={
        page === "chat" ? "Switch to canvas mode" : "Switch to chat mode"
      }
      aria-pressed={page === "chat"}
      onPointerDown={chipPointerDown("chat")}
      onPointerMove={chipPointerMove}
      onPointerUp={(e) => chipPointerEnd(e, false)}
      onPointerCancel={(e) => chipPointerEnd(e, true)}
      onClick={() => {
        if (chipClickWasDrag("chat")) return;
        togglePage();
      }}
      className={`absolute z-[18] flex h-10 w-10 touch-none select-none items-center justify-center rounded-full border bg-[var(--surface)]/90 shadow-lg backdrop-blur-sm ${
        chipSpots.chat
          ? "-translate-x-1/2 -translate-y-1/2"
          : "right-3 top-1/2 -translate-y-1/2"
      } ${
        chipDragging === "chat"
          ? "cursor-grabbing border-[var(--accent)]"
          : "cursor-grab border-[var(--border)]"
      }`}
      style={
        chipSpots.chat
          ? {
              left: `${chipSpots.chat.x}%`,
              top: `${chipSpots.chat.y}%`,
            }
          : undefined
      }
    >
      {page === "chat" ? (
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="h-5 w-5 text-[var(--accent)]"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M8 3H5a2 2 0 0 0-2 2v3" />
          <path d="M16 3h3a2 2 0 0 1 2 2v3" />
          <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
          <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
        </svg>
      ) : (
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="h-5 w-5 text-[var(--accent)]"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
      )}
    </button>
  );

  // ---- Intro animation ----
  // The interface robot's boot-up (RobotIntro) plays once per
  // session when the app opens. When it finishes (or is
  // skipped), the robot does not disappear: `introDone` flips
  // and the render below swaps the intro overlay for the
  // robot's idle perch (IntroIdleBot) — the same robot, settled
  // on the stage for the rest of the session, running its idle
  // state machine. Plain component state: a camera restart or
  // an agent pass never replays it, and nothing is persisted —
  // a fresh app open is a fresh session.
  const [introDone, setIntroDone] = useState(false);
  const dismissIntro = useCallback(() => setIntroDone(true), []);

  // ---- The wallpapers ----
  // The intro's and the blank canvas's saved wallpaper configs
  // (null per surface = that surface's default: raining ones
  // and zeros on the intro, a wireframe 3D space on the blank
  // canvas). Loaded on open so a restyle the user asked for in
  // an earlier session is already up — the intro paints its
  // default for the first beat only while this is in flight.
  // The ONLY way these change is the user asking: an instructed
  // pass returns a `wallpaper` order and applyWallpaperResult
  // persists it through setWallpaper (optimistically, so the
  // new look lands with the reply). No pass restyles a
  // wallpaper on its own — the server drops the order from
  // automatic and intro passes, and the guide forbids it
  // everywhere the user didn't ask.
  const wallpaperQuery = useQuery({
    queryKey: ["wallpaper"],
    queryFn: () => api.getWallpaper({}),
  });
  const introWallpaper =
    wallpaperQuery.data?.intro ?? DEFAULT_INTRO_WALLPAPER;
  const canvasWallpaper =
    wallpaperQuery.data?.canvas ?? DEFAULT_CANVAS_WALLPAPER;
  const setWallpaperMutation = useMutation({
    mutationFn: (order: WallpaperOrder) => api.setWallpaper(order),
    onSuccess: (data) => {
      queryClient.setQueryData(["wallpaper"], data);
    },
    onError: () => {
      setNotice({
        kind: "err",
        text: "The new wallpaper is up for now, but saving it hit a snag — it may be back to the old one next time you open the app.",
      });
      void queryClient.invalidateQueries({ queryKey: ["wallpaper"] });
    },
  });
  const setWallpaperMutateRef = useRef(setWallpaperMutation.mutate);
  setWallpaperMutateRef.current = setWallpaperMutation.mutate;
  /** Carry out a pass's wallpaper order — present only when
   *  the user asked for a wallpaper change. The optimistic
   *  cache write puts the new look on screen with the reply;
   *  setWallpaper makes it stick. */
  const applyWallpaperResult = useCallback(
    (data: { wallpaper?: WallpaperOrder | null }) => {
      const order = data.wallpaper;
      if (!order) return;
      if (order.intro === null && order.canvas === null) return;
      queryClient.setQueryData(
        ["wallpaper"],
        (cur: { intro: WallpaperSpec | null; canvas: WallpaperSpec | null } | undefined) => ({
          intro:
            order.intro === null
              ? (cur?.intro ?? null)
              : order.intro === "default"
                ? null
                : order.intro,
          canvas:
            order.canvas === null
              ? (cur?.canvas ?? null)
              : order.canvas === "default"
                ? null
                : order.canvas,
        }),
      );
      setWallpaperMutateRef.current(order);
    },
    [queryClient],
  );

  // ---- Zoom view: a big live crop that follows one track ----
  const [zoomId, setZoomId] = useState<number | null>(null);
  const zoomIdRef = useRef<number | null>(null);
  zoomIdRef.current = zoomId;
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);

  // ---- Voice input ----
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // ---- Live AI loop ----
  const [liveMode, setLiveMode] = useState(false);
  const [liveLabels, setLiveLabels] = useState<Record<number, LiveLabel>>({});
  const [focusId, setFocusId] = useState<number | null>(null);
  const [narration, setNarration] = useState<string | null>(null);
  // ---- Section analysis ----
  // The loop's second reading mode (the user's build, 2026-12-10):
  // instead of one frame per pass, the feed is captured in
  // SECTIONS — stretches of recorded media — and each finished
  // section goes to the analyzeSection pass: stills sampled
  // across it plus the sound the device measured while it ran,
  // and the agent reads what HAPPENED across the stretch. The
  // toggle lives in the camera chip's drop-down menu and the
  // length timer in the app menu beside the chat box; both
  // settings persist on the device (see
  // the module-level section settings). Sections need a moving
  // feed — the camera or a picked video; a photo keeps being
  // read frame by frame. The engine itself lives beside the
  // live loop, further down.
  const [analysisMode, setAnalysisModeState] =
    useState<AnalysisMode>(() => loadSectionSettings().mode);
  const [sectionSecs, setSectionSecsState] = useState<number>(
    () => loadSectionSettings().secs,
  );
  const analysisModeRef = useRef(analysisMode);
  analysisModeRef.current = analysisMode;
  const sectionSecsRef = useRef(sectionSecs);
  sectionSecsRef.current = sectionSecs;
  const setAnalysisMode = useCallback((mode: AnalysisMode) => {
    analysisModeRef.current = mode;
    setAnalysisModeState(mode);
    saveSectionSettings(mode, sectionSecsRef.current);
  }, []);
  const setSectionSecs = useCallback((secs: number) => {
    const clamped = clampSectionSecs(secs);
    sectionSecsRef.current = clamped;
    setSectionSecsState(clamped);
    saveSectionSettings(analysisModeRef.current, clamped);
  }, []);
  // The section being captured right now (its number and how
  // far in it is) and the latest finished section's readout —
  // both feed the small status line under the narration strip.
  const [sectionCapture, setSectionCapture] = useState<{
    index: number;
    elapsed: number;
  } | null>(null);
  const [sectionReadout, setSectionReadout] = useState<{
    index: number;
    audioLine: string | null;
    // The second the finished section's last frame was taken
    // at — shown in the readout line so the section's end
    // point (the frame an overlay would anchor to) is visible.
    lastFrameAtSec: number | null;
  } | null>(null);
  const sectionIndexRef = useRef(0);
  // ---- The targeting system ----
  // The tracker as a tool the agent activates and aims — not an
  // always-on background process. The agent owns a JSON
  // targeting config (the same JSON-instruction-set shape as the
  // orb dock's windows): { active, targets: [{ key, title,
  // detail, color, trackId }] }. It decides when the system is
  // on and what it tracks — one thing or several — and
  // customizes the config from what it sees; the client holds
  // the config, sends it with every pass, and applies the full
  // updated state a pass returns (null = no change). A target
  // bound to a live track gets its LOCK-ON TITLE drawn on the
  // track itself in the canvas pass (corner brackets + a title
  // plate riding the rectangle) — the Terminator-style title
  // that belongs to the tracked thing, distinct from the Live AI
  // label cards, which stay the agent's per-rectangle
  // descriptions. The base edge detector is unchanged: it finds
  // the rectangles; targeting is the agent-controlled layer that
  // aims it. Session-only, like the offers — a fresh scene or a
  // stopped camera clears it, since its locks name feed tracks.
  // The plate's text is the title plus, by default, the bound
  // track's detector label ("TARGET 1 · CAR") — the auto-label
  // setting (see its state below, by the menu toggles) turns that
  // suffix off; the brackets and plate always wear the target's
  // own color.
  type TargetingState = NonNullable<
    ApiResponse<typeof api, "analyzeFrame">["targeting"]
  >;
  // The targeting cap, mirrored from the server (MAX_TARGETS in
  // server/src/actions/shared.ts): at most three deliberate targets. The server
  // enforces it on every pass it returns; the client enforces
  // it again here, at the one door every config lands through,
  // so no state this app holds or renders can ever carry a
  // fourth target.
  const MAX_TARGETING_TARGETS = 3;
  const [targeting, setTargetingState] = useState<TargetingState>({
    active: false,
    targets: [],
  });
  const targetingRef = useRef<TargetingState>(targeting);
  targetingRef.current = targeting;
  const setTargeting = useCallback((next: TargetingState) => {
    const capped: TargetingState =
      next.targets.length > MAX_TARGETING_TARGETS
        ? { ...next, targets: next.targets.slice(0, MAX_TARGETING_TARGETS) }
        : next;
    targetingRef.current = capped;
    setTargetingState(capped);
  }, []);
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
  // switching implementation is assigned further down (beside
  // setLive, where the body/pose refs it clears also live) and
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
   *  assigned further down, beside setLive, which it drives;
   *  this ref indirection is the same pattern as
   *  analyzeMutateRef — the pass handlers above the assignment
   *  call the wrapper, never the implementation. */
  const applyTrackingOrderRef = useRef<
    (order: "on" | "off" | null) => void
  >(() => {});
  const applyTrackingOrder = useCallback(
    (order: "on" | "off" | null) => {
      applyTrackingOrderRef.current(order);
    },
    [],
  );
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
  // ---- The look's opening host beat ----
  // While a look runs, the perch robot performs the small
  // in-place reaction in lookHostSpec — curious, looking
  // around, "let me look" in its bubble — the intro half of
  // hosting the look; the closing above is its seal when the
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
  const [liveError, setLiveError] = useState<string | null>(null);
  const liveBusyRef = useRef(false);
  const liveFailRef = useRef(0);
  const lastLiveOkRef = useRef(0);
  // Spoken replies are ON by default: every answer, confirmation,
  // and narration the app produces is read aloud in Muse's voice —
  // no button to find first. The menu's Voice toggle (or "voice
  // off") is the only off switch. The ref mirrors the state for the
  // mutation callbacks that decide whether a landed result speaks.
  const [voiceOn, setVoiceOnState] = useState(true);
  const voiceOnRef = useRef(true);
  // Set when a result should be spoken back as it lands — armed by
  // every user ask (voice, typed, or tapped) while voice replies are
  // on, and by voice asks even if the toggle was just flipped;
  // cleared when the result lands.
  const speakResultRef = useRef(false);

  // ---- The agent's drawn marks (tracking's drawing layer) ----
  const [drawings, setDrawings] = useState<DrawAnnotation[]>([]);
  const drawingsRef = useRef<DrawAnnotation[]>([]);
  drawingsRef.current = drawings;
  const drawBusyRef = useRef(false);
  const drawFailRef = useRef(0);
  // A "draw a circle around…" instruction waiting for the next pass.
  const pendingInstructionRef = useRef<string | null>(null);
  // True while a draw pass that carries a user instruction is in
  // flight: that pass's voice slot speaks its reply when it lands
  // (the automatic loop passes stay silent — only the narration
  // line shows for those).
  const drawVoiceArmedRef = useRef(false);
  // Last computed box (proc coords) per drawing id, so an anchored
  // mark holds its place when its anchor track briefly drops out.
  const lastDrawBoxRef = useRef<Map<string, Box>>(new Map());

  // ---- HTML overlay canvas state: three code slots ----
  // The overlay is real code the agent authors: an HTML slot
  // (the markup), a CSS slot (its stylesheet), and a JS slot (a
  // script that runs against the real overlay DOM — it gets the
  // root element plus an api with the live tracks and body
  // parts, so pieces can stick to moving things and tools can
  // really work). Each agent pass returns an edit per slot —
  // keep it, replace it whole, or patch one exact snippet — so
  // the overlay can be overwritten, updated, or adjusted in
  // small pieces without starting over. The slots persist
  // server-side as the agent's canvas memory (below), so its
  // work survives the app reopening.
  const [slots, setSlots] = useState<OverlaySlots>(EMPTY_SLOTS);
  const slotsRef = useRef<OverlaySlots>(slots);
  slotsRef.current = slots;
  // ---- The tab strip's forward handle ----
  // Open windows live in TABS (see the tab strip section far
  // below, after the orb dock): the canvas shows the active
  // tab's window, and the rest wait in the strip. The dock and
  // library code above that section — restoring a saved window,
  // opening a library app, putting a window away — opens and
  // closes tabs through this ref, which the tab section fills
  // in once it mounts (the same forward-ref pattern the chain
  // runner below uses).
  const tabsApiRef = useRef<{
    /** Open a window as a tab: stash the current window in its
     *  own tab, put this one on the canvas as the active tab.
     *  A window already open in a tab (same dock row / same
     *  library app) just switches to that tab instead. */
    openWindow: (w: {
      name: string;
      slots: OverlaySlots;
      dockWindowId: number | null;
      libraryId: string | null;
      /** Build-log line for the canvas memory save, when the
       *  open should be logged like the single-window opens
       *  were ("Restored … from the orb dock."). */
      summary?: string;
    }) => "active" | "switched" | "opened" | "full";
    /** Close the ACTIVE tab (its window leaves the canvas):
     *  the most recently used remaining tab takes its place,
     *  or the canvas empties when none is left. Used when the
     *  active window is put away into the dock, erased from
     *  its icon, or cleared off the screen. Returns false when
     *  no tab was tracking the canvas (the caller then does
     *  its plain single-window clear). */
    closeActiveTab: (opts?: { summary?: string }) => boolean;
    /** Forget every tab (the canvas memory was wiped). */
    clearAllTabs: () => void;
  } | null>(null);
  // The collapsed camera chip starts shut every time the stage
  // gains content or a feed starts — it never reopens expanded
  // on its own.
  useEffect(() => {
    setStartMenuOpen(false);
  }, [slots, source]);
  const placeBusyRef = useRef(false);
  // ---- The follow-up pass (the first multi-step chain) ----
  // True while a camera-order chain is between its two passes:
  // the first pass ordered the camera on (or flipped the lens)
  // so it could look, the camera is starting, and the follow-up
  // pass that actually looks is still to come. While it is set,
  // the first pass's onSettled must NOT release the placement
  // busy flag — the chain is one ask, still in flight, and a
  // second ask starting over it would race the follow-up.
  const followUpChainRef = useRef(false);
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
  // ---- The general multi-step chain ----
  // One request can carry several steps ("make a timer and a
  // card and a video"): the first placement pass does step one
  // and returns the rest of the plan; this state is the chain
  // the client then works through — one placement pass per
  // step, in order, each step's narration landing on the stage
  // (and through the voice slot, when the ask armed speech) as
  // it finishes, so the user watches the chain move. One chain
  // per request, and the camera follow-up pass can fire inside
  // it at most once, so neither chain can loop. A step that
  // fails — the call errors, the step never comes back, or the
  // agent itself reports it could not do the step — stops the
  // chain with an honest word instead of hanging.
  type PlaceChain = {
    id: number;
    entryId?: number;
    // The user's original request, handed to every step pass
    // as context alongside the step's own standalone order.
    original: string;
    // Steps not yet run, in order.
    remaining: string[];
    total: number;
    // Each finished step's narration, in order — the final
    // transcript answer is all of them, so the record shows
    // the whole chain, not just its last step.
    reports: string[];
    wantSpeak: boolean;
    // The camera follow-up pass has already fired inside this
    // chain (its one-per-ask budget).
    followUpUsed: boolean;
    // True when the chain OPENED with a show response's intro
    // (the plan's first task was the greeting) or a look's
    // opening reaction played inside it: its steps run with
    // chainIntro set, and when the job completes, the
    // completing pass's closing is performed in place — the
    // avatar answering once more to close the loop.
    introOpened?: boolean;
  };
  const placeChainRef = useRef<PlaceChain | null>(null);
  const chainSeqRef = useRef(0);
  // The step runner is defined after the placement mutation
  // (it fires that mutation for each step); the mutation's
  // onSuccess reaches it through this ref, the same pattern
  // as the follow-up runner above.
  const runChainStepRef = useRef<(() => void) | null>(null);
  // A chain step that never lands must not hang the chain:
  // the watchdog settles the step as failed after its budget
  // and stops the chain there.
  const chainWatchdogRef = useRef<number | null>(null);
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
  // Set by placeOverlay when it refuses a chat message
  // because the previous one is still in flight — the chat form
  // reads it after runCommand and keeps the typed text in the box
  // instead of clearing it, so the message is never silently lost.
  const chatBusyRef = useRef(false);
  // Every open tab mounts its own overlay root (TabOverlay);
  // this registry maps tab id → root so the systems that act
  // on the DISPLAYED window (the library control surfaces, the
  // composite snapshot) can reach the active tab's root
  // through ovRootRef, kept pointing at it by the effect in
  // the tab section below.
  const ovRootRef = useRef<HTMLDivElement | null>(null);
  const ovRootsRef = useRef(new Map<string, HTMLDivElement>());
  const registerOvRoot = useCallback(
    (tabId: string, el: HTMLDivElement | null) => {
      if (el) ovRootsRef.current.set(tabId, el);
      else ovRootsRef.current.delete(tabId);
    },
    [],
  );
  // The displayed tab's wrapper is the pinch-view wrapper;
  // registering it hands it the current pinch transform.
  const registerOvView = useCallback(
    (el: HTMLDivElement | null) => {
      ovViewRef.current = el;
      applyView();
    },
    [applyView],
  );
  // Per-card audio: the listen button (a [data-say] element in
  // the overlay) whose card is being read aloud right now. It
  // wears the .ir-saying marker while its speech plays; the
  // marker clears when the speech ends, when another card's
  // button takes over, when the same button is tapped again to
  // stop it, or on a safety timer (a superseded reply never
  // fires the speech-end event, so the marker must not rely on
  // it alone).
  const sayingElRef = useRef<HTMLElement | null>(null);
  const sayingTimerRef = useRef<number | null>(null);
  const clearSaying = useCallback(() => {
    if (sayingTimerRef.current != null) {
      window.clearTimeout(sayingTimerRef.current);
      sayingTimerRef.current = null;
    }
    sayingElRef.current?.classList.remove("ir-saying");
    sayingElRef.current = null;
  }, []);
  useEffect(() => subscribeVoiceEnded(clearSaying), [clearSaying]);
  // The last error each tab's JS slot threw, by tab id; the
  // deck's code panel shows the displayed tab's, so a broken
  // script says so out loud — and a background tab's snag is
  // waiting in the panel when the user switches to it.
  const [ovErrors, setOvErrors] = useState<
    Record<string, string | null>
  >({});
  const reportOvError = useCallback(
    (tabId: string, message: string | null) => {
      setOvErrors((prev) =>
        prev[tabId] === message ? prev : { ...prev, [tabId]: message },
      );
    },
    [],
  );
  // A tab's script run is being torn down (its slots changed,
  // or the tab closed): if the speaking marker was riding an
  // element in that root, drop it rather than leave it
  // pointing at a detached element.
  const onOvRunCleanup = useCallback(
    (root: HTMLDivElement) => {
      if (sayingElRef.current && root.contains(sayingElRef.current)) {
        clearSaying();
      }
    },
    [clearSaying],
  );
  // Per-card audio: a tap on a card's listen button — any
  // [data-say] element the agent put in the card, holding that
  // card's own words — reads the card aloud in the app's
  // voice. Tapping the same button again stops it; the button
  // wears the .ir-saying marker while its card speaks.
  // Delegated on each tab's root so the agent needs no script
  // wiring for it at all.
  const onOvSayClick = useCallback(
    (ev: ReactMouseEvent<HTMLDivElement>) => {
      const sayEl = (ev.target as HTMLElement).closest<HTMLElement>(
        "[data-say]",
      );
      if (!sayEl || !ev.currentTarget.contains(sayEl)) return;
      const text = (sayEl.getAttribute("data-say") ?? "").trim();
      if (!text) return;
      if (sayingElRef.current === sayEl) {
        stopVoice();
        clearSaying();
        return;
      }
      clearSaying();
      sayingElRef.current = sayEl;
      sayEl.classList.add("ir-saying");
      // Safety clear: if this speech is superseded before it
      // ends, no speech-end event fires for it, so don't let
      // the marker outlive the words.
      sayingTimerRef.current = window.setTimeout(
        clearSaying,
        Math.min(60000, 4000 + text.length * 90),
      );
      // The card speaks its own words aloud.
      speakVoice(text);
    },
    [clearSaying],
  );

  // ---- Canvas memory: the agent remembers what it built ----
  // The overlay slots and a build log (one entry per thing the
  // agent created or changed on the canvas) persist server-side.
  // On load, the saved slots are restored — the agent's work is
  // still on the canvas after the app reopens — and the recent
  // log entries ride along in every drawing/placement pass, so
  // the agent remembers what it made instead of starting fresh.
  interface CanvasCreation {
    id: number;
    summary: string;
    createdAt: string;
  }
  const [creations, setCreations] = useState<CanvasCreation[]>([]);
  const creationsRef = useRef<CanvasCreation[]>([]);
  creationsRef.current = creations;
  // The slots as last written to the server memory, so the
  // persist effect only saves real changes.
  const lastPersistedRef = useRef<OverlaySlots | null>(null);
  // True once the saved memory has been loaded and applied;
  // persistence stays off until then so a slow load can't
  // overwrite the saved canvas with the empty starting slots.
  const memoryReadyRef = useRef(false);
  const memoryRestoredRef = useRef(false);
  // Set only by an EXPLICIT clear — the code panel's "Clear
  // overlay" button or a "clear overlay" chat command. The persist
  // effect refuses to save an all-empty canvas over a non-empty
  // saved one without it, so an incidental emptying (a scene reset,
  // a stray state reset) can never silently wipe the agent's saved
  // work the way a camera restart once wiped the laser build.
  const explicitEmptySaveRef = useRef(false);
  // The canvas window's DOCK LINK id (the orb dock row it was
  // restored from), mirrored here — far above the dock section
  // that owns the link itself — because every canvas-memory save
  // carries it: the link is stored server-side WITH the slots,
  // so it survives the app closing and reopening exactly like
  // the canvas does. (When it lived only in the dock section's
  // session state, reopening the app quietly unlinked the
  // window: the game came back on the canvas, its edits stopped
  // reaching the dock, and the enhancement the user asked for
  // never landed in the saved copy.) setDockLink in the dock
  // section is the one writer; this ref is what persistSlots
  // reads.
  const linkedDockIdRef = useRef<number | null>(null);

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
  const landmarkRef = useRef<LandmarkTracker | null>(null);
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
  const poseEngineRef = useRef<PoseEngine | null>(null);
  const poseSmootherRef = useRef<PoseSmoother>(new PoseSmoother());
  const [poseStatus, setPoseStatus] = useState<BodyPoseStatus>("idle");
  const poseErrorNoticeRef = useRef(false);

  // ---- Object detection (the tracker's primary source) ----
  // MediaPipe's ObjectDetector runs FIRST in the processing loop:
  // whole objects with labels for the things it knows. The edge
  // detector is the fallback for everything it doesn't recognize
  // (mergeDetections in tracker.ts). The engine loads lazily the
  // first time the tracking gate opens; its latest detections are
  // cached here and refreshed a few times a second (the Tracker
  // smooths and coasts between refreshes, like the body parts
  // above). If the model can't load, one honest notice says so
  // and the tracker carries on with edges alone.
  const objectDetectorRef = useRef<ObjectDetectorEngine | null>(null);
  const objDetectCacheRef = useRef<{ dets: DetectedObject[]; at: number }>({
    dets: [],
    at: 0,
  });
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

  // Held boxes for body-anchored marks whose body part dropped out.
  const lastBodyBoxRef = useRef<Map<string, Box>>(new Map());

  const history = useQuery({
    queryKey: ["history"],
    queryFn: () => api.listHistory({ limit: 30 }),
  });

  const captures = useQuery({
    queryKey: ["captures"],
    queryFn: () => api.listCaptures({ limit: 60 }),
  });

  // Every saved still by id → image URL, for hydrating the
  // data-look-photo pieces windows carry (see TabOverlay). The
  // session's fresh look stills merge over the query so a just-
  // built window shows its photograph at once.
  const lookPhotos = useMemo<ReadonlyMap<number, string>>(() => {
    const map = new Map<number, string>();
    for (const e of captures.data?.entries ?? []) {
      if (e.imageUrl) map.set(e.id, e.imageUrl);
    }
    for (const [id, url] of freshLookPhotos) map.set(id, url);
    return map;
  }, [captures.data, freshLookPhotos]);

  // ---- Canvas memory wiring ----
  // Load the agent's saved canvas (slots + build log) once. The
  // saved slots come back onto the canvas if this session hasn't
  // built anything yet; the build log feeds every agent pass.
  const canvasMemory = useQuery({
    queryKey: ["canvasMemory"],
    queryFn: async () => {
      // Heal first: a saved script with a syntax error (one
      // missing closing brace is the classic) runs nothing at
      // all when restored — the piece renders, but every button
      // on it is dead and no error shows. The repair sweep
      // checks the saved canvas and dock windows server-side
      // and restores provably-missing braces before the slots
      // are loaded, so a game saved broken comes back working.
      try {
        await api.repairSavedScripts({});
      } catch {
        // Best-effort: a failed repair never blocks the load.
      }
      return api.getCanvasMemory({});
    },
  });

  const saveMemoryMutation = useMutation({
    mutationFn: async (vars: {
      slots: OverlaySlots;
      summary?: string;
      dockWindowId?: number | null;
    }) =>
      api.saveCanvasMemory({
        slots: vars.slots,
        ...(vars.summary ? { summary: vars.summary } : {}),
        ...(vars.dockWindowId !== undefined
          ? { dockWindowId: vars.dockWindowId }
          : {}),
      }),
    onSuccess: (data) => {
      setCreations(data.creations);
    },
    onError: () => {
      // Persistence is best-effort: the live canvas keeps working
      // even if a save fails; the next change saves again.
    },
  });
  const saveMemoryRef = useRef(saveMemoryMutation.mutate);
  saveMemoryRef.current = saveMemoryMutation.mutate;

  /** Write slots to the agent's canvas memory. With a summary,
   *  the save also appends a build-log entry (what it just made).
   *  Every save also reports the dock link the canvas window
   *  currently holds, so the link is stored with the slots and
   *  comes back with them on the next open. */
  const persistSlots = useCallback(
    (next: OverlaySlots, summary?: string) => {
      lastPersistedRef.current = next;
      saveMemoryRef.current({
        slots: next,
        ...(summary ? { summary } : {}),
        dockWindowId: linkedDockIdRef.current,
      });
    },
    [],
  );

  // Apply the loaded memory exactly once: restore the saved
  // slots onto the canvas (unless this session already has code
  // of its own) and take the build log into state.
  useEffect(() => {
    if (!canvasMemory.data || memoryRestoredRef.current) return;
    memoryRestoredRef.current = true;
    setCreations(canvasMemory.data.creations);
    const saved = canvasMemory.data.slots;
    if (saved && (saved.html || saved.css || saved.js)) {
      lastPersistedRef.current = saved;
      const cur = slotsRef.current;
      if (!cur.html && !cur.css && !cur.js) {
        setSlots(saved);
      }
    } else {
      lastPersistedRef.current = EMPTY_SLOTS;
    }
    memoryReadyRef.current = true;
  }, [canvasMemory.data]);

  // Persist slot changes that didn't come from an agent pass —
  // the user's own edits in the code panel, "Clear overlay" —
  // debounced so typing doesn't save per keystroke. Agent passes
  // persist themselves (with their log summary) in their
  // onSuccess, which updates lastPersistedRef and so keeps this
  // effect from saving twice.
  useEffect(() => {
    if (!memoryReadyRef.current) return;
    const last = lastPersistedRef.current;
    if (
      last &&
      last.html === slots.html &&
      last.css === slots.css &&
      last.js === slots.js
    ) {
      return;
    }
    const t = window.setTimeout(() => {
      const next = slotsRef.current;
      const saved = lastPersistedRef.current;
      const nextEmpty = !next.html && !next.css && !next.js;
      const savedHasWork =
        !!saved && (!!saved.html || !!saved.css || !!saved.js);
      if (nextEmpty && savedHasWork && !explicitEmptySaveRef.current) {
        // An incidental emptying must not overwrite the saved
        // canvas: only an explicit clear may save an empty canvas
        // over real work. The live slots stay as they are; the
        // saved canvas still restores on the next open.
        return;
      }
      explicitEmptySaveRef.current = false;
      persistSlots(next);
    }, 1200);
    return () => window.clearTimeout(t);
  }, [slots, persistSlots]);

  const clearMemoryMutation = useMutation({
    mutationFn: async () => api.clearCanvasMemory({}),
    onSuccess: (data) => {
      setCreations(data.creations);
      lastPersistedRef.current = EMPTY_SLOTS;
      setSlots(EMPTY_SLOTS);
      // The tabs were windows on this canvas — a wiped memory
      // forgets them too (the server forgets the strip with
      // the memory; this clears the live strip to match).
      tabsApiRef.current?.clearAllTabs();
      setNotice({
        kind: "ok",
        text: "Canvas memory forgotten — the overlay and the agent's build log are wiped.",
      });
    },
    onError: () => {
      setNotice({
        kind: "err",
        text: "Couldn't wipe the canvas memory. Try again.",
      });
    },
  });
  const clearMemoryRef = useRef(clearMemoryMutation.mutate);
  clearMemoryRef.current = clearMemoryMutation.mutate;

  /** The agent's build log as a pass payload: recent summaries,
   *  most recent first — its memory of what it made. */
  const buildMemoryPayload = useCallback(
    () => creationsRef.current.slice(0, 10).map((c) => c.summary),
    [],
  );

  // ---- The orb dock (slot machine) ----
  // The dock STAYS HIDDEN until it is tapped: its only
  // standing presence on the stage is its side chip on the
  // left edge — the mirror of the camera chip on the right,
  // for balance. Nothing of the dock itself sits on the stage
  // uninvited: there is no resting orb on an empty canvas
  // (there used to be, and removing it took a chip double-tap
  // — the × close didn't dismiss it, so it kept coming back).
  // Tapping the chip raises the machine right there; closing
  // the machine by ANY route (the chip again, its × button, a
  // command, a restore, a put-away) puts it fully away again
  // — dismissed (dockChipHidden), just the chip, until the
  // chip is tapped again. The menu's Window dock button and
  // chat/voice commands raise it the same deliberate way. Two
  // transient moments remain, both from the user's own
  // gestures:
  //   · a window is being DRAGGED (a pan or a pinch moving it) —
  //     the orb peeks up for the length of the drag;
  //   · a window is pinched SMALL — below ~60% it turns into
  //     its icon (the mini card below, wearing the thumbnail
  //     pre-generated when the window was created) and the full
  //     machine opens around it (raising the dock clears the
  //     dismissal too — an icon was just created, so the dock
  //     appears automatically). Inside the machine: the current window rides as its icon
  // card; dropping the card on the orb saves the window's JSON
  // and puts the window away (the canvas clears, explicitly).
  // A window that was pinched small into its icon also wears a
  // little × on the card — the same erase concept as the × on
  // a saved window inside the dock: tapping it erases the
  // window right there (discarded, never saved), so the user
  // never has to ask for a window they don't like to be
  // removed.
  // If the icon is NOT put away, the window comes back: close
  // the machine, or pinch the window back up past ~130%, and it
  // stands on the canvas again at full size, unsaved — resizing
  // undoes the shrink. Tapping the orb ACTIVATES the machine:
  // the saved windows line up as a sideways feed the user
  // scrolls through like any feed, each showing its
  // pre-generated animated thumbnail; tapping a window restores
  // it from its JSON. A window left on the screen just stays —
  // no save needed — and restoring the window that is already
  // open says so instead of duplicating it. The orb is also the
  // icons toggle: with the machine live, tapping the orb hides
  // the dock's icons (the saved-window cards and the current
  // window's icon card) and tapping it again brings them back —
  // the orb itself always stays visible.
  //
  // The dock's SECOND list — the general-purpose library —
  // rides the same machine: swiping up on the displayed,
  // unselected orb switches the machine to library mode
  // (dockMode): the orb turns into a tool (a wrench on an
  // amber glow) — displayed only; the library's list itself
  // opens on the tool's tap, and tapping the tool again puts
  // the list away, back to the tool displayed. A swipe up on
  // the displayed tool flips it back into the orb. The mode
  // is saved, so the dock reopens in the form it was left in.
  // The library's
  // apps (LIBRARY_APPS in library.ts) are real working apps —
  // tapping one puts it on the canvas, and the agent can
  // operate each one through the library channel.
  type DockWindowEntry = ApiResponse<
    typeof api,
    "listDockWindows"
  >["entries"][number];
  const [dockOpen, setDockOpen] = useState(false);
  const [dockActive, setDockActive] = useState(false);
  const [dockIconsHidden, setDockIconsHidden] = useState(false);
  // Which of the dock's two lists the machine is showing:
  // "windows" — the saved windows, the dock's home list — or
  // "library" — the general-purpose library. In library mode
  // the orb itself turns into a tool, and tapping the tool
  // returns the windows list. The way IN is a swipe: with the
  // orb displayed but the machine not selected (the windows
  // aren't up), swiping up on the orb flips it into the tool —
  // nothing else uses that gesture while the orb just sits
  // there. The mode is a SAVED state (loadDockMode /
  // saveDockMode): raising or closing the dock no longer
  // resets it, so the dock reopens in the mode it was left in,
  // and the dock chip wears the mode's icon — orb or tool —
  // while the dock is away.
  const [dockMode, setDockMode] = useState<"windows" | "library">(
    () => loadDockMode(),
  );
  useEffect(() => {
    saveDockMode(dockMode);
  }, [dockMode]);
  // The dock dismissed: the machine is shut and nothing of
  // the dock shows but its chip on the stage's left edge.
  // This is the dock's state from the moment the app loads —
  // the dock stays hidden until the chip is tapped — and
  // every close returns it here (closeDock dismisses too),
  // so the dock never sits on the stage waiting to be
  // removed. Raising the dock (openDock) is the only way out.
  const [dockChipHidden, setDockChipHidden] = useState(true);
  const [miniDrag, setMiniDrag] = useState<{ x: number; y: number } | null>(
    null,
  );
  const miniDragRef = useRef<{
    pointerId: number;
    dx: number;
    dy: number;
  } | null>(null);
  const orbRef = useRef<HTMLButtonElement | null>(null);
  const dockLatchRef = useRef(false);
  const dockSaveBusyRef = useRef(false);
  const dockWindowsQuery = useQuery({
    queryKey: ["dockWindows"],
    queryFn: () => api.listDockWindows({ limit: 60 }),
  });
  // The dock's saved rows, split by the list each was filed
  // into: dockWindows is the saved-windows list (dropped on
  // the orb); libraryWindows is what was dropped on the tool —
  // those ride the library feed beside the built-in apps. The
  // ref holds ALL rows: lookups by id or title (a thumbnail
  // change, an open-by-name) don't care which list a window
  // lives in.
  const allDockEntries: DockWindowEntry[] =
    dockWindowsQuery.data?.entries ?? [];
  const dockWindows: DockWindowEntry[] = allDockEntries.filter(
    (e) => e.list !== "library",
  );
  const libraryWindows: DockWindowEntry[] = allDockEntries.filter(
    (e) => e.list === "library",
  );
  const dockWindowsRef = useRef<DockWindowEntry[]>([]);
  dockWindowsRef.current = allDockEntries;
  const dockHasWindow = !!(slots.html || slots.css || slots.js);

  // The current window's dock icon + thumbnail animation,
  // PRE-GENERATED the moment the window is created (and remade
  // whenever its code changes) — never at save time — so every
  // window is ready to be put away from the moment it exists,
  // just in case the user docks it. The icon card wears this;
  // saving stores this very thumbnail with the window's JSON.
  const [windowThumb, setWindowThumb] = useState<DockThumb | null>(null);
  const windowThumbRef = useRef<DockThumb | null>(null);
  // The window on the canvas arrived by restoring this saved
  // window, and its slots are still exactly the restored ones:
  // its title is the saved window's own title, so saving it
  // again keeps that title instead of picking a name out of the
  // build log — whose newest entry at that moment is the
  // restore itself, a status line, not a title.
  const restoredNameRef = useRef<{
    name: string;
    slots: OverlaySlots;
  } | null>(null);
  // The dock LINK: when the canvas window was restored from the
  // dock, it remembers which dock row it came from (the row's id
  // and the window's own title). While the link lives, the
  // window IS that saved window — edits to it update the row by
  // themselves (the auto-sync effect below writes them through
  // updateDockWindow, the same update-by-id path shape as the
  // thumbnail update), and putting it away updates the row
  // instead of saving a second copy. The window keeps one
  // identity, so anything later attached to a window — comments,
  // for instance — attaches to the right row instead of
  // splitting across duplicates. A window that was never saved
  // has no link and still saves as new. dockSyncedRef holds the
  // slots the linked row is known to hold, so the sync only
  // fires on a real change. The link ends when the window
  // leaves the canvas (put away, erased, cleared), when another
  // window is restored over it, or when its row turns out to be
  // gone from the dock.
  //
  // The link is DURABLE now, not just session state: every
  // canvas-memory save carries it to the server (linkedDockIdRef,
  // up by the persist funnel), it is stored with the slots, and
  // the re-link effect below restores it on load — so closing
  // and reopening the app no longer unlinks the window and
  // silently strands its later edits off the dock. linkedDock
  // (state) mirrors the ref for the dock UI, which tells the
  // truth about a linked window: its card in the feed wears an
  // "open now" marker, and its icon card says the window is
  // saved and updating itself instead of "drag into the orb to
  // save" — the instruction that made an already-saved
  // enhancement look unsaved. setDockLink is the one writer of
  // all three mirrors.
  const linkedDockRef = useRef<{ id: number; name: string } | null>(
    null,
  );
  const [linkedDock, setLinkedDock] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const dockSyncedRef = useRef<OverlaySlots | null>(null);
  const setDockLink = useCallback(
    (link: { id: number; name: string } | null) => {
      linkedDockRef.current = link;
      linkedDockIdRef.current = link?.id ?? null;
      setLinkedDock(link);
    },
    [],
  );

  // Re-link on load: the canvas memory came back with a dock
  // link stored beside the slots (the window was restored from
  // the dock in an earlier session and never left the canvas).
  // Once the dock list has loaded too, take the link up again —
  // the row's own slots are what it is known to hold, so if the
  // canvas moved past them (a sync was still in flight when the
  // app closed), the auto-sync effect writes the canvas version
  // through and the row catches up by itself. A stored link
  // whose row is gone from the dock is simply dropped. Runs
  // once the decision can actually be made — the canvas memory
  // and the dock list load independently, and the saved slots
  // land on the canvas a render after the memory does, so the
  // effect keys off the slots themselves and only marks itself
  // done once it has seen the window it is linking; a link the
  // user makes this session (a restore) is already in the ref
  // and is left alone.
  const dockRelinkRef = useRef(false);
  useEffect(() => {
    if (dockRelinkRef.current) return;
    if (linkedDockRef.current) {
      dockRelinkRef.current = true;
      return;
    }
    const mem = canvasMemory.data;
    if (!mem) return;
    const dockId = mem.dockWindowId;
    if (dockId == null) {
      dockRelinkRef.current = true;
      return;
    }
    const wins = dockWindowsQuery.data?.entries;
    if (!wins) return;
    if (!slots.html && !slots.css && !slots.js) return;
    dockRelinkRef.current = true;
    const entry = wins.find((w) => w.id === dockId);
    if (!entry) return;
    let parsed: OverlaySlots | null = null;
    try {
      const p = JSON.parse(entry.slotsJson) as Partial<OverlaySlots>;
      if (
        typeof p.html === "string" &&
        typeof p.css === "string" &&
        typeof p.js === "string"
      ) {
        parsed = { html: p.html, css: p.css, js: p.js };
      }
    } catch {
      parsed = null;
    }
    if (!parsed) return;
    const displayName = cleanWindowName(entry.name) || "Canvas window";
    setDockLink({ id: entry.id, name: displayName });
    dockSyncedRef.current = parsed;
    restoredNameRef.current = { name: displayName, slots: parsed };
  }, [canvasMemory.data, dockWindowsQuery.data, slots, setDockLink]);
  useEffect(() => {
    const next = dockHasWindow ? deriveDockThumb(slots) : null;
    windowThumbRef.current = next;
    setWindowThumb(next);
  }, [slots, dockHasWindow]);

  // The window shrunk into its icon: pinched below the icon
  // threshold, the window itself leaves the stage and only its
  // icon card remains, ready to be dropped into the orb. It
  // turns back into a normal window when the machine closes
  // without it being put away, or when the user pinches it back
  // up big again.
  const [windowIsIcon, setWindowIsIcon] = useState(false);
  // True while a stage drag (a pan, or a pinch in motion) is
  // moving the window — the dock peeks up for the drag.
  const [windowDragging, setWindowDragging] = useState(false);
  const setWindowDraggingRef = useRef(setWindowDragging);
  setWindowDraggingRef.current = setWindowDragging;

  const openDock = useCallback(() => {
    resetView();
    setDockActive(false);
    setDockIconsHidden(false);
    // The dock opens in the mode it was left in — the mode is
    // a saved state (orb/windows or tool/library), not a thing
    // raising the dock resets. It opens unselected either way:
    // the orb (or the tool) displayed, its list one tap away —
    // or, one swipe up, the other form displayed instead.
    // However the machine is raised — the chip, the menu, a
    // command, a pinch — any chip dismissal is over.
    setDockChipHidden(false);
    setMiniDrag(null);
    miniDragRef.current = null;
    setDockOpen(true);
  }, [resetView]);

  const closeDock = useCallback(() => {
    setDockOpen(false);
    setDockActive(false);
    setDockIconsHidden(false);
    // The mode is NOT reset here: it is the dock's saved
    // state, so the dock comes back as the orb or as the tool
    // exactly as it was left, and the chip keeps wearing the
    // mode's icon while the dock is away.
    setMiniDrag(null);
    miniDragRef.current = null;
    // Closing ALWAYS puts the dock fully away — dismissed,
    // just its chip — however it was closed (its × button, the
    // chip, a command, a restore, a put-away). It stays hidden
    // until the chip is tapped again; nothing of it reappears
    // on its own. (Before this, closeDock left the dismissal
    // off, so on an empty canvas the resting orb came straight
    // back and only a chip double-tap could remove it.)
    setDockChipHidden(true);
    // Closing the machine without putting the icon away puts
    // the window back: it stands on the canvas again, normal
    // size, unsaved.
    setWindowIsIcon(false);
  }, []);

  /** The side chip's tap: with the machine open it puts the
   *  dock away — closeDock dismisses it, so the dock goes back
   *  to being just the chip on the left edge. With the machine
   *  shut it raises the dock right there, in the chip's place. */
  const toggleDockChip = useCallback(() => {
    if (dockOpen) {
      closeDock();
      return;
    }
    openDock();
  }, [dockOpen, closeDock, openDock]);

  /** The menu / chat / voice route into the library — the
   *  gesture route is the swipe up on the displayed orb (see
   *  the orb's swipe handlers below): raise the dock straight
   *  into its second list, the general-purpose library. The
   *  orb turns into a tool and the feed swaps to the library's
   *  cards, same design as the saved windows. */
  const openLibrary = useCallback(() => {
    openDock();
    setDockMode("library");
    setDockActive(true);
    setDockIconsHidden(false);
  }, [openDock]);

  /** Straight back to the saved windows: the orb form and
   *  its list, the machine still live. This is the typed /
   *  voice command route and the empty library shelf's button
   *  — NOT the tool's tap anymore: tapping the tool while its
   *  list is up just puts the library away (see the orb's
   *  click handler), leaving the tool displayed so the swipe
   *  can flip it back into the orb. */
  const backToDockWindows = useCallback(() => {
    setDockMode("windows");
    setDockActive(true);
    setDockIconsHidden(false);
  }, []);

  // ---- Swipe up on the orb: flip its form, nothing more ----
  // The gesture the user designed, refined by their follow-up:
  // while the orb is DISPLAYED but the machine is not selected
  // — no list is up — nothing else uses a swipe on it, so
  // swiping up flips ONLY its form: the orb becomes the tool,
  // displayed, the library NOT opened; the tool becomes the
  // orb again the same way. The mode switches (and saves — see
  // the dockMode persistence above) and the chip icon follows,
  // but no list comes up: opening a list is the TAP's job (tap
  // the tool and the library opens; tap it again and the
  // library is put away, back to the tool displayed — so the
  // swipe is armed again and the forms flip back and forth).
  // Once the machine is selected and displaying its list, the
  // swipe is NOT armed — the feed owns the vertical gesture
  // there. A tiny "swipe" hint rides underneath the orb while
  // the gesture is armed, so the way in is discoverable. The
  // pointer handlers live on the orb button; a fired swipe
  // swallows the click the release would otherwise produce
  // (orbSwipeFiredRef), so the flip never also toggles the
  // icons.
  const orbSwipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    fired: boolean;
  } | null>(null);
  const orbSwipeFiredRef = useRef(false);
  // The machine is "displaying its windows" only while the
  // feed is actually up: activated and not icons-hidden.
  const orbFeedShowing = dockActive && !dockIconsHidden;
  const orbSwipeArmed = dockOpen && !orbFeedShowing;

  // The swipe's whole job: swap the displayed form. No list
  // opens, nothing activates — the dock stays exactly as
  // unselected as it was, wearing the other form.
  const flipOrbForm = () => {
    if (dockMode === "windows") {
      setDockMode("library");
      setNotice({
        kind: "ok",
        text: dockHasWindow
          ? "The orb is a tool now — just displayed. Tap it to open the library, drag the window's icon into it to save the window there, or swipe up on it to turn it back into the orb."
          : "The orb is a tool now — just displayed. Tap it to open the library, or swipe up on it to turn it back into the orb.",
      });
    } else {
      setDockMode("windows");
      setNotice({
        kind: "ok",
        text: "The tool is the orb again — just displayed. Tap it to scroll your saved windows, or swipe up on it to turn it back into the tool.",
      });
    }
  };

  const onOrbPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!orbSwipeArmed) {
      orbSwipeRef.current = null;
      return;
    }
    // Capture the pointer so a quick flick that leaves the
    // orb's edge still reports its move events here.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // No capture available: moves on the orb itself still
      // reach the handler, which is enough for a short swipe.
    }
    orbSwipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      fired: false,
    };
  };
  const onOrbPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const s = orbSwipeRef.current;
    if (!s || s.pointerId !== e.pointerId || s.fired) return;
    const dy = e.clientY - s.startY;
    const dx = e.clientX - s.startX;
    if (dy > -44 || Math.abs(dy) <= Math.abs(dx)) return;
    s.fired = true;
    // The click this release produces must not also run the
    // orb's tap behavior.
    orbSwipeFiredRef.current = true;
    // The flip is display-only in both directions: orb →
    // tool, tool → orb. No list opens either way.
    flipOrbForm();
  };
  const onOrbPointerEnd = () => {
    orbSwipeRef.current = null;
  };

  // When the machine shows, and how much of it: the full machine
  // when it is open (the side chip, the menu, a command, a
  // pinch-small); the orb alone as a "peek" while a window is
  // being dragged. There is NO resting state anymore: the dock
  // starts dismissed and every close dismisses it, so
  // dockResting below can never come up — the dock stays hidden
  // (just its chip) until it is tapped, exactly as asked. The
  // peek never dims the stage or blocks its touches. And NONE
  // of it shows while the boot-up intro is playing: the dock
  // (like its side chip below) appears only once the intro
  // settles and the robot takes its perch — the intro owns the
  // stage until then.
  const dockPeek = !dockOpen && windowDragging && dockHasWindow;
  const dockResting = !dockOpen && !dockHasWindow && !dockChipHidden;
  const dockShown = introDone && (dockOpen || dockPeek || dockResting);

  // The linked window's filing: which of the dock's two lists
  // its row lives in, and whether that is the list currently
  // showing. The icon card's words depend on it — a window
  // already saved in the list on screen is "put away" by a
  // drop; a window saved in the OTHER list is MOVED here by
  // one (the put-away update re-files its row).
  const linkedEntry = linkedDock
    ? allDockEntries.find((e) => e.id === linkedDock.id)
    : undefined;
  const linkedHere =
    !!linkedEntry &&
    (linkedEntry.list === "library") === (dockMode === "library");

  // The pinch-to-shrink trigger: the view scale crossing below
  // 60% with a window on the canvas turns the window into its
  // icon and raises the dock around it (put it away); with no
  // window but saved windows waiting, the same pinch just
  // raises the dock (browse them). The latch keeps one gesture
  // from re-opening it after it is closed mid-gesture; it
  // re-arms when the view returns near full size.
  useEffect(() => {
    if (viewScalePct > 85) dockLatchRef.current = false;
  }, [viewScalePct]);
  useEffect(() => {
    if (dockOpen || dockLatchRef.current) return;
    if (viewScalePct > 60) return;
    if (!dockHasWindow && dockWindows.length === 0) return;
    dockLatchRef.current = true;
    if (dockHasWindow) setWindowIsIcon(true);
    openDock();
    setNotice({
      kind: "ok",
      text: dockHasWindow
        ? "Your window shrank into its icon — drag the icon into the orb to save it, tap the × on the icon to erase it, or close the dock (or pinch it back up) and it turns back into your window."
        : "The orb dock is up — tap the orb to scroll your saved windows.",
    });
  }, [viewScalePct, dockOpen, dockHasWindow, dockWindows.length, openDock]);

  // Resizing back up undoes the icon: with the window riding as
  // its icon, a pinch back out past ~130% stands it on the
  // canvas again at normal size and closes the machine — it was
  // never put away, so it was never saved. (Opening the machine
  // snaps the view home to 100%, so only a deliberate pinch-out
  // past home can cross this line.)
  useEffect(() => {
    if (!windowIsIcon || !dockOpen) return;
    if (viewScalePct < 130) return;
    resetView();
    closeDock();
    setNotice({
      kind: "ok",
      text: linkedDockRef.current
        ? "Back to a full window — it's saved in the dock, and edits keep updating it there."
        : "Back to a full window — it stays on the canvas, unsaved.",
    });
  }, [viewScalePct, windowIsIcon, dockOpen, resetView, closeDock]);

  // An icon with no window under it is nothing: when the canvas
  // empties (the window was put away, or cleared), the icon
  // state goes with it.
  useEffect(() => {
    if (!dockHasWindow && windowIsIcon) setWindowIsIcon(false);
  }, [dockHasWindow, windowIsIcon]);

  /** A name for the window being saved — its thumbnail title.
   *  A window restored from the dock and still untouched keeps
   *  its saved title. Otherwise the newest build-log entry that
   *  is actually a build (what the agent last made) names it —
   *  dock status entries ("Restored …", "Put … away", "Erased
   *  …") are skipped, because they say what happened to a
   *  window, never what it is; naming a window from them is
   *  what once filled a saved thumbnail with "restored,
   *  restored, restored". Failing the log, the window's own
   *  visible text names it. */
  const dockWindowName = useCallback((): string => {
    const restored = restoredNameRef.current;
    if (
      restored &&
      restored.slots.html === slotsRef.current.html &&
      restored.slots.css === slotsRef.current.css &&
      restored.slots.js === slotsRef.current.js
    ) {
      return restored.name;
    }
    for (const c of creationsRef.current) {
      const s = c.summary.trim();
      if (!s || isDockStatusSummary(s)) continue;
      const name = cleanWindowName(s)
        .replace(/[.!\s]+$/, "")
        .slice(0, 60);
      if (name) return name;
    }
    const text = slotsRef.current.html
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return text ? text.slice(0, 40) : "Canvas window";
  }, []);

  const saveDockMutation = useMutation({
    mutationFn: async (vars: {
      name: string;
      slots: OverlaySlots;
      thumb: DockThumb;
      // The dock row this window is linked to (it was restored
      // from that row), or null for a window that was never
      // saved. A linked window UPDATES its row — the same
      // update-by-id path shape as the thumbnail update — while
      // an unlinked one is inserted as a new saved window.
      id: number | null;
      // Which of the dock's two lists the window is filed
      // into: where it was dropped — the orb ("windows") or
      // the tool ("library"). A linked window dropped on the
      // other form MOVES lists with its update.
      list: "windows" | "library";
    }) => {
      const payload = {
        name: vars.name,
        slotsJson: JSON.stringify(vars.slots),
        thumbGlyph: vars.thumb.glyph,
        thumbColor: vars.thumb.color,
        thumbAnim: vars.thumb.anim,
      };
      return vars.id != null
        ? api.updateDockWindow({
            id: vars.id,
            list: vars.list,
            ...payload,
          })
        : api.saveDockWindow({ list: vars.list, ...payload });
    },
    onSuccess: (_data, vars) => {
      dockSaveBusyRef.current = false;
      void queryClient.invalidateQueries({ queryKey: ["dockWindows"] });
      // The window now lives in the dock row alone — the canvas
      // copy is gone, so the link goes with it.
      setDockLink(null);
      dockSyncedRef.current = null;
      // Put away: the window leaves the screen into the dock.
      // With tabs, that closes the window's tab — the most
      // recently used other tab takes the canvas, or the canvas
      // empties when it was the only tab (an explicit clear, so
      // the empty canvas is what gets saved to canvas memory —
      // the window now lives in the dock, and only there). The
      // tab section does that swap; without a tab tracking the
      // window, the plain clear below is the same put-away the
      // single window always had.
      const putAwaySummary =
        vars.list === "library"
          ? `Put “${vars.name}” away in the tool library.`
          : `Put “${vars.name}” away in the orb dock.`;
      const viaTabs = tabsApiRef.current?.closeActiveTab({
        summary: putAwaySummary,
      });
      if (!viaTabs) {
        explicitEmptySaveRef.current = true;
        setSlots(EMPTY_SLOTS);
        persistSlots(EMPTY_SLOTS, putAwaySummary);
      }
      setMiniDrag(null);
      miniDragRef.current = null;
      setNotice({
        kind: "ok",
        text:
          vars.list === "library"
            ? vars.id != null
              ? `Updated “${vars.name}” in the tool library — same window, no new copy. Swipe up on the orb for the tool and find it in the library any time.`
              : `Saved “${vars.name}” in the tool library. Swipe up on the orb for the tool and find it in the library any time.`
            : vars.id != null
              ? `Updated “${vars.name}” in the orb dock — same window, no new copy. Tap the orb to scroll your saved windows and bring it back any time.`
              : `Saved “${vars.name}” in the orb dock. Tap the orb to scroll your saved windows and bring it back any time.`,
      });
      if (voiceOnRef.current) {
        speakVoice(
          vars.list === "library"
            ? vars.id != null
              ? `Updated ${vars.name} in the tool library.`
              : `Saved ${vars.name} in the tool library.`
            : vars.id != null
              ? `Updated ${vars.name} in the orb dock.`
              : `Saved ${vars.name} in the orb dock.`,
        );
      }
    },
    onError: (e) => {
      dockSaveBusyRef.current = false;
      setNotice({
        kind: "err",
        text:
          e instanceof Error
            ? e.message
            : "Couldn't save that window to the dock.",
      });
    },
  });
  const saveDockMutateRef = useRef(saveDockMutation.mutate);
  saveDockMutateRef.current = saveDockMutation.mutate;

  /** Save the window currently on the canvas into the dock —
   *  into the list it was dropped on: "windows" for the orb,
   *  "library" for the tool. The drag drop passes the dock's
   *  current mode; a chat/voice order passes the list the user
   *  named — the local "save the window" command files it with
   *  the windows, and an agent pass's dockSave files it with
   *  whichever list the ask named ("save this to the dock" →
   *  windows, "save this to the tools" → library). */
  const saveWindowToDock = useCallback(
    (list: "windows" | "library") => {
      const cur = slotsRef.current;
      if (!cur.html && !cur.css && !cur.js) {
        setNotice({
          kind: "err",
          text: "The canvas is empty — there's no window to put away yet. Ask me to build something first.",
        });
        return;
      }
      if (dockSaveBusyRef.current) return;
      dockSaveBusyRef.current = true;
      saveDockMutateRef.current({
        name: dockWindowName(),
        slots: cur,
        // The thumbnail pre-generated when this window was
        // created — saving just stores the copy that has been
        // ready since the window first existed.
        thumb: windowThumbRef.current ?? deriveDockThumb(cur),
        // A window restored from the dock is linked to its row:
        // putting it away updates that row instead of saving a
        // second copy. A window that was never saved has no link
        // and saves as new.
        id: linkedDockRef.current?.id ?? null,
        list,
      });
    },
    [dockWindowName],
  );

  /** Restore a saved window from its JSON onto the canvas. The
   *  one exception: the window that is already open — restoring
   *  it is a no-op that says so. */
  const restoreDockWindow = useCallback(
    (entry: DockWindowEntry) => {
      // Every word this restore says — the notices and the
      // spoken line alike — uses the window's own title with
      // the dock status wrappers peeled off (see
      // cleanWindowName). A window saved before that peeling
      // existed can still carry "Restored “…”" wrappers in its
      // stored name, and reading the raw stored name back is
      // what made a retrieve chant "restored, restored,
      // restored" in the notice and out loud.
      const displayName =
        cleanWindowName(entry.name) || "Canvas window";
      let parsed: OverlaySlots | null = null;
      try {
        const p = JSON.parse(entry.slotsJson) as Partial<OverlaySlots>;
        if (
          typeof p.html === "string" &&
          typeof p.css === "string" &&
          typeof p.js === "string"
        ) {
          parsed = { html: p.html, css: p.css, js: p.js };
        }
      } catch {
        parsed = null;
      }
      if (!parsed) {
        setNotice({
          kind: "err",
          text: `“${displayName}” couldn't be read back from the dock — its saved data is damaged.`,
        });
        return;
      }
      // Tabs first: the window may already be open — on the
      // canvas, or waiting in the strip — and opening it again
      // never makes a second copy. openWindowAsTab links the
      // window to the dock row it came from (from here it IS
      // that saved window — edits update the row by themselves,
      // and putting it away updates the row too), and the row
      // already holds exactly these slots, so it starts out in
      // sync.
      const viaTabs = tabsApiRef.current?.openWindow({
        name: displayName,
        slots: parsed,
        dockWindowId: entry.id,
        libraryId: null,
        summary: `Restored “${displayName}” from the orb dock.`,
      });
      if (viaTabs === "full") {
        // The strip is full — the tab section already said so.
        return;
      }
      if (viaTabs === "active") {
        // The window on the canvas IS this saved window, slot
        // for slot — the one exception, it never needed saving.
        closeDock();
        setNotice({
          kind: "ok",
          text: `“${displayName}” is already open on the canvas — that's the one exception, it never needed saving.`,
        });
        return;
      }
      if (viaTabs === "switched") {
        closeDock();
        setNotice({
          kind: "ok",
          text: `“${displayName}” was already open in a tab — switched to it.`,
        });
        if (voiceOnRef.current) {
          speakVoice(`${displayName} is back on the canvas.`);
        }
        return;
      }
      if (viaTabs !== "opened") {
        // The tab strip's handle isn't filled in yet — the
        // plain single-window restore.
        setSlots(parsed);
        restoredNameRef.current = {
          name: displayName,
          slots: parsed,
        };
        setDockLink({ id: entry.id, name: displayName });
        dockSyncedRef.current = parsed;
        persistSlots(
          parsed,
          `Restored “${displayName}” from the orb dock.`,
        );
      }
      closeDock();
      setNotice({
        kind: "ok",
        text: `“${displayName}” is back on the canvas.`,
      });
      if (voiceOnRef.current) {
        speakVoice(`${displayName} is back on the canvas.`);
      }
    },
    [persistSlots, closeDock, setDockLink],
  );

  const deleteDockMutation = useMutation({
    mutationFn: async (id: number) => api.deleteDockWindow({ id }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["dockWindows"] });
    },
    onError: () => {
      setNotice({
        kind: "err",
        text: "Couldn't delete that saved window. Try again.",
      });
    },
  });

  /** Persist a thumbnail change the agent made in a pass: the
   *  pass named the saved window and its complete new thumbnail
   *  (glyph, color, animation) — this writes it to the dock
   *  row, and the saved-window card wears it from then on. */
  const updateThumbMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      glyph: string;
      color: string;
      anim: string;
    }) => {
      const anim = (
        [...DOCK_ANIMS, "none"].includes(vars.anim as DockAnim)
          ? vars.anim
          : "pulse"
      ) as DockAnim | "none";
      return api.updateDockWindowThumb({
        id: vars.id,
        thumbGlyph: vars.glyph,
        thumbColor: vars.color,
        thumbAnim: anim,
      });
    },
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["dockWindows"] });
      const entry = dockWindowsRef.current.find((w) => w.id === vars.id);
      setNotice({
        kind: "ok",
        text: entry
          ? `New thumbnail on “${cleanWindowName(entry.name)}” — it's wearing ${vars.glyph} now.`
          : "Thumbnail changed.",
      });
    },
    onError: (e) => {
      setNotice({
        kind: "err",
        text:
          e instanceof Error
            ? e.message
            : "Couldn't change that thumbnail. Try again.",
      });
    },
  });
  const updateThumbRef = useRef(updateThumbMutation.mutate);
  updateThumbRef.current = updateThumbMutation.mutate;

  /** The automatic dock sync: write a linked window's current
   *  slots back to its dock row — silently, in the background.
   *  No notice on success (the edit itself already announced
   *  itself; the dock card just quietly wears the window as it
   *  now stands). On failure the link is dropped: the likeliest
   *  cause is the row being erased from the dock while its
   *  window was open on the canvas, and a dead link must not
   *  keep failing — the window simply becomes an unsaved one
   *  again, and putting it away then files it as new. */
  const syncDockMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      name: string;
      slots: OverlaySlots;
      thumb: DockThumb;
    }) =>
      api.updateDockWindow({
        id: vars.id,
        name: vars.name,
        slotsJson: JSON.stringify(vars.slots),
        thumbGlyph: vars.thumb.glyph,
        thumbColor: vars.thumb.color,
        thumbAnim: vars.thumb.anim,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["dockWindows"] });
    },
    onError: () => {
      setDockLink(null);
      dockSyncedRef.current = null;
    },
  });
  const syncDockMutateRef = useRef(syncDockMutation.mutate);
  syncDockMutateRef.current = syncDockMutation.mutate;

  // While the canvas window is linked to a dock row, the dock
  // file updates BY ITSELF: any change to the slots — an agent
  // pass editing the window, the user's own edits in the code
  // panel — is written back to the row, debounced like the
  // canvas-memory persist so typing doesn't save per keystroke.
  // The user never has to put the window back into the dock for
  // an edit to land; putting it away is only how a brand-new
  // window is saved the first time. The row keeps the window's
  // own title (the link's name) — an edit never renames the
  // window — while its thumbnail is the current pre-generated
  // one, so the card always shows the window as it stands. The
  // link ends when the canvas empties: the window was put away,
  // erased, or cleared, and whatever is built next is a new
  // window.
  useEffect(() => {
    const link = linkedDockRef.current;
    if (!link) return;
    if (!slots.html && !slots.css && !slots.js) {
      setDockLink(null);
      dockSyncedRef.current = null;
      return;
    }
    const synced = dockSyncedRef.current;
    if (
      synced &&
      synced.html === slots.html &&
      synced.css === slots.css &&
      synced.js === slots.js
    ) {
      return;
    }
    const t = window.setTimeout(() => {
      const curLink = linkedDockRef.current;
      const cur = slotsRef.current;
      if (!curLink || curLink.id !== link.id) return;
      if (!cur.html && !cur.css && !cur.js) return;
      const last = dockSyncedRef.current;
      if (
        last &&
        last.html === cur.html &&
        last.css === cur.css &&
        last.js === cur.js
      ) {
        return;
      }
      dockSyncedRef.current = cur;
      syncDockMutateRef.current({
        id: curLink.id,
        name: curLink.name,
        slots: cur,
        thumb: windowThumbRef.current ?? deriveDockThumb(cur),
      });
    }, 1200);
    return () => window.clearTimeout(t);
  }, [slots, setDockLink]);

  /** Carry out a pass's dock answers: a thumbnail change for a
   *  saved window the user asked for, opening a saved window
   *  the user asked for by its thumbnail title — the restore
   *  reuses the exact tap path, saved JSON and all — and/or
   *  saving the CURRENT canvas window into the dock list the
   *  user named ("save this to the dock" → the saved-windows
   *  list; "save this to the tools" / "save this to the tool
   *  library" → the library), which goes through the exact
   *  same save as the manual drag into the orb or the tool. */
  const applyDockResult = useCallback(
    (data: {
      dockThumb: {
        id: number;
        glyph: string;
        color: string;
        anim: string;
      } | null;
      dockOpenId: number | null;
      dockSave: { list: "windows" | "library" } | null;
    }) => {
      if (data.dockThumb) {
        updateThumbRef.current(data.dockThumb);
      }
      if (data.dockOpenId != null) {
        const entry = dockWindowsRef.current.find(
          (w) => w.id === data.dockOpenId,
        );
        if (entry) restoreDockWindow(entry);
      }
      if (data.dockSave) {
        saveWindowToDock(data.dockSave.list);
      }
    },
    [restoreDockWindow, saveWindowToDock],
  );

  // ---- Autonomous tab chains: the delegation registry ----
  // Chains the agent (or the user) delegated and that are
  // still working (see TabChain). State, not just a ref: the
  // tab strip badges an armed tab ("→📝") so the delegation
  // is visible while it runs, and the handoff animation state
  // rides beside it. Apps open and close on their own as the
  // chain needs them: the worker tab opens when delegated
  // (and shrinks to a widget while it works — the Timer's own
  // doing), the receiving tab opens only when the result is
  // ready, and the worker minimizes into the strip as it
  // hands off.
  const [pendingChains, setPendingChains] = useState<TabChain[]>([]);
  const pendingChainsRef = useRef<TabChain[]>(pendingChains);
  pendingChainsRef.current = pendingChains;
  const chainIdSeqRef = useRef(0);
  /** The minimize-and-handoff moment on stage: the worker's
   *  card shrinking down into its tab, then the packet chip
   *  naming where the result went. */
  const [chainAnim, setChainAnim] = useState<{
    phase: "minimizing" | "handoff";
    sourceName: string;
    sourceGlyph: string;
    targetName: string;
    targetGlyph: string;
  } | null>(null);
  /** The tab that just handed off — its strip tab flashes a
   *  ✓ so the eye can follow where the worker went. */
  const [chainDoneTabId, setChainDoneTabId] = useState<string | null>(null);
  /** The note-and-proof notification (see ProofNotice): up
   *  the moment a chained timer's handoff lands, gone by tap
   *  or on its own timer — either way it minimizes into the
   *  pin on the note, never taking the proof with it. */
  const [proofNotice, setProofNotice] = useState<ProofNotice | null>(null);
  const proofNoticeTimerRef = useRef<number | null>(null);
  const dismissProofNotice = useCallback(() => {
    if (proofNoticeTimerRef.current != null) {
      window.clearTimeout(proofNoticeTimerRef.current);
      proofNoticeTimerRef.current = null;
    }
    setProofNotice(null);
  }, []);
  const showProofNotice = useCallback(
    (notice: ProofNotice) => {
      if (proofNoticeTimerRef.current != null) {
        window.clearTimeout(proofNoticeTimerRef.current);
      }
      setProofNotice(notice);
      // Notification manners: it stays long enough to read and
      // look at the proof, then minimizes itself into the pin
      // on the note.
      proofNoticeTimerRef.current = window.setTimeout(() => {
        proofNoticeTimerRef.current = null;
        setProofNotice((cur) => (cur?.id === notice.id ? null : cur));
      }, 15_000);
    },
    [],
  );
  /** startCamera, forward-referenced: the chain handoff (above
   *  startCamera's definition) may need to wake the camera for
   *  the proof photo when the chained timer finishes. */
  const startCameraRef = useRef<
    ((opts?: { keepChat?: boolean }) => Promise<void>) | null
  >(null);
  /** Direct the scripted proof lens, forward-referenced the
   *  same way: when a script names 'selfie' or 'rear', the
   *  lens is set ahead of time — a live camera on the other
   *  lens flips as the timer starts, a camera that is off is
   *  pointed at the scripted lens so the wake-up snap at the
   *  finish uses it. A picked photo/video feed is never
   *  hijacked. */
  const prepareProofCameraRef = useRef<
    ((camera: "selfie" | "rear" | "current") => void) | null
  >(null);

  const registerChain = useCallback((chain: Omit<TabChain, "id">) => {
    chainIdSeqRef.current += 1;
    const full: TabChain = {
      ...chain,
      id: `chain-${Date.now().toString(36)}-${chainIdSeqRef.current}`,
    };
    // One chain per source app: re-delegating replaces it.
    setPendingChains((prev) => [
      ...prev.filter((c) => c.sourceAppId !== chain.sourceAppId),
      full,
    ]);
    return full;
  }, []);

  const disarmChain = useCallback((sourceAppId: string): boolean => {
    const had = pendingChainsRef.current.some(
      (c) => c.sourceAppId === sourceAppId,
    );
    if (had) {
      setPendingChains((prev) =>
        prev.filter((c) => c.sourceAppId !== sourceAppId),
      );
    }
    return had;
  }, []);

  /** Open a library app onto the canvas: its slots go up
   *  exactly like a restored dock window, but a library app is
   *  built in — it is never linked to a dock row, so any dock
   *  link the previous window held is dropped first (its edits
   *  must never sync into a saved window). If the app is
   *  already the thing on the canvas (its control surface is
   *  live), opening it again is a no-op that says so — reopening
   *  would wipe what the user is doing in it (a note half-typed,
   *  a timer mid-count). */
  const openLibraryApp = useCallback(
    (app: LibraryApp, opts?: { quiet?: boolean }): boolean => {
      const live = (
        ovRootRef.current as unknown as {
          __lib?: { id: string };
        } | null
      )?.__lib;
      if (live && live.id === app.id) {
        closeDock();
        if (!opts?.quiet) {
          setNotice({
            kind: "ok",
            text: `“${app.name}” is already open on the canvas.`,
          });
        }
        return true;
      }
      // Tabs first: the app may already be open in a tab —
      // switching to that tab keeps the window the user has
      // been using instead of replacing the canvas with a
      // fresh copy, and opening it fresh adds a tab rather
      // than evicting whatever is on the canvas now.
      const viaTabs = tabsApiRef.current?.openWindow({
        name: app.name,
        slots: app.slots,
        dockWindowId: null,
        libraryId: app.id,
        summary: `Opened “${app.name}” from the tool library.`,
      });
      if (viaTabs === "full") {
        // The strip is full — the tab section already said so.
        return false;
      }
      if (viaTabs === "active") {
        closeDock();
        if (!opts?.quiet) {
          setNotice({
            kind: "ok",
            text: `“${app.name}” is already open on the canvas.`,
          });
        }
        return true;
      }
      if (viaTabs === "switched") {
        closeDock();
        if (!opts?.quiet) {
          setNotice({
            kind: "ok",
            text: `“${app.name}” was already open in a tab — switched to it.`,
          });
          if (voiceOnRef.current) {
            speakVoice(`${app.name} is on the canvas.`);
          }
        }
        return true;
      }
      if (viaTabs !== "opened") {
        // The tab strip's handle isn't filled in yet — the
        // plain single-window open: a library app is never
        // linked to a dock row, so any link the previous
        // window held is dropped first.
        setDockLink(null);
        dockSyncedRef.current = null;
        setSlots(app.slots);
        restoredNameRef.current = { name: app.name, slots: app.slots };
        persistSlots(
          app.slots,
          `Opened “${app.name}” from the tool library.`,
        );
      }
      closeDock();
      if (!opts?.quiet) {
        setNotice({
          kind: "ok",
          text: `“${app.name}” is on the canvas — it's yours to use, and I can run it for you too.`,
        });
        if (voiceOnRef.current) {
          speakVoice(`${app.name} is on the canvas.`);
        }
      }
      return true;
    },
    [persistSlots, closeDock, setDockLink],
  );
  const openLibraryAppRef = useRef(openLibraryApp);
  openLibraryAppRef.current = openLibraryApp;

  /** Hand one library action to a library app's control
   *  surface (root.__lib.exec — every library app registers
   *  one). The app may have just been opened by the same pass,
   *  so this retries briefly while its script runs; the exec's
   *  own returned line becomes the notice (and is spoken when
   *  the ask was spoken — the caller handles that through the
   *  pass's voice slot; here the notice is the record). The
   *  displayed tab's root is tried first, then every other
   *  open tab's — a chain handoff works a background tab the
   *  same way. expectV waits for a chain-capable build of the
   *  app (a tab restored from before the chain existed gets
   *  refreshed to the current built-in slots first — see
   *  refreshLibraryTab — and the exec must not land on the
   *  old script in between). If no matching app surface shows
   *  up, the failure is said plainly instead of pretending
   *  the action landed. */
  const execLibraryAction = useCallback(
    (
      action: LibraryAction,
      opts?: {
        quiet?: boolean;
        expectV?: number;
        onDone?: (line: string) => void;
        onFail?: () => void;
      },
    ) => {
      const attempt = (left: number) => {
        const roots = [
          ovRootRef.current,
          ...[...ovRootsRef.current.values()].filter(
            (r) => r !== ovRootRef.current,
          ),
        ];
        for (const rootEl of roots) {
          const lib = (
            rootEl as unknown as {
              __lib?: {
                id: string;
                v?: number;
                exec: (a: LibraryAction) => string;
              };
            } | null
          )?.__lib;
          if (
            lib &&
            lib.id === action.appId &&
            (opts?.expectV == null || (lib.v ?? 1) >= opts.expectV)
          ) {
            try {
              const line = lib.exec(action);
              if (line && !opts?.quiet) {
                setNotice({ kind: "ok", text: line });
              }
              opts?.onDone?.(line ?? "");
            } catch {
              if (!opts?.quiet) {
                setNotice({
                  kind: "err",
                  text: "That app hit a snag carrying out the action — it's still open; try again.",
                });
              }
              opts?.onFail?.();
            }
            return;
          }
        }
        if (left > 0) {
          window.setTimeout(() => attempt(left - 1), 160);
          return;
        }
        if (!opts?.quiet) {
          setNotice({
            kind: "err",
            text: "That library app didn't come up, so the action didn't land. Open it from the tool library and try again.",
          });
        }
        opts?.onFail?.();
      };
      attempt(12);
    },
    [],
  );

  /** Bring a chain-pair app's tab up to the current built-in
   *  slots. Library tabs persist their slots, so a Timer or
   *  Notes tab opened before the chain existed would restore
   *  with the old script — no widget, no taskDone, no toggle.
   *  Operating the app through a chain (a delegated start, the
   *  handoff append) refreshes its tab to the current slots
   *  first; the exec then waits for the new build (expectV).
   *  Only the chain pair refreshes this way, and only on an
   *  operation that supersedes the tab's state anyway (a new
   *  countdown; a note append — Notes' text lives in
   *  localStorage and rides through). A plain open never
   *  refreshes: looking at a running timer must not reset it. */
  const refreshLibraryTab = useCallback((app: LibraryApp) => {
    if (app.id !== "timer" && app.id !== "notes") return;
    const tab = tabsRef.current.find((t) => t.libraryId === app.id);
    if (tab) {
      const cur =
        tab.id === activeTabIdRef.current ? slotsRef.current : tab.slots;
      if (
        cur.html === app.slots.html &&
        cur.css === app.slots.css &&
        cur.js === app.slots.js
      ) {
        return;
      }
      // Sync the refs in the same breath: the very next move
      // is usually opening this tab (the delegation, the
      // handoff), and the open reads tabsRef — a state-only
      // update would lose that race and switch to the stale
      // slots, leaving the exec waiting on a build that never
      // lands.
      const nextTabs = tabsRef.current.map((t) =>
        t.id === tab.id ? { ...t, slots: app.slots } : t,
      );
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
      if (tab.id === activeTabIdRef.current) {
        slotsRef.current = app.slots;
        setSlots(app.slots);
      }
      return;
    }
    // No tab tracks it, but the untracked canvas window IS
    // this app (restored from canvas memory): refresh in place.
    const cur = slotsRef.current;
    if (
      cur.html.includes(`data-lib-app="${app.id}"`) &&
      (cur.html !== app.slots.html ||
        cur.css !== app.slots.css ||
        cur.js !== app.slots.js)
    ) {
      slotsRef.current = app.slots;
      setSlots(app.slots);
    }
  }, []);

  /** Carry out a pass's library answers: opening a library app
   *  the user asked for by name (libraryOpenId), and/or
   *  operating a library app on the user's behalf
   *  (libraryAction — calculate this, set the timer, write this
   *  note, check the weather, play this video). An action opens
   *  its app first when the app isn't the live one, then the
   *  action is handed to the app's own control surface. An
   *  action carrying a chain script is a DELEGATION: the
   *  script is registered before the task starts, so the
   *  finish — in this tab or a background one — finds it and
   *  the foundation executes it exactly as written, with
   *  nobody carrying the message. */
  const applyLibraryResult = useCallback(
    (data: {
      libraryOpenId?: string | null;
      libraryAction?: LibraryAction | null;
    }) => {
      if (data.libraryAction) {
        const action = data.libraryAction;
        const app = LIBRARY_APPS.find((a) => a.id === action.appId);
        if (!app) return;
        // The chain delegation, when the pass made one: the
        // agent scripted the predetermined chain in JSON ahead
        // of time (action.chain), and the foundation registers
        // exactly that script — verified here again, so only a
        // script it can execute becomes a promise. The legacy
        // chainTo shorthand expands into the default script.
        // Anything else is dropped from the action rather than
        // registered. The scripted proof lens is directed now,
        // ahead of the countdown, so the finish-moment snap is
        // already on the right camera.
        let execAction = action;
        if (action.appId === "timer" && (action.chain || action.chainTo)) {
          const script =
            normalizeChainScript(action.chain, action.seconds) ??
            (action.chainTo === "notes" && action.seconds
              ? defaultChainScript({
                  seconds: action.seconds,
                  noteText: action.chainText?.trim()
                    ? `⏱️ Timer done — ${action.chainText.trim().replace(/\.+$/, "")}.`
                    : null,
                })
              : null);
          if (script) {
            registerChain({
              sourceAppId: "timer",
              targetAppId: "notes",
              script,
            });
            const proofCamera = scriptProofCamera(script);
            if (proofCamera) {
              prepareProofCameraRef.current?.(proofCamera);
            }
            const scriptSeconds = script.steps.find(
              (st) => st.app === "timer",
            )?.seconds;
            execAction = {
              ...action,
              ...(scriptSeconds != null
                ? { seconds: scriptSeconds }
                : {}),
              chain: script,
              chainTo: "notes",
              chainText: undefined,
            };
          } else {
            execAction = {
              ...action,
              chain: undefined,
              chainTo: undefined,
              chainText: undefined,
            };
          }
        } else if (action.chain || action.chainTo) {
          execAction = {
            ...action,
            chain: undefined,
            chainTo: undefined,
            chainText: undefined,
          };
        }
        // A delegated (or any operated) chain-pair task runs
        // on the current built-in code, never a stale restore.
        const chainPairOp =
          (app.id === "timer" &&
            (action.op === "start" ||
              action.op === "set" ||
              action.op === "stopwatch" ||
              action.op === "armChain")) ||
          (app.id === "notes" &&
            (action.op === "append" ||
              action.op === "note" ||
              action.op === "replace" ||
              action.op === "clear"));
        if (chainPairOp) refreshLibraryTab(app);
        const live = (
          ovRootRef.current as unknown as {
            __lib?: { id: string };
          } | null
        )?.__lib;
        if (!live || live.id !== action.appId) {
          openLibraryAppRef.current(app);
        }
        execLibraryAction(execAction, {
          ...(chainPairOp ? { expectV: app.id === "timer" ? 4 : 3 } : {}),
        });
        return;
      }
      if (data.libraryOpenId) {
        const app = LIBRARY_APPS.find((a) => a.id === data.libraryOpenId);
        if (app) openLibraryAppRef.current(app);
      }
    },
    [execLibraryAction, registerChain, refreshLibraryTab],
  );

  /** Erase the window from its icon: the × on the pinched-small
   *  icon card — the same erase concept as the × on a saved
   *  window inside the dock, applied to the window that is
   *  still on the canvas. The window is discarded, NOT saved:
   *  the slots clear as an explicit empty (so the empty canvas
   *  is what persists), the machine closes, and the window is
   *  gone — the user never has to ask for it to be removed. */
  const eraseIconWindow = useCallback(() => {
    const name = dockWindowName();
    // Erasing closes the window's tab too: the most recently
    // used other tab takes the canvas when there is one. The
    // tab section does that swap; without a tab tracking the
    // window, the plain explicit clear below is the same
    // erase the single window always had.
    const viaTabs = tabsApiRef.current?.closeActiveTab({
      summary: `Erased “${name}” from its icon.`,
    });
    if (!viaTabs) {
      explicitEmptySaveRef.current = true;
      setSlots(EMPTY_SLOTS);
      persistSlots(EMPTY_SLOTS, `Erased “${name}” from its icon.`);
    }
    closeDock();
    setNotice({
      kind: "ok",
      text: `Erased “${name}” — gone for good; it was never saved to the dock.`,
    });
    if (voiceOnRef.current) {
      speakVoice(`Erased ${name}.`);
    }
  }, [dockWindowName, persistSlots, closeDock]);

  // ---- The tab strip ----
  // The state and operations behind the strip under the stage
  // (see CanvasTab above for the model). The live `slots` state
  // IS the active tab's window — every existing system (agent
  // passes, the dock link, the canvas memory) keeps working on
  // it untouched — and each inactive tab holds its own
  // snapshot, kept current by the sync effect below while its
  // tab is active. Every tab's window stays mounted and
  // running in its own TabOverlay (background tabs hidden and
  // inert, never torn down), so switching is only a change of
  // which window is displayed: the new active tab's snapshot
  // goes into the live slots (identical to what its overlay
  // already holds, so its script does not re-run), its dock
  // link becomes THE dock link, and the canvas memory persist
  // carries it from there.
  const [tabs, setTabs] = useState<CanvasTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const tabsRef = useRef<CanvasTab[]>(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef<string | null>(activeTabId);
  activeTabIdRef.current = activeTabId;
  // Most-recently-used order of tab ids (last = most recent):
  // closing the active tab hands the canvas to the tab the
  // user was on just before it, not to a random neighbor.
  const tabMruRef = useRef<string[]>([]);
  const tabsRestoredRef = useRef(false);
  const tabSeqRef = useRef(0);

  // ovRootRef always names the DISPLAYED window's root (the
  // library control surfaces and the composite snapshot act
  // on that one); background roots stay reachable only
  // through their own scripts. With no tab tracking the
  // canvas yet, the untracked window renders under the
  // "__canvas" id and is the displayed one.
  useEffect(() => {
    ovRootRef.current =
      ovRootsRef.current.get(activeTabId ?? "__canvas") ?? null;
  }, [activeTabId, tabs]);

  const canvasTabsQuery = useQuery({
    queryKey: ["canvasTabs"],
    queryFn: () => api.getCanvasTabs({}),
  });
  const saveTabsMutation = useMutation({
    mutationFn: async (vars: {
      tabs: CanvasTab[];
      activeTabId: string | null;
    }) =>
      api.saveCanvasTabs({
        tabs: vars.tabs.map((t) => ({
          id: t.id,
          name: t.name,
          slots: t.slots,
          dockWindowId: t.dockWindowId,
          libraryId: t.libraryId,
        })),
        activeTabId: vars.activeTabId,
      }),
    onError: () => {
      // Tab persistence is best-effort: the live strip keeps
      // working either way — the open tabs just may not all
      // come back on the next open.
    },
  });
  const saveTabsMutateRef = useRef(saveTabsMutation.mutate);
  saveTabsMutateRef.current = saveTabsMutation.mutate;

  const newTabId = useCallback(() => {
    tabSeqRef.current += 1;
    return `tab-${Date.now().toString(36)}-${tabSeqRef.current}`;
  }, []);

  const touchTabMru = useCallback((id: string) => {
    tabMruRef.current = [
      ...tabMruRef.current.filter((x) => x !== id),
      id,
    ];
  }, []);

  /** Put a tab's window on the canvas as the active window:
   *  its snapshot becomes the live slots, its dock link
   *  becomes the dock link, and the canvas memory takes it
   *  from there — the exact state a single window used to be
   *  restored into. */
  const activateTab = useCallback(
    (tab: CanvasTab, summary?: string) => {
      activeTabIdRef.current = tab.id;
      setActiveTabId(tab.id);
      touchTabMru(tab.id);
      setWindowIsIcon(false);
      setMiniDrag(null);
      miniDragRef.current = null;
      setSlots(tab.slots);
      if (tab.dockWindowId != null) {
        setDockLink({ id: tab.dockWindowId, name: tab.name });
        dockSyncedRef.current = tab.slots;
      } else {
        setDockLink(null);
        dockSyncedRef.current = null;
      }
      restoredNameRef.current =
        tab.dockWindowId != null || tab.libraryId != null
          ? { name: tab.name, slots: tab.slots }
          : null;
      persistSlots(tab.slots, summary);
    },
    [persistSlots, setDockLink, touchTabMru],
  );

  /** Switch the canvas to another open tab. The outgoing tab
   *  keeps the window exactly as it stands — its snapshot has
   *  been kept current by the sync effect all along. */
  const switchTab = useCallback(
    (id: string) => {
      if (id === activeTabIdRef.current) return;
      const tab = tabsRef.current.find((t) => t.id === id);
      if (!tab) return;
      activateTab(tab);
      setNotice({
        kind: "ok",
        text: `Switched to “${tab.name}” — the other tabs stay open and keep running in the background.`,
      });
    },
    [activateTab],
  );

  /** Open a window as a tab (the dock restore and library open
   *  paths come through here): a window already on the canvas
   *  is "active" (its tab just takes up the identity), a window
   *  already open in another tab is "switched" to, anything
   *  else opens as a new tab — the current window is NOT
   *  closed or replaced, it stays in its own tab. */
  const openWindowAsTab = useCallback(
    (w: {
      name: string;
      slots: OverlaySlots;
      dockWindowId: number | null;
      libraryId: string | null;
      summary?: string;
    }): "active" | "switched" | "opened" | "full" => {
      const cur = slotsRef.current;
      if (
        (cur.html || cur.css || cur.js) &&
        cur.html === w.slots.html &&
        cur.css === w.slots.css &&
        cur.js === w.slots.js
      ) {
        // Already the window on the canvas: stamp the identity
        // onto the tab tracking it (or start tracking it now),
        // and take up the dock link for a dock window.
        const activeId = activeTabIdRef.current;
        if (activeId) {
          setTabs((prev) =>
            prev.map((t) =>
              t.id === activeId
                ? {
                    ...t,
                    name: w.name,
                    dockWindowId: w.dockWindowId,
                    libraryId: w.libraryId,
                  }
                : t,
            ),
          );
        } else {
          const tab: CanvasTab = {
            id: newTabId(),
            name: w.name,
            slots: w.slots,
            dockWindowId: w.dockWindowId,
            libraryId: w.libraryId,
          };
          setTabs((prev) => [...prev, tab]);
          activeTabIdRef.current = tab.id;
          setActiveTabId(tab.id);
          touchTabMru(tab.id);
        }
        if (w.dockWindowId != null) {
          setDockLink({ id: w.dockWindowId, name: w.name });
          dockSyncedRef.current = w.slots;
        }
        return "active";
      }
      const existing = tabsRef.current.find(
        (t) =>
          (w.dockWindowId != null &&
            t.dockWindowId === w.dockWindowId) ||
          (w.libraryId != null && t.libraryId === w.libraryId),
      );
      if (existing) {
        activateTab(existing, w.summary);
        return "switched";
      }
      if (tabsRef.current.length >= 12) {
        setNotice({
          kind: "err",
          text: "That's 12 tabs open already — close one in the strip first, then open this.",
        });
        return "full";
      }
      const tab: CanvasTab = {
        id: newTabId(),
        name: w.name,
        slots: w.slots,
        dockWindowId: w.dockWindowId,
        libraryId: w.libraryId,
      };
      setTabs((prev) => [...prev, tab]);
      activateTab(tab, w.summary);
      return "opened";
    },
    [activateTab, newTabId, setDockLink, touchTabMru],
  );

  /** Close the ACTIVE tab: its window leaves the canvas, the
   *  most recently used remaining tab takes its place, and
   *  when none is left the canvas empties (an explicit clear,
   *  so the empty canvas is what persists). */
  const closeActiveTab = useCallback(
    (opts?: { summary?: string }): boolean => {
      const activeId = activeTabIdRef.current;
      if (!activeId) return false;
      const rest = tabsRef.current.filter((t) => t.id !== activeId);
      tabMruRef.current = tabMruRef.current.filter(
        (id) => id !== activeId,
      );
      setTabs(rest);
      if (rest.length === 0) {
        activeTabIdRef.current = null;
        setActiveTabId(null);
        setDockLink(null);
        dockSyncedRef.current = null;
        restoredNameRef.current = null;
        setWindowIsIcon(false);
        explicitEmptySaveRef.current = true;
        setSlots(EMPTY_SLOTS);
        persistSlots(EMPTY_SLOTS, opts?.summary);
        return true;
      }
      const nextId = tabMruRef.current[tabMruRef.current.length - 1];
      const next =
        rest.find((t) => t.id === nextId) ?? rest[rest.length - 1];
      if (!next) return true;
      activateTab(next);
      // The close still gets its build-log line (a put-away, an
      // erase) even though another window now holds the canvas.
      if (opts?.summary) persistSlots(next.slots, opts.summary);
      return true;
    },
    [activateTab, persistSlots, setDockLink],
  );

  /** Close one tab from its × in the strip. Closing a
   *  background tab just removes it — the canvas never
   *  flickers; closing the active one hands the canvas over
   *  like any other close. */
  const closeTab = useCallback(
    (id: string) => {
      const tab = tabsRef.current.find((t) => t.id === id);
      if (!tab) return;
      // Closing the worker tab withdraws its delegation —
      // a closed tab cannot finish or hand off.
      if (tab.libraryId) disarmChain(tab.libraryId);
      if (id === activeTabIdRef.current) {
        closeActiveTab();
      } else {
        tabMruRef.current = tabMruRef.current.filter((x) => x !== id);
        setTabs((prev) => prev.filter((t) => t.id !== id));
      }
      setNotice({
        kind: "ok",
        text: `Closed “${tab.name}”.`,
      });
    },
    [closeActiveTab, disarmChain],
  );

  /** The strip's + button: a fresh blank tab. The current
   *  window stays open in its own tab — the blank canvas is
   *  where the next thing gets built. */
  const openNewTab = useCallback(() => {
    if (tabsRef.current.length >= 12) {
      setNotice({
        kind: "err",
        text: "That's 12 tabs open already — close one in the strip first.",
      });
      return;
    }
    const tab: CanvasTab = {
      id: newTabId(),
      name: "New window",
      slots: EMPTY_SLOTS,
      dockWindowId: null,
      libraryId: null,
    };
    setTabs((prev) => [...prev, tab]);
    activateTab(tab);
    setNotice({
      kind: "ok",
      text: "New tab — a blank window. Ask me to build something in it; your other windows stay open in the strip.",
    });
  }, [activateTab, newTabId]);

  /** Step to the next tab in the strip (voice: "next tab"). */
  const cycleTab = useCallback(() => {
    const list = tabsRef.current;
    if (list.length < 2) return;
    const idx = list.findIndex((t) => t.id === activeTabIdRef.current);
    const next = list[(idx + 1) % list.length];
    if (next) switchTab(next.id);
  }, [switchTab]);

  /** Forget every tab (the canvas memory was wiped). */
  const clearAllTabs = useCallback(() => {
    setTabs([]);
    activeTabIdRef.current = null;
    setActiveTabId(null);
    tabMruRef.current = [];
    setPendingChains([]);
  }, []);

  // Fill in the forward handle the dock / library code calls.
  useEffect(() => {
    tabsApiRef.current = {
      openWindow: openWindowAsTab,
      closeActiveTab,
      clearAllTabs,
    };
  }, [openWindowAsTab, closeActiveTab, clearAllTabs]);

  // The live window IS the active tab: while a tab is active,
  // every change to the slots (an agent pass, the user's own
  // code edits) lands in that tab's snapshot, so switching
  // away and back finds the window exactly as it was left. An
  // agent-built tab also takes the newest build's name as its
  // window gets built up; dock and library tabs keep the name
  // they were opened with.
  useEffect(() => {
    const id = activeTabIdRef.current;
    if (!id) return;
    setTabs((prev) => {
      const t = prev.find((x) => x.id === id);
      if (!t) return prev;
      if (
        t.slots.html === slots.html &&
        t.slots.css === slots.css &&
        t.slots.js === slots.js
      ) {
        return prev;
      }
      const name =
        t.dockWindowId == null && t.libraryId == null
          ? dockWindowName() || t.name
          : t.name;
      return prev.map((x) =>
        x.id === id ? { ...x, slots, name } : x,
      );
    });
  }, [slots, dockWindowName]);

  // The active tab's dock identity follows THE dock link: the
  // link is the one the single window used to hold, and the
  // tab it belongs to is whichever tab is active while it
  // lives (a restore stamps it, an erase drops it).
  useEffect(() => {
    const id = activeTabId;
    if (!id) return;
    const linkId = linkedDock?.id ?? null;
    setTabs((prev) => {
      const t = prev.find((x) => x.id === id);
      if (!t || t.dockWindowId === linkId) return prev;
      return prev.map((x) =>
        x.id === id ? { ...x, dockWindowId: linkId } : x,
      );
    });
  }, [linkedDock, activeTabId]);

  // Restore the strip on load: the saved tabs come back, and
  // the active tab's window goes on the canvas. The tabs are
  // the authority on which window is up — they are saved
  // together with the canvas memory, so the two normally
  // agree, and this settles any disagreement in the tabs'
  // favor (the canvas memory is then re-saved from the tab).
  // The tab's dock link is taken up directly, so the canvas
  // memory's own re-link pass leaves it alone.
  useEffect(() => {
    if (tabsRestoredRef.current) return;
    const data = canvasTabsQuery.data;
    if (!data) return;
    tabsRestoredRef.current = true;
    if (data.tabs.length === 0) return;
    const stored: CanvasTab[] = data.tabs.map((t) => ({
      id: t.id,
      name: t.name,
      slots: t.slots,
      dockWindowId: t.dockWindowId,
      libraryId: t.libraryId,
    }));
    setTabs(stored);
    const active =
      stored.find((t) => t.id === data.activeTabId) ??
      stored[stored.length - 1];
    if (!active) return;
    tabMruRef.current = [
      ...stored.filter((t) => t.id !== active.id).map((t) => t.id),
      active.id,
    ];
    dockRelinkRef.current = true;
    activeTabIdRef.current = active.id;
    setActiveTabId(active.id);
    setSlots(active.slots);
    if (active.dockWindowId != null) {
      setDockLink({ id: active.dockWindowId, name: active.name });
      dockSyncedRef.current = active.slots;
    } else {
      setDockLink(null);
      dockSyncedRef.current = null;
    }
    restoredNameRef.current =
      active.dockWindowId != null || active.libraryId != null
        ? { name: active.name, slots: active.slots }
        : null;
    lastPersistedRef.current = active.slots;
    persistSlots(active.slots);
  }, [canvasTabsQuery.data, persistSlots, setDockLink]);

  // A window on the canvas with no tab tracking it — the
  // canvas memory restored one on load, before the strip woke
  // (or the strip was wiped while a window stood): give it a
  // tab, named and linked the way the window itself stands.
  useEffect(() => {
    if (!tabsRestoredRef.current) return;
    if (activeTabIdRef.current) return;
    if (!slots.html && !slots.css && !slots.js) return;
    const link = linkedDockRef.current;
    const tab: CanvasTab = {
      id: newTabId(),
      name: link?.name ?? (dockWindowName() || "Canvas window"),
      slots,
      dockWindowId: link?.id ?? null,
      libraryId: null,
    };
    setTabs((prev) => [...prev, tab]);
    activeTabIdRef.current = tab.id;
    setActiveTabId(tab.id);
    touchTabMru(tab.id);
  }, [slots, dockWindowName, newTabId, touchTabMru]);

  // Persist the strip (debounced — the active window's code
  // can change per keystroke in the code panel) so the open
  // tabs come back on the next open.
  useEffect(() => {
    if (!tabsRestoredRef.current) return;
    const t = window.setTimeout(() => {
      saveTabsMutateRef.current({
        tabs: tabsRef.current,
        activeTabId: activeTabIdRef.current,
      });
    }, 900);
    return () => window.clearTimeout(t);
  }, [tabs, activeTabId]);

  // ---- The chain handoff: proof, minimize, transfer ----
  /** Snap the chain's evidence: one still off the LIVE camera,
   *  exactly as it stands this moment. A picked photo/video
   *  feed is not evidence and is never photographed as if it
   *  were; no live frame, no photo (the caller says so). The
   *  selfie camera's shot is flipped to match the mirrored
   *  preview the user was looking at. */
  const captureProofPhoto = useCallback(
    (
      atFinish = false,
      expectedFacing?: "user" | "environment",
    ): ChainProofPhoto | null => {
      if (sourceRef.current !== "camera") return null;
      // The script named a lens: a frame off the other one is
      // not the proof that was scripted, so it doesn't count.
      if (expectedFacing && facingRef.current !== expectedFacing) {
        return null;
      }
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) {
        return null;
      }
      const scale = Math.min(1, 1024 / video.videoWidth);
      const out = document.createElement("canvas");
      out.width = Math.max(8, Math.round(video.videoWidth * scale));
      out.height = Math.max(8, Math.round(video.videoHeight * scale));
      const octx = out.getContext("2d");
      if (!octx) return null;
      try {
        if (facingRef.current === "user") {
          octx.translate(out.width, 0);
          octx.scale(-1, 1);
        }
        octx.drawImage(video, 0, 0, out.width, out.height);
      } catch {
        return null;
      }
      const dataUrl = out.toDataURL("image/jpeg", 0.82);
      const base64 = dataUrl.split(",")[1];
      if (!base64) return null;
      return {
        id: `proof-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 8)}`,
        dataUrl,
        base64,
          facingLabel: facingRef.current === "user" ? "selfie" : "rear",
          capturedClock: new Date().toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          }),
          atFinish,
      };
    },
    [],
  );

  /** Get the proof photo for a finished chain, or the honest
   *  reason there isn't one — executing the script's camera
   *  step exactly: 'current' snaps whichever lens is live;
   *  'selfie'/'rear' snap that lens (directed ahead of time
   *  when the chain was registered, so it is normally already
   *  live; if the user flipped mid-countdown, the foundation
   *  flips back and the shot is captioned honestly as right
   *  after). Live camera: snapped in the same moment the
   *  timer finished. Camera off: the chain wakes it on the
   *  scripted lens (arming the chain asked for the photo) and
   *  waits a few seconds for a real frame. A picked
   *  photo/video feed is never hijacked — the note records
   *  that no proof was taken, and why. */
  const obtainProofPhoto = useCallback(
    async (
      camera: "selfie" | "rear" | "current",
    ): Promise<{
      photo: ChainProofPhoto | null;
      reason: string | null;
    }> => {
      const expectedFacing =
        camera === "selfie"
          ? ("user" as const)
          : camera === "rear"
            ? ("environment" as const)
            : undefined;
      const immediate = captureProofPhoto(true, expectedFacing);
      if (immediate) return { photo: immediate, reason: null };
      if (sourceRef.current === "photo" || sourceRef.current === "video") {
        return {
          photo: null,
          reason: `the camera wasn't live — a picked ${sourceRef.current} was the feed`,
        };
      }
      if (sourceRef.current === "camera") {
        // Live but no usable frame yet: warming up, or on the
        // other lens from the one scripted — direct it and
        // give it a beat.
        prepareProofCameraRef.current?.(camera);
        for (let i = 0; i < 18; i++) {
          await new Promise((r) => window.setTimeout(r, 200));
          const shot = captureProofPhoto(false, expectedFacing);
          if (shot) return { photo: shot, reason: null };
          if (camErrorRef.current) break;
        }
        return { photo: null, reason: "the camera never gave a frame" };
      }
      // Camera off: point it at the scripted lens, wake it
      // for the proof, chat kept.
      prepareProofCameraRef.current?.(camera);
      void startCameraRef.current?.({ keepChat: true });
      for (let i = 0; i < 18; i++) {
        await new Promise((r) => window.setTimeout(r, 200));
        const shot = captureProofPhoto(false, expectedFacing);
        if (shot) return { photo: shot, reason: null };
        if (camErrorRef.current) break;
      }
      return {
        photo: null,
        reason: "the camera was off and couldn't be started for the photo",
      };
    },
    [captureProofPhoto],
  );

  // A tab reported its little task complete (api.taskDone).
  // With no chain delegated to it, nothing happens — the tab
  // just finished, as tabs always have. With a chain, the
  // evidence is snapped in the same moment, the worker
  // MINIMIZES ITSELF (its card shrinks down into its tab in
  // the strip, ✓-badged, exactly where a minimized window
  // belongs), the receiving tab opens on its own — it was not
  // opened before it was needed — and the result lands in it
  // with the proof photo pinned to the note. Note and image
  // display at once, delivered like a notification, while the
  // photo saves into captures storage behind the pin. Nobody
  // carried the message: the registry held the delegation,
  // the report carried the result, this is the transfer.
  const handleTaskDone = useCallback(
    (tabId: string, report: TaskDoneReport) => {
      const chain = pendingChainsRef.current.find(
        (c) => c.sourceAppId === report.appId,
      );
      if (!chain) return;
      // The delegation is spent the moment it fires — a
      // second report can never hand off twice.
      setPendingChains((prev) => prev.filter((c) => c.id !== chain.id));
      const sourceApp = LIBRARY_APPS.find((a) => a.id === chain.sourceAppId);
      const targetApp = LIBRARY_APPS.find((a) => a.id === chain.targetAppId);
      if (!sourceApp || !targetApp) return;
      // Execute the script exactly as written. Evidence
      // first, in the finish moment itself — before the
      // minimize beat, before Notes opens — but only when the
      // script calls for a proof photo; a script with no
      // camera step (or camera: 'off') takes none. (If the
      // camera has to wake, this runs alongside the minimize.)
      const script = chain.script;
      const proofCamera = scriptProofCamera(script);
      const proofPromise: Promise<{
        photo: ChainProofPhoto | null;
        reason: string | null;
      }> = proofCamera
        ? obtainProofPhoto(proofCamera)
        : Promise.resolve({ photo: null, reason: null });
      const sourceTab =
        tabsRef.current.find((t) => t.id === tabId) ??
        tabsRef.current.find((t) => t.libraryId === chain.sourceAppId);
      const wasActive =
        sourceTab != null && sourceTab.id === activeTabIdRef.current;
      if (sourceTab) setChainDoneTabId(sourceTab.id);
      setChainAnim({
        phase: wasActive ? "minimizing" : "handoff",
        sourceName: sourceApp.name,
        sourceGlyph: sourceApp.glyph,
        targetName: targetApp.name,
        targetGlyph: targetApp.glyph,
      });
      // What the receiving tab writes down is the script's
      // notes step, exactly as written ahead of time. Only a
      // script that left the line blank gets the foundation's
      // own result line, composed from the purpose and the
      // completed task's facts.
      const secs = Math.max(1, Math.round(report.seconds ?? 0));
      const dur =
        secs < 60
          ? `${secs} second${secs === 1 ? "" : "s"}`
          : secs % 60 === 0
            ? `${secs / 60} minute${secs === 60 ? "" : "s"}`
            : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
      const clock = new Date().toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
      });
      const scriptedNote = script.steps.find(
        (st) => st.app === "notes",
      )?.text;
      const noteLine =
        scriptedNote ??
        (script.purpose
          ? `⏱️ Timer done (${dur}) — ${script.purpose.replace(/\.+$/, "")}.`
          : `⏱️ Timer finished — ${dur} countdown done at ${clock}.`);
      const handoff = async () => {
        // The worker gets its minimize beat while the proof
        // photo is taken; whichever takes longer sets the pace,
        // and the note is never stranded waiting on a camera
        // (obtainProofPhoto caps its own wait).
        const [{ photo, reason }] = await Promise.all([
          proofPromise,
          new Promise((r) =>
            window.setTimeout(r, wasActive ? 760 : 480),
          ),
        ]);
        const proofCaption = photo
          ? photo.atFinish
            ? `Here's the proof — ${photo.facingLabel} camera, snapped the moment the timer finished (${photo.capturedClock})`
            : `Here's the proof — ${photo.facingLabel} camera, snapped at ${photo.capturedClock}, right after the timer finished (the camera had to wake or flip to the scripted lens)`
          : null;
        // The scripted line, plus the foundation's evidence
        // record under it — only when a proof was scripted.
        // A script with no camera step writes its line alone.
        const fullNote = photo
          ? photo.atFinish
            ? `${noteLine}\n📸 Proof pinned above — snapped the moment the timer finished (${photo.facingLabel} camera, ${photo.capturedClock}).`
            : `${noteLine}\n📸 Proof pinned above — snapped at ${photo.capturedClock}, right after the timer finished (${photo.facingLabel} camera had to wake or flip).`
          : proofCamera
            ? `${noteLine}\n📸 No proof photo — ${reason ?? "no camera frame was available"}.`
            : noteLine;
        setChainAnim({
          phase: "handoff",
          sourceName: sourceApp.name,
          sourceGlyph: sourceApp.glyph,
          targetName: targetApp.name,
          targetGlyph: targetApp.glyph,
        });
        // Notes opens now, because now is when it is needed —
        // refreshed to the current built-in first if its tab
        // predates the proof pin, quiet because the
        // notification below is the announcement.
        refreshLibraryTab(targetApp);
        openLibraryAppRef.current(targetApp, { quiet: true });
        const deliver = (notesLanded: boolean) => {
          // Note and image at once, like a notification.
          showProofNotice({
            id: photo?.id ?? `proof-none-${Date.now().toString(36)}`,
            noteLine,
            purpose: script.purpose ?? null,
            proofScripted: proofCamera != null,
            proofUrl: photo?.dataUrl ?? null,
            proofCaption,
            stored: photo ? "saving" : "none",
            noProofReason: photo ? null : reason,
            notesLanded,
          });
          if (voiceOnRef.current) {
            // The notify step's line, exactly as scripted —
            // unless a scripted proof couldn't be taken, which
            // is said plainly instead of dressed up.
            const scriptedSay = script.steps.find(
              (st) => st.app === "notify",
            )?.text;
            speakVoice(
              proofCamera && !photo
                ? `Timer's done, boss — ${targetApp.name} wrote it down. No proof photo this time.`
                : (scriptedSay ??
                  (photo
                    ? `Timer's done, boss — ${targetApp.name} wrote it down, and here's the proof.`
                    : `Timer's done, boss — ${targetApp.name} wrote it down.`)),
            );
          }
          if (!notesLanded) {
            setNotice({
              kind: "err",
              text: `The timer finished, but ${targetApp.name} didn't come up to write it down. Open ${targetApp.name} from the tool library — the result was: “${noteLine}”`,
            });
          }
        };
        execLibraryAction(
          {
            appId: targetApp.id,
            op: "appendProof",
            text: fullNote,
            ...(photo
              ? {
                  proofUrl: photo.dataUrl,
                  proofId: photo.id,
                  proofCaption: proofCaption ?? undefined,
                }
              : {}),
          },
          {
            quiet: true,
            expectV: 3,
            onDone: () => deliver(true),
            onFail: () => deliver(false),
          },
        );
        // The photo minimizes into storage behind the pin: the
        // notification and the pin already show it from the
        // instant data URL; when the save lands, the pin swaps
        // to the stored copy (and the Saved captures gallery
        // holds it under the note it proves). A failed save
        // leaves the pin holding the photo itself — said
        // plainly on the notification, never silently dropped.
        if (photo) {
          api
            .saveProofCapture({
              imageBase64: photo.base64,
              mimeType: "image/jpeg",
              label: script.purpose
                ? `Timer proof — ${script.purpose}`.slice(0, 80)
                : "Timer proof",
              note: fullNote.slice(0, 500),
            })
            .then((saved) => {
              void queryClient.invalidateQueries({
                queryKey: ["captures"],
              });
              if (saved.imageUrl) {
                execLibraryAction(
                  {
                    appId: targetApp.id,
                    op: "updateProof",
                    proofId: photo.id,
                    proofUrl: saved.imageUrl,
                    proofStored: true,
                  },
                  { quiet: true, expectV: 3 },
                );
              }
              setProofNotice((cur) =>
                cur?.id === photo.id
                  ? { ...cur, stored: "stored" }
                  : cur,
              );
            })
            .catch(() => {
              setProofNotice((cur) =>
                cur?.id === photo.id ? { ...cur, stored: "local" } : cur,
              );
            });
        }
        window.setTimeout(() => setChainAnim(null), 1400);
        window.setTimeout(() => setChainDoneTabId(null), 3200);
      };
      void handoff();
    },
    [
      execLibraryAction,
      refreshLibraryTab,
      obtainProofPhoto,
      showProofNotice,
      queryClient,
    ],
  );

  /** A tab arming its own chain by hand (the Timer card's
   *  toggle): register the default script and say so. The tab
   *  already shrank itself to its widget; the strip badges it. */
  const handleArmChain = useCallback(
    (_tabId: string, sourceAppId: string, targetAppId: string) => {
      if (sourceAppId !== "timer" || targetAppId !== "notes") return;
      registerChain({
        sourceAppId,
        targetAppId,
        script: defaultChainScript({}),
      });
      setNotice({
        kind: "ok",
        text: "⏱️→📝📸 Chain armed — when the countdown finishes, the Timer minimizes itself, one camera photo is snapped as proof, and Notes writes it down with the photo pinned to the note.",
      });
      // A Timer tab restored from before the proof step still
      // wears the old toggle ("When done → Notes") that never
      // mentioned a photo. Arming is the moment to bring it up
      // to the current card — unless a countdown is already
      // running in it, which a refresh would reset; then the
      // notice above is the disclosure, before any photo, and
      // "cancel the chain" calls it off.
      const timerApp = LIBRARY_APPS.find((a) => a.id === "timer");
      const tab = tabsRef.current.find((t) => t.libraryId === "timer");
      const cur =
        tab && tab.id === activeTabIdRef.current
          ? slotsRef.current
          : tab?.slots;
      const stale =
        timerApp != null &&
        cur != null &&
        (cur.html !== timerApp.slots.html ||
          cur.css !== timerApp.slots.css ||
          cur.js !== timerApp.slots.js);
      if (timerApp && stale) {
        execLibraryAction(
          { appId: "timer", op: "read" },
          {
            quiet: true,
            onDone: (line) => {
              if (line.includes("is running")) return;
              refreshLibraryTab(timerApp);
              execLibraryAction(
                { appId: "timer", op: "armChain" },
                { quiet: true, expectV: 4 },
              );
              setNotice({
                kind: "ok",
                text: "⏱️→📝📸 Chain armed — and the Timer card is updated to the proof version: when the countdown finishes, one camera photo is snapped as proof and Notes writes it down with the photo pinned. Set your time and start it.",
              });
            },
          },
        );
      }
    },
    [registerChain, execLibraryAction, refreshLibraryTab],
  );

  const handleDisarmChain = useCallback(
    (_tabId: string, sourceAppId: string) => {
      if (disarmChain(sourceAppId)) {
        setNotice({
          kind: "ok",
          text: "Chain off — the timer will just finish in its own tab.",
        });
      }
    },
    [disarmChain],
  );

  // The shrunken window card's own drag: it rides the finger
  // (pointer capture on the card), and letting go over the orb
  // drops the window in — the save. Letting go anywhere else
  // springs the card back to its perch.
  const onMiniPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const card = e.currentTarget.getBoundingClientRect();
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return;
    miniDragRef.current = {
      pointerId: e.pointerId,
      dx: e.clientX - card.left,
      dy: e.clientY - card.top,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setMiniDrag({ x: card.left - stage.left, y: card.top - stage.top });
  };
  const onMiniPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return;
    setMiniDrag({
      x: e.clientX - stage.left - drag.dx,
      y: e.clientY - stage.top - drag.dy,
    });
  };
  const onMiniPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    miniDragRef.current = null;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const orb = orbRef.current?.getBoundingClientRect();
    const card = e.currentTarget.getBoundingClientRect();
    const cx = card.left + card.width / 2;
    const cy = card.top + card.height / 2;
    if (
      orb &&
      cx >= orb.left - 12 &&
      cx <= orb.right + 12 &&
      cy >= orb.top - 12 &&
      cy <= orb.bottom + 12
    ) {
      // Dropped on the orb — or on the tool, when the dock is
      // in library mode: the window files into the list whose
      // form it was dropped on.
      saveWindowToDock(dockMode);
      return;
    }
    setMiniDrag(null);
  };

  // Command feedback fades on its own.
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(id);
  }, [notice]);

  // ---- layout ----
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setStageSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Cover-fit transform from source pixels to stage pixels.
  const fit =
    srcSize.w > 0 && stageSize.w > 0
      ? (() => {
          const scale = Math.max(
            stageSize.w / srcSize.w,
            stageSize.h / srcSize.h,
          );
          return {
            scale,
            ox: (stageSize.w - srcSize.w * scale) / 2,
            oy: (stageSize.h - srcSize.h * scale) / 2,
          };
        })()
      : null;

  const procToStage = useCallback(
    (b: Box): Box | null => {
      if (!fit || srcSize.w === 0) return null;
      const kx = srcSize.w / procSize.w;
      const ky = srcSize.h / procSize.h;
      return {
        x: fit.ox + b.x * kx * fit.scale,
        y: fit.oy + b.y * ky * fit.scale,
        w: b.w * kx * fit.scale,
        h: b.h * ky * fit.scale,
      };
    },
    [fit, procSize, srcSize],
  );

  // Left offset for an HTML card pinned to a stage box. In selfie
  // mode the feed is mirrored, so the box's on-screen left edge is
  // the mirror of its processing-space left edge.
  const cardLeft = (b: Box, outerW: number): number =>
    mirrored
      ? clamp(stageSize.w - b.x - b.w, 4, Math.max(4, stageSize.w - outerW))
      : clamp(b.x, 4, Math.max(4, stageSize.w - outerW));

  // ---- source control ----
  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => stopStream, [stopStream]);

  const resetScene = useCallback((keepChat = false) => {
    trackerRef.current.reset();
    setTracks([]);
    setSelectedId(null);
    setPins([]);
    setLiveMode(false);
    setLiveLabels({});
    setFocusId(null);
    setNarration(null);
    // Targeting is feed-scoped: its locks name this scene's
    // tracks, so a fresh scene starts with the system off.
    setTargeting({ active: false, targets: [] });
    // The tracking gate likewise starts OFF for every fresh
    // feed: the tracker never runs on its own — the agent
    // switches it on when it needs to look.
    setTrackingOn(false);
    activeTrackerRef.current = "off";
    setActiveTrackerState("off");
    poseSmootherRef.current.reset();
    setPoseParts(null);
    // A fresh scene clears any showing next-step offer; the
    // session's declined pairings stay declined (no nagging).
    offerRef.current = null;
    setOffer(null);
    setLiveError(null);
    setZoomId(null);
    setZoomUrl(null);
    setNotice(null);
    setSceneAnswer(null);
    // A fresh feed normally starts a fresh conversation — but a
    // camera (re)start ordered from the chat, or by the agent
    // mid-conversation, keeps the transcript: the conversation is
    // the session, the feed is just its current eyes.
    if (!keepChat) setChatLog([]);
    setDrawings([]);
    // The HTML canvas is NOT reset with the scene: it is the
    // agent's persistent workbench (saved to canvas memory and
    // restored on open), authored in frame-grid coordinates that
    // don't depend on which camera or photo is showing. Clearing
    // it here is what made a camera restart wipe the saved laser
    // build while its build-log entry survived.
    setOvErrors({});
    lastDrawBoxRef.current.clear();
    lastBodyBoxRef.current.clear();
    bodyTrackerRef.current.reset();
    setBodyParts({ face: null, hands: [] });
    pendingInstructionRef.current = null;
    // A fresh scene means a fresh (or stopped) stream: the torch is
    // off until the user turns it on again.
    setTorchOn(false);
  }, [setTargeting, setTrackingOn]);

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
    trackerRef.current.reset();
    setTracks([]);
    setSelectedId(null);
    setAnswer(null);
    setPins([]);
    setLiveLabels({});
    setFocusId(null);
    setNarration(null);
    // No feed, no locks: the targeting system goes off with the
    // camera — its targets name tracks that no longer exist.
    setTargeting({ active: false, targets: [] });
    // And no feed, no tracking: the gate goes off with it.
    setTrackingOn(false);
    activeTrackerRef.current = "off";
    setActiveTrackerState("off");
    poseSmootherRef.current.reset();
    setPoseParts(null);
    // No feed, no scenario: any showing offer goes with it.
    offerRef.current = null;
    setOffer(null);
    setZoomId(null);
    setZoomUrl(null);
    setSceneAnswer(null);
    setDrawings([]);
    bodyTrackerRef.current.reset();
    setBodyParts({ face: null, hands: [] });
    pendingInstructionRef.current = null;
  }, [stopStream, setTargeting, setTrackingOn]);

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
      if ((source === "camera" || source === "video") && video) {
        if (next) void video.play().catch(() => undefined);
        else video.pause();
      }
    },
    [source],
  );

  const toggleRunning = useCallback(() => {
    setRunningBoth(!running);
  }, [running, setRunningBoth]);

  // ---- processing loop ----
  useEffect(() => {
    if (!running || source === "none" || srcSize.w === 0) return;
    const proc = procCanvasRef.current ?? document.createElement("canvas");
    procCanvasRef.current = proc;
    const pw = PROC_WIDTH;
    const ph = clamp(Math.round((PROC_WIDTH * srcSize.h) / srcSize.w), 160, 440);
    if (proc.width !== pw || proc.height !== ph) {
      proc.width = pw;
      proc.height = ph;
      setProcSize({ w: pw, h: ph });
    }
    const pctx = proc.getContext("2d", { willReadFrequently: true });
    if (!pctx) return;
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

    let cancelled = false;
    // The object detector is the tracker's primary source; it
    // loads lazily now that the gate is open. A fresh loop (new
    // feed, gate reopened) starts with an empty detection cache,
    // so boxes from a previous scene can never leak into this one.
    const objEngine = (objectDetectorRef.current ??=
      new ObjectDetectorEngine());
    objDetectCacheRef.current = { dets: [], at: 0 };
    void objEngine.ensureLoaded((s) => {
      if (cancelled) return;
      if (s === "error" && !objErrorNoticeRef.current) {
        objErrorNoticeRef.current = true;
        setNotice({
          kind: "err",
          text: trackingOnRef.current
            ? "Object recognition couldn't load on this device — tracking keeps working on edge detection alone, so things still get boxes; they just won't come pre-labeled."
            : "Object recognition couldn't load on this device — the robot keeps noticing on edge detection alone, so new things still get spotted; they just won't come pre-labeled.",
        });
      }
    });
    const tick = () => {
      if (cancelled) return;
      try {
        pctx.drawImage(srcEl, 0, 0, pw, ph);
        const data = pctx.getImageData(0, 0, pw, ph);
        // DETECTOR FIRST, EDGES AS FALLBACK: the ObjectDetector
        // reads the source element directly (like the landmark
        // models do) a few times a second and its labeled whole-
        // object boxes are the primary candidates; the edge
        // detector runs on this pixel buffer every tick, and its
        // boxes join only where no detector box covers them —
        // unknown and weird things still get a box. Both sources
        // feed the one Tracker, so the rectangles, the numbers,
        // and the targeting locks are the same either way.
        const nowMs = performance.now();
        if (
          objEngine.status === "ready" &&
          nowMs - objDetectCacheRef.current.at >= (trackingOn ? 200 : 300)
        ) {
          const found =
            source === "photo"
              ? (() => {
                  const im = imgRef.current;
                  return im ? objEngine.detectImage(im, pw, ph) : null;
                })()
              : (() => {
                  const v = videoRef.current;
                  return v ? objEngine.detectVideo(v, pw, ph) : null;
                })();
          if (found) objDetectCacheRef.current = { dets: found, at: nowMs };
        }
        const primary = objDetectCacheRef.current.dets;
        const edgeBoxes = detectBoxes(data.data, pw, ph, {
          ...DEFAULT_DETECT,
          threshold: thresholdRef.current,
        });
        const boxes =
          primary.length > 0
            ? mergeDetections(
                primary.map((d) => ({ ...d.box, label: d.label })),
                edgeBoxes,
              )
            : edgeBoxes;
        if (trackingOn) {
          const next = trackerRef.current.update(boxes);
          setTracks([...next]);
        }
        // Noticing reads the same detections whether or not
        // the rectangles are up: a new thing prompts the
        // avatar's reaction (see the reaction engine beside
        // the crop helper).
        if (noticing) {
          const thing = noticeWatcherRef.current.update(
            boxes,
            pw,
            ph,
            nowMs,
          );
          if (thing) noticedHandlerRef.current(thing);
        }
        // Body tracking runs in its own loop below — the landmark
        // model reads the video element directly, not this
        // downscaled pixel buffer.
      } catch {
        // Source not ready yet (video between frames); next tick retries.
      }
    };
    tick();
    const id = window.setInterval(tick, trackingOn ? 110 : 250);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [running, source, srcSize, trackingOn, reactOn]);

  // ---- body landmark loop ----
  // The landmark engine reads the camera element (or the photo)
  // directly, ~8 times a second; the smoothing tracker carries the
  // positions between passes so body-anchored overlays and the
  // body guides move continuously. Runs whenever the feed runs, in
  // both modes. The model loads lazily on first use; if it can't
  // load, one honest notice says so and body parts stay empty.
  useEffect(() => {
    // ONE TRACKER AT A TIME: the hand/face landmarks run only
    // while Hands is the active tracker.
    if (!running || source === "none" || srcSize.w === 0) return;
    if (activeTracker !== "hands") return;
    const engine = (landmarkRef.current ??= new LandmarkTracker());
    let cancelled = false;
    void engine.ensureLoaded((s) => {
      if (cancelled) return;
      setBodyStatus(s);
      if (s === "error" && !bodyErrorNoticeRef.current) {
        bodyErrorNoticeRef.current = true;
        setNotice({
          kind: "err",
          text: "Hand and face tracking couldn't load on this device — everything else still works, but overlays can't stick to your hands right now.",
        });
      }
    });
    const tick = () => {
      if (cancelled) return;
      const { w: pw, h: ph } = procSizeRef.current;
      if (pw === 0 || ph === 0) return;
      let det: BodyParts | null = null;
      if (source === "camera" || source === "video") {
        const v = videoRef.current;
        if (v) det = engine.detectVideo(v, pw, ph);
      } else {
        const im = imgRef.current;
        if (im) det = engine.detectImage(im, pw, ph);
      }
      if (det) setBodyParts(bodyTrackerRef.current.update(det));
    };
    tick();
    const id = window.setInterval(tick, 120);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [running, source, srcSize, activeTracker]);

  // ---- body pose loop (the Body tracker) ----
  // The PoseLandmarker reads the camera element (or the photo)
  // directly, ~8 times a second, ONLY while Body is the active
  // tracker; the smoother carries the skeleton between passes.
  // The model loads lazily on first use; if it can't load, one
  // honest notice says so and the skeleton stays empty.
  useEffect(() => {
    if (!running || source === "none" || srcSize.w === 0) return;
    if (activeTracker !== "body") return;
    const engine = (poseEngineRef.current ??= new PoseEngine());
    let cancelled = false;
    void engine.ensureLoaded((st) => {
      if (cancelled) return;
      setPoseStatus(st);
      if (st === "error" && !poseErrorNoticeRef.current) {
        poseErrorNoticeRef.current = true;
        setNotice({
          kind: "err",
          text: "Body tracking couldn't load on this device — the pose model didn't come down, so no skeleton right now. Everything else still works.",
        });
      }
    });
    const tick = () => {
      if (cancelled) return;
      const { w: pw, h: ph } = procSizeRef.current;
      if (pw === 0 || ph === 0) return;
      let det: BodyPose | null = null;
      if (source === "camera" || source === "video") {
        const v = videoRef.current;
        if (v) det = engine.detectVideo(v, pw, ph);
      } else {
        const im = imgRef.current;
        if (im) det = engine.detectImage(im, pw, ph);
      }
      setPoseParts(poseSmootherRef.current.update(det));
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

  // Drop the selection when its track is gone; prune dead pins, live
  // labels, zoom, and focus the same way.
  useEffect(() => {
    if (selectedId != null && !tracks.some((t) => t.id === selectedId)) {
      setSelectedId(null);
      setAnswer(null);
      setCropUrl(null);
    }
    if (zoomId != null && !tracks.some((t) => t.id === zoomId)) {
      setZoomId(null);
      setZoomUrl(null);
    }
    if (focusId != null && !tracks.some((t) => t.id === focusId)) {
      setFocusId(null);
    }
    setPins((ps) => ps.filter((p) => tracks.some((t) => t.id === p.trackId)));
    // Live labels die with their track, same as pins.
    setLiveLabels((ls) => {
      const next: Record<number, LiveLabel> = {};
      let changed = false;
      for (const [k, v] of Object.entries(ls)) {
        const id = Number(k);
        if (tracks.some((t) => t.id === id)) next[id] = v;
        else changed = true;
      }
      return changed ? next : ls;
    });
  }, [tracks, selectedId, zoomId, focusId]);

  // Forget held positions for drawings that no longer exist.
  useEffect(() => {
    const ids = new Set(drawings.map((d) => d.id));
    for (const key of [...lastDrawBoxRef.current.keys()]) {
      if (!ids.has(key)) lastDrawBoxRef.current.delete(key);
    }
    for (const key of [...lastBodyBoxRef.current.keys()]) {
      if (!ids.has(key)) lastBodyBoxRef.current.delete(key);
    }
  }, [drawings]);

  // ---- overlay drawing ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || stageSize.w === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (
      canvas.width !== Math.round(stageSize.w * dpr) ||
      canvas.height !== Math.round(stageSize.h * dpr)
    ) {
      canvas.width = Math.round(stageSize.w * dpr);
      canvas.height = Math.round(stageSize.h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageSize.w, stageSize.h);
    // Tag text helper. In selfie mode the canvas element itself is
    // CSS-mirrored so the boxes land on the mirrored feed — but that
    // flip also mirrors any glyphs drawn into the canvas, so tag
    // words read backwards. Pre-flip each tag's text inside the
    // canvas so the element flip turns it readable again; the tag's
    // background box is symmetric and needs no counter-flip.
    const fillTagText = (text: string, x: number, y: number) => {
      if (!mirrored) {
        ctx.fillText(text, x, y);
        return;
      }
      const w = ctx.measureText(text).width;
      ctx.save();
      ctx.translate(x + w, 0);
      ctx.scale(-1, 1);
      ctx.fillText(text, 0, y);
      ctx.restore();
    };
    for (let ti = 0; ti < tracks.length; ti++) {
      const t = tracks[ti];
      if (!t) continue;
      const b = procToStage(t.box);
      if (!b) continue;
      const selected = t.id === selectedId;
      const focused = liveMode && t.id === focusId;
      const color = focused ? "#ffb02e" : "#3dff73";
      ctx.save();
      if (t.misses > 0) ctx.globalAlpha = 0.45;
      ctx.strokeStyle = selected ? "#ffffff" : color;
      ctx.lineWidth = selected || focused ? 3 : 2;
      ctx.shadowColor = focused
        ? "rgba(255,176,46,0.6)"
        : "rgba(61,255,115,0.55)";
      ctx.shadowBlur = selected || focused ? 10 : 4;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.shadowBlur = 0;
      // Corner anchor points — the points the rectangle hangs from.
      const corners: [number, number][] = [
        [b.x, b.y],
        [b.x + b.w, b.y],
        [b.x, b.y + b.h],
        [b.x + b.w, b.y + b.h],
      ];
      for (const [cx, cy] of corners) {
        ctx.beginPath();
        ctx.arc(cx, cy, selected ? 5 : 4, 0, Math.PI * 2);
        ctx.fillStyle = "#060a07";
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      // Track label: the on-screen display number (1, 2, 3… in the
      // order the rectangles appear — the number voice commands
      // use), never the internal track id. The agent's focus pick
      // gets a FOCUS tag.
      const label = focused ? `#${ti + 1} · FOCUS` : `#${ti + 1}`;
      ctx.font = "600 11px ui-monospace, Menlo, monospace";
      const tw = ctx.measureText(label).width;
      const ly = b.y - 20 < 2 ? b.y + 4 : b.y - 20;
      ctx.fillStyle = "rgba(6,10,7,0.82)";
      ctx.fillRect(b.x, ly, tw + 10, 16);
      ctx.fillStyle = selected ? "#ffffff" : color;
      fillTagText(label, b.x + 5, ly + 12);
      ctx.restore();
    }

    // ---- Targeting lock-ons ----
    // When the agent has switched the targeting system on, each
    // locked target gets its lock-on title drawn ON its track:
    // corner brackets in the target's color and a title plate
    // riding the rectangle — the Terminator-style title that
    // belongs to the tracked thing itself, recognizing it. This
    // is distinct from the #N tag above (the rectangle's number)
    // and from the Live AI label cards (the agent's per-rectangle
    // descriptions, HTML cards rendered elsewhere) — those stay
    // exactly as they are; the lock-on belongs to the targeting
    // system. A target still searching (no binding, or its track
    // gone) draws nothing here — the deck's Targeting panel shows
    // it as searching.
    if (targeting.active) {
      for (const tgt of targeting.targets) {
        if (tgt.trackId == null) continue;
        const t = tracks.find((tr) => tr.id === tgt.trackId);
        if (!t) continue;
        const b = procToStage(t.box);
        if (!b) continue;
        const color = DRAW_COLORS[tgt.color] ?? "#3dff73";
        ctx.save();
        if (t.misses > 0) ctx.globalAlpha = 0.55;
        // Corner brackets: the lock-on frame around the thing.
        const L = Math.max(10, Math.min(18, b.w * 0.25, b.h * 0.25));
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.shadowColor = color;
        ctx.shadowBlur = 9;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y + L);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(b.x + L, b.y);
        ctx.moveTo(b.x + b.w - L, b.y);
        ctx.lineTo(b.x + b.w, b.y);
        ctx.lineTo(b.x + b.w, b.y + L);
        ctx.moveTo(b.x + b.w, b.y + b.h - L);
        ctx.lineTo(b.x + b.w, b.y + b.h);
        ctx.lineTo(b.x + b.w - L, b.y + b.h);
        ctx.moveTo(b.x + L, b.y + b.h);
        ctx.lineTo(b.x, b.y + b.h);
        ctx.lineTo(b.x, b.y + b.h - L);
        ctx.stroke();
        ctx.shadowBlur = 0;
        // The title plate: the target's color with dark text and
        // a small reticle diamond at its left edge. It rides
        // above the box (over the #N tag) when there is room,
        // below the box when there isn't, and inside the top as
        // a last resort. The plate's text is the target's title
        // plus — while the auto-label setting is on — the bound
        // track's detector label ("TARGET 1 · CAR"), read live
        // off the track itself, so the plate names what the
        // detector recognized without the agent having to ask.
        const title = lockOnTitle(tgt.title, autoLabelOn ? t.label : null);
        ctx.font = "700 11px ui-monospace, Menlo, monospace";
        const tw = ctx.measureText(title).width;
        const pw = tw + 24;
        const px = clamp(
          b.x + b.w / 2 - pw / 2,
          2,
          Math.max(2, stageSize.w - pw - 2),
        );
        let py = b.y - 44;
        if (py < 2) {
          py =
            b.y + b.h + 26 <= stageSize.h ? b.y + b.h + 8 : b.y + 24;
        }
        ctx.fillStyle = color;
        ctx.fillRect(px, py, pw, 18);
        // Reticle diamond — symmetric, so the selfie-mode canvas
        // mirror leaves it correct, like the tag boxes.
        ctx.fillStyle = "#060a07";
        ctx.beginPath();
        ctx.moveTo(px + 9, py + 3.5);
        ctx.lineTo(px + 13.5, py + 9);
        ctx.lineTo(px + 9, py + 13.5);
        ctx.lineTo(px + 4.5, py + 9);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px + 9, py + 9, 1.7, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = "#060a07";
        fillTagText(title, px + 18, py + 13);
        ctx.restore();
      }
    }

    // Body landmarks the pose tracker is following: a dashed guide
    // around the face and each hand, with the feature points the
    // overlays hang from. Deliberately quiet — the marks are the
    // show; these just show what the overlays are stuck to.
    if (bodyParts.face || bodyParts.hands.length > 0) {
      const ptToStage = (p: Pt): { x: number; y: number } | null => {
        const b = procToStage({ x: p.x, y: p.y, w: 0, h: 0 });
        return b ? { x: b.x, y: b.y } : null;
      };
      const drawDot = (p: Pt, r: number, color: string) => {
        const s = ptToStage(p);
        if (!s) return;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      };
      const bodyTag = (box: Box, text: string, color: string) => {
        const b = procToStage(box);
        if (!b) return;
        ctx.font = "600 10px ui-monospace, Menlo, monospace";
        const tw = ctx.measureText(text).width;
        const ly = b.y - 18 < 2 ? b.y + 4 : b.y - 18;
        const lx = clamp(b.x, 2, Math.max(2, stageSize.w - tw - 10));
        ctx.fillStyle = "rgba(6,10,7,0.8)";
        ctx.fillRect(lx, ly, tw + 8, 14);
        ctx.fillStyle = color;
        fillTagText(text, lx + 4, ly + 10.5);
      };
      if (bodyParts.face) {
        const fb = procToStage(bodyParts.face.box);
        if (fb) {
          ctx.save();
          ctx.strokeStyle = "rgba(56,225,255,0.75)";
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(fb.x, fb.y, fb.w, fb.h);
          ctx.setLineDash([]);
          ctx.restore();
          for (const e of bodyParts.face.eyes) drawDot(e, 3, "#38e1ff");
          if (bodyParts.face.nose) drawDot(bodyParts.face.nose, 2, "#38e1ff");
          if (bodyParts.face.mouth)
            drawDot(bodyParts.face.mouth, 2.5, "#38e1ff");
          bodyTag(bodyParts.face.box, "FACE", "#38e1ff");
        }
      }
      bodyParts.hands.forEach((hand, i) => {
        const hb = procToStage(hand.box);
        if (!hb) return;
        ctx.save();
        ctx.strokeStyle = "rgba(255,176,46,0.75)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(hb.x, hb.y, hb.w, hb.h);
        ctx.setLineDash([]);
        ctx.restore();
        // The real skeleton: bones between the 21 landmarks, so
        // what you see is the hand the model actually found —
        // joints, knuckles, and all five fingertips.
        if (hand.landmarks.length === 21) {
          ctx.save();
          ctx.strokeStyle = "rgba(255,176,46,0.55)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (const [a, b] of HAND_LINKS) {
            const pa = hand.landmarks[a];
            const pb = hand.landmarks[b];
            if (!pa || !pb) continue;
            const sa = ptToStage(pa);
            const sb = ptToStage(pb);
            if (!sa || !sb) continue;
            ctx.moveTo(sa.x, sa.y);
            ctx.lineTo(sb.x, sb.y);
          }
          ctx.stroke();
          ctx.restore();
        }
        drawDot(hand.palm, 3, "rgba(255,176,46,0.85)");
        drawDot(hand.wrist, 2.5, "#ffb02e");
        // Fingertips get the strong dots — the tracked points the
        // overlays read.
        for (const f of hand.fingers) drawDot(f, 3.5, "#ffb02e");
        bodyTag(
          hand.box,
          hand.pinching ? `HAND ${i + 1} · PINCH` : `HAND ${i + 1}`,
          "#ffb02e",
        );
      });
    }

    // Full-body pose skeleton (the Body tracker): bones between
    // the 33 landmarks in violet, joint dots, and a BODY tag —
    // drawn only while Body is the active tracker and a pose is
    // being followed. The joints are the points drift detection
    // and form checks read.
    if (activeTracker === "body" && poseParts) {
      const ptToStage2 = (pt: Pt): { x: number; y: number } | null => {
        const b = procToStage({ x: pt.x, y: pt.y, w: 0, h: 0 });
        return b ? { x: b.x, y: b.y } : null;
      };
      ctx.save();
      ctx.strokeStyle = "rgba(192,132,252,0.8)";
      ctx.lineWidth = 2;
      ctx.shadowColor = "rgba(192,132,252,0.5)";
      ctx.shadowBlur = 4;
      ctx.beginPath();
      for (const [a, b] of POSE_LINKS) {
        const pa = poseParts.landmarks[a];
        const pb = poseParts.landmarks[b];
        if (!pa || !pb) continue;
        const sa = ptToStage2(pa);
        const sb = ptToStage2(pb);
        if (!sa || !sb) continue;
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      for (const pt of poseParts.landmarks) {
        const sp = ptToStage2(pt);
        if (!sp) continue;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = "#e9d5ff";
        ctx.fill();
      }
      const bb = procToStage(poseParts.box);
      if (bb) {
        ctx.font = "600 10px ui-monospace, Menlo, monospace";
        const tag = poseStatus === "ready" ? "BODY" : "BODY · LOADING";
        const tw = ctx.measureText(tag).width;
        const ly = bb.y - 18 < 2 ? bb.y + 4 : bb.y - 18;
        const lx = clamp(bb.x, 2, Math.max(2, stageSize.w - tw - 10));
        ctx.fillStyle = "rgba(6,10,7,0.8)";
        ctx.fillRect(lx, ly, tw + 8, 14);
        ctx.fillStyle = "#c084fc";
        fillTagText(tag, lx + 4, ly + 10.5);
      }
      ctx.restore();
    }

    // The agent's marks. Anchored marks are placed
    // relative to the combined box of their anchor tracks, so they
    // follow the tracked things as those move; body-anchored marks
    // are placed relative to the face or hand they belong to;
    // unanchored marks are placed relative to the whole frame.
    for (const a of drawings) {
        const anchors = a.anchorTrackIds
          .map((id) => tracks.find((t) => t.id === id))
          .filter((t): t is Track => t != null);
        let pb: Box | null = null;
        // Body anchor wins over rectangle anchors: the mark is
        // placed relative to the face or hand it belongs to and
        // rides it live; if the body part drops out, the mark holds
        // its last place, then falls back to its other anchors.
        if (a.bodyPart) {
          const base =
            a.bodyPart === "face"
              ? (bodyParts.face?.box ?? null)
              : (bodyParts.hands[a.bodyIndex]?.box ??
                bodyParts.hands[0]?.box ??
                null);
          if (base) {
            pb = {
              x: base.x + (a.x / 1000) * base.w,
              y: base.y + (a.y / 1000) * base.h,
              w: (a.w / 1000) * base.w,
              h: (a.h / 1000) * base.h,
            };
            lastBodyBoxRef.current.set(a.id, pb);
          } else {
            pb = lastBodyBoxRef.current.get(a.id) ?? null;
          }
        }
        if (!pb && anchors.length > 0) {
          const first = anchors[0] as Track;
          let x0 = first.box.x;
          let y0 = first.box.y;
          let x1 = first.box.x + first.box.w;
          let y1 = first.box.y + first.box.h;
          for (const t of anchors) {
            x0 = Math.min(x0, t.box.x);
            y0 = Math.min(y0, t.box.y);
            x1 = Math.max(x1, t.box.x + t.box.w);
            y1 = Math.max(y1, t.box.y + t.box.h);
          }
          const base: Box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
          pb = {
            x: base.x + (a.x / 1000) * base.w,
            y: base.y + (a.y / 1000) * base.h,
            w: (a.w / 1000) * base.w,
            h: (a.h / 1000) * base.h,
          };
          lastDrawBoxRef.current.set(a.id, pb);
        } else if (a.anchorTrackIds.length > 0) {
          // Anchors briefly lost: hold the mark at its last place.
          pb = lastDrawBoxRef.current.get(a.id) ?? null;
        } else {
          pb = {
            x: (a.x / 1000) * procSize.w,
            y: (a.y / 1000) * procSize.h,
            w: (a.w / 1000) * procSize.w,
            h: (a.h / 1000) * procSize.h,
          };
        }
        if (!pb) continue;
        const b = procToStage(pb);
        if (!b) continue;
        const color = DRAW_COLORS[a.color];
        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = color;
        ctx.shadowBlur = 6;
        if (a.shape === "rect") {
          ctx.strokeRect(b.x, b.y, b.w, b.h);
        } else if (a.shape === "ellipse" || a.shape === "circle") {
          ctx.beginPath();
          ctx.ellipse(
            b.x + b.w / 2,
            b.y + b.h / 2,
            Math.max(1, Math.abs(b.w) / 2),
            Math.max(1, Math.abs(b.h) / 2),
            0,
            0,
            Math.PI * 2,
          );
          ctx.stroke();
        } else if (a.shape === "cube") {
          // Wireframe cube: the mark box is the front face; the back
          // face is offset up-right by a quarter of the size, and the
          // four depth edges join the corners. Back face and depth
          // edges render dimmer so the front face reads as nearest.
          const dx = b.w * 0.25;
          const dy = -b.h * 0.25;
          ctx.strokeRect(b.x, b.y, b.w, b.h);
          ctx.globalAlpha = 0.55;
          ctx.strokeRect(b.x + dx, b.y + dy, b.w, b.h);
          ctx.beginPath();
          for (const [cx, cy] of [
            [b.x, b.y],
            [b.x + b.w, b.y],
            [b.x, b.y + b.h],
            [b.x + b.w, b.y + b.h],
          ] as const) {
            ctx.moveTo(cx, cy);
            ctx.lineTo(cx + dx, cy + dy);
          }
          ctx.stroke();
          ctx.globalAlpha = 1;
        } else if (a.shape === "line" || a.shape === "arrow") {
          const ex = b.x + b.w;
          const ey = b.y + b.h;
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          if (a.shape === "arrow") {
            const ang = Math.atan2(b.h, b.w);
            for (const da of [Math.PI * 0.82, -Math.PI * 0.82]) {
              ctx.beginPath();
              ctx.moveTo(ex, ey);
              ctx.lineTo(
                ex + 11 * Math.cos(ang + da),
                ey + 11 * Math.sin(ang + da),
              );
              ctx.stroke();
            }
          }
        } else if (a.shape === "point") {
          ctx.beginPath();
          ctx.arc(b.x, b.y, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(b.x, b.y, 9, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.shadowBlur = 0;
        // Text tag naming the mark.
        let tagX = b.x;
        let tagY = b.y - 20;
        if (a.shape === "point") {
          tagX = b.x + 12;
          tagY = b.y - 10;
        } else if (a.shape === "label") {
          tagX = b.x;
          tagY = b.y;
        } else if (tagY < 2) {
          tagY = b.y + 4;
        }
        ctx.font = "600 11px ui-monospace, Menlo, monospace";
        const tw = ctx.measureText(a.label).width;
        const lx = clamp(tagX, 2, Math.max(2, stageSize.w - tw - 12));
        const ly = clamp(tagY, 2, Math.max(2, stageSize.h - 18));
        ctx.fillStyle = "rgba(6,10,7,0.85)";
        ctx.fillRect(lx, ly, tw + 10, 16);
        ctx.fillStyle = color;
        fillTagText(a.label, lx + 5, ly + 12);
        ctx.restore();
    }
  }, [
    tracks,
    selectedId,
    focusId,
    liveMode,
    targeting,
    autoLabelOn,
    stageSize,
    procToStage,
    drawings,
    procSize,
    bodyParts,
    poseParts,
    activeTracker,
    poseStatus,
    mirrored,
  ]);

  // ---- cropping ----
  const cropRegion = useCallback(
    (box: Box, target = 280): Crop | null => {
      const srcEl = (source === "camera" || source === "video") ? videoRef.current : imgRef.current;
      if (!srcEl || srcSize.w === 0) return null;
      const kx = srcSize.w / procSize.w;
      const ky = srcSize.h / procSize.h;
      const padX = box.w * 0.15;
      const padY = box.h * 0.15;
      const sx = clamp((box.x - padX) * kx, 0, srcSize.w - 1);
      const sy = clamp((box.y - padY) * ky, 0, srcSize.h - 1);
      const sw = clamp((box.w + padX * 2) * kx, 8, srcSize.w - sx);
      const sh = clamp((box.h + padY * 2) * ky, 8, srcSize.h - sy);
      const longEdge = Math.max(sw, sh);
      const scale = clamp(target / longEdge, 0.5, 4);
      const out = document.createElement("canvas");
      out.width = Math.max(8, Math.round(sw * scale));
      out.height = Math.max(8, Math.round(sh * scale));
      const octx = out.getContext("2d");
      if (!octx) return null;
      try {
        octx.drawImage(srcEl, sx, sy, sw, sh, 0, 0, out.width, out.height);
      } catch {
        return null;
      }
      const url = out.toDataURL("image/jpeg", 0.85);
      const base64 = url.split(",")[1];
      if (!base64) return null;
      return { base64, url };
    },
    [source, srcSize, procSize],
  );

  // The zoom view re-crops its track a few times a second so the big
  // picture follows the rectangle as it moves.
  useEffect(() => {
    if (zoomId == null) return;
    const update = () => {
      const t = tracksRef.current.find((tr) => tr.id === zoomIdRef.current);
      if (!t) return;
      const c = cropRegion(t.box, 720);
      if (c) setZoomUrl(c.url);
    };
    update();
    const id = window.setInterval(update, 300);
    return () => window.clearInterval(id);
  }, [zoomId, cropRegion]);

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

  // ---- The reaction engine: noticed → react → name ----
  // The watcher (notice.ts) decides WHAT is new; this is what
  // happens next. The reaction is instant and local first —
  // the robot turns toward the thing wearing the curious face
  // and the bubble names what the detector named (or honestly
  // asks about what it didn't) — and the agent is prompted at
  // the same moment: reactToNoticed reads a crop of the thing
  // and its line replaces the local one, naming the thing for
  // real (a hex nut, not just "what's that?"), spoken when
  // voice is on. The local line is never spoken over the
  // naming pass; if the pass fails, the local line is spoken
  // instead and stands as the honest reaction. A thing
  // noticed while the avatar is occupied (takeover,
  // performance, an ask in flight, intro still booting) waits
  // as pending for a few seconds rather than barging in.
  const reactMutation = useMutation({
    mutationFn: async (vars: {
      id: number;
      imageBase64: string;
      detectorLabel: string | null;
      reason: NoticedThing["reason"];
    }) =>
      api.reactToNoticed({
        imageBase64: vars.imageBase64,
        mimeType: "image/jpeg",
        detectorLabel: vars.detectorLabel,
        reason: vars.reason,
        ...(sourceRef.current === "camera"
          ? { facing: facingRef.current }
          : {}),
      }),
    onSuccess: (data, vars) => {
      const cur = reactionRef.current;
      if (!cur || cur.id !== vars.id) return;
      // The moment passed while the pass was out (a takeover
      // or an ask took the stage): drop the update rather
      // than speak over the reply.
      if (reactionBusyRef.current) {
        setReaction(null);
        return;
      }
      setReaction({
        ...cur,
        line: data.line,
        face: data.face,
        name: data.name,
        phase: "named",
        naming: false,
      });
      if (voiceOnRef.current) speakVoice(data.line);
    },
    onError: (_err, vars) => {
      const cur = reactionRef.current;
      if (!cur || cur.id !== vars.id) return;
      // Naming failed: the instant local line stands, and is
      // spoken now so the reaction still lands out loud. No
      // error notice — the bubble already said what is known.
      setReaction({ ...cur, naming: false });
      if (voiceOnRef.current && !reactionBusyRef.current) {
        speakVoice(cur.line);
      }
    },
  });
  const reactMutateRef = useRef(reactMutation.mutate);
  reactMutateRef.current = reactMutation.mutate;

  /** Show a noticed thing as the robot's reaction and prompt
   *  the agent to name it. When the feed is HIDDEN the robot is
   *  the eyes — the user cannot see what it noticed — so
   *  curiosity goes further: it takes a LOOK (still snapped and
   *  saved, feed never shown) and reacts however it decides,
   *  window and all. That look replaces the naming pass; the
   *  instant local bubble still shows first, turning toward
   *  the thing. With the feed showing, the user sees the thing
   *  themselves and the bubble reaction is the whole of it. */
  const showReaction = useCallback(
    (thing: NoticedThing) => {
      const crop = cropRegion(thing.box, 480);
      const line = localReactionLine(
        thing,
        noticeWatcherRef.current.reactionCount,
      );
      const curiousLook =
        sourceRef.current === "camera" &&
        feedHiddenRef.current &&
        !placeBusyRef.current &&
        Date.now() - lastAutonomousLookRef.current >= 30_000;
      setReaction({
        id: thing.id,
        line,
        face: "curious",
        name: thing.label ? thing.label.replace(/_/g, " ") : null,
        // Mirror-correct for the selfie preview so the robot
        // turns toward the thing as the user sees it.
        center: {
          x: mirrored ? 1 - thing.center.x : thing.center.x,
          y: thing.center.y,
        },
        phase: "noticed",
        naming: !curiousLook && crop != null,
      });
      if (curiousLook) {
        performLookRef.current?.({
          reason: "curious",
          instruction: thing.label
            ? `You got curious: a ${thing.label.replace(/_/g, " ")} ${thing.reason === "held-up" ? "was held up close to you" : "just entered your view"}. Take your look and react however you decide.`
            : `You got curious: something you can't name yet ${thing.reason === "held-up" ? "was held up close to you" : "just entered your view"}. Take your look and react however you decide.`,
          triggerLabel: thing.label,
          triggerReason: thing.reason,
        });
      } else if (crop) {
        reactMutateRef.current({
          id: thing.id,
          imageBase64: crop.base64,
          detectorLabel: thing.label,
          reason: thing.reason,
        });
      } else if (voiceOnRef.current) {
        // No crop to name from: the local line is the whole
        // reaction, spoken as it shows.
        speakVoice(line);
      }
    },
    [cropRegion, mirrored],
  );

  // The processing loop's door (see noticedHandlerRef): a
  // thing was noticed. React now, or hold it as pending
  // while the avatar is occupied.
  noticedHandlerRef.current = (thing) => {
    if (!reactOnRef.current) return;
    if (reactionBusyRef.current || reactionRef.current) {
      pendingNoticeRef.current = { thing, at: performance.now() };
      return;
    }
    showReaction(thing);
  };
  // When the avatar frees up, a still-fresh pending notice
  // gets its reaction; a stale one is dropped — reacting to
  // something that left a while ago is not noticing.
  flushPendingNoticeRef.current = () => {
    const pending = pendingNoticeRef.current;
    if (!pending) return;
    if (reactionBusyRef.current || reactionRef.current) return;
    pendingNoticeRef.current = null;
    if (!reactOnRef.current) return;
    if (performance.now() - pending.at > 8000) return;
    showReaction(pending.thing);
  };

  // A new feed is a new scene: the watcher forgets the old
  // one and re-baselines, and any reaction to the old scene
  // ends. A lens flip is a new scene too.
  useEffect(() => {
    noticeWatcherRef.current.reset();
    pendingNoticeRef.current = null;
    setReaction(null);
  }, [source, facing]);

  // The reaction ends itself: the named line gets its beat,
  // the local line holds while naming is out (capped), and
  // then the robot settles back to idle.
  useEffect(() => {
    if (!reaction) return;
    // While a curiosity look is out, the bubble holds — the
    // robot is still looking at the thing it turned toward.
    const ms = looking
      ? 30000
      : reaction.phase === "named"
        ? 6500
        : reaction.naming
          ? 12000
          : 5500;
    const id = reaction.id;
    const t = window.setTimeout(() => {
      if (reactionRef.current?.id === id) setReaction(null);
    }, ms);
    return () => window.clearTimeout(t);
  }, [reaction, looking]);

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
        ...(t.label ? { label: t.label } : {}),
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
        id: a.id,
        shape: a.shape,
        color: a.color,
        label: a.label,
        note: a.note,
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

  const mapSlotsPayload = useCallback(
    () => ({
      html: slotsRef.current.html,
      css: slotsRef.current.css,
      js: slotsRef.current.js,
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

  // ---- Section passes: one recorded section of the feed ----
  // The section engine (beside the live loop, below) captures
  // each section — stills sampled across it while it runs, a
  // final still at its very end (its last frame), plus its
  // measured sound — and hands the finished section here, with
  // the last frame named and the end-of-section tracks riding
  // along in the payload. The pass returns the same shape as a
  // frame pass, so the result lands through
  // applyLivePassResult identically; the only extra is the
  // section readout line (its number, its last frame's second,
  // and its one-line sound summary) under the narration strip.
  const sectionMutation = useMutation({
    mutationFn: async (payload: SectionPayload) =>
      api.analyzeSection({
        frames: payload.frames.map((f) => ({
          dataBase64: f.dataBase64,
          mimeType: "image/jpeg",
          atSec: Math.min(SECTION_MAX_SECS, f.atSec),
        })),
        sectionSecs: payload.secs,
        // The section's last frame, named outright: which of
        // the stills it is and the second it was taken at. The
        // tracks below were snapshotted in the same moment, so
        // their positions are positions in that last frame —
        // the frame an overlay built from this reading lands
        // on.
        lastFrame: payload.lastFrame,
        // The rectangles as they stood in the last frame
        // (snapshotted by the engine at the section's end, not
        // re-read here — by the time this runs the feed has
        // moved on into the next section) — the labels and
        // locks bind to these.
        tracks: payload.tracksAtEnd,
        targeting: buildTargetingPayload(),
        trackingOn: trackingOnRef.current,
        activeTracker: activeTrackerRef.current,
        cameraState: buildCameraState(),
        ...(payload.audio ? { audio: payload.audio } : {}),
        facing:
          sourceRef.current === "camera" ? facingRef.current : undefined,
      }),
    onSuccess: (data, payload) => {
      applyLivePassResult(data);
      setSectionReadout({
        index: payload.index,
        audioLine: payload.audioLine,
        lastFrameAtSec: payload.lastFrame.atSec,
      });
    },
    onError: () => {
      liveFailRef.current += 1;
      if (liveFailRef.current >= 2) {
        setLiveMode(false);
        setLiveError(
          "Section analysis stopped — it couldn't read the feed twice in a row. Tap Live AI to try again.",
        );
      }
    },
    onSettled: () => {
      liveBusyRef.current = false;
    },
  });
  const sectionMutateRef = useRef(sectionMutation.mutate);
  sectionMutateRef.current = sectionMutation.mutate;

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
      return api.drawFrame({
        imageBase64: base64,
        mimeType: "image/jpeg",
        tracks: buildTracksPayload(),
        targeting: buildTargetingPayload(),
        trackingOn: trackingOnRef.current,
        activeTracker: activeTrackerRef.current,
        annotations: mapDrawingsPayload(),
        slots: mapSlotsPayload(),
        memory: buildMemoryPayload(),
        cameraState: buildCameraState(),
        stage: buildStagePayload(),
        focusTrackId: zoomIdRef.current ?? selectedIdRef.current ?? null,
        bodyParts: buildBodyPayload(),
        facing: facingRef.current,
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
      const nextSlots = applySlotEdits(prevSlots, data.slots);
      setSlots(nextSlots);
      if (
        nextSlots.html !== prevSlots.html ||
        nextSlots.css !== prevSlots.css ||
        nextSlots.js !== prevSlots.js
      ) {
        persistSlots(nextSlots, data.narration);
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
      // And a wallpaper restyle, when the user asked for one
      // (the server nulls the order on automatic passes).
      applyWallpaperResult(data);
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

  // ---- General-chain watchdog ----
  // A chain step's pass can internally run several inference
  // calls (the pass itself, a lookup re-run, a video re-run),
  // so the budget is generous — but a step that never lands
  // at all fails the chain honestly instead of hanging it.
  const CHAIN_STEP_TIMEOUT_MS = 190_000;
  const clearChainWatchdog = () => {
    if (chainWatchdogRef.current != null) {
      window.clearTimeout(chainWatchdogRef.current);
      chainWatchdogRef.current = null;
    }
  };
  const armChainWatchdog = (chain: PlaceChain, index: number) => {
    clearChainWatchdog();
    chainWatchdogRef.current = window.setTimeout(() => {
      chainWatchdogRef.current = null;
      // Only the chain that armed it can be failed by it — a
      // chain that already ended ignores its own watchdog.
      if (placeChainRef.current?.id !== chain.id) return;
      placeChainRef.current = null;
      setChainProgress(null);
      placeBusyRef.current = false;
      const msg = `Step ${index} of ${chain.total} didn't come back — it looks stalled, so I stopped the chain there instead of leaving it hanging. The steps before it are done.`;
      setNarration(msg);
      if (chain.entryId != null) {
        settleChatEntry(chain.entryId, {
          status: "answered",
          label: "Agent",
          answer: [...chain.reports, msg].join("\n"),
          error: undefined,
        });
      } else {
        setNotice({ kind: "err", text: msg });
      }
      if (chain.wantSpeak && voiceOnRef.current) speakVoice(msg);
    }, CHAIN_STEP_TIMEOUT_MS);
  };
  /** End the active chain (finished, failed, or stopped). */
  const endChain = () => {
    placeChainRef.current = null;
    setChainProgress(null);
    clearChainWatchdog();
  };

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
      return api.placeOverlay({
        ...(base64
          ? { imageBase64: base64, mimeType: "image/jpeg" }
          : { mimeType: "image/jpeg" }),
        tracks: buildTracksPayload(),
        targeting: buildTargetingPayload(),
        trackingOn: trackingOnRef.current,
        activeTracker: activeTrackerRef.current,
        annotations: mapDrawingsPayload(),
        slots: mapSlotsPayload(),
        memory: buildMemoryPayload(),
        history: conversationHistory(),
        cameraState: buildCameraState(),
        stage: buildStagePayload(),
        focusTrackId: zoomIdRef.current ?? selectedIdRef.current ?? null,
        bodyParts: buildBodyPayload(),
        facing:
          sourceRef.current === "camera" ? facingRef.current : undefined,
        instruction: vars.instruction,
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
      });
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
        const applied = applySlotEdits(prevSlots, data.slots);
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
          nextSlots.js !== prevSlots.js
        ) {
          persistSlots(nextSlots, data.narration);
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
        // And a wallpaper restyle, when the user asked for
        // one — it lands with the job, behind the intro like
        // everything else the job carries.
        applyWallpaperResult(data);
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
          instruction: vars.instruction,
          ...(vars.entryId != null ? { entryId: vars.entryId } : {}),
          wantSpeak,
          ...(vars.chainStep ? { chainStep: vars.chainStep } : {}),
          continuation: true,
        });
      } else if (data.camera !== "none") {
        if (camChain) {
          if (chain) chain.followUpUsed = true;
          runFollowUpRef.current?.({
            instruction: vars.instruction,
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
      // A look just landed: the scan sweep ends, the saved
      // still takes the robot's own naming of the scene (it was
      // stored under a generic label before the pass read it),
      // and a camera that only woke for this look goes back to
      // sleep — unless the agent ordered the camera kept
      // working, left an offer standing, or switched tracking
      // on, any of which means the watching continues hidden.
      if (vars.look) {
        setLooking(false);
        if (vars.look.captureId != null) {
          const label =
            data.narration.length > 60
              ? `${data.narration.slice(0, 57).trimEnd()}…`
              : data.narration;
          void api
            .updateCaptureLabel({ id: vars.look.captureId, label })
            .then(() =>
              queryClient.invalidateQueries({ queryKey: ["captures"] }),
            )
            .catch(() => undefined);
        }
        if (
          vars.look.wokeCamera &&
          data.camera === "none" &&
          !data.offer &&
          data.tracking !== "on" &&
          sourceRef.current === "camera"
        ) {
          stopCamera();
          setNarration(data.narration);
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
      }
    },
    onError: (e, vars) => {
      speakResultRef.current = false;
      if (vars.chainStep) clearChainWatchdog();
      // A failed look still ends the scan, and a camera that
      // only woke for it goes back to sleep.
      if (vars.look) {
        setLooking(false);
        setLookHostShow(null);
        if (vars.look.wokeCamera && sourceRef.current === "camera") {
          stopCamera();
        }
      }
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
        placeMutateRef.current({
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
      const data = await api.placeOverlay({
        ...(base64
          ? { imageBase64: base64, mimeType: "image/jpeg" }
          : { mimeType: "image/jpeg" }),
        tracks: buildTracksPayload(),
        targeting: buildTargetingPayload(),
        trackingOn: trackingOnRef.current,
        activeTracker: activeTrackerRef.current,
        annotations: mapDrawingsPayload(),
        slots: mapSlotsPayload(),
        memory: buildMemoryPayload(),
        history: conversationHistory(),
        cameraState: buildCameraState(),
        stage: buildStagePayload(),
        focusTrackId: zoomIdRef.current ?? selectedIdRef.current ?? null,
        bodyParts: buildBodyPayload(),
        facing:
          sourceRef.current === "camera" ? facingRef.current : undefined,
        instruction: vars.instruction,
      });
      const prevSlots = slotsRef.current;
      const nextSlots = applySlotEdits(prevSlots, data.slots);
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
          summary: data.narration,
        });
        const reread = await api.getCanvasMemory({});
        const saved = reread.slots;
        confirmed = !!saved && !saved.html && !saved.css && !saved.js;
        savedCreations = reread.creations;
      }
      return { data, nextSlots, emptied, confirmed, savedCreations };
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
          res.nextSlots.js !== prevSlots.js
        ) {
          persistSlots(res.nextSlots, res.data.narration);
        }
        setNotice({ kind: "ok", text: res.data.narration });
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
  // scripts have no other way to reach the server. Defined at
  // component level (where `api` is the actions client, not the
  // slot api) and handed into the slot api object below.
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

  // The overlay slot runner itself lives in TabOverlay (one
  // per open tab, background tabs included): each tab runs
  // its own slots against its own root, so no tab switch
  // ever rebuilds a window or restarts its script. The
  // bridges above (tracks/body payloads, media analysis) are
  // handed into every tab's slot api at render.

  useEffect(() => {
    // The live loop is the agent watching — and the agent only
    // watches while tracking is on (the tracking gate): with the
    // gate off there are no passes at all, however Live AI is
    // armed.
    if (!liveMode || !running || source === "none" || !trackingOn) return;
    const tick = () => {
      // A narration with no fresh analysis behind it goes stale.
      if (
        lastLiveOkRef.current > 0 &&
        Date.now() - lastLiveOkRef.current > 15000
      ) {
        setNarration(null);
      }
      // Sections mode: while a moving feed (the camera or a
      // picked video) is being read in sections, the section
      // engine below drives the analysis passes — one per
      // finished section — and this frame loop stands down so
      // the two never stack. A photo has no sections to record,
      // so it keeps being read frame by frame right here.
      if (
        analysisModeRef.current === "sections" &&
        (sourceRef.current === "camera" || sourceRef.current === "video")
      ) {
        return;
      }
      // The one loop of the one mode: the audit pass watches the
      // scene — it narrates, labels the rectangles, and can offer
      // the next step. It never draws. That restraint is the
      // point (the user's call, 2026-12-05): automatic draw
      // passes cluttered the canvas, so the agent marks it up
      // only when the user asks — a chat/voice draw order or the
      // Redraw now button, both of which fire drawFrame directly,
      // never from this loop. Offering is not drawing, so the
      // offer card still flows from these passes. Never stack
      // calls.
      if (liveBusyRef.current) return;
      liveBusyRef.current = true;
      analyzeMutateRef.current();
    };
    tick();
    const id = window.setInterval(tick, 5000);
    return () => window.clearInterval(id);
  }, [liveMode, running, source, trackingOn]);

  // ---- Section audio: measured on the device, never heard ----
  // While a section is captured, a meter reads its sound: for
  // the camera, a microphone-only stream opened just for this
  // (the camera stream itself is video-only; the mic stream is
  // analysis-only — never played back, never recorded to
  // storage, stopped the moment sections disengage); for a
  // picked video, the video element's own sound via
  // captureStream. An AnalyserNode turns the sound into
  // numbers: per-second loudness (RMS) and the low / mid / high
  // pitch-band split. That is ALL the agent ever gets about the
  // sound — measurements, not listening: there is no
  // transcription anywhere in this app, and the section pass
  // is instructed to say only when sound happened and how loud
  // it was. Any failure along the way (no mic permission, no
  // captureStream, a suspended audio context) leaves the meter
  // null and the section is read from its stills alone, with
  // the readout saying no sound was measured.
  const setupSectionAudio =
    async (): Promise<SectionAudioMeter | null> => {
      try {
        const AC =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AC) return null;
        const actx = new AC();
        let node: AudioNode | null = null;
        let micStream: MediaStream | null = null;
        if (sourceRef.current === "camera") {
          try {
            micStream = await navigator.mediaDevices.getUserMedia({
              audio: true,
            });
            node = actx.createMediaStreamSource(micStream);
          } catch {
            // No microphone for the meter: the section is read
            // from its stills alone.
            node = null;
          }
        } else {
          const v = videoRef.current as
            | (HTMLVideoElement & { captureStream?: () => MediaStream })
            | null;
          if (v?.captureStream) {
            try {
              const s = v.captureStream();
              if (s.getAudioTracks().length > 0) {
                node = actx.createMediaStreamSource(s);
              }
            } catch {
              node = null;
            }
          }
        }
        if (!node) {
          void actx.close().catch(() => undefined);
          return null;
        }
        const analyser = actx.createAnalyser();
        analyser.fftSize = 2048;
        node.connect(analyser);
        await actx.resume().catch(() => undefined);
        if (actx.state !== "running") {
          // A context that never started reads as digital
          // silence — reporting that as "a quiet section" would
          // be inventing a measurement. No meter instead.
          micStream?.getTracks().forEach((t) => t.stop());
          void actx.close().catch(() => undefined);
          return null;
        }
        return {
          ctx: actx,
          analyser,
          micStream,
          perSecondSum: new Array<number>(SECTION_MAX_SECS).fill(0),
          perSecondCount: new Array<number>(SECTION_MAX_SECS).fill(0),
          bandSum: [0, 0, 0],
        };
      } catch {
        return null;
      }
    };

  const teardownSectionAudio = (meter: SectionAudioMeter | null): void => {
    if (!meter) return;
    try {
      meter.analyser.disconnect();
    } catch {
      // Already disconnected — teardown continues regardless.
    }
    meter.micStream?.getTracks().forEach((t) => t.stop());
    void meter.ctx.close().catch(() => undefined);
  };

  const resetSectionAudio = (meter: SectionAudioMeter): void => {
    meter.perSecondSum.fill(0);
    meter.perSecondCount.fill(0);
    meter.bandSum[0] = 0;
    meter.bandSum[1] = 0;
    meter.bandSum[2] = 0;
  };

  const sampleSectionAudio = (
    meter: SectionAudioMeter,
    elapsed: number,
  ): void => {
    const td = new Float32Array(meter.analyser.fftSize);
    meter.analyser.getFloatTimeDomainData(td);
    let squares = 0;
    for (const v of td) squares += v * v;
    const rms = Math.sqrt(squares / td.length);
    const sec = Math.min(
      meter.perSecondSum.length - 1,
      Math.max(0, Math.floor(elapsed)),
    );
    meter.perSecondSum[sec] = (meter.perSecondSum[sec] ?? 0) + rms;
    meter.perSecondCount[sec] = (meter.perSecondCount[sec] ?? 0) + 1;
    const fd = new Float32Array(meter.analyser.frequencyBinCount);
    meter.analyser.getFloatFrequencyData(fd);
    const nyquist = meter.ctx.sampleRate / 2;
    let low = 0;
    let mid = 0;
    let high = 0;
    for (let i = 1; i < fd.length; i++) {
      const db = fd[i] ?? -100;
      if (!Number.isFinite(db)) continue;
      const hz = (i / fd.length) * nyquist;
      const energy = Math.pow(10, db / 10);
      if (hz < 250) low += energy;
      else if (hz < 4000) mid += energy;
      else high += energy;
    }
    meter.bandSum[0] += low;
    meter.bandSum[1] += mid;
    meter.bandSum[2] += high;
  };

  // A section's sound counts as measured only if the meter
  // actually sampled EVERY second of it: the meter starts
  // asynchronously (a microphone permission prompt can take a
  // moment), and an unmeasured second must never be reported
  // as a silent one.
  const sectionAudioComplete = (
    meter: SectionAudioMeter,
    secs: number,
  ): boolean => {
    for (let i = 0; i < secs; i++) {
      if ((meter.perSecondCount[i] ?? 0) === 0) return false;
    }
    return true;
  };

  const finalizeSectionAudio = (
    meter: SectionAudioMeter,
    secs: number,
  ): SectionAudioSummary => {
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const perSecond: number[] = [];
    for (let i = 0; i < secs; i++) {
      const count = meter.perSecondCount[i] ?? 0;
      perSecond.push(
        count > 0 ? round2((meter.perSecondSum[i] ?? 0) / count) : 0,
      );
    }
    const total = meter.bandSum[0] + meter.bandSum[1] + meter.bandSum[2];
    return {
      perSecond,
      lowShare: total > 0 ? round2(meter.bandSum[0] / total) : 0,
      midShare: total > 0 ? round2(meter.bandSum[1] / total) : 0,
      highShare: total > 0 ? round2(meter.bandSum[2] / total) : 0,
    };
  };

  // The one-line sound summary the stage strip shows for a
  // finished section — the same measured facts the agent got,
  // in the user's words, never dressed up as listening.
  const sectionAudioLine = (audio: SectionAudioSummary | null): string => {
    if (!audio || audio.perSecond.length === 0) {
      return "No sound was measured for this section.";
    }
    const peak = Math.max(...audio.perSecond);
    if (peak < 0.02) return "Sound: near silent the whole section.";
    const peakSec = audio.perSecond.indexOf(peak) + 1;
    const word =
      peak < 0.06
        ? "quiet"
        : peak < 0.15
          ? "moderate"
          : peak < 0.3
            ? "loud"
            : "very loud";
    const quietShare =
      audio.perSecond.filter((v) => v < 0.02).length / audio.perSecond.length;
    const mostly = quietShare >= 0.7 ? "mostly quiet · " : "";
    return `Sound: ${mostly}loudest at ~${peakSec}s in (${word}).`;
  };

  // ---- The section engine: capture a section, analyze it, repeat ----
  // Engaged exactly while the watching conditions hold AND the
  // analysis mode is sections AND the feed moves (camera or
  // picked video — a photo has no sections and keeps the frame
  // loop). Each section: stills are sampled at fixed fractions
  // of its length from the live feed (the same captureFrame the
  // frame loop uses), the meter samples the sound, and at the
  // section's end one more still is captured on the spot — the
  // section's LAST FRAME, taken at the section's final second,
  // with the track snapshot taken in the same moment — and the
  // finished section goes to analyzeSection with that last
  // frame named outright, so the agent knows where the section
  // ended and can anchor anything it places to the last frame's
  // layout — unless the previous section's pass is still in
  // flight, in which case this one is dropped rather than
  // stacked (the next section is already recording). Changing
  // the length timer restarts the engine, so a section is never
  // a mix of two lengths.
  const sectionsEngaged =
    analysisMode === "sections" &&
    liveMode &&
    running &&
    trackingOn &&
    (source === "camera" || source === "video");
  useEffect(() => {
    if (!sectionsEngaged) return;
    let cancelled = false;
    const secs = sectionSecsRef.current;
    // Four sampled stills across the section; the fifth — the
    // LAST FRAME — is captured at the section's end itself, in
    // finishSection below (the analyzeSection cap is 5 stills).
    const STILL_FRACTIONS = [0.1, 0.32, 0.54, 0.76];
    let meter: SectionAudioMeter | null = null;
    void setupSectionAudio().then((m) => {
      if (cancelled) {
        teardownSectionAudio(m);
        return;
      }
      meter = m;
    });
    let index = sectionIndexRef.current;
    let startedAt = performance.now();
    let stills: Array<{ dataBase64: string; atSec: number }> = [];
    let grabbed = 0;
    let shownSec = -1;
    setSectionCapture({ index: index + 1, elapsed: 0 });
    const finishSection = () => {
      index += 1;
      sectionIndexRef.current = index;
      const audio =
        meter && sectionAudioComplete(meter, secs)
          ? finalizeSectionAudio(meter, secs)
          : null;
      // The LAST FRAME: one final still captured right here, at
      // the section's end, so the section's last still IS its
      // last frame (the sampled fractions stop short of the
      // end). If that capture fails, the last sampled still
      // stands as the last frame instead. The track snapshot is
      // taken in this same moment, so the positions the agent
      // receives are positions in the last frame.
      const endB64 = captureFrame();
      if (endB64) {
        stills.push({
          dataBase64: endB64,
          atSec: Math.round(secs * 10) / 10,
        });
      }
      const lastStill = stills[stills.length - 1];
      const lastFrame = {
        atSec: lastStill ? lastStill.atSec : secs,
        stillIndex: Math.max(0, stills.length - 1),
      };
      const tracksAtEnd = buildTracksPayload();
      if (stills.length >= 2 && !liveBusyRef.current) {
        liveBusyRef.current = true;
        sectionMutateRef.current({
          frames: stills,
          secs,
          audio,
          audioLine: sectionAudioLine(audio),
          index,
          lastFrame,
          tracksAtEnd,
        });
      }
      startedAt = performance.now();
      stills = [];
      grabbed = 0;
      shownSec = -1;
      if (meter) resetSectionAudio(meter);
      setSectionCapture({ index: index + 1, elapsed: 0 });
    };
    const tick = () => {
      if (cancelled) return;
      const elapsed = (performance.now() - startedAt) / 1000;
      if (meter) sampleSectionAudio(meter, elapsed);
      while (grabbed < STILL_FRACTIONS.length) {
        const frac = STILL_FRACTIONS[grabbed];
        if (frac === undefined || elapsed < frac * secs) break;
        const b64 = captureFrame();
        if (b64) {
          stills.push({
            dataBase64: b64,
            atSec: Math.round(elapsed * 10) / 10,
          });
        }
        grabbed += 1;
      }
      if (elapsed >= secs) {
        finishSection();
        return;
      }
      const wholeSec = Math.floor(elapsed);
      if (wholeSec !== shownSec) {
        shownSec = wholeSec;
        setSectionCapture({ index: index + 1, elapsed: wholeSec });
      }
    };
    const id = window.setInterval(tick, 250);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      teardownSectionAudio(meter);
      setSectionCapture(null);
    };
    // The audio helpers above are plain component functions over
    // refs; the engine restarts on the engagement inputs below,
    // which is the behavior the comments describe.
  }, [sectionsEngaged, sectionSecs, captureFrame, buildTracksPayload]);

  const setLive = useCallback((on: boolean) => {
    setLiveError(null);
    liveFailRef.current = 0;
    if (!on) {
      // Turning off: clear the live layer so nothing stale lingers.
      setNarration(null);
      setLiveLabels({});
      setFocusId(null);
    }
    setLiveMode(on);
  }, []);

  // The tracking gate's real switch (see the gate state beside
  // the targeting state, where the ref and the wrapper live).
  // ON: the tracker starts detecting (the processing loop's gate
  // opens) and the live watching starts with it — watching is
  // what tracking on MEANS. OFF: the whole watching layer goes
  // away — the track store resets, the rectangles clear, the
  // live layer clears (through setLive), and the targeting
  // locks go with them, since a lock names a track that no
  // longer exists.
  // The tracker switch (see the active-tracker state beside
  // the tracking gate): exactly ONE tracker runs at a time.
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

  const toggleLive = useCallback(() => {
    // The Live AI button works the whole watching state: turning
    // it on opens the tracking gate too (there is nothing to
    // watch without the tracker), and turning it off puts
    // tracking away with it.
    if (liveMode) {
      applyTrackingOrder("off");
    } else {
      applyTrackingOrder("on");
    }
  }, [liveMode, applyTrackingOrder]);

  // Spoken replies on/off. On is the default; turning off also
  // silences a reply mid-playback, and turning on primes the shared
  // audio element from inside this tap so the next reply plays.
  const setVoice = useCallback((on: boolean) => {
    voiceOnRef.current = on;
    setVoiceOnState(on);
    if (on) {
      primeVoice();
    } else {
      speakResultRef.current = false;
      stopVoice();
    }
  }, []);

  const toggleVoice = useCallback(() => {
    setVoice(!voiceOnRef.current);
  }, [setVoice]);

  // ---- tap to select, pinch to zoom, drag to pan ----
  // The stage's handlers run in the CAPTURE phase (see the JSX)
  // so the gesture bookkeeping sees every pointer that lands
  // anywhere on the stage — including on overlay controls and
  // stage chips, whose own handlers stop bubble-phase
  // propagation. Capture only observes; it never blocks, so a
  // control still gets its tap or drag exactly as before. A
  // pointer that starts on a control (or on stage UI outside
  // the feed/overlay wrappers) is remembered in controlPointersRef: it
  // can't select and can't pan alone, but a second finger
  // turns the pair into a pinch wherever the fingers are —
  // that is what makes pinch-to-zoom work over a full-screen
  // game the agent built, whose tap surface owns its touches.
  // Selection used to fire on pointerdown; it now resolves on
  // pointerUP for a clean single-finger tap (down + up, barely
  // moved, no second finger) so that a pinch or a pan never
  // also selects/deselects a rectangle on its way through. A
  // tap still feels instant — down-to-up is one quick touch.
  const handleStageTap = (clientX: number, clientY: number) => {
    if (source === "none" || !fit) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    // The tracked rectangles stay with the FEED, and the feed
    // is never transformed — the pinch zoom moves only the
    // HTML overlay — so a tap maps straight into stage
    // coordinates with no view transform to undo. (Taps that
    // land on overlay controls never reach here: they are
    // control pointers, resolved by the overlay itself.)
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    // The selfie preview is mirrored; flip the tap back into
    // processing coordinates.
    const px = mirrored ? rect.width - cx : cx;
    const py = cy;
    const srcX = (px - fit.ox) / fit.scale;
    const srcY = (py - fit.oy) / fit.scale;
    const procX = (srcX / srcSize.w) * procSize.w;
    const procY = (srcY / srcSize.h) * procSize.h;
    let best: Track | null = null;
    let bestArea = Infinity;
    for (const t of tracksRef.current) {
      const b = t.box;
      if (
        procX >= b.x &&
        procX <= b.x + b.w &&
        procY >= b.y &&
        procY <= b.y + b.h
      ) {
        const area = b.w * b.h;
        if (area < bestArea) {
          bestArea = area;
          best = t;
        }
      }
    }
    if (best) {
      selectTrack(best);
    } else {
      setSelectedId(null);
      setAnswer(null);
      setCropUrl(null);
    }
  };

  const stagePoint = (e: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = stagePointersRef.current;
    pointers.set(e.pointerId, stagePoint(e));
    // Did this finger land on something that owns its touch?
    // Anything interactive inside the overlay (buttons, fields,
    // a game's [data-touch] tap surface), or anything outside
    // the feed/overlay wrappers (the stage's own chips and
    // toggles). Fingers on the feed itself are picture fingers:
    // they may tap-to-select a rectangle, and a drag from one
    // pans the overlay (the feed itself never moves).
    const target = e.target as HTMLElement;
    const inFeed =
      feedWrapRef.current?.contains(target as Node) ?? false;
    const inOverlay =
      ovViewRef.current?.contains(target as Node) ?? false;
    const onControl =
      (!inFeed && !inOverlay) ||
      !!target.closest(
        "button, input, textarea, select, a, [data-touch]",
      );
    if (onControl) {
      controlPointersRef.current.add(e.pointerId);
    } else {
      controlPointersRef.current.delete(e.pointerId);
    }
    if (pointers.size === 2) {
      // Second finger down: a pinch begins. Whatever the first
      // finger was starting (a tap, a pan) is cancelled.
      tapRef.current = null;
      panRef.current = null;
      const [a, b] = [...pointers.values()];
      if (a && b) {
        const v = viewRef.current;
        const cx = (a.x + b.x) / 2;
        const cy = (a.y + b.y) / 2;
        pinchRef.current = {
          startDist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          startScale: v.scale,
          // The content point under the fingers' midpoint: it
          // stays under the midpoint for the whole gesture.
          anchorX: (cx - v.tx) / v.scale,
          anchorY: (cy - v.ty) / v.scale,
        };
      }
    } else if (pointers.size === 1 && !onControl) {
      tapRef.current = {
        pointerId: e.pointerId,
        clientX: e.clientX,
        clientY: e.clientY,
        moved: false,
      };
      const p = stagePoint(e);
      panRef.current = { pointerId: e.pointerId, lastX: p.x, lastY: p.y };
    }
  };

  const onStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = stagePointersRef.current;
    if (!pointers.has(e.pointerId)) return;
    const p = stagePoint(e);
    pointers.set(e.pointerId, p);
    const pinch = pinchRef.current;
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      if (a && b) {
        const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const cx = (a.x + b.x) / 2;
        const cy = (a.y + b.y) / 2;
        const v = viewRef.current;
        v.scale = clamp(
          pinch.startScale * (dist / pinch.startDist),
          MIN_VIEW_SCALE,
          MAX_VIEW_SCALE,
        );
        v.tx = cx - pinch.anchorX * v.scale;
        v.ty = cy - pinch.anchorY * v.scale;
        clampView();
        applyView();
        // A pinch in motion is moving the window — the orb
        // dock peeks up for the length of the gesture.
        setWindowDraggingRef.current(true);
      }
      return;
    }
    const tap = tapRef.current;
    if (tap && tap.pointerId === e.pointerId) {
      if (
        Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > 10
      ) {
        tap.moved = true;
        // A drag across the window — even at home scale, where
        // the drag itself doesn't move it — counts as moving
        // the window: the orb dock peeks up while it lasts.
        setWindowDraggingRef.current(true);
      }
    }
    const pan = panRef.current;
    if (pan && pan.pointerId === e.pointerId) {
      // One finger drags the OVERLAY around whenever it is
      // zoomed — in OR out; the feed underneath never moves.
      // The first few pixels are the tap threshold, not a pan.
      if (viewRef.current.scale !== 1 && tap?.moved) {
        const v = viewRef.current;
        v.tx += p.x - pan.lastX;
        v.ty += p.y - pan.lastY;
        clampView();
        applyView();
        // The window is being dragged — the orb dock peeks up
        // while it moves, so it can be put away from the drag.
        setWindowDraggingRef.current(true);
      }
      pan.lastX = p.x;
      pan.lastY = p.y;
    }
  };

  const endStagePointer = (
    e: ReactPointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    const pointers = stagePointersRef.current;
    const wasPinching = pinchRef.current !== null;
    pointers.delete(e.pointerId);
    controlPointersRef.current.delete(e.pointerId);
    if (pointers.size < 2) pinchRef.current = null;
    if (pointers.size === 0) setWindowDraggingRef.current(false);
    if (pointers.size === 0) {
      const tap = tapRef.current;
      tapRef.current = null;
      panRef.current = null;
      if (
        !cancelled &&
        tap &&
        !tap.moved &&
        !wasPinching &&
        tap.pointerId === e.pointerId
      ) {
        handleStageTap(tap.clientX, tap.clientY);
      }
    } else {
      // A finger remains after a pinch: it starts fresh — it
      // must not finish as a tap or continue as a pan.
      tapRef.current = null;
      panRef.current = null;
    }
  };

  const onStagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) =>
    endStagePointer(e, false);
  const onStagePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) =>
    endStagePointer(e, true);

  // Mouse wheel zooms the same overlay view toward the cursor
  // — the desktop counterpart of the pinch, handy on a big
  // screen. Scrollable overlay tools (a notepad, a text field)
  // keep their wheel.
  const onStageWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (
      (e.target as HTMLElement).closest(
        "textarea, input, select, [data-touch]",
      )
    ) {
      return;
    }
    // The start state's intro scrolls; leave its wheel alone.
    if (source === "none" && !slots.html && !slots.css && !slots.js) {
      return;
    }
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const v = viewRef.current;
    const anchorX = (cx - v.tx) / v.scale;
    const anchorY = (cy - v.ty) / v.scale;
    const factor = Math.exp(-e.deltaY * 0.0016);
    v.scale = clamp(v.scale * factor, MIN_VIEW_SCALE, MAX_VIEW_SCALE);
    v.tx = cx - anchorX * v.scale;
    v.ty = cy - anchorY * v.scale;
    clampView();
    applyView();
  };

  // Safety net: a finger lifted outside the stage never reaches
  // the stage's own pointerup, so clear its bookkeeping at the
  // window instead of leaving a ghost pointer that would turn
  // the next touch into a phantom pinch. (The stage's handler
  // runs first in bubble order and deletes its entry, so this
  // only ever cleans up the leftovers.)
  useEffect(() => {
    const clear = (e: PointerEvent) => {
      const pointers = stagePointersRef.current;
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      controlPointersRef.current.delete(e.pointerId);
      if (pointers.size < 2) pinchRef.current = null;
      if (pointers.size === 0) {
        tapRef.current = null;
        panRef.current = null;
        setWindowDraggingRef.current(false);
      }
    };
    window.addEventListener("pointerup", clear);
    window.addEventListener("pointercancel", clear);
    return () => {
      window.removeEventListener("pointerup", clear);
      window.removeEventListener("pointercancel", clear);
    };
  }, []);

  // The browser's own page zoom never kicks in. A pinch that
  // starts on the menu sheet, the panels, the transcript, or
  // the chat bar would otherwise scale the whole page — tabs
  // and all — in shells that ignore the viewport's
  // user-scalable=no. Only the canvas zooms, through the
  // stage's pointer events above, and pointer events are not
  // affected by swallowing these defaults: gesturestart covers
  // iOS Safari, a two-touch touchmove covers Android/Chrome,
  // and ctrl+wheel covers trackpad pinch on desktop (the
  // stage's own wheel handler still runs and zooms the
  // canvas). One-finger touches are untouched, so the panels
  // and transcript still scroll normally.
  useEffect(() => {
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    document.addEventListener("touchmove", onTouchMove, {
      passive: false,
    });
    document.addEventListener("gesturestart", onGestureStart);
    document.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("gesturestart", onGestureStart);
      document.removeEventListener("wheel", onWheel);
    };
  }, []);

  const selectTrack = (track: Track) => {
    setSelectedId(track.id);
    setAnswer(null);
    setAskError(null);
    const crop = cropRegion(track.box);
    setCropUrl(crop?.url ?? null);
  };

  /**
   * Resolve which track a command means: an explicit number wins —
   * it is the on-screen display number, so it picks the Nth visible
   * rectangle in the order they appear, the one actually labeled
   * with that number (never the internal track id, which the user
   * never sees). With no number: the zoomed track, then the
   * selected one, then the agent's focus pick.
   */
  const resolveTrack = (num: number | null): Track | null => {
    const ts = tracksRef.current;
    if (num != null) {
      return ts[num - 1] ?? null;
    }
    const zid = zoomIdRef.current;
    if (zid != null) {
      const z = ts.find((t) => t.id === zid);
      if (z) return z;
    }
    const sid = selectedIdRef.current;
    if (sid != null) {
      const s = ts.find((t) => t.id === sid);
      if (s) return s;
    }
    if (focusId != null) {
      const f = ts.find((t) => t.id === focusId);
      if (f) return f;
    }
    return null;
  };

  // ---- asking (highlighted track -> answer pinned as a card) ----
  const askMutation = useMutation({
    mutationFn: async (vars: {
      question: string;
      trackId: number;
      entryId: number;
      history: { question: string; answer: string }[];
    }) => {
      const track = tracksRef.current.find((t) => t.id === vars.trackId);
      const crop = track ? cropRegion(track.box) : null;
      if (!crop) {
        throw new Error(
          "Couldn't capture that region. Tap the rectangle again and retry.",
        );
      }
      setCropUrl(crop.url);
      return withAskTimeout(
        api.askAboutRegion({
          imageBase64: crop.base64,
          mimeType: "image/jpeg",
          question: vars.question,
          history: vars.history,
          // Same point-of-view note as the live passes: on the
          // selfie camera the face in the crop is most likely the
          // user's own.
          facing:
            sourceRef.current === "camera" ? facingRef.current : undefined,
        }),
      );
    },
    onSuccess: (data, vars) => {
      setAnswer({
        label: data.label,
        answer: data.answer,
        sources: data.sources,
      });
      // The answer attaches to the highlighted rectangle as a pinned card.
      setPins((ps) => [
        ...ps.filter((p) => p.trackId !== vars.trackId),
        { trackId: vars.trackId, label: data.label, text: data.answer },
      ]);
      settleChatEntry(vars.entryId, {
        status: "answered",
        label: data.label,
        answer: data.answer,
        sources: data.sources,
        error: undefined,
      });
      if (speakResultRef.current) {
        speakResultRef.current = false;
        speakVoice(`${data.label}. ${data.answer}`);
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

  const askAbout = (track: Track, q: string, viaVoice: boolean) => {
    if (askBusyRef.current) {
      // Never drop the message silently: say so, and flag it so
      // the chat form keeps the typed text for a resend.
      chatBusyRef.current = true;
      setNotice({
        kind: "err",
        text: "Still working on the last question — give it a moment, then send that again.",
      });
      return;
    }
    askBusyRef.current = true;
    selectTrack(track);
    speakResultRef.current = viaVoice || voiceOnRef.current;
    const history = conversationHistory();
    const num = displayNumber(tracksRef.current, track.id);
    const entryId = pushChatEntry(
      q,
      num != null ? `Rectangle ${num}` : "Rectangle",
      {
        kind: "region",
        trackId: track.id,
      },
    );
    askMutation.mutate({ question: q, trackId: track.id, entryId, history });
  };

  // ---- asking about the whole scene (no rectangle picked) ----
  // The same "what is that?" interaction, aimed at the whole frame:
  // the answer lands in the deck as a scene card (and in history),
  // and is spoken back while voice replies are on (the default).
  const sceneMutation = useMutation({
    mutationFn: async (vars: {
      question: string;
      entryId: number;
      history: { question: string; answer: string }[];
    }) => {
      const base64 = captureFrame();
      if (!base64) {
        throw new Error("Couldn't capture a frame from the feed.");
      }
      return withAskTimeout(
        api.askAboutScene({
          imageBase64: base64,
          mimeType: "image/jpeg",
          question: vars.question,
          history: vars.history,
          facing:
            sourceRef.current === "camera" ? facingRef.current : undefined,
        }),
      );
    },
    onSuccess: (data, vars) => {
      setSceneAnswer({
        label: data.label,
        answer: data.answer,
        sources: data.sources,
      });
      settleChatEntry(vars.entryId, {
        status: "answered",
        label: data.label,
        answer: data.answer,
        sources: data.sources,
        error: undefined,
      });
      if (speakResultRef.current) {
        speakResultRef.current = false;
        speakVoice(`${data.label}. ${data.answer}`);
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

  const askScene = (q: string, viaVoice: boolean) => {
    if (askBusyRef.current) {
      // Same no-silent-drop rule as askAbout.
      chatBusyRef.current = true;
      setNotice({
        kind: "err",
        text: "Still working on the last question — give it a moment, then send that again.",
      });
      return;
    }
    askBusyRef.current = true;
    speakResultRef.current = viaVoice || voiceOnRef.current;
    setSceneAnswer(null);
    const history = conversationHistory();
    const entryId = pushChatEntry(q, "Whole scene", { kind: "scene" });
    sceneMutation.mutate({ question: q, entryId, history });
  };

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

  /** Re-run a failed or timed-out ask, under its own transcript
   *  entry. A region ask whose rectangle has left the scene falls
   *  back to asking about the whole scene, and the entry says so. */
  const retryChatEntry = (entry: ChatEntry) => {
    const retry = entry.retry;
    // A fast-lane exchange retries through the fast lane.
    if (retry.kind === "quick") {
      if (askBusyRef.current || placeBusyRef.current) {
        setNotice({
          kind: "err",
          text: "Still working on the last one — give it a moment, then send that again.",
        });
        return;
      }
      askBusyRef.current = true;
      speakResultRef.current = voiceOnRef.current;
      setAskError(null);
      settleChatEntry(entry.id, { status: "pending", error: undefined });
      quickMutateRef.current({
        question: entry.question,
        entryId: entry.id,
        history: conversationHistory(entry.id),
      });
      return;
    }
    // A feed-less chat exchange retries through the agent pass,
    // under its own busy flag — not the ask path.
    if (retry.kind === "agent") {
      if (placeBusyRef.current) {
        setNotice({
          kind: "err",
          text: "Still working on the last one — give it a moment, then send that again.",
        });
        return;
      }
      placeBusyRef.current = true;
      speakResultRef.current = voiceOnRef.current;
      setAskError(null);
      settleChatEntry(entry.id, { status: "pending", error: undefined });
      placeMutateRef.current({
        instruction: entry.question,
        entryId: entry.id,
      });
      return;
    }
    if (askBusyRef.current) {
      setNotice({
        kind: "err",
        text: "Still working on the last question — give it a moment, then send that again.",
      });
      return;
    }
    const history = conversationHistory(entry.id);
    if (retry.kind === "region") {
      const track = tracksRef.current.find((t) => t.id === retry.trackId);
      if (track) {
        askBusyRef.current = true;
        selectTrack(track);
        speakResultRef.current = voiceOnRef.current;
        setAskError(null);
        settleChatEntry(entry.id, { status: "pending", error: undefined });
        askMutation.mutate({
          question: entry.question,
          trackId: track.id,
          entryId: entry.id,
          history,
        });
        return;
      }
      settleChatEntry(entry.id, {
        scope: "Whole scene",
        retry: { kind: "scene" },
      });
    }
    askBusyRef.current = true;
    speakResultRef.current = voiceOnRef.current;
    setAskError(null);
    setSceneAnswer(null);
    settleChatEntry(entry.id, { status: "pending", error: undefined });
    sceneMutation.mutate({ question: entry.question, entryId: entry.id, history });
  };

  const submitQuestion = (raw: string) => {
    const q = raw.trim();
    if (!q) {
      setAskError("Type a question first.");
      return;
    }
    const trackId = selectedIdRef.current;
    const track =
      trackId != null
        ? (tracksRef.current.find((t) => t.id === trackId) ?? null)
        : null;
    if (!track) {
      setAskError(
        "Tap a tracked rectangle to highlight it first — your question attaches to that one.",
      );
      return;
    }
    setAskError(null);
    setAnswer(null);
    askAbout(track, q, false);
  };

  // ---- capturing a still and saving it ----
  const captureMutation = useMutation({
    mutationFn: async (vars: { trackId: number }) => {
      const track = tracksRef.current.find((t) => t.id === vars.trackId);
      const crop = track ? cropRegion(track.box, 640) : null;
      if (!crop) {
        throw new Error(
          "Couldn't capture that region. Tap the rectangle again and retry.",
        );
      }
      return api.saveCapture({
        imageBase64: crop.base64,
        mimeType: "image/jpeg",
      });
    },
    onSuccess: (data, vars) => {
      setNotice({ kind: "ok", text: `Saved capture: ${data.label}` });
      if (speakResultRef.current) {
        speakResultRef.current = false;
        speakVoice(`Saved. ${data.label}. ${data.note}`);
      }
      void vars;
    },
    onError: (e) => {
      speakResultRef.current = false;
      setNotice({
        kind: "err",
        text:
          e instanceof Error ? e.message : "Couldn't save that capture.",
      });
    },
  });

  const captureTrack = (track: Track, viaVoice: boolean) => {
    selectTrack(track);
    speakResultRef.current = viaVoice || voiceOnRef.current;
    captureMutation.mutate({ trackId: track.id });
  };

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => api.deleteHistoryEntry({ id }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const deleteCaptureMutation = useMutation({
    mutationFn: async (id: number) => api.deleteCapture({ id }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["captures"] });
    },
  });

  /** Ask the agent to put something on the screen, in its words. */
  const placeOverlay = useCallback(
    (instruction: string, viaVoice: boolean) => {
      if (placeBusyRef.current) {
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
      if (placeBusyRef.current) {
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

  // ---- command interpreter: voice and typed text land here ----
  // Understands direct orders ("zoom into rectangle one", "capture
  // that and save it", "what was that?", "more sensitive", "pause")
  // and adjusts the scanner live; anything else is treated as a
  // question about the referenced or highlighted rectangle.
  const runCommand = (raw: string, viaVoice: boolean) => {
    const text = raw.trim().replace(/\s+/g, " ");
    if (!text) return;
    const t = text.toLowerCase();
    setAskError(null);

    // Media feed on/off — before the camera switching below,
    // so "switch back to the live camera" is not read as a lens
    // flip. Asking for media (a photo or a video as the feed)
    // opens the phone's native file picker, the same one the
    // Media button in the camera chip's menu opens; the picked
    // file becomes the feed. Switching back is the plain live
    // camera start, conversation kept. ("Open Media" is NOT
    // this command anymore: since the library's player was
    // renamed to Media, that phrase opens the Media app — the
    // library route below — and the feed picker is reached by
    // "use a photo" / "pick a video" and its chip button.)
    if (
      /\blive camera\b|\bback to (the )?(live |real )?camera\b|\breal camera\b|\buse the (live |real )?camera\b/.test(
        t,
      ) &&
      sourceRef.current === "video"
    ) {
      void startCamera({ keepChat: true });
      setNotice({
        kind: "ok",
        text: "Live camera — back to the real feed.",
      });
      return;
    }
    if (
      /\bsimulated (feed|video|mode)\b|\bsample (video|feed)\b|\btest (video|feed|mode)\b|\buse a video as (the )?(feed|camera)\b|\bplay a video as (the )?(feed|camera)\b|\buse (a |my )?(photo|picture|media)\b|\bpick (a )?(photo|video|media)\b/.test(
        t,
      )
    ) {
      mediaInputRef.current?.click();
      setNotice({
        kind: "ok",
        text: "Pick a photo or a video — it becomes the feed: a video plays for the tracker and Live AI like the camera feed, and a photo is read as a single still frame.",
      });
      return;
    }

    // The look action: "look at this", "take a look around",
    // "what do you see?", "scan this", "take a picture". The
    // robot looks WITHOUT showing the feed — hidden camera, one
    // still snapped and saved, its recreation as a window —
    // whether the camera is off (it wakes hidden, then sleeps
    // again), running shown (the feed hides), or already hidden.
    // Before the lens/camera switching below, so "look at me
    // with the selfie camera" is a look through that lens, not
    // just a flip; a bare "selfie camera" / "camera on" carries
    // no look words and falls through untouched. "Look up /
    // look for / look into" are research, not eyes, and never
    // match; "look at the weather" is a lookup wearing look's
    // clothes and is turned away by name. "What is this?" is a
    // look only when there is no shown feed to answer from —
    // with the feed up, the scene/rectangle ask below already
    // answers it in place.
    {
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
          (sourceRef.current === "none" || feedHiddenRef.current)) ||
        // "Capture this" with no shown feed has no rectangle to
        // capture — it is a look. With the feed up it stays the
        // rectangle capture below.
        (/\b(capture|snap) (this|that|it)\b/.test(t) &&
          (sourceRef.current === "none" || feedHiddenRef.current));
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
        performLookRef.current?.({
          reason: "asked",
          instruction: text,
          ...(facing ? { facing } : {}),
          wantSpeak: viaVoice || voiceOnRef.current,
        });
        return;
      }
    }

    // Camera switching comes before the no-feed guard: these
    // commands start the camera themselves. All of them keep the
    // conversation — a lens flip mid-chat is not a new session.
    if (/\bselfie\b|\bfront camera\b/.test(t)) {
      setFacingAndRestart("user", true);
      setNotice({ kind: "ok", text: "Selfie camera — front camera on." });
      return;
    }
    if (/\bback camera\b|\brear camera\b/.test(t)) {
      setFacingAndRestart("environment", true);
      setNotice({ kind: "ok", text: "Rear camera on." });
      return;
    }
    if (/\bflip camera\b|\bswitch camera\b|\bswap camera\b/.test(t)) {
      flipCamera(true);
      setNotice({ kind: "ok", text: "Camera flipped." });
      return;
    }

    // Hide / show the camera feed (mirror mode) — BEFORE the
    // camera on/off commands below, so "turn off the camera
    // feed" hides the picture instead of stopping the camera.
    // Hiding never stops the stream: the camera keeps running
    // for hand tracking and for the agent's eyes; the stage just
    // stops painting it and shows only the canvas — the mode for
    // a phone mirrored to a TV or projector.
    if (
      /\bhide\b[^.]*\bfeed\b|\bturn off the (camera )?feed\b|\bdon'?t show\b[^.]*\bfeed\b|\bmirror mode\b|\btv mode\b/.test(
        t,
      )
    ) {
      if (feedHiddenRef.current) {
        setNotice({
          kind: "ok",
          text: "The feed is already hidden — the camera is still watching; only the canvas shows. Say “show the camera feed” to bring the picture back.",
        });
      } else {
        applyFeedHidden(true);
      }
      return;
    }
    if (
      /\b(show|unhide|bring back)\b[^.]*\bfeed\b|\bturn on the (camera )?feed\b/.test(
        t,
      )
    ) {
      if (!feedHiddenRef.current) {
        setNotice({
          kind: "ok",
          text: "The camera feed is already showing.",
        });
      } else {
        applyFeedHidden(false);
      }
      return;
    }

    // Camera on / off: the hybrid's core switch. Off stops the
    // stream and blanks the stage while the chat, the canvas, and
    // the voice stay live; on restarts the feed, keeping the
    // conversation that's already going.
    if (
      /\bcamera off\b|\bturn off the camera\b|\bstop the camera\b|\bkill the camera\b/.test(
        t,
      )
    ) {
      stopCamera();
      setNotice({
        kind: "ok",
        text: "Camera off — the chat, the canvas, and my voice stay live. Say “camera on” when you want eyes again.",
      });
      return;
    }
    if (
      /\bcamera on\b|\bturn on the camera\b|\bstart the camera\b/.test(t)
    ) {
      void startCamera({ keepChat: true });
      setNotice({ kind: "ok", text: "Camera on." });
      return;
    }

    // Flashlight (torch) on/off — setTorch reports back through the
    // notice, including when this camera can't be controlled.
    if (/\bflashlight\b|\bflash\b|\btorch\b/.test(t)) {
      void setTorch(!/\boff\b/.test(t));
      return;
    }

    // Spoken replies on/off — on by default; "voice off" (or mute)
    // is the only way replies stop reading themselves aloud.
    if (
      /\bvoice (on|off)\b/.test(t) ||
      /\bspoken replies\b/.test(t) ||
      /\b(unmute|mute)\b/.test(t)
    ) {
      const off =
        /\boff\b/.test(t) ||
        (/\bmute\b/.test(t) && !/\bunmute\b/.test(t));
      setVoice(!off);
      setNotice({
        kind: "ok",
        text: off
          ? "Voice replies off — answers stay on screen. Say “voice on” to hear them again."
          : "Voice replies on — answers read themselves aloud as they land.",
      });
      return;
    }

    // React to the camera on/off (the reaction foundation):
    // "stop reacting" / "reactions off" puts the noticing
    // away; "react on" / "start reacting" brings it back. The
    // menu's React toggle does the same on tap, and the
    // choice persists on the device either way.
    if (
      /\b(react|reactions?)\s+(on|off)\b/.test(t) ||
      /\b(stop|start|quit)\s+reacting\b/.test(t) ||
      /\bdon'?t react\b/.test(t) ||
      /\breact to (the camera|things|stuff)\b/.test(t)
    ) {
      const off =
        /\boff\b/.test(t) ||
        /\b(stop|quit)\s+reacting\b/.test(t) ||
        /\bdon'?t react\b/.test(t);
      setReactOn(!off);
      setNotice({
        kind: "ok",
        text: off
          ? "Reacting off — the robot won't react to things the camera sees. Say “react on” to bring it back."
          : "Reacting on — hold something up to the camera and the robot will notice it and name it. With the feed hidden it gets curious and takes a look on its own.",
      });
      return;
    }

    // Hand occlusion on/off: the tracked hand passes in front of
    // world cards and clips; the user's tools stay on top either
    // way. "Hand behind the cards" turns it back off.
    if (/\bocclusion\b|\bhand (over|in front of|behind)\b/.test(t)) {
      const off = /\boff\b|\bbehind\b/.test(t);
      setHandOcclusion(!off);
      setNotice({
        kind: "ok",
        text: off
          ? "Hand occlusion off — the cards draw over your hand again."
          : "Hand occlusion on — your hand passes in front of the overlay and the cards stuck to the room.",
      });
      return;
    }

    // Chat transcript: minimize the answers away for a full feed,
    // or bring them back — mirrors the panel deck commands.
    if (
      /\b(hide|minimize|collapse|close)\b[^.]*\b(transcript|chat|answers?|responses?)\b/.test(
        t,
      )
    ) {
      setTranscriptHidden(true);
      setNotice({
        kind: "ok",
        text: "Transcript hidden — Menu → Controls brings it back, or say “show transcript”.",
      });
      return;
    }
    if (
      /\b(show|open|expand|bring back)\b[^.]*\b(transcript|chat|answers?|responses?)\b/.test(
        t,
      )
    ) {
      setTranscriptHidden(false);
      setNotice({ kind: "ok", text: "Transcript back." });
      return;
    }

    // Tabs: open a fresh one, close the current one, or move
    // to the next — the strip under the stage does the same on
    // tap. Handled before the panel commands so "close tab" is
    // never read as closing a panel.
    if (
      /\bnew tab\b/.test(t) ||
      /\bopen\b[^.]*\banother tab\b/.test(t)
    ) {
      openNewTab();
      return;
    }
    if (/\bclose\b[^.]*\btab\b/.test(t)) {
      const tab = tabsRef.current.find(
        (x) => x.id === activeTabIdRef.current,
      );
      if (closeActiveTab()) {
        setNotice({
          kind: "ok",
          text: tab ? `Closed “${tab.name}”.` : "Tab closed.",
        });
      } else {
        setNotice({
          kind: "err",
          text: "There's no tab open to close.",
        });
      }
      return;
    }
    if (/\b(next|switch|change)\b[^.]*\btab\b/.test(t)) {
      if (tabsRef.current.length > 1) {
        cycleTab();
      } else {
        setNotice({
          kind: "ok",
          text: "Only one tab is open — nothing to switch to.",
        });
      }
      return;
    }

    // Autonomous tab chain, said plainly: "set a timer for 10
    // seconds and write it in notes when it finishes", "timer
    // 1 minute then notes", "run the timer notes chain for 30
    // seconds". Lands locally — the delegation is registered,
    // the Timer opens as a small widget and counts down, and
    // when it finishes it minimizes itself and Notes writes
    // the result down. Richer phrasing (words to write down)
    // rides the agent pass, which delegates the same chain
    // through chainTo. "Cancel the chain" withdraws it.
    if (
      /\b(cancel|stop|disarm|call off)\b[^.]*\b(chain|handoff|hand-off)\b/.test(
        t,
      )
    ) {
      if (disarmChain("timer")) {
        execLibraryAction(
          { appId: "timer", op: "disarmChain" },
          { quiet: true },
        );
        setNotice({
          kind: "ok",
          text: "Chain cancelled — the timer will just finish in its own tab; Notes stays out of it.",
        });
      } else {
        setNotice({
          kind: "ok",
          text: "No chain is armed right now — nothing to cancel. Say “set a timer for 10 seconds and write it in notes when it finishes” to delegate one — a proof photo gets pinned to the note when it lands.",
        });
      }
      return;
    }
    {
      const chainDur =
        /(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/.exec(
          t,
        );
      const chainWords =
        /\b(timer|countdown)\b/.test(t) &&
        (/\bnotes?\b|\bnotepad\b/.test(t) ||
          /\b(proof|evidence|photo|picture|snapshot)\b/.test(t)) &&
        (/\bwhen\b[^.]*\b(done|finish|finishes|finished|ends?)\b/.test(t) ||
          /\bthen\b/.test(t) ||
          /\bchain\b/.test(t) ||
          /\bhand\b[^.]*\boff\b/.test(t) ||
          /\bwrite\b[^.]*\bnotes?\b/.test(t));
      if (chainWords && chainDur) {
        const n = parseFloat(chainDur[1] ?? "0");
        const unit = chainDur[2] ?? "seconds";
        const seconds = Math.max(
          1,
          Math.round(
            unit.startsWith("hour") || unit.startsWith("hr")
              ? n * 3600
              : unit.startsWith("min")
                ? n * 60
                : n,
          ),
        );
        // Words to write down, when quoted or after "note:" —
        // anything fancier (a purpose read from "I'm about
        // to…", a scripted proof lens) is the agent pass's
        // job, which writes the full script. Here the
        // foundation writes the default script, with the
        // user's exact words as its note line.
        const quoted = /["“]([^"”]{2,200})["”]/.exec(text);
        const noted = /\bnote:\s*(.+)$/i.exec(text);
        const chainText = (quoted?.[1] ?? noted?.[1] ?? "").trim() || null;
        applyLibraryResult({
          libraryAction: {
            appId: "timer",
            op: "start",
            seconds,
            chain: defaultChainScript({ seconds, noteText: chainText }),
          },
        });
        setNotice({
          kind: "ok",
          text: `⏱️→📝📸 Chain delegated — Timer is counting down ${seconds} second${seconds === 1 ? "" : "s"} as a widget; when it finishes it minimizes itself, one camera photo is snapped as proof, and Notes writes it down with the photo pinned. Say “cancel the chain” to call it off.`,
        });
        if (voiceOnRef.current) {
          speakVoice(
            `Chain delegated, boss — timer's running, and Notes writes it down with a proof photo when it finishes.`,
          );
        }
        return;
      }
    }

    // Panel deck: minimize for a fuller feed, or bring it back.
    if (
      /\b(hide|minimize|collapse|close)\b[^.]*\b(panels?|controls?|info|deck)\b/.test(
        t,
      ) ||
      /\bfull ?screen\b/.test(t)
    ) {
      setDeckOpen(false);
      setTranscriptHidden(true);
      setNotice({
        kind: "ok",
        text: "Panels hidden — the transcript hides too, and the screen is just the canvas and the chat bar. Menu → Controls brings them back, or say “show panels”.",
      });
      return;
    }
    if (
      /\b(show|open|expand|bring back)\b[^.]*\b(panels?|controls?|info|deck)\b/.test(
        t,
      )
    ) {
      setDeckOpen(true);
      setNotice({ kind: "ok", text: "Panels back." });
      return;
    }

    // The general-purpose library — the dock's second list,
    // reached by swiping up on the displayed orb: "open the
    // library" (or "toolbox" / "general purpose") raises the
    // dock straight into it, the orb turned into a tool; "back
    // to my windows" / "close the library" while it is up
    // returns the saved-windows list. Neither needs the camera.
    if (
      dockMode === "library" &&
      /\b(back|return|close|hide|leave|exit)\b/.test(t) &&
      /\b(library|windows?|tool)\b/.test(t)
    ) {
      backToDockWindows();
      setNotice({
        kind: "ok",
        text: "Back to your saved windows — tap one to bring it back.",
      });
      return;
    }
    if (
      !/\b(close|hide|dismiss|back|leave|exit)\b/.test(t) &&
      (/\blibrary\b/.test(t) ||
        /\btoolbox\b/.test(t) ||
        /\bgeneral[ -]purpose\b/.test(t))
    ) {
      openLibrary();
      setNotice({
        kind: "ok",
        text: "The general-purpose library is up — the orb is a tool now: Calculator, Notes, Timer, Weather, and Media. Tap one to bring it out, or tap the tool to put the library away.",
      });
      return;
    }

    // Open a library app by name: "open the calculator",
    // "launch the timer", "show my notes", "open Media" (or
    // its old name, "open the video player"). A pure open lands right here, the same tap path
    // as the app's card. Asks that DO something with an app
    // ("set a timer for 5 minutes", "calculate 12 × 8", "take
    // a note: …") carry no open verb, so they fall through to
    // the agent pass, which operates the app through the
    // library channel.
    if (
      /\b(open|launch|start|show|bring up|pull up)\b/.test(t) &&
      !/\b(close|hide|dismiss)\b/.test(t) &&
      // A duration makes it an operation, not an open: "start a
      // timer for 5 minutes" belongs to the agent pass, which
      // sets the timer through the library channel.
      !/\d+\s*(min|sec|hour|hr)\b/.test(t) &&
      !/\bfor\s+\d/.test(t)
    ) {
      const appHit = LIBRARY_APPS.find((a) => {
        if (a.id === "media") {
          return (
            /\bmedia\b/.test(t) ||
            /\bvideo player\b/.test(t) ||
            /\bplayer\b/.test(t)
          );
        }
        if (a.id === "notes") return /\bnotes?\b/.test(t) || /\bnotepad\b/.test(t);
        if (a.id === "timer") return /\btimer\b/.test(t) || /\bstopwatch\b/.test(t);
        return new RegExp(`\\b${a.id}\\b`).test(t);
      });
      if (appHit) {
        openLibraryApp(appHit);
        return;
      }
    }

    // The orb dock (slot machine): open it, close it, or save
    // the window on the canvas straight into it. None of these
    // need the camera — the dock works on the blank stage too.
    if (
      !/\b(close|hide|dismiss)\b/.test(t) &&
      (/\b(open|show|bring up)\b[^.]*\b(dock|slot machine)\b/.test(t) ||
        /\b(orb dock|slot machine)\b/.test(t))
    ) {
      openDock();
      setNotice({
        kind: "ok",
        text:
          dockMode === "library"
            ? dockHasWindow
              ? "The dock is up as the tool — drag the window's icon into the tool to save it to the library, or tap the tool to open the library."
              : "The dock is up as the tool — tap the tool to open the library, right where you left it."
            : dockHasWindow
              ? "The orb dock is up — drag the window's icon into the orb to save it, or tap the orb to scroll your saved windows."
              : "The orb dock is up — tap the orb to scroll your saved windows.",
      });
      return;
    }
    if (/\b(close|hide|dismiss)\b[^.]*\b(dock|slot machine)\b/.test(t)) {
      closeDock();
      setNotice({ kind: "ok", text: "Dock away — the screen is clean again." });
      return;
    }
    if (
      /\b(save|put away|dock)\b[^.]*\b(window|screen|canvas)\b[^.]*\b(dock|orb)\b/.test(
        t,
      ) ||
      /\bput (this |the )?window away\b/.test(t)
    ) {
      saveWindowToDock("windows");
      return;
    }

    // Change a saved window's thumbnail by asking: "change the
    // thumbnail on that window", "give the Snake game a frog
    // thumbnail". No tap on the thumbnail is needed — the words
    // ride to the agent pass, which sees the dock (titles,
    // thumbnails, saved JSON) and answers with the window's new
    // thumbnail, and the app saves it to the dock row.
    if (/\bthumbnail\b/.test(t)) {
      placeOverlay(text, viaVoice);
      return;
    }

    // Open a saved window by its thumbnail title: "open the
    // Snake game", "bring back the race timer". The title is
    // the name under the window's thumbnail; when the ask names
    // one — in full, or word for word — that window restores
    // from its saved JSON, the same restore as tapping its card.
    if (
      allDockEntries.length > 0 &&
      /\b(open|restore|bring back|bring up|load|launch)\b/.test(t)
    ) {
      const wordsOf = (s: string) =>
        s.split(/[^a-z0-9]+/).filter((x) => x.length > 0);
      const tWords = wordsOf(t);
      const hit =
        allDockEntries.find((w) => {
          const title = cleanWindowName(w.name).toLowerCase();
          return title.length >= 3 && t.includes(title);
        }) ??
        allDockEntries.find((w) => {
          const words = wordsOf(
            cleanWindowName(w.name).toLowerCase(),
          ).filter((x) => x.length >= 4);
          return (
            words.length > 0 && words.every((x) => tWords.includes(x))
          );
        });
      if (hit) {
        restoreDockWindow(hit);
        return;
      }
    }

    // The trackers (one at a time): cycle them, or name the
    // one to run — "next tracker", "body tracking", "hand
    // tracking", "object tracking", "tracker off". The agent
    // activates the same trackers through its passes.
    if (/\b(next|switch|cycle|change)\b[^.]*\btracker\b/.test(t)) {
      cycleTracker();
      return;
    }
    if (/\b(body|pose|full[- ]body)\s+tracking\b/.test(t) || /\btrack my body\b/.test(t)) {
      setActiveTracker("body");
      return;
    }
    if (/\bhand(s)?\s+tracking\b/.test(t) || /\bface\s+tracking\b/.test(t)) {
      setActiveTracker("hands");
      return;
    }
    if (/\bobject\s+tracking\b/.test(t) || /\brectangle\s+tracking\b/.test(t)) {
      setActiveTracker("objects");
      return;
    }
    if (/\btracker off\b/.test(t)) {
      setActiveTracker("off");
      return;
    }

    // Live audit on/off. Watching runs through the tracking
    // gate: "on" opens the gate (the tracker starts and the loop
    // watches with it), "off" puts the whole watching layer
    // away. With no feed, "on" just arms it — the loop starts by
    // itself the moment a feed returns.
    if (
      /\blive ai\b/.test(t) ||
      /\bstart watching\b/.test(t) ||
      /\bstop watching\b/.test(t)
    ) {
      const off = /\boff\b|\bstop\b/.test(t);
      applyTrackingOrder(off ? "off" : "on");
      setNotice({
        kind: "ok",
        text: off
          ? "Live AI audit off — I've stopped watching."
          : source === "none"
            ? "Live AI armed — it'll start watching the moment the camera's on."
            : "Live AI audit on — I'm watching the rectangles.",
      });
      return;
    }

    // Section analysis: the same toggle (camera chip's menu)
    // and timer (the app menu beside the chat box), by voice
    // or text. Sections
    // make the live loop read the feed in recorded chunks —
    // what happens across each one, sound included — instead
    // of one frame at a time. A length order ("section length
    // 12", "sections 12 seconds") sets the timer's value
    // (clamped to 3–15) and turns sections on with it.
    const sectionLenHit =
      /\bsection length\b[^0-9]{0,10}(\d{1,2})/.exec(t) ??
      /\bsections?\b[^0-9]{0,10}(\d{1,2})\s*(?:seconds?|secs?)\b/.exec(t);
    if (sectionLenHit) {
      const clamped = clampSectionSecs(Number(sectionLenHit[1]));
      setSectionSecs(clamped);
      setAnalysisMode("sections");
      setNotice({
        kind: "ok",
        text: `Section analysis on — sections are ${clamped} seconds long (10 by default, 15 at most). While Live AI watches, it reads the feed one section at a time.`,
      });
      return;
    }
    if (
      /\bsections?\s+(analysis|mode)\b/.test(t) ||
      /\banaly[sz]e in sections\b/.test(t) ||
      /\bsections?\s+on\b/.test(t) ||
      /\bframe\s+(analysis|mode)\b/.test(t) ||
      /\bsingle frames?\b/.test(t) ||
      /\bsections?\s+off\b/.test(t)
    ) {
      const toFrame = /\bframe\b|\bsingle\b|\boff\b/.test(t);
      setAnalysisMode(toFrame ? "frame" : "sections");
      setNotice({
        kind: "ok",
        text: toFrame
          ? "Frame analysis — the agent reads the feed one frame at a time again."
          : `Section analysis on — while Live AI watches, it reads the feed in ${sectionSecsRef.current}-second sections, sound included, instead of single frames. The camera chip's menu holds the toggle too; the length timer is in Menu → Settings.`,
      });
      return;
    }

    // Tracking / targeting off: the watching layer switched off
    // locally — the lock-on titles, the rectangles, and the Live
    // AI labels all go away together, because tracking off means
    // the agent has stopped watching. The explicit targeting-off
    // phrases always land here; "stop tracking" (and the other
    // tracking-off phrases) mean this while tracking or
    // targeting is actually on — with both off, "stop tracking"
    // keeps its old meaning (pausing the feed) further down.
    if (
      /\btargeting off\b|\bstop targeting\b|\bcancel targeting\b|\bturn off (the )?targeting\b|\buntrack\b/.test(
        t,
      ) ||
      (/\bstop tracking\b|\btracking off\b|\bturn off (the )?tracking\b/.test(
        t,
      ) &&
        (targetingRef.current.active || trackingOnRef.current))
    ) {
      applyTrackingOrder("off");
      setNotice({
        kind: "ok",
        text: "Tracking off — I've stopped watching: the rectangles and lock-on titles are gone. Ask me to look at something, or to track something, and I'll turn it back on.",
      });
      return;
    }

    // Tracking on, said outright: "tracking on", "turn tracking
    // on" — the gate opens locally and the agent starts
    // watching. (Asks that name a THING to track — "track the
    // red car" — are aim orders: they ride to the agent pass
    // below, which builds the targeting config for them.)
    if (
      /^tracking on[.!]?$/.test(t) ||
      /^(please\s+)?(can you\s+)?(turn|switch) on (the\s+)?tracking[.!]?$/.test(
        t,
      )
    ) {
      applyTrackingOrder("on");
      setNotice({
        kind: "ok",
        text:
          source === "none"
            ? "Tracking is on — it'll start watching the moment the camera's on."
            : "Tracking on — I'm watching now: up to three tracked objects at a time, and only what I have a reason to track.",
      });
      return;
    }

    // Aim the targeting system: "track the red car", "lock onto
    // my dog", "follow that truck", "keep an eye on both kids".
    // The words ride to the agent pass, which activates the
    // tracker as a tool, builds the JSON targeting config for
    // what was named — one target or several — and binds each
    // target to the rectangle holding it; the lock-on title then
    // rides the thing itself. With no feed, the same pass runs
    // feed-less and turns the camera on first (the follow-up
    // chain aims it with the frame in hand), exactly like any
    // other look the user asks for.
    if (
      /^(please\s+)?(can you\s+)?(track|lock onto|lock on to|follow|target|keep an eye on|keep track of|start tracking|begin tracking)\b/.test(
        t,
      ) ||
      /\b(lock onto|lock on to)\b/.test(t)
    ) {
      placeOverlay(text, viaVoice);
      return;
    }

    // There are no modes to switch between anymore: tracking is
    // the one mode, and drawing lives inside it (on request).
    // Old mode phrases get that answer instead of a dead toggle.
    if (
      /\b(drawing|draw) mode\b|\bswitch to drawing\b|\bar playground\b|\bplayground mode\b|\btracking mode\b|\bswitch to tracking\b|\bback to tracking\b/.test(
        t,
      )
    ) {
      setNotice({
        kind: "ok",
        text: "There's just one mode now — tracking. I watch the feed and answer about what's in it, and I draw on the screen whenever you ask me to.",
      });
      return;
    }

    // Erase the agent's marks.
    if (
      /\bclear\b.*\b(drawings|marks)\b|\berase\b.*\b(drawings|marks)\b/.test(t)
    ) {
      setDrawings([]);
      setNotice({ kind: "ok", text: "Drawings cleared." });
      return;
    }

    // Clear the HTML overlay layer (the feed and marks stay).
    if (
      /\b(clear|remove|erase)\b[^.]*\b(overlays?|elements?)\b/.test(t) ||
      /\bclear the screen\b/.test(t)
    ) {
      // Clearing the screen closes the current tab: with other
      // tabs open, the most recent one takes the canvas. The
      // tab section does that swap; without a tab tracking the
      // window, the plain explicit clear below — the persist
      // guard lets this empty canvas be saved over the agent's
      // stored work.
      const others = tabsRef.current.filter(
        (x) => x.id !== activeTabIdRef.current,
      ).length;
      const viaTabs = closeActiveTab();
      if (!viaTabs) {
        explicitEmptySaveRef.current = true;
        setSlots(EMPTY_SLOTS);
      }
      setNotice({
        kind: "ok",
        text:
          viaTabs && others > 0
            ? "Cleared — that tab is closed, and your most recent other window is on the canvas now."
            : "Overlay cleared — the screen is the feed and the marks again.",
      });
      return;
    }

    // Named-piece removal: "remove the laser", "take the UFO
    // off", "can you remove the little laser thing". This routes
    // to the slot-editing removal path in BOTH modes — never to
    // the question fallback, whose plain camera frame can't even
    // see the piece. A removal verb at the head of the command
    // always counts; a removal verb anywhere counts when the
    // command names a word from the build log or the slot code
    // (the piece's name), or when it doesn't point at a tracked
    // rectangle instead.
    {
      const verbStart =
        /^(please\s+)?(can you\s+)?(could you\s+)?(remove|take off|take down|erase|delete|get rid of)\b/.test(
          t,
        );
      const removalWords =
        /\b(remove|erase|delete)\b/.test(t) ||
        /\btake\b[^.]*\boff\b/.test(t) ||
        /\btake down\b/.test(t) ||
        /\bget rid of\b/.test(t);
      const trackRef =
        /\b(rectangle|rect|track|box)\b[^.]*\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/.test(
          t,
        );
      const canvasHasWork =
        !!slotsRef.current.html ||
        !!slotsRef.current.css ||
        !!slotsRef.current.js ||
        drawingsRef.current.length > 0;
      if (
        (verbStart || removalWords) &&
        canvasHasWork &&
        (verbStart || canvasPieceNamed(t) || !trackRef)
      ) {
        removeOverlayPiece(text, viaVoice);
        return;
      }
      if (verbStart && !canvasHasWork && !trackRef) {
        setNotice({
          kind: "ok",
          text: "There's nothing on the canvas to take off — it's already clear.",
        });
        return;
      }
    }

    // THE HYBRID — no feed: everything above this point (camera
    // on/off and flipping, flashlight, voice, occlusion,
    // transcript and panel commands, clearing,
    // named-piece removal) already works without a feed, because
    // none of it needs eyes. What remains below does — zoom,
    // capture, thresholds, pausing a feed that isn't running —
    // so those orders get an honest "camera's off" instead of a
    // dead end. Everything else falls to the agent pass: with no
    // image it still answers from the conversation, builds on the
    // canvas over the blank screen, looks things up, speaks
    // through the voice slot, and turns the camera on itself when
    // it needs to see.
    if (source === "none") {
      if (
        /\bzoom\b|\blook closer\b|\benlarge\b|\bmagnify\b/.test(t) ||
        /\b(capture|snapshot|snap)\b/.test(t) ||
        /\bsensitive\b|\bthreshold\b|\bmore boxes\b|\bfewer boxes\b|\btoo many boxes\b/.test(
          t,
        ) ||
        /^(pause|stop|resume|unpause)\b/.test(t)
      ) {
        setNotice({
          kind: "err",
          text: "That one needs the camera — say “turn the camera on”, or just ask me what you want and I'll switch it on when I need to see.",
        });
        return;
      }
      // The balance, simple end: an obvious conversational
      // message takes the fast lane — a quick answer performed
      // with the same intro, no chain — instead of the full
      // agent pass.
      if (isSimpleChatMessage(text)) {
        askQuick(text, viaVoice);
        return;
      }
      placeOverlay(text, viaVoice);
      return;
    }

    if (
      /\bmore sensitive|lower (the )?threshold|find more|more boxes|more rectangles\b/.test(
        t,
      )
    ) {
      const next = clamp(thresholdRef.current - 15, 30, 140);
      setThreshold(next);
      setNotice({
        kind: "ok",
        text: `Edge threshold ${next} — picking up fainter outlines now.`,
      });
      return;
    }
    if (
      /\bless sensitive|raise (the )?threshold|higher (the )?threshold|fewer boxes|fewer rectangles|too many boxes|too many rectangles\b/.test(
        t,
      )
    ) {
      const next = clamp(thresholdRef.current + 15, 30, 140);
      setThreshold(next);
      setNotice({
        kind: "ok",
        text: `Edge threshold ${next} — keeping only strong outlines now.`,
      });
      return;
    }
    const threshMatch = t.match(/threshold\D{0,12}(\d{1,3})/);
    if (threshMatch?.[1]) {
      const next = clamp(Number(threshMatch[1]), 30, 140);
      setThreshold(next);
      setNotice({ kind: "ok", text: `Edge threshold set to ${next}.` });
      return;
    }

    // Pause / resume the feed.
    if (/^(pause|stop)( the)?( feed| tracking| video)?[.!]?$/.test(t)) {
      setRunningBoth(false);
      setNotice({ kind: "ok", text: "Paused." });
      return;
    }
    if (/^(resume|unpause|keep going|start)( the)?( feed| tracking)?[.!]?$/.test(t)) {
      setRunningBoth(true);
      setNotice({ kind: "ok", text: "Tracking again." });
      return;
    }

    const num = spokenTrackNumber(t);

    // Capture & save a still.
    if (/\b(capture|save|snapshot|snap|keep|store|grab)\b/.test(t)) {
      const track = resolveTrack(num);
      if (!track) {
        setNotice({
          kind: "err",
          text:
            num != null
              ? `There's no rectangle ${num} on screen right now.`
              : "Tell me which rectangle to capture — say “capture rectangle one”, or tap one first.",
        });
        return;
      }
      captureTrack(track, viaVoice);
      return;
    }

    // Zoom out / close the zoom — checked before zoom-in, which would
    // otherwise swallow the word "zoom".
    if (/\bzoom out\b|\bclose (the )?zoom\b|\bback out\b/.test(t)) {
      setZoomId(null);
      setNotice({ kind: "ok", text: "Zoom closed." });
      return;
    }

    // Zoom into a rectangle.
    if (/\b(zoom|closer|enlarge|magnify|bigger|look closer)\b/.test(t)) {
      const track = resolveTrack(num);
      if (!track) {
        setNotice({
          kind: "err",
          text:
            num != null
              ? `There's no rectangle ${num} on screen right now.`
              : "Tell me which rectangle to zoom into — say “zoom into rectangle one”, or tap one first.",
        });
        return;
      }
      selectTrack(track);
      setZoomId(track.id);
      const zoomNum = displayNumber(tracksRef.current, track.id);
      setNotice({
        kind: "ok",
        text:
          zoomNum != null
            ? `Zoomed into rectangle ${zoomNum}.`
            : "Zoomed in.",
      });
      return;
    }

    // A bare reference ("rectangle two", "select number 3") selects it.
    // Fully anchored so a real question mentioning a rectangle still
    // falls through to the question path below.
    if (
      num != null &&
      /^(please\s+)?(select|highlight|show|open)?\s*(the\s+)?(rectangle|rect|track|box|number|#)?\s*#?\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*(one)?\s*[.!]?$/.test(
        t,
      )
    ) {
      const track = resolveTrack(num);
      if (track) {
        selectTrack(track);
        setNotice({
          kind: "ok",
          text: `Rectangle ${num} highlighted.`,
        });
      } else {
        setNotice({
          kind: "err",
          text: `There's no rectangle ${num} on screen right now.`,
        });
      }
      return;
    }

    // user's hand, a filter on their face. These steer the next
    // draw pass — the words ride along to the agent, which does
    // the actual drawing.
    if (
      /\brobot hand\b|\bface filter\b|\bfilter on my face\b|\bglasses on (me|my face)\b|\bdevice on my (hand|wrist)\b/.test(
        t,
      )
    ) {
      pendingInstructionRef.current = text;
      if (!liveMode) setLive(true);
      requestDraw();
      setNotice({
        kind: "ok",
        text: "On it — putting that on you now. Hold your hand or face in view and it sticks while you move.",
      });
      return;
    }

    // Interactive tools: "give me a notepad", "a pencil so I can
    // draw", "a button I can poke", "put a timer on the screen".
    // These ride to the placeOverlay action like any other piece —
    // the agent authors the tool and the user operates it. They
    // are never on screen by default; asking is what creates one.
    if (
      /\bnotepad|note pad\b/.test(t) ||
      /\bpencil\b|\bdraw ?pad\b|\bdrawing pad\b|\bsketch ?pad\b/.test(t) ||
      /\b(let me|i want to|i wanna|can i) draw\b/.test(t) ||
      /\b(timer|stopwatch|countdown)\b/.test(t) ||
      (/\bbutton\b/.test(t) &&
        /\b(poke|press|tap|push|screen|overlay|click)\b/.test(t)) ||
      (/\b(video|clip|animation|movie|gif)\b/.test(t) &&
        /\b(put|place|show|play|add|drop|create|make|give me)\b/.test(t))
    ) {
      placeOverlay(text, viaVoice);
      return;
    }

    // "Put this on the screen": the HTML overlay canvas. Any
    // place verb is an overlay request, and asking to put
    // something on the head/face/hand always is. The words
    // ride to the placeOverlay action, which decides the actual
    // piece — emoji, words, a card, a 3D shape — and where it sits.
    const isPlaceVerb =
      /^(please\s+)?(can you\s+)?(put|place|show|add|display|drop|stick|give me|create|make)\b/.test(
        t,
      );
    if (
      isPlaceVerb ||
      /\bput\b[^.]*\bon (my|the) (head|face|hand)\b/.test(t)
    ) {
      placeOverlay(text, viaVoice);
      return;
    }

    // (Named-piece removal — "remove the laser" — is routed
    // earlier, beside the clear-overlay command, so it reaches
    // the slot-editing removal path.)

    // A draw-shaped order steers the next pass: the
    // words ride along to the agent, which does the actual drawing.
    // Body-shaped orders ("put … on my hand", "check my hand") steer
    // it too — tracking is whole-screen, not rectangle-first.
    if (
      /^(please\s+)?(draw|sketch|mark|circle|outline|highlight|point to|point at)\b/.test(
        t,
      ) ||
      /^(please\s+)?(start|begin) drawing\b/.test(t) ||
      (/\b(hand|face)\b/.test(t) &&
        /^(please\s+)?(put|place|add|check|stick|give me)\b/.test(t))
    ) {
      pendingInstructionRef.current = text;
      if (num != null) {
        const tr = resolveTrack(num);
        if (tr) selectTrack(tr);
      }
      if (!liveMode) setLive(true);
      requestDraw();
      setNotice({ kind: "ok", text: "On it — redrawing with that in mind." });
      return;
    }

    // The visual answer (the Visual Interaction Instruction
    // System baseline): a question that describes the layout of
    // its answer — "what's the weather? big temperature at the
    // top, the forecast in a list below it" — is a build order,
    // not a text question: the question becomes the instruction
    // and the interface is the reply. It rides to the
    // placeOverlay pass, which answers by building the answer as
    // a window following the described layout (the narration and
    // voice slot still carry the short spoken answer). A
    // question with no layout in it falls through to the plain
    // ask paths below.
    {
      const questionShaped =
        /\?\s*$/.test(t) ||
        /^(what|what's|how|why|when|where|who|which|is|are|do|does|did|can you|could you|tell me|explain)\b/.test(
          t,
        );
      const layoutDescribed =
        /\blayout\b/.test(t) ||
        /\b(two|2) columns?\b|\bside by side\b/.test(t) ||
        /\bin an? (card|window|panel|box)\b/.test(t) ||
        /\bas an? (card|window|panel)\b/.test(t) ||
        (/\b(title|header|heading|card|list|window|panel)\b/.test(t) &&
          /\b(at|on) the (top|bottom|left|right)\b|\bin the (middle|center|centre)\b|\bbelow it\b|\bunder it\b|\babove it\b/.test(
            t,
          ));
      if (questionShaped && layoutDescribed) {
        placeOverlay(text, viaVoice);
        return;
      }
    }

    // Anything question-shaped goes to the referenced/highlighted
    // rectangle when there is one; with no rectangle in play, the
    // same question is asked about the whole scene instead — "what
    // is that?" never needs a rectangle picked first.
    const track = resolveTrack(num);
    if (track) {
      askAbout(track, text, viaVoice);
      return;
    }
    // The balance, simple end: an obvious conversational
    // message ("how fast can you respond", "are you there") is
    // not a question about the scene — it takes the fast lane
    // and gets its quick answer, performed with the same
    // intro, with no chain at all.
    if (isSimpleChatMessage(text)) {
      askQuick(text, viaVoice);
      return;
    }
    askScene(text, viaVoice);
  };

  // ---- voice input (Web Speech API) ----
  // The microphone lives on the avatar: tapping the perch
  // robot starts accepting audio, tapping it again stops.
  // The input bar at the bottom just displays the words as
  // they are heard (interim results ride `question`), and a
  // final result runs through the same command interpreter
  // typed words take. Returns true when the mic is now on,
  // false when it stopped or could not start — the robot
  // waves on a failed start so the tap is still answered.
  const toggleMic = (): boolean => {
    if (listening) {
      // Detach first: a stopped recognition's late events
      // (a trailing final, its onend) must not run a command
      // the user just cancelled or switch a fresh listen off.
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec?.stop();
      setListening(false);
      return false;
    }
    const Ctor = getSRCtor();
    if (!Ctor) {
      setNotice({
        kind: "err",
        text: "Voice input isn't supported in this browser — type your command in the input bar instead.",
      });
      return false;
    }
    try {
      const rec = new Ctor();
      rec.lang = "en-US";
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (e) => {
        if (recognitionRef.current !== rec) return;
        let interim = "";
        let finalText = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          const alt = r?.[0];
          if (!r || !alt) continue;
          if (r.isFinal) finalText += alt.transcript;
          else interim += alt.transcript;
        }
        if (finalText.trim()) {
          setQuestion("");
          runCommand(finalText, true);
        } else if (interim) {
          setQuestion(interim);
        }
      };
      rec.onerror = (e) => {
        if (recognitionRef.current !== rec) return;
        recognitionRef.current = null;
        setListening(false);
        if (e.error === "not-allowed" || e.error === "service-not-allowed") {
          setNotice({
            kind: "err",
            text: "Microphone access was blocked. Allow mic permission, or type your command instead.",
          });
        } else if (e.error === "network") {
          setNotice({
            kind: "err",
            text: "Voice input needs a network connection to recognize speech — check your signal, or type your command instead.",
          });
        } else if (e.error === "audio-capture") {
          setNotice({
            kind: "err",
            text: "No microphone was available — it may be busy with another app. Type your command instead.",
          });
        } else if (e.error !== "aborted" && e.error !== "no-speech") {
          setNotice({
            kind: "err",
            text: "Voice input hit a snag — type your command instead.",
          });
        }
      };
      rec.onend = () => {
        if (recognitionRef.current !== rec) return;
        recognitionRef.current = null;
        setListening(false);
      };
      recognitionRef.current = rec;
      // Barge-in: the robot stops talking when the user
      // starts, so it never transcribes its own voice.
      stopVoice();
      rec.start();
      setListening(true);
      return true;
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setNotice({
        kind: "err",
        text: "Voice input couldn't start — type your command instead.",
      });
      return false;
    }
  };

  // Stop listening if the component unmounts mid-command.
  useEffect(() => {
    const rec = recognitionRef;
    return () => {
      try {
        rec.current?.abort();
      } catch {
        // Already stopped.
      }
    };
  }, []);

  // Spoken-reply failures (the voice couldn't render, or the browser
  // blocked playback) surface as a notice instead of failing silently.
  useEffect(() => {
    setVoiceFailureListener((message) =>
      setNotice({ kind: "err", text: message }),
    );
    return () => setVoiceFailureListener(null);
  }, []);

  // Prime the shared speech audio element on the user's first tap
  // or key press anywhere — starting the camera, tapping a
  // rectangle, any gesture — so the first spoken reply already
  // plays (mobile autoplay policy refuses audio that no gesture
  // unlocked; zero-gesture autoplay is the browser's hard rule, so
  // the first tap the user makes anyway does the unlocking).
  // Capture phase: the listeners run before any control's own
  // pointer handler can stop the event's propagation.
  useEffect(() => {
    const prime = () => primeVoice();
    window.addEventListener("pointerdown", prime, true);
    window.addEventListener("keydown", prime, true);
    return () => {
      window.removeEventListener("pointerdown", prime, true);
      window.removeEventListener("keydown", prime, true);
    };
  }, []);

  const selectedTrack = tracks.find((t) => t.id === selectedId) ?? null;
  const zoomTrack = tracks.find((t) => t.id === zoomId) ?? null;
  // The Targeting panel's honest lock count: targets actually
  // bound to a track that is on screen right now — never the
  // config's size, never a hardcoded number. With no tracks at
  // all there is nothing to lock onto, and the panel says so
  // ("0 LOCKED — CAMERA / TRACKING OFF") instead of dressing an
  // empty scene up as an active scan.
  const lockedTargetCount = targeting.targets.filter(
    (tgt) =>
      tgt.trackId != null && tracks.some((t) => t.id === tgt.trackId),
  ).length;
  const captureCount = captures.data?.entries.length ?? 0;

  // The working line: whenever a chat-sent request is in flight, a
  // label proves the sent message landed. It renders as a small
  // green chip floating over the bottom of the stage — an overlay,
  // never a row in the bottom stack — so it costs the canvas no
  // space and appears even when everything below is minimized.
  // (The Live AI loop's own passes don't count — only work the
  // user asked for.)
  const thinkingLabel = looking
    ? "Looking…"
    : placeMutation.isPending
      ? placeMutation.variables?.chainStep
      ? `Step ${placeMutation.variables.chainStep.index} of ${placeMutation.variables.chainStep.total}…`
      : placeChatRef.current
        ? "Thinking…"
        : "Putting that on the screen…"
    : removeMutation.isPending
      ? "Taking that off the screen…"
      : captureMutation.isPending
        ? "Saving that capture…"
        : askMutation.isPending ||
            sceneMutation.isPending ||
            quickMutation.isPending
          ? "Thinking…"
          : chainProgress
            ? `Step ${chainProgress.step} of ${chainProgress.total}…`
            : null;

  // Thinking lives in the avatar now: while a request is in
  // flight, an avatar on screen wears its thinking state
  // (the thinking face, a "…" bubble — see useAvatarMachine)
  // and the chip stays away. The chip is the FALLBACK, shown
  // only when no avatar is visibly on screen to think with.
  // Once the intro settles, an avatar is ALWAYS visibly on
  // screen — the idle robot on its perch, or merged into the
  // takeover when one is up (a placed canvas avatar thinks
  // too, but it is never the only one) — so the one window
  // with no state-machine avatar up is the intro itself,
  // while the robot is still performing its boot-up. Each
  // avatar below gets the raw in-flight flag; this flag
  // decides only whether the chip ALSO needs to appear.
  const avatarThinking = thinkingLabel != null && introDone;

  // The reaction foundation's busy gate: the robot does not
  // react over a takeover, an in-place performance, an ask in
  // flight, or its own boot-up — a noticed thing waits as
  // pending (see the reaction engine) and flushes here the
  // moment the avatar is free again.
  reactionBusyRef.current =
    !introDone ||
    avatarShow != null ||
    closingShow != null ||
    lookHostShow != null ||
    thinkingLabel != null ||
    listening;
  useEffect(() => {
    flushPendingNoticeRef.current();
  }, [
    introDone,
    avatarShow,
    closingShow,
    lookHostShow,
    thinkingLabel,
    listening,
    reaction,
  ]);

  // Fully minimized — the default, clean state: the deck is down
  // AND the transcript is hidden (or empty). The bottom is the
  // chat bar alone, notices and info lines stay out of the stack
  // entirely (a notice surfaces its own slim row only while it
  // lasts), and nothing reopens either panel on its own: answers
  // land silently in the hidden transcript (and are spoken), and
  // the only in-flight sign is the avatar's thinking state (the
  // Thinking chip over the stage when no avatar is on screen).
  // The menu button by the chat box brings everything back.
  const fullyMinimized =
    !deckOpen && (chatLog.length === 0 || transcriptHidden);

  // The displayed window's overlay is mounted whenever the
  // live slots hold code, so a piece the agent built stays on
  // the canvas (on screen, and visible TO the agent in its
  // composite snapshots) until it is actually removed. Every
  // OTHER open tab's overlay is mounted too — hidden, inert,
  // and running (TabOverlay) — so background windows keep
  // counting, playing, and holding their state.
  const overlayLive = !!(slots.html || slots.css || slots.js);
  // The displayed tab's script error, for the code panel.
  const ovError = ovErrors[activeTabId ?? "__canvas"] ?? null;

  // The displayed tab's transform wrapper must inherit the
  // current pinch view when it (re)mounts or a switch brings
  // it forward; the view lives in viewRef and is otherwise
  // only written during gestures. (registerOvView applies it
  // on activation too; this covers the mount edges.)
  useEffect(() => {
    applyView();
  }, [overlayLive, activeTabId, applyView]);

  // The deck never reopens itself. Selecting or zooming a
  // rectangle, a whole-scene answer landing, a live-loop pass —
  // none of them touch deckOpen: panels the user swiped away stay
  // away until the user swipes them back. Answers still land in
  // the transcript and the voice, and the selection/zoom state is
  // kept, so opening the deck by hand shows everything as usual.

  // The camera chip's wrapper anchor, when the user has dragged
  // the chip to their own spot: collapsed, the wrapper centers
  // on the saved spot (it is exactly the 40px chip then, the
  // error line aside); with the start menu open, the wrapper
  // anchors by its bottom-right corner at the spot where the
  // chip's own bottom-right corner sat, so the menu grows
  // up-and-left from the chip exactly as it does from its
  // original bottom-right home instead of spilling off the
  // stage edge nearest the chip.
  const camSpot = chipSpots.camera;
  const camChipStyle: CSSProperties | undefined = !camSpot
    ? undefined
    : startMenuOpen
      ? {
          left: `${
            camSpot.x +
            (stageSize.w > 0 ? (20 / stageSize.w) * 100 : 0)
          }%`,
          top: `${
            camSpot.y +
            (stageSize.h > 0 ? (20 / stageSize.h) * 100 : 0)
          }%`,
          transform: "translate(-100%, -100%)",
        }
      : {
          left: `${camSpot.x}%`,
          top: `${camSpot.y}%`,
          transform: "translate(-50%, -50%)",
        };

  // ---- The four-tab menu: registry-driven rows ----
  // The sheet renders CONTROL_REGISTRY (registry.ts): the tab
  // decides where a control lives, the availability rule
  // decides whether it can work right now, and this switch
  // supplies each control's live state and handler. A control
  // whose rule isn't met renders greyed with its reason —
  // visible, never hidden — so the sheet is the complete map
  // even with the camera off.
  const menuReason = (def: ControlDef): string | null => {
    switch (def.availability) {
      case "live-camera":
        return source === "camera" ? null : "Needs the live camera";
      case "feed":
        return source !== "none"
          ? null
          : "Needs a feed — turn the camera on or pick Media";
      case "video-source":
        return source === "video"
          ? null
          : "Needs a video feed — pick one under Media";
      case "media-source":
        return source === "video" || source === "photo"
          ? null
          : "Only while a photo or video feed is up";
      default:
        return null;
    }
  };

  const wallpaperStyleLabel = (spec: WallpaperSpec): string =>
    ({
      "binary-rain": "Binary rain",
      wireframe: "Wireframe space",
      starfield: "Starfield",
      grid: "Perspective grid",
      motes: "Glowing motes",
      waves: "Flowing waves",
      none: "None — plain stage",
    })[spec.style];

  // Ask-the-robot wallpaper restyle: prefill the ask bar and
  // hand it focus, so the request is one edit + send away —
  // the agent restyles only on the user's ask, as always.
  const askWallpaperRestyle = (surface: "intro" | "canvas") => {
    setMenuOpen(false);
    setQuestion(
      surface === "intro"
        ? "Change the intro wallpaper to "
        : "Change the canvas wallpaper to ",
    );
    requestAnimationFrame(() => {
      document.getElementById("chat-question")?.focus();
    });
  };

  const resetAllSettings = () => {
    setVoice(true);
    setChatAudio(false);
    setReactOn(true);
    setAutoLabelOn(true);
    setHandOcclusion(true);
    setCanvasClipboardOn(false);
    setAnalysisMode("frame");
    setSectionSecs(SECTION_DEFAULT_SECS);
    setThreshold(DEFAULT_DETECT.threshold);
    const home = { dock: null, camera: null, chat: null };
    setChipSpots(home);
    saveChipSpots(home);
    setDockMode("windows");
    applyWallpaperResult({ wallpaper: { intro: "default", canvas: "default" } });
    setResetArmed(false);
    setNotice({
      kind: "ok",
      text: "Settings reset to defaults. Saved windows, captures, history, and the canvas are untouched.",
    });
  };

  const renderMenuControl = (def: ControlDef): ReactNode => {
    const reason = menuReason(def);
    const saved = def.persisted ? "Saved" : "This session only";
    switch (def.id) {
      // ---- Controls ----
      case "live-ai":
        return (
          <MenuRowShell
            label={def.label}
            sub={
              liveMode
                ? "Watching — offers next steps as it sees scenarios"
                : "Off — the agent only looks when you ask"
            }
          >
            <MenuSwitch
              label="Toggle live AI analysis of the feed"
              on={liveMode}
              onToggle={toggleLive}
            />
          </MenuRowShell>
        );
      case "tracker":
        return (
          <MenuSegmentedRow
            label={def.label}
            sub={`One at a time · now ${TRACKER_INFO[activeTracker].label}. The stage chip cycles them too.`}
            reason={reason}
            options={TRACKER_CYCLE.map((id) => ({
              value: id,
              label: TRACKER_INFO[id].label,
            }))}
            value={activeTracker}
            onPick={(id) => setActiveTracker(id)}
          />
        );
      case "panels":
        return (
          <MenuRowShell
            label={def.label}
            sub="Inspector: selection, zoom, targeting, drawings"
          >
            <MenuSwitch
              label="Show or hide the control panels"
              on={deckOpen}
              onToggle={() => setDeckOpen((o) => !o)}
            />
          </MenuRowShell>
        );
      case "transcript":
        return (
          <MenuRowShell
            label={def.label}
            sub={
              chatLog.length === 0
                ? "No exchanges yet"
                : `${chatLog.length} ${chatLog.length === 1 ? "exchange" : "exchanges"} this session`
            }
          >
            <MenuSwitch
              label="Show or hide the chat transcript"
              on={!transcriptHidden}
              onToggle={() => setTranscriptHidden((h) => !h)}
            />
          </MenuRowShell>
        );

      // ---- Camera ----
      case "camera-power":
        return (
          <MenuRowShell
            label={def.label}
            sub={
              source === "camera"
                ? feedHidden
                  ? "On · feed hidden (mirror mode)"
                  : "On · live"
                : source === "video"
                  ? "A video feed is up — turning this off clears it"
                  : source === "photo"
                    ? "A photo feed is up — turning this off clears it"
                    : "Off · chat, canvas, and voice stay live"
            }
          >
            <MenuSwitch
              label={
                source !== "none"
                  ? "Camera is on — turn the camera off"
                  : "Camera is off — turn the camera on"
              }
              on={source !== "none"}
              onToggle={() => {
                if (source !== "none") {
                  stopCamera();
                  setNotice({
                    kind: "ok",
                    text: "Camera off — back to the plain canvas. The chat stays live, and the camera chip is still here when you want eyes again.",
                  });
                } else {
                  void startCamera({ keepChat: true });
                }
              }}
            />
          </MenuRowShell>
        );
      case "selfie-flip": {
        const mediaUp = source === "video" || source === "photo";
        return (
          <MenuRowShell
            label={def.label}
            sub={
              source === "camera"
                ? facing === "user"
                  ? "Front camera is live"
                  : "Rear camera is live"
                : "Starts the front camera"
            }
            reason={
              mediaUp
                ? "A media feed is up — go back to the live camera first"
                : null
            }
          >
            <MenuSwitch
              label={
                source === "camera"
                  ? facing === "user"
                    ? "Selfie camera is on — switch to the rear camera"
                    : "Switch to the selfie (front) camera"
                  : "Start the selfie (front) camera"
              }
              on={source === "camera" && facing === "user"}
              disabled={mediaUp}
              onToggle={() => {
                if (source === "camera") {
                  setFacingAndRestart(
                    facing === "user" ? "environment" : "user",
                    true,
                  );
                } else {
                  setFacingAndRestart("user", true);
                }
              }}
            />
          </MenuRowShell>
        );
      }
      case "look":
        return (
          <MenuActionRow
            label={def.label}
            sub={
              looking
                ? "Looking now — feed hidden"
                : "Robot looks without showing the feed, shows its recreation"
            }
            buttonLabel={looking ? "Looking…" : "Look"}
            buttonAriaLabel="Look — the robot looks without showing the camera feed and shows you its recreation of what it sees"
            onAction={() => {
              setMenuOpen(false);
              performLookRef.current?.({
                reason: "asked",
                instruction:
                  "Take a look around and show me what you see.",
                wantSpeak: voiceOnRef.current,
              });
            }}
          />
        );
      case "media":
        return (
          <MenuActionRow
            label={def.label}
            sub="Pick a photo or video — analyzed like a feed"
            buttonLabel="Pick"
            buttonAriaLabel="Open the file picker to choose a photo or a video to analyze as the feed"
            onAction={() => {
              setMenuOpen(false);
              mediaInputRef.current?.click();
            }}
          />
        );
      case "pause-resume":
        return (
          <MenuRowShell
            label={def.label}
            sub={running ? "Feed is live" : "Feed is paused"}
            reason={reason}
          >
            <MenuSwitch
              label={running ? "Pause the feed" : "Resume the feed"}
              on={!running && source !== "none"}
              disabled={!!reason}
              onToggle={toggleRunning}
            />
          </MenuRowShell>
        );
      case "flashlight":
        return (
          <MenuRowShell
            label={def.label}
            sub={torchOn ? "On" : "Phone torch, while the camera runs"}
            reason={reason}
          >
            <MenuSwitch
              label={torchOn ? "Turn the flashlight off" : "Turn the flashlight on"}
              on={torchOn}
              disabled={!!reason}
              onToggle={() => void setTorch(!torchOn)}
            />
          </MenuRowShell>
        );
      case "hide-feed":
        return (
          <MenuRowShell
            label={def.label}
            sub={
              feedHidden
                ? "Hidden — camera still sees, stage shows only the canvas"
                : "Mirror mode: no mirror loop when casting to a TV"
            }
            reason={reason}
          >
            <MenuSwitch
              label={
                feedHidden
                  ? "Show the camera feed on the stage"
                  : "Hide the camera feed — mirror mode: the camera keeps running, the stage shows only the canvas"
              }
              on={feedHidden}
              disabled={!!reason}
              onToggle={() => applyFeedHidden(!feedHidden)}
            />
          </MenuRowShell>
        );
      case "restart-camera":
        return (
          <MenuActionRow
            label={source === "camera" ? def.label : "Use camera"}
            sub={
              source === "camera"
                ? "Restarts the live stream if it gets stuck"
                : "Leaves the media feed for the real camera"
            }
            reason={reason}
            buttonLabel="Restart"
            buttonAriaLabel={
              source === "camera"
                ? "Restart the camera"
                : "Switch to the live camera"
            }
            onAction={() => void startCamera()}
          />
        );
      case "live-camera-return":
        return (
          <MenuActionRow
            label={def.label}
            sub="Leaves the picked photo/video for the real camera"
            reason={reason}
            buttonLabel="Live"
            buttonAriaLabel="Switch back to the live camera"
            onAction={() => void startCamera({ keepChat: true })}
          />
        );
      case "restart-video":
        return (
          <MenuActionRow
            label={def.label}
            sub="Replays the picked video from the beginning"
            reason={reason}
            buttonLabel="Restart"
            buttonAriaLabel="Restart the simulated video from the beginning"
            onAction={restartSimulated}
          />
        );

      // ---- Windows ----
      case "window-dock":
        return (
          <MenuNavRow
            label={def.label}
            sub={
              dockWindows.length === 0
                ? "No saved windows yet — pinch a window small to save one"
                : "Saved windows, in the orb machine"
            }
            count={dockWindows.length}
            onOpen={() => {
              setMenuOpen(false);
              openDock();
            }}
          />
        );
      case "tool-library":
        return (
          <MenuNavRow
            label={def.label}
            sub="Calculator, Notes, Timer, Weather, Media — and windows you filed"
            count={libraryWindows.length}
            onOpen={() => {
              setMenuOpen(false);
              openLibrary();
            }}
          />
        );
      case "saved-captures":
        return (
          <MenuNavRow
            label={def.label}
            sub={
              captureCount === 0
                ? "Stills you told the robot to capture and save"
                : "Stills the robot captured and saved"
            }
            count={captureCount}
            onOpen={() => {
              setMenuOpen(false);
              setShowCaptures(true);
            }}
          />
        );
      case "history":
        return (
          <MenuNavRow
            label={def.label}
            sub="Past questions, with delete per entry"
            onOpen={() => {
              setMenuOpen(false);
              setShowHistory(true);
            }}
          />
        );
      case "new-tab":
        return (
          <MenuActionRow
            label={def.label}
            sub={`${tabs.length} ${tabs.length === 1 ? "window" : "windows"} open — background tabs keep running`}
            buttonLabel="Open"
            buttonAriaLabel="Open a new tab"
            onAction={() => {
              setMenuOpen(false);
              openNewTab();
            }}
          />
        );
      case "clear-overlay": {
        const hasWindow = !!(slots.html || slots.css || slots.js);
        return (
          <MenuActionRow
            label={def.label}
            sub={
              hasWindow
                ? "Closes the window on the canvas (saved copies stay in the dock)"
                : "Nothing on the canvas right now"
            }
            reason={hasWindow ? null : "The canvas is already clear"}
            buttonLabel="Clear"
            buttonAriaLabel="Clear the overlay — close the window on the canvas"
            danger
            onAction={() => {
              if (!closeActiveTab()) {
                explicitEmptySaveRef.current = true;
                setSlots(EMPTY_SLOTS);
              }
            }}
          />
        );
      }
      case "overlay-code":
        return (
          <div className="px-3 py-2.5">
            <p className="text-sm font-medium leading-snug">{def.label}</p>
            <p className="mt-0.5 text-xs leading-snug text-[var(--dim)]">
              The overlay is real code in three slots — HTML pieces,
              CSS looks, JS behavior. Edits apply as you type. · {saved}
            </p>
            {ovError && (
              <p className="mt-1.5 text-[11px] leading-snug text-[var(--danger)]">
                The overlay script hit a snag: {ovError}
              </p>
            )}
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-semibold">
                View / edit the slots (HTML {slots.html.length} · CSS{" "}
                {slots.css.length} · JS {slots.js.length} chars)
              </summary>
              <div className="mt-2 flex flex-col gap-2">
                <label className="block">
                  <span className="font-mono text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">
                    HTML slot
                  </span>
                  <textarea
                    aria-label="Overlay HTML slot"
                    value={slots.html}
                    onChange={(ev) =>
                      setSlots((s) => ({ ...s, html: ev.target.value }))
                    }
                    rows={5}
                    spellCheck={false}
                    placeholder="<div>…</div>"
                    className="mt-1 block w-full rounded-lg border border-[var(--border)] bg-[rgba(6,10,7,0.7)] p-2 font-mono text-[11px] leading-snug text-[var(--text)] outline-none"
                  />
                </label>
                <label className="block">
                  <span className="font-mono text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">
                    CSS slot
                  </span>
                  <textarea
                    aria-label="Overlay CSS slot"
                    value={slots.css}
                    onChange={(ev) =>
                      setSlots((s) => ({ ...s, css: ev.target.value }))
                    }
                    rows={5}
                    spellCheck={false}
                    placeholder="#ov-root .card { … }"
                    className="mt-1 block w-full rounded-lg border border-[var(--border)] bg-[rgba(6,10,7,0.7)] p-2 font-mono text-[11px] leading-snug text-[var(--text)] outline-none"
                  />
                </label>
                <label className="block">
                  <span className="font-mono text-[11px] font-bold uppercase tracking-wide text-[var(--dim)]">
                    JS slot
                  </span>
                  <textarea
                    aria-label="Overlay JS slot"
                    value={slots.js}
                    onChange={(ev) =>
                      setSlots((s) => ({ ...s, js: ev.target.value }))
                    }
                    rows={5}
                    spellCheck={false}
                    placeholder="// runs with `root` and `api` in scope"
                    className="mt-1 block w-full rounded-lg border border-[var(--border)] bg-[rgba(6,10,7,0.7)] p-2 font-mono text-[11px] leading-snug text-[var(--text)] outline-none"
                  />
                </label>
              </div>
            </details>
          </div>
        );
      case "canvas-memory":
        return (
          <div className="px-3 py-2.5">
            <p className="text-sm font-medium leading-snug">{def.label}</p>
            <p className="mt-0.5 text-xs leading-snug text-[var(--dim)]">
              What the robot has built on this canvas — it remembers
              making it across sessions. · {saved}
            </p>
            {creations.length === 0 ? (
              <p className="mt-1.5 text-xs leading-snug text-[var(--dim)]">
                Nothing built yet — ask the robot to put something on
                the screen and it lands here.
              </p>
            ) : (
              <>
                <ul className="mt-1.5 flex flex-col gap-1">
                  {creations.slice(0, 6).map((c) => (
                    <li
                      key={c.id}
                      className="text-[11px] leading-snug text-[var(--text)]"
                    >
                      <span className="text-[var(--dim)]">
                        {new Date(c.createdAt).toLocaleString([], {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                        {" · "}
                      </span>
                      {c.summary}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => clearMemoryRef.current()}
                  className="mt-2 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs"
                >
                  Forget my canvas memory
                </button>
              </>
            )}
          </div>
        );
      case "targeting-config":
        return (
          <div className="px-3 py-2.5">
            <p className="text-sm font-medium leading-snug">{def.label}</p>
            <p className="mt-0.5 text-xs leading-snug text-[var(--dim)]">
              {targeting.active
                ? `Targeting is on — ${targeting.targets.length} lock-on${targeting.targets.length === 1 ? "" : "s"}. The live list is in Panels.`
                : "Targeting is off — ask the robot to track something and its instruction set lands here."}
            </p>
            <details className="mt-2">
              <summary className="cursor-pointer font-mono text-[11px] text-[var(--dim)]">
                Targeting config (JSON) — the agent&apos;s instruction
                set for the tracker
              </summary>
              <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-black/30 p-2 font-mono text-[10px] leading-relaxed text-[var(--dim)]">
                {JSON.stringify(targeting, null, 1)}
              </pre>
            </details>
          </div>
        );

      // ---- Settings ----
      case "voice-canvas":
        return (
          <MenuRowShell
            label={def.label}
            sub={`Answers on the canvas are spoken aloud · ${saved}`}
          >
            <MenuSwitch
              label="Toggle spoken replies on the canvas (voice)"
              on={voiceOn}
              onToggle={toggleVoice}
            />
          </MenuRowShell>
        );
      case "voice-chat":
        return (
          <MenuRowShell
            label={def.label}
            sub={`Chat-mode replies are spoken as they land · ${saved}`}
          >
            <MenuSwitch
              label="Toggle automatic voice replies in chat mode"
              on={chatAudioOn}
              onToggle={() => setChatAudio(!chatAudioOn)}
            />
          </MenuRowShell>
        );
      case "react":
        return (
          <MenuRowShell
            label={def.label}
            sub={`Robot notices and names things the camera sees · ${saved}`}
          >
            <MenuSwitch
              label="Toggle the robot reacting to things the camera notices"
              on={reactOn}
              onToggle={() => {
                const next = !reactOnRef.current;
                setReactOn(next);
                setNotice({
                  kind: "ok",
                  text: next
                    ? "Reacting on — hold something up to the camera and the robot will notice it and name it. With the feed hidden it gets curious and takes a look on its own."
                    : "Reacting off — the robot won't react to things the camera sees. Say “react on” or flip this back to turn it on.",
                });
              }}
            />
          </MenuRowShell>
        );
      case "auto-label":
        return (
          <MenuRowShell
            label={def.label}
            sub={`Detector labels on targeting lock-on plates · ${saved}`}
          >
            <MenuSwitch
              label="Toggle the detector's auto labels on the targeting lock-ons"
              on={autoLabelOn}
              onToggle={() => setAutoLabelOn((on) => !on)}
            />
          </MenuRowShell>
        );
      case "hand-occlusion":
        return (
          <MenuRowShell
            label={def.label}
            sub={`Your tracked hand passes in front of overlays · ${saved}`}
          >
            <MenuSwitch
              label={
                handOcclusion
                  ? "Turn hand occlusion off"
                  : "Turn hand occlusion on"
              }
              on={handOcclusion}
              onToggle={() => setHandOcclusion((v) => !v)}
            />
          </MenuRowShell>
        );
      case "canvas-clipboard":
        return (
          <MenuRowShell
            label={def.label}
            sub={`The phone's select / copy / paste menu on the canvas · ${saved}`}
          >
            <MenuSwitch
              label="Toggle the phone's clipboard menu on the canvas"
              on={canvasClipboardOn}
              onToggle={() => setCanvasClipboardOn((on) => !on)}
            />
          </MenuRowShell>
        );
      case "sections":
        return (
          <MenuRowShell
            label={def.label}
            sub={
              analysisMode === "sections"
                ? `Live AI reads ${sectionSecs}-second sections, sound included · ${saved}`
                : `Live AI reads single frames · ${saved}`
            }
          >
            <MenuSwitch
              label={
                analysisMode === "sections"
                  ? "Section analysis is on — switch back to single-frame analysis"
                  : "Turn on section analysis — the agent reads the feed in recorded sections instead of single frames"
              }
              on={analysisMode === "sections"}
              onToggle={() => {
                const next =
                  analysisMode === "sections" ? "frame" : "sections";
                setAnalysisMode(next);
                setNotice({
                  kind: "ok",
                  text:
                    next === "sections"
                      ? `Section analysis on — while Live AI watches, it reads the feed in ${sectionSecs}-second sections, sound included, instead of single frames.`
                      : "Frame analysis — the agent reads the feed one frame at a time again.",
                });
              }}
            />
          </MenuRowShell>
        );
      case "section-length":
        return (
          <MenuRowShell
            label={def.label}
            sub={`How long each section runs, ${SECTION_MIN_SECS}–${SECTION_MAX_SECS}s · ${saved}`}
          >
            <span className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-label="Shorten the section length by one second"
                disabled={sectionSecs <= SECTION_MIN_SECS}
                onClick={() => setSectionSecs(sectionSecs - 1)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-base font-semibold disabled:opacity-35"
              >
                −
              </button>
              <span
                role="img"
                aria-label={`Section length timer — set to ${sectionSecs} seconds`}
                className="relative h-11 w-11 shrink-0"
              >
                <svg viewBox="0 0 96 96" className="h-11 w-11" aria-hidden>
                  <circle
                    cx="48"
                    cy="48"
                    r="42"
                    fill="var(--bg)"
                    stroke="var(--border)"
                    strokeWidth="4"
                  />
                  <circle
                    cx="48"
                    cy="48"
                    r="42"
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="7"
                    strokeLinecap="round"
                    strokeDasharray={2 * Math.PI * 42}
                    strokeDashoffset={
                      2 * Math.PI * 42 * (1 - sectionSecs / SECTION_MAX_SECS)
                    }
                    transform="rotate(-90 48 48)"
                  />
                  <line
                    x1="48"
                    y1="48"
                    x2={
                      48 +
                      27 *
                        Math.sin(
                          (sectionSecs / SECTION_MAX_SECS) * 2 * Math.PI,
                        )
                    }
                    y2={
                      48 -
                      27 *
                        Math.cos(
                          (sectionSecs / SECTION_MAX_SECS) * 2 * Math.PI,
                        )
                    }
                    stroke="var(--accent)"
                    strokeWidth="5"
                    strokeLinecap="round"
                  />
                  <circle cx="48" cy="48" r="5" fill="var(--accent)" />
                </svg>
                <span className="pointer-events-none absolute inset-x-0 bottom-[3px] text-center font-mono text-[10px] font-bold leading-none">
                  {sectionSecs}s
                </span>
              </span>
              <button
                type="button"
                aria-label="Lengthen the section length by one second"
                disabled={sectionSecs >= SECTION_MAX_SECS}
                onClick={() => setSectionSecs(sectionSecs + 1)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-base font-semibold disabled:opacity-35"
              >
                +
              </button>
            </span>
          </MenuRowShell>
        );
      case "edge-threshold":
        return (
          <div className="px-3 py-2.5">
            <div className="flex items-center gap-3">
              <label
                htmlFor="menu-edge-threshold"
                className="min-w-0 flex-1 text-sm font-medium leading-snug"
              >
                {def.label}
                <span className="mt-0.5 block text-xs font-normal leading-snug text-[var(--dim)]">
                  Lower finds more boxes; higher keeps only strong
                  outlines · {saved}
                </span>
              </label>
              <span className="w-8 shrink-0 text-right font-mono text-xs text-[var(--dim)]">
                {threshold}
              </span>
            </div>
            <input
              id="menu-edge-threshold"
              type="range"
              min={30}
              max={140}
              step={5}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              aria-label="Edge detection threshold"
              className="mt-2 w-full accent-[var(--accent)]"
            />
          </div>
        );
      case "wallpaper-intro":
      case "wallpaper-canvas": {
        const surface = def.id === "wallpaper-intro" ? "intro" : "canvas";
        const spec =
          surface === "intro" ? introWallpaper : canvasWallpaper;
        const isDefault =
          (surface === "intro"
            ? wallpaperQuery.data?.intro
            : wallpaperQuery.data?.canvas) == null;
        return (
          <MenuRowShell
            label={def.label}
            sub={`${wallpaperStyleLabel(spec)}${isDefault ? " · default" : ""} · ${saved}`}
          >
            <span className="flex shrink-0 gap-1.5">
              <button
                type="button"
                aria-label={`Ask the robot to restyle the ${surface} wallpaper`}
                onClick={() => askWallpaperRestyle(surface)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-[13px] font-medium"
              >
                Ask robot
              </button>
              <button
                type="button"
                aria-label={`Reset the ${surface} wallpaper to its default`}
                disabled={isDefault}
                onClick={() =>
                  applyWallpaperResult({
                    wallpaper:
                      surface === "intro"
                        ? { intro: "default", canvas: null }
                        : { intro: null, canvas: "default" },
                  })
                }
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-[13px] font-medium disabled:opacity-40"
              >
                Reset
              </button>
            </span>
          </MenuRowShell>
        );
      }
      case "dock-opens-as":
        return (
          <MenuSegmentedRow
            label={def.label}
            sub={`The dock's form when raised — swipe up on it to flip · ${saved}`}
            options={[
              { value: "windows", label: "Windows (orb)" },
              { value: "library", label: "Library (tool)" },
            ]}
            value={dockMode}
            onPick={(mode) => setDockMode(mode)}
          />
        );
      case "chip-positions-reset": {
        const moved = !!(chipSpots.dock || chipSpots.camera || chipSpots.chat);
        return (
          <MenuActionRow
            label={def.label}
            sub={
              moved
                ? "Dock, camera, and chat chips go back to their home spots"
                : "Chips are at their home spots — drag them anywhere"
            }
            reason={moved ? null : "Nothing to reset"}
            buttonLabel="Reset"
            buttonAriaLabel="Reset the dock, camera, and chat chip positions"
            onAction={() => {
              const home = { dock: null, camera: null, chat: null };
              setChipSpots(home);
              saveChipSpots(home);
              setNotice({
                kind: "ok",
                text: "Chips are back at their home spots. Drag any of them to move it again.",
              });
            }}
          />
        );
      }
      case "reset-all-settings":
        return (
          <MenuActionRow
            label={def.label}
            sub="Defaults for everything above — saved windows, captures, and canvas stay"
            buttonLabel={resetArmed ? "Tap again to reset" : "Reset"}
            buttonAriaLabel={
              resetArmed
                ? "Confirm resetting all settings to defaults"
                : "Reset all settings to defaults"
            }
            danger
            onAction={() => {
              if (resetArmed) {
                resetAllSettings();
              } else {
                setResetArmed(true);
              }
            }}
          />
        );
      case "how-it-works":
        return (
          <div className="px-3 py-2.5">
            <details>
              <summary className="cursor-pointer text-sm font-medium">
                {def.label}
                <span className="mt-0.5 block text-xs font-normal leading-snug text-[var(--dim)]">
                  Voice commands and gestures, in short
                </span>
              </summary>
              <div className="mt-2 flex flex-col gap-1.5 text-xs leading-relaxed text-[var(--dim)]">
                <p>
                  <span className="font-semibold text-[var(--text)]">Talk or type:</span>{" "}
                  “Look at this” · “What is that?” · “Zoom into rectangle
                  one” · “Capture that and save it” · “Draw a circle
                  around rectangle one” · “Put a timer on the screen” ·
                  “Clear overlays”
                </p>
                <p>
                  <span className="font-semibold text-[var(--text)]">Camera:</span>{" "}
                  “Camera off” · “Selfie camera” · “Flashlight on” ·
                  “Hide the camera feed” · “Media” · “Live camera” ·
                  “Section analysis” · “Frame mode”
                </p>
                <p>
                  <span className="font-semibold text-[var(--text)]">Windows:</span>{" "}
                  “New tab” · “Next tab” · “Close tab” — background tabs
                  keep running. Pinch a window small to save it into the
                  dock; swipe up on the orb to flip it to the tool
                  library.
                </p>
                <p>
                  <span className="font-semibold text-[var(--text)]">Stage:</span>{" "}
                  tap the robot to talk; drag the dock, camera, and chat
                  chips anywhere; pinch to zoom the overlay (never the
                  feed). The chat chip always brings you back to chat —
                  the wiring map lives there.
                </p>
                <p>
                  <span className="font-semibold text-[var(--text)]">Live AI:</span>{" "}
                  while it watches, a scenario it spots becomes an offer
                  card — Put it up / No thanks. Offered, never forced.
                </p>
              </div>
            </details>
          </div>
        );
      default:
        return null;
    }
  };

  // ---- render ----
  return (
    <div
      className="relative flex h-dvh flex-col bg-[var(--bg)] text-[var(--text)]"
      // The page itself never pinch-zooms: touches outside the
      // stage may scroll (pan) but the browser gesture never
      // scales the tabs, panels, or chat bar. The stage sets
      // touch-none on itself, which wins for its subtree, so
      // the canvas pinch stays fully custom.
      style={{ touchAction: "pan-x pan-y" }}
    >
      {/* No header: the screen opens on the canvas alone. The
          status line and the Live AI / Voice / Saved / History
          controls that used to sit in a strip up here now live
          in the menu sheet by the chat bar (see the chat bar
          below) — open it with the menu button, close it, and
          the screen is clean again. */}

      {/* Stage — the canvas. Inside it, pinch zoom and pan
          apply to the agent's HTML overlay ONLY: the deck,
          panels, transcript, menu sheet, and chat bar below
          are outside this element and never scale or
          move, and neither does the camera feed inside it. The
          gesture handlers run in the capture phase so the
          bookkeeping sees fingers that land on overlay controls
          and stage chips too (their own handlers stop
          bubble-phase propagation) — capture only observes, so
          those controls still get their events. */}
      <div
        ref={stageRef}
        className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-black${canvasClipboardOn ? "" : " canvas-no-clipboard"}`}
        style={
          canvasClipboardOn
            ? undefined
            : {
                // Belt-and-braces alongside .canvas-no-clipboard:
                // iOS Safari reads the callout / selection off
                // the stage element itself.
                WebkitTouchCallout: "none",
                WebkitUserSelect: "none",
                userSelect: "none",
              }
        }
        onContextMenu={(e) => {
          // Deactivate the native long-press / clipboard menu
          // anywhere on the canvas — games, overlay controls,
          // stage chips — while the canvas clipboard is off.
          // The chat bar is outside this element, so its input
          // never passes through here and always keeps the menu.
          if (!canvasClipboardOn) e.preventDefault();
        }}
        onPointerDownCapture={onStagePointerDown}
        onPointerMoveCapture={onStagePointerMove}
        onPointerUpCapture={onStagePointerUp}
        onPointerCancelCapture={onStagePointerCancel}
        onWheel={onStageWheel}
      >
        {/* The blank canvas's wallpaper: a wireframe 3D space
            by default, restyled only when the user asks the
            agent to change it. It shows only while the canvas
            is actually blank — no feed picture (camera off, or
            mirror mode hiding it) and no window up — behind
            everything else on the stage, so the perch robot,
            chips, and dock sit over it. A window opening or
            the camera coming on covers it, exactly like a
            desktop wallpaper. */}
        {!overlayLive && (source === "none" || feedHiddenActive) && (
          <WallpaperLayer spec={canvasWallpaper} />
        )}
        {/* Feed wrapper: the camera feed, the tracking canvases,
            the hand-occlusion layer, and the label/pin cards.
            NEVER transformed — the feed stays put at full size
            and the tracked rectangles stay on what they mark in
            the camera view. The agent's overlay root lives in
            its own transform wrapper after this one (below), so
            a pinch moves the overlay over this steady picture.
            Stage UI (narration, chips) renders
            after both wrappers, outside any transform.
            MIRROR MODE: while the feed is hidden, this wrapper
            is visibility:hidden — nothing in it paints (no feed,
            no rectangles, no hand picture, no cards), so the
            stage shows only the overlay on the blank stage. The
            video element itself keeps playing underneath:
            visibility (not display) keeps the stream decoding,
            so the edge tracker, the hand tracker, and the
            agent's snapshots keep reading real frames — the
            camera watches the user's hand in front of the TV
            while the TV shows only the canvas. */}
        <div
          ref={feedWrapRef}
          className="absolute inset-0"
          style={
            feedHiddenActive ? { visibility: "hidden" } : undefined
          }
        >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label="Live camera feed"
          onLoadedMetadata={(e) => {
            setSrcSize({
              w: e.currentTarget.videoWidth,
              h: e.currentTarget.videoHeight,
            });
          }}
          className="absolute"
          style={
            fit && (source === "camera" || source === "video")
              ? {
                  width: srcSize.w * fit.scale,
                  height: srcSize.h * fit.scale,
                  left: fit.ox,
                  top: fit.oy,
                  transform: mirrored ? "scaleX(-1)" : undefined,
                }
              : { width: "100%", height: "100%", opacity: 0 }
          }
        />
        {source === "photo" && photoUrl && (
          <img
            ref={imgRef}
            src={photoUrl}
            alt="Uploaded scene being scanned for edges"
            onLoad={(e) => {
              setSrcSize({
                w: e.currentTarget.naturalWidth,
                h: e.currentTarget.naturalHeight,
              });
            }}
            className="absolute"
            style={
              fit
                ? {
                    width: srcSize.w * fit.scale,
                    height: srcSize.h * fit.scale,
                    left: fit.ox,
                    top: fit.oy,
                  }
                : { width: "100%", height: "100%", objectFit: "cover" }
            }
          />
        )}
        <canvas
          ref={canvasRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full"
          style={{ transform: mirrored ? "scaleX(-1)" : undefined }}
        />
        {/* Hand occlusion layer: the live camera picture clipped
            to each tracked hand's silhouette, stacked ABOVE the
            world-anchored cards (pins, labels, z-15 overlay
            pieces) and BELOW the user's tools (z-17 pieces).
            Where a hand passes, the real hand covers
            the pieces beneath it — they look like they sit behind
            the hand. Drawn by the occlusion-layer effect; empty
            whenever no hand is tracked or occlusion is off. */}
        <canvas
          ref={occCanvasRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 z-[16] h-full w-full"
          style={{ transform: mirrored ? "scaleX(-1)" : undefined }}
        />

        {/* Live AI label cards, following their tracks */}
        {Object.entries(liveLabels).map(([idStr, info]) => {
          const track = tracks.find((t) => t.id === Number(idStr));
          if (!track) return null;
          // A pinned answer card already speaks for this track.
          if (pins.some((p) => p.trackId === track.id)) return null;
          const b = procToStage(track.box);
          if (!b) return null;
          const above = b.y - 76 > 0;
          const isFocus = track.id === focusId;
          return (
            <div
              key={`live-${track.id}`}
              className="pin-card pointer-events-none absolute z-10 w-44 max-w-[60vw] rounded-lg border bg-[rgba(10,14,10,0.9)] p-2 shadow-lg"
              style={{
                left: cardLeft(b, 184),
                top: above ? undefined : b.y + b.h + 8,
                bottom: above ? stageSize.h - b.y + 8 : undefined,
                borderColor: isFocus ? "var(--pin)" : "var(--accent-dim)",
                opacity: info.relevance === "low" ? 0.72 : 1,
              }}
            >
              <div className="flex items-center gap-1.5">
                <p className="min-w-0 flex-1 font-mono text-[11px] font-bold uppercase tracking-wide text-[var(--accent)]">
                  {info.label}
                </p>
                <span
                  aria-hidden
                  className="inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{
                    background:
                      info.relevance === "high"
                        ? "var(--pin)"
                        : info.relevance === "medium"
                          ? "var(--accent)"
                          : "var(--dim)",
                  }}
                />
                <span className="sr-only">
                  Relevance: {info.relevance}
                </span>
              </div>
              <p className="line-clamp-2 text-xs leading-snug text-[var(--text)]">
                {info.note}
              </p>
            </div>
          );
        })}

        {/* Pinned AR cards, following their tracks */}
        {pins.map((pin) => {
          const track = tracks.find((t) => t.id === pin.trackId);
          if (!track) return null;
          const b = procToStage(track.box);
          if (!b) return null;
          const above = b.y - 96 > 0;
          return (
            <div
              key={pin.trackId}
              className="pin-card pointer-events-none absolute z-10 w-52 max-w-[70vw] rounded-lg border border-[var(--pin)] bg-[rgba(10,14,10,0.92)] p-2 shadow-lg"
              style={{
                left: cardLeft(b, 216),
                top: above ? undefined : b.y + b.h + 8,
                bottom: above ? stageSize.h - b.y + 8 : undefined,
              }}
            >
              <div className="flex items-start gap-1">
                <p className="min-w-0 flex-1 font-mono text-[11px] font-bold uppercase tracking-wide text-[var(--pin)]">
                  {pin.label}
                </p>
                <button
                  type="button"
                  aria-label={`Remove pinned card ${pin.label}`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setPins((ps) =>
                      ps.filter((p) => p.trackId !== pin.trackId),
                    );
                  }}
                  className="pointer-events-auto -mr-1 -mt-1 flex h-8 w-8 items-center justify-center rounded text-base text-[var(--dim)]"
                >
                  ×
                </button>
              </div>
              <p className="line-clamp-3 text-xs leading-snug text-[var(--text)]">
                {pin.text}
              </p>
            </div>
          );
        })}

        </div>

        {/* HTML overlay canvas — three code slots per open
            tab: the agent authors each window as real HTML,
            CSS, and JavaScript. EVERY open tab's window is
            mounted here at once (TabOverlay): the active tab
            displayed over the feed in its pinch-transform
            wrapper at z-15 (under the hand-occlusion layer,
            so a tracked hand passes in front of it), and each
            background tab hidden and inert but RUNNING — its
            DOM, script state, and timers ride through tab
            switches untouched, so a timer started in one tab
            keeps counting while work happens in another.
            Wrapper and root ignore touches except on real
            controls (buttons, inputs, textareas, links — the
            runner's base CSS re-enables those on the displayed
            tab), so taps fall through to the feed wherever the
            overlay has no control. In selfie mode each root is
            mirrored so frame coordinates land where the agent
            aimed them; the base CSS counter-flips every piece
            in place there, so the HTML reads correctly. A tab
            with empty slots mounts nothing (a blank window);
            a window no tab tracks yet (the canvas memory
            restored one before the strip woke) renders under
            the "__canvas" id until its tab is created. */}
        {tabs.length === 0
          ? overlayLive && (
              <TabOverlay
                key="__canvas"
                tabId="__canvas"
                slots={slots}
                active
                mirrored={mirrored}
                windowIsIcon={windowIsIcon}
                pinching={bodyParts.hands.some((h) => h.pinching)}
                thinking={thinkingLabel != null}
                registerRoot={registerOvRoot}
                registerView={registerOvView}
                buildTracks={buildTracksForSlot}
                buildBody={buildBodyPayload}
                analyzeMedia={analyzeMediaForSlot}
                onError={reportOvError}
                onRunCleanup={onOvRunCleanup}
                onSayClick={onOvSayClick}
                onTaskDone={handleTaskDone}
                onArmChain={handleArmChain}
                onDisarmChain={handleDisarmChain}
                lookPhotos={lookPhotos}
              />
            )
          : tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              const tabSlots = isActive ? slots : tab.slots;
              if (!tabSlots.html && !tabSlots.css && !tabSlots.js) {
                return null;
              }
              return (
                <TabOverlay
                  key={tab.id}
                  tabId={tab.id}
                  slots={tabSlots}
                  active={isActive}
                  mirrored={mirrored}
                  windowIsIcon={isActive && windowIsIcon}
                  pinching={bodyParts.hands.some((h) => h.pinching)}
                  thinking={thinkingLabel != null}
                  registerRoot={registerOvRoot}
                  registerView={registerOvView}
                  buildTracks={buildTracksForSlot}
                  buildBody={buildBodyPayload}
                  analyzeMedia={analyzeMediaForSlot}
                  onError={reportOvError}
                  onRunCleanup={onOvRunCleanup}
                  onSayClick={onOvSayClick}
                  onTaskDone={handleTaskDone}
                  onArmChain={handleArmChain}
                  onDisarmChain={handleDisarmChain}
                  lookPhotos={lookPhotos}
                />
              );
            })}


        {/* The look's scan sweep: while the robot looks, the
            feed is hidden and this sweep crosses the blank
            stage — the visible sign of it seeing, in place of
            the raw picture. Corner brackets frame the stage
            like a scanner's viewfinder. It leaves the moment
            the reaction lands. */}
        {looking && (
          <div
            className="pointer-events-none absolute inset-0 z-[17] overflow-hidden"
            role="status"
            aria-label="The robot is looking — the camera feed is hidden"
          >
            <div className="look-scan-line" aria-hidden />
            <span aria-hidden className="look-corner left-3 top-3 border-l-2 border-t-2" />
            <span aria-hidden className="look-corner right-3 top-3 border-r-2 border-t-2" />
            <span aria-hidden className="look-corner bottom-3 left-3 border-b-2 border-l-2" />
            <span aria-hidden className="look-corner bottom-3 right-3 border-b-2 border-r-2" />
          </div>
        )}

        {/* The autonomous chain's minimize-and-handoff moment:
            the worker tab's card shrinks down toward its tab in
            the strip (it minimized ITSELF — nobody tapped it
            away), then the packet chip names where its result
            went while the receiving tab comes forward and does
            its part. Pointer-events none throughout: the show
            never blocks the stage. */}
        {chainAnim && (
          <div
            className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center"
            role="status"
            aria-label={
              chainAnim.phase === "minimizing"
                ? `${chainAnim.sourceName} finished and is minimizing itself`
                : `${chainAnim.sourceName} handed its result to ${chainAnim.targetName}`
            }
          >
            {chainAnim.phase === "minimizing" ? (
              <div className="chain-minimize flex items-center gap-2 rounded-2xl border border-[var(--pin)] bg-[rgba(10,16,11,0.95)] px-4 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.55)]">
                <span aria-hidden className="text-2xl leading-none">
                  {chainAnim.sourceGlyph}
                </span>
                <span className="text-sm font-bold text-[var(--text)]">
                  {chainAnim.sourceName} done ✓
                </span>
                <span className="font-mono text-[11px] uppercase tracking-wide text-[var(--pin)]">
                  minimizing…
                </span>
              </div>
            ) : (
              <div className="chain-handoff mb-[38%] flex items-center gap-2 self-end rounded-full border border-[var(--accent)] bg-[rgba(10,16,11,0.95)] px-4 py-2 shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
                <span aria-hidden className="text-lg leading-none">
                  {chainAnim.sourceGlyph}
                </span>
                <span aria-hidden className="text-[var(--accent)]">
                  →
                </span>
                <span aria-hidden className="text-lg leading-none">
                  {chainAnim.targetGlyph}
                </span>
                <span className="text-sm font-bold text-[var(--text)]">
                  {chainAnim.targetName} writes it down
                </span>
              </div>
            )}
          </div>
        )}

        {/* The note-and-proof notification: a chained timer
            finished, Notes wrote it down, and the proof photo
            snapped in that moment rides with the note — both
            at once, delivered like a notification over the
            stage. It minimizes by tap (or on its own timer)
            into the "here's the proof" pin on the note; the
            photo itself lives in captures storage. */}
        {proofNotice && (
          <div
            className="proof-notify absolute inset-x-3 top-3 z-50 mx-auto max-w-md rounded-3xl border border-[var(--pin)] bg-[rgba(10,16,11,0.97)] p-3 shadow-[0_16px_48px_rgba(0,0,0,0.65)]"
            role="status"
            aria-label={
              proofNotice.proofUrl
                ? `Timer done. Note written, proof photo pinned: ${proofNotice.noteLine}`
                : proofNotice.proofScripted
                  ? `Timer done. Note written, no proof photo: ${proofNotice.noteLine}`
                  : `Timer done. Note written: ${proofNotice.noteLine}`
            }
          >
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-sm font-extrabold text-[var(--text)]">
                {proofNotice.proofUrl
                  ? "⏱️ Timer done — here's the proof 📸"
                  : proofNotice.proofScripted
                    ? "⏱️ Timer done — no proof photo"
                    : "⏱️ Timer done — note written"}
              </p>
              <button
                type="button"
                aria-label="Minimize this notification into the note"
                onClick={dismissProofNotice}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-base leading-none text-[var(--dim)]"
              >
                ×
              </button>
            </div>
            <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
              {proofNotice.proofUrl && (
                <img
                  src={proofNotice.proofUrl}
                  alt={
                    proofNotice.proofCaption ??
                    "Proof photo taken when the timer finished"
                  }
                  className="max-h-44 w-full shrink-0 rounded-2xl object-cover sm:w-40"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-snug text-[var(--text)]">
                  {proofNotice.noteLine}
                </p>
                <p className="mt-1.5 text-xs leading-snug text-[var(--dim)]">
                  {proofNotice.proofUrl
                    ? proofNotice.stored === "stored"
                      ? "📸 Pinned to your note · saved in storage — tap “here's the proof” on the note to bring it back up."
                      : proofNotice.stored === "local"
                        ? "📸 Pinned to your note — the storage save didn't land, so the pin itself is holding the photo."
                        : "📸 Pinned to your note · saving to storage…"
                    : proofNotice.proofScripted
                      ? `📸 No proof photo — ${proofNotice.noProofReason ?? "no camera frame was available"}. The note says so too.`
                      : "📝 Written to your notes, exactly as scripted."}
                  {!proofNotice.notesLanded &&
                    " Notes didn't come up for the write — open it from the tool library."}
                </p>
              </div>
            </div>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const notesApp = LIBRARY_APPS.find(
                    (a) => a.id === "notes",
                  );
                  dismissProofNotice();
                  if (notesApp) openLibraryApp(notesApp, { quiet: true });
                }}
                className="min-h-10 flex-1 rounded-xl bg-[var(--accent)] px-3 text-sm font-extrabold text-[var(--on-accent)]"
              >
                📝 Open the note
              </button>
              <button
                type="button"
                onClick={dismissProofNotice}
                className="min-h-10 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] px-3 text-sm font-bold text-[var(--text)]"
              >
                {proofNotice.proofUrl
                  ? "Minimize into the note"
                  : "Dismiss"}
              </button>
            </div>
          </div>
        )}

        {/* The orb dock — the slot machine. It stays HIDDEN
            until it is tapped: nothing of it shows but its side
            chip (below) until the chip raises it. It shows in
            two modes. FULL (dockOpen): raised by its side chip
            on the left edge, from the menu, by a command, or by
            pinching a window small (the window turns into its
            icon card) — a layer over the stage
            where the icon card can be dropped on the orb to
            save the window's JSON and put it away, and tapping
            the orb activates the machine: the saved windows
            line up as a sideways-scrolling feed, each with the
            animated thumbnail pre-generated at its creation,
            and tapping one restores it onto the canvas. PEEK
            (a window is being dragged): just the glowing orb at
            the bottom, showing where the window can go, gone
            when the drag ends. Closing the machine by any route
            dismisses it back to just the chip — no orb is left
            sitting on the stage. The dock carries a SECOND list
            in the same design: the general-purpose library,
            reached by swiping up on the orb while it is
            displayed but not selected (a tiny "swipe" hint
            rides underneath it then) — the swipe only displays
            the tool form; the library itself opens on the
            tool's tap, tapping the tool again puts it away
            back to the tool displayed, and a swipe up on the
            tool flips it back into the orb. The
            mode is saved: the dock reopens in the form it was
            left in, chip icon included. The peek never dims
            the stage,
            and the container lets
            touches fall through except on its own controls, so
            the stage underneath stays live. And while the
            boot-up intro is playing none of it shows at all —
            dockShown stays down until introDone, so the dock
            and its chip appear together only once the intro
            settles. */}
        {dockShown && (
          <div
            className="pointer-events-none absolute inset-0 z-30"
            role={dockOpen ? "dialog" : undefined}
            aria-label={
              dockMode === "library"
                ? "Orb dock — general-purpose library"
                : "Orb dock — saved windows"
            }
          >
            {dockOpen && (
              <div className="absolute inset-0 bg-[rgba(3,6,4,0.45)]" />
            )}
            {dockOpen && (
              <div className="absolute inset-x-0 top-2 flex justify-center px-12">
                <p className="rounded-full bg-[rgba(6,10,7,0.88)] px-3 py-1.5 text-center text-xs leading-snug text-[var(--text)]">
                  {dockMode === "library"
                    ? dockHasWindow
                      ? "The general-purpose library — drag the window's icon into the tool to save it here. Tap an app to bring it out, or tap the tool to put the library away."
                      : "The general-purpose library — tap an app to bring it out, or tap the tool to put the library away."
                    : dockIconsHidden
                      ? "Icons hidden — tap the orb to bring them back, or swipe up on the orb for the tool library."
                      : dockActive
                        ? dockWindows.length > 0
                          ? "Scroll the saved windows — tap one to bring it back. Tap the orb to hide the icons."
                          : "No saved windows yet — drag a window's icon into the orb to save the first one."
                        : dockHasWindow
                        ? windowIsIcon
                          ? linkedDock
                            ? `Your window is its icon now — it's saved in the dock as “${linkedDock.name}”, and edits update it by themselves. Drag the icon into the orb to put it away, tap the × on the icon to erase it, or close the dock and it turns back into your window.`
                            : "Your window is its icon now — drag the icon into the orb to save it, tap the × on the icon to erase it, or close the dock and it turns back into your window."
                          : linkedDock
                            ? `This window is saved in the dock as “${linkedDock.name}” — edits update it by themselves. Drag it into the orb to put it away, or tap the orb to scroll your saved windows.`
                            : "Drag the window into the orb to save it — or tap the orb to scroll your saved windows."
                        : "Tap the orb to scroll your saved windows — or swipe up on it for the tool library."}
                </p>
              </div>
            )}
            {dockOpen && (
              <button
                type="button"
                aria-label="Close the orb dock"
                onClick={closeDock}
                className="pointer-events-auto absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[rgba(6,10,7,0.9)] text-lg text-[var(--text)]"
              >
                ×
              </button>
            )}

            {/* The window as its icon: a draggable card standing
                in for the window on the canvas, wearing the
                icon + animation pre-generated when the window
                was created. Drag it into the orb to save it to
                the saved-windows list — or, while the dock wears
                the tool, into the tool to save it into the
                library; the card's words follow the form on
                screen. Let go anywhere else and it springs back
                to its perch. A window LINKED to its dock row
                wears different words: it is already saved and
                its edits update the row by themselves, so its
                card says so, and dragging it in just puts it
                away (or moves it, when its row lives in the
                other list).
                When the window was pinched small into
                this icon, the card also wears a little × in its
                corner — the same erase concept as the × on a
                saved window inside the dock: tap it and the
                window is erased right there, discarded without
                ever being saved, no asking needed. */}
            {dockOpen &&
              dockHasWindow &&
              !dockIconsHidden && (
              <div
                data-touch
                role="button"
                aria-label={
                  dockMode === "library"
                    ? linkedDock
                      ? linkedHere
                        ? `Window on the canvas: ${dockWindowName()}. It is saved in the tool library as ${linkedDock.name}, and edits update it automatically. Drag its icon into the tool to put it away.`
                        : `Window on the canvas: ${dockWindowName()}. It is saved in the orb dock as ${linkedDock.name}. Drag its icon into the tool to move it into the library.`
                      : `Window on the canvas: ${dockWindowName()}. Drag its icon into the tool to save it to the library.`
                    : linkedDock
                      ? linkedHere
                        ? `Window on the canvas: ${dockWindowName()}. It is saved in the dock as ${linkedDock.name}, and edits update it automatically. Drag its icon into the orb to put it away.`
                        : `Window on the canvas: ${dockWindowName()}. It is saved in the tool library as ${linkedDock.name}. Drag its icon into the orb to move it to your saved windows.`
                      : `Window on the canvas: ${dockWindowName()}. Drag its icon into the orb to save it.`
                }
                onPointerDown={onMiniPointerDown}
                onPointerMove={onMiniPointerMove}
                onPointerUp={onMiniPointerUp}
                onPointerCancel={() => {
                  miniDragRef.current = null;
                  setMiniDrag(null);
                }}
                className="pointer-events-auto absolute w-40 cursor-grab touch-none rounded-xl border border-[var(--accent)] bg-[rgba(10,16,11,0.94)] p-3 shadow-[0_0_24px_rgba(61,255,115,0.25)]"
                style={
                  miniDrag
                    ? { left: miniDrag.x, top: miniDrag.y }
                    : {
                        left: "50%",
                        top: "15%",
                        transform: "translateX(-50%)",
                      }
                }
              >
                {windowIsIcon && (
                  <button
                    type="button"
                    aria-label={`Erase the window ${dockWindowName()} — delete it without saving it to the dock`}
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      eraseIconWindow();
                    }}
                    className="absolute -right-2 -top-2 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] bg-[rgba(6,10,7,0.95)] text-base leading-none text-[var(--text)] shadow-lg"
                  >
                    ×
                  </button>
                )}
                <div className="flex items-center justify-center py-1">
                  <span
                    aria-hidden
                    className={`text-4xl leading-none ${windowThumb && windowThumb.anim !== "none" ? `ov-${windowThumb.anim}` : ""}`}
                    style={{ color: windowThumb?.color ?? "#3dff73" }}
                  >
                    {windowThumb?.glyph ?? "✦"}
                  </span>
                </div>
                <p className="line-clamp-2 text-center text-xs font-bold leading-snug text-[var(--text)]">
                  {dockWindowName()}
                </p>
                <p className="mt-1 text-center font-mono text-[10px] uppercase tracking-wide text-[var(--dim)]">
                  {dockMode === "library"
                    ? windowIsIcon
                      ? linkedDock
                        ? linkedHere
                          ? "Your window, as its icon — saved in the library, edits update it; drag into the tool to put away, or tap × to erase"
                          : "Your window, as its icon — drag into the tool to move it into the library, or tap × to erase"
                        : "Your window, as its icon — drag into the tool to save it to the library, or tap × to erase"
                      : linkedDock
                        ? linkedHere
                          ? "Saved in the library — edits update it by themselves"
                          : "Saved in the orb dock — drag into the tool to move it here"
                        : "Drag into the tool to save it to the library"
                    : windowIsIcon
                      ? linkedDock
                        ? linkedHere
                          ? "Your window, as its icon — saved in the dock, edits update it; drag into the orb to put away, or tap × to erase"
                          : "Your window, as its icon — drag into the orb to move it to your windows, or tap × to erase"
                        : "Your window, as its icon — drag into the orb to save, or tap × to erase"
                      : linkedDock
                        ? linkedHere
                          ? "Saved in the dock — edits update it by themselves"
                          : "Saved in the library — drag into the orb to move it here"
                        : "Drag into the orb to save"}
                </p>
              </div>
            )}

            {/* The dock's two feeds — one design, two lists.
                WINDOWS (the home list): appears when the machine
                is activated. A plain sideways scroll — swipe on
                the phone, scroll on desktop — through the saved
                windows like a social feed; each card's animated
                thumbnail is the one pre-generated when that
                window was created. Tapping a card restores that
                window.
                LIBRARY: the same feed swapped to the
                general-purpose apps — Calculator, Notes,
                Timer, Weather, Media — each a real
                working app that opens onto the canvas, followed
                by the windows the user saved INTO the library by
                dragging them onto the tool. The way between the
                forms is the orb itself: swipe up on the
                displayed, unselected orb to turn it into the
                tool — displayed only — and swipe up on the
                tool to turn it back; tapping either form opens
                its list. */}
            {dockActive && !dockIconsHidden && dockMode === "windows" && (
              <div
                className="pointer-events-auto absolute inset-x-0 bottom-32"
                aria-label="Saved windows"
              >
                <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
                  {dockWindows.length === 0 && (
                    <div className="w-64 shrink-0 snap-center rounded-xl border border-dashed border-[var(--border)] bg-[rgba(10,16,11,0.95)] p-3 shadow-lg">
                      <p className="text-center text-xs font-bold leading-snug text-[var(--text)]">
                        No saved windows yet
                      </p>
                      <p className="mt-1 text-center text-xs leading-snug text-[var(--dim)]">
                        Drag a window's icon into the orb to save
                        the first one here. Swipe up on the
                        unselected orb for the tool library.
                      </p>
                    </div>
                  )}
                  {dockWindows.map((w) => (
                    <div
                      key={w.id}
                      className={`w-36 shrink-0 snap-center rounded-xl border bg-[rgba(10,16,11,0.95)] p-2.5 shadow-lg ${
                        linkedDock?.id === w.id
                          ? "border-[var(--accent)]"
                          : "border-[var(--border)]"
                      }`}
                    >
                      <button
                        type="button"
                        aria-label={`Restore saved window ${cleanWindowName(w.name)}`}
                        onClick={() => restoreDockWindow(w)}
                        className="block w-full text-left"
                      >
                        <span className="flex items-center justify-center py-1.5">
                          <span
                            aria-hidden
                            className={`text-4xl leading-none ${w.thumbAnim !== "none" ? `ov-${w.thumbAnim}` : ""}`}
                            style={{ color: w.thumbColor }}
                          >
                            {w.thumbGlyph}
                          </span>
                        </span>
                        <span className="line-clamp-2 block min-h-8 text-xs font-bold leading-snug text-[var(--text)]">
                          {cleanWindowName(w.name)}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] text-[var(--dim)]">
                          {new Date(w.createdAt).toLocaleDateString(
                            undefined,
                            { month: "short", day: "numeric" },
                          )}{" "}
                          · tap to open
                        </span>
                        {linkedDock?.id === w.id && (
                          <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-wide text-[var(--accent)]">
                            Open now · edits save here
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete saved window ${cleanWindowName(w.name)}`}
                        onClick={() => deleteDockMutation.mutate(w.id)}
                        className="mt-1 flex h-7 w-7 items-center justify-center rounded text-sm text-[var(--dim)]"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* The library feed: the windows feed's own design,
                swapped to the general-purpose apps while the orb
                wears the tool. The built-in cards are real
                working apps (LIBRARY_APPS in library.ts) —
                tapping one puts the app on the canvas, ready for
                the user to use and for the agent to operate.
                After them ride the windows the user saved into
                the library by dragging them onto the tool —
                restored and erased exactly like saved windows. */}
            {dockActive && !dockIconsHidden && dockMode === "library" && (
              <div
                className="pointer-events-auto absolute inset-x-0 bottom-32"
                aria-label="General-purpose library"
              >
                <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
                  {LIBRARY_APPS.length === 0 &&
                  libraryWindows.length === 0 ? (
                    <div className="w-64 shrink-0 snap-center rounded-xl border border-dashed border-[var(--border)] bg-[rgba(10,16,11,0.95)] p-3 shadow-lg">
                      <span className="flex items-center justify-center py-1">
                        <span aria-hidden className="text-4xl leading-none">
                          🔧
                        </span>
                      </span>
                      <p className="text-center text-xs font-bold leading-snug text-[var(--text)]">
                        The shelf is empty — for now
                      </p>
                      <p className="mt-1 text-center text-xs leading-snug text-[var(--dim)]">
                        This is where the general-purpose apps will
                        live — reusable tools the robot can pull
                        out and work with. Name the first ones and
                        they get built into this list.
                      </p>
                      <button
                        type="button"
                        aria-label="Back to your saved windows"
                        onClick={backToDockWindows}
                        className="mt-2.5 w-full rounded-full bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)]"
                      >
                        Back to windows
                      </button>
                    </div>
                  ) : (
                    <>
                    {LIBRARY_APPS.map((app) => (
                      <div
                        key={app.id}
                        className="w-36 shrink-0 snap-center rounded-xl border border-[var(--border)] bg-[rgba(10,16,11,0.95)] p-2.5 shadow-lg"
                      >
                        <button
                          type="button"
                          aria-label={`Open ${app.name} from the library`}
                          onClick={() => openLibraryApp(app)}
                          className="block w-full text-left"
                        >
                          <span className="flex items-center justify-center py-1.5">
                            <span
                              aria-hidden
                              className={`text-4xl leading-none ${app.anim !== "none" ? `ov-${app.anim}` : ""}`}
                              style={{ color: app.color }}
                            >
                              {app.glyph}
                            </span>
                          </span>
                          <span className="line-clamp-2 block min-h-8 text-xs font-bold leading-snug text-[var(--text)]">
                            {app.name}
                          </span>
                          <span className="mt-0.5 block font-mono text-[10px] text-[var(--dim)]">
                            {app.blurb}
                          </span>
                        </button>
                      </div>
                    ))}
                    {/* The windows the user saved INTO the
                        library — dragged onto the tool. Same
                        card design as the saved windows: the
                        pre-generated thumbnail, tap to restore
                        it onto the canvas, × to erase it from
                        the library. */}
                    {libraryWindows.map((w) => (
                      <div
                        key={w.id}
                        className={`w-36 shrink-0 snap-center rounded-xl border bg-[rgba(10,16,11,0.95)] p-2.5 shadow-lg ${
                          linkedDock?.id === w.id
                            ? "border-[var(--accent)]"
                            : "border-[var(--border)]"
                        }`}
                      >
                        <button
                          type="button"
                          aria-label={`Restore ${cleanWindowName(w.name)} from the library`}
                          onClick={() => restoreDockWindow(w)}
                          className="block w-full text-left"
                        >
                          <span className="flex items-center justify-center py-1.5">
                            <span
                              aria-hidden
                              className={`text-4xl leading-none ${w.thumbAnim !== "none" ? `ov-${w.thumbAnim}` : ""}`}
                              style={{ color: w.thumbColor }}
                            >
                              {w.thumbGlyph}
                            </span>
                          </span>
                          <span className="line-clamp-2 block min-h-8 text-xs font-bold leading-snug text-[var(--text)]">
                            {cleanWindowName(w.name)}
                          </span>
                          <span className="mt-0.5 block font-mono text-[10px] text-[var(--dim)]">
                            {new Date(w.createdAt).toLocaleDateString(
                              undefined,
                              { month: "short", day: "numeric" },
                            )}{" "}
                            · saved by you · tap to open
                          </span>
                          {linkedDock?.id === w.id && (
                            <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-wide text-[var(--accent)]">
                              Open now · edits save here
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${cleanWindowName(w.name)} from the library`}
                          onClick={() => deleteDockMutation.mutate(w.id)}
                          className="mt-1 flex h-7 w-7 items-center justify-center rounded text-sm text-[var(--dim)]"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* The orb itself. In the full machine, tap to
                activate it and scroll the saved windows; tap it
                again and the dock's icons hide, tap once more
                and they come back — the orb is the toggle and
                stays visible while the machine is up. While the
                orb is displayed but NOT selected (no list up),
                swiping up on it only flips its FORM: the orb
                becomes the tool, displayed, no list opened — a
                tiny "swipe" hint rides underneath it in that
                state. In LIBRARY mode the orb wears its other
                form: a wrench on an amber glow — the orb turned
                into a tool. Tapping the tool opens the library;
                tapping it again puts the library away, back to
                the tool displayed; and a swipe up on the tool
                flips it back into the orb. The mode itself
                is saved, so the dock reopens wearing whichever
                form it was left in. While a
                window is being dragged it only peeks — it takes
                no touches, the drag owns the finger. The orb is
                never dragged — the windows are what move. (The
                dockResting branches below are inert now: the
                dock starts dismissed and every close dismisses
                it, so the orb is never rendered at rest.) */}
            <div className="absolute inset-x-0 bottom-4 flex flex-col items-center gap-1.5">
              <button
                ref={orbRef}
                type="button"
                aria-label={
                  dockOpen
                    ? dockMode === "library"
                      ? dockActive && !dockIconsHidden
                        ? "Put the library away — back to the tool, still displayed"
                        : "Open the library — or swipe up to turn the tool back into the orb"
                      : dockIconsHidden
                        ? "Show the dock's icons — or swipe up for the tool library"
                        : dockActive
                          ? "Hide the dock's icons"
                          : "Activate the slot machine to scroll your saved windows — or swipe up to turn the orb into the tool"
                    : dockResting
                      ? "Open the orb dock — the slot machine with your saved windows"
                      : "Orb dock — drag the window's icon here to save it"
                }
                aria-pressed={dockOpen ? !dockIconsHidden : undefined}
                onPointerDown={onOrbPointerDown}
                onPointerMove={onOrbPointerMove}
                onPointerUp={onOrbPointerEnd}
                onPointerCancel={onOrbPointerEnd}
                onClick={() => {
                  // A swipe up just flipped the orb's form:
                  // the click trailing the swipe's release is
                  // not a tap.
                  if (orbSwipeFiredRef.current) {
                    orbSwipeFiredRef.current = false;
                    return;
                  }
                  if (!dockOpen) {
                    // At rest on an empty canvas: the tap opens
                    // the machine.
                    if (dockResting) openDock();
                    return;
                  }
                  if (dockMode === "library") {
                    if (!orbFeedShowing) {
                      // The tool displayed but unselected (the
                      // dock reopened in its saved library mode,
                      // or a swipe just flipped the orb into
                      // it): the tap opens the library's list,
                      // like the orb's tap brings the windows up.
                      setDockActive(true);
                      setDockIconsHidden(false);
                      setNotice({
                        kind: "ok",
                        text: "The library is up — tap an app to bring it out, or tap the tool to put the library away.",
                      });
                      return;
                    }
                    // The tool's tap while its list is up: the
                    // library is put away and the dock returns
                    // to the tool, displayed and unselected —
                    // so the swipe is armed again and a swipe
                    // up flips it back into the orb. (The way
                    // back to the windows LIST from here is
                    // that swipe, then a tap on the orb.)
                    setDockActive(false);
                    setNotice({
                      kind: "ok",
                      text: "The library is put away — the tool stays. Swipe up on it to turn it back into the orb, or tap it to open the library again.",
                    });
                    return;
                  }
                  if (dockIconsHidden) {
                    // Toggled back on: the icons reappear and
                    // the machine is live again.
                    setDockIconsHidden(false);
                    setDockActive(true);
                    setNotice({
                      kind: "ok",
                      text:
                        dockWindows.length > 0
                          ? "Icons are back — scroll the saved windows and tap one to bring it back."
                          : "Icons are back.",
                    });
                    return;
                  }
                  if (dockActive) {
                    // The icons toggle: hide them, keep the orb.
                    setDockIconsHidden(true);
                    setNotice({
                      kind: "ok",
                      text: "Icons hidden — tap the orb to bring them back.",
                    });
                    return;
                  }
                  setDockActive(true);
                  setNotice({
                    kind: "ok",
                    text:
                      dockWindows.length > 0
                        ? "The machine is live — scroll the saved windows and tap one to bring it back. Tap the orb again to hide the icons."
                        : "The machine is live — no saved windows yet. Drag the window's icon into the orb to save the first one.",
                  });
                }}
                className={`relative flex touch-none items-center justify-center rounded-full ${
                  dockOpen
                    ? "pointer-events-auto h-24 w-24"
                    : dockPeek
                      ? "h-16 w-16"
                      : "pointer-events-auto h-16 w-16"
                }`}
                style={{
                  background:
                    dockMode === "library"
                      ? "radial-gradient(circle at 35% 32%, #ffeec2 0%, #ffb02e 34%, #8a5a10 68%, #241a03 100%)"
                      : "radial-gradient(circle at 35% 32%, #b8ffd0 0%, #3dff73 34%, #1d5c33 68%, #0a2013 100%)",
                  boxShadow:
                    dockMode === "library"
                      ? dockActive
                        ? "0 0 44px rgba(255,176,46,0.75), inset 0 0 22px rgba(0,0,0,0.45)"
                        : "0 0 26px rgba(255,176,46,0.45), inset 0 0 22px rgba(0,0,0,0.45)"
                      : dockActive
                        ? "0 0 44px rgba(61,255,115,0.75), inset 0 0 22px rgba(0,0,0,0.45)"
                        : "0 0 26px rgba(61,255,115,0.45), inset 0 0 22px rgba(0,0,0,0.45)",
                  animation:
                    dockActive || dockPeek
                      ? "track-pulse 1.2s ease-in-out infinite"
                      : undefined,
                }}
              >
                {dockMode === "library" ? (
                  <span aria-hidden className="text-5xl leading-none">
                    🔧
                  </span>
                ) : (
                  <span
                    aria-hidden
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(4,12,6,0.55)] font-mono text-[10px] font-bold uppercase tracking-widest text-[#d9ffe4]"
                  >
                    Dock
                  </span>
                )}
              </button>
              {/* The discoverability hint for the way in: while
                  the orb (or the tool) sits displayed but
                  unselected, the swipe up is armed, and this
                  tiny line underneath says so. It goes away the
                  moment a list is up — the swipe is not armed
                  while the machine is displaying its windows. */}
              {orbSwipeArmed && (
                <p
                  aria-hidden
                  className="rounded-full bg-[rgba(6,10,7,0.7)] px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dim)]"
                >
                  ↑ swipe
                </p>
              )}
              <p className="rounded-full bg-[rgba(6,10,7,0.85)] px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-[var(--dim)]">
                {dockOpen
                  ? dockMode === "library"
                    ? orbFeedShowing
                      ? "Library — tap the tool to put it away"
                      : "Library — tap the tool to open it"
                    : dockIconsHidden
                      ? "Icons hidden — tap the orb"
                      : dockActive
                        ? `${dockWindows.length} saved ${dockWindows.length === 1 ? "window" : "windows"}`
                        : "Tap the orb to scroll"
                  : dockPeek
                    ? dockMode === "library"
                      ? "Tool library — drop the icon in to save"
                      : "Orb dock — drop the icon in to save"
                    : dockWindows.length > 0
                      ? `${dockWindows.length} saved ${dockWindows.length === 1 ? "window" : "windows"} — tap the orb`
                      : "Orb dock"}
              </p>
            </div>
          </div>
        )}

        {/* Live AI narration strip */}
        {liveMode && source !== "none" && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col items-center gap-1.5 p-2">
            <div className="flex max-w-md items-center gap-2 rounded-full bg-[rgba(6,10,7,0.85)] px-3 py-1.5">
              <span
                aria-hidden
                className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
                style={{ animation: "track-pulse 1.6s ease-in-out infinite" }}
              />
              <p className="text-center text-xs leading-snug text-[var(--text)]">
                {narration ?? "Watching the feed…"}
              </p>
            </div>
            {/* Section status: while sections are being
                captured, the section being recorded and how far
                into it the capture is; under it, the latest
                finished section's readout — the second its last
                frame was taken at, and its measured-sound line. */}
            {analysisMode === "sections" &&
              (source === "camera" || source === "video") &&
              sectionCapture && (
                <div className="flex max-w-md items-center gap-2 rounded-full bg-[rgba(6,10,7,0.75)] px-3 py-1">
                  <span
                    aria-hidden
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--pin)]"
                    style={{
                      animation: "track-pulse 1.2s ease-in-out infinite",
                    }}
                  />
                  <p className="text-center text-[11px] leading-snug text-[var(--dim)]">
                    {`Section ${sectionCapture.index} · capturing ${sectionCapture.elapsed}s of ${sectionSecs}s`}
                  </p>
                </div>
              )}
            {analysisMode === "sections" && sectionReadout && (
              <div className="flex max-w-md items-center gap-2 rounded-full bg-[rgba(6,10,7,0.75)] px-3 py-1">
                <p className="text-center text-[11px] leading-snug text-[var(--dim)]">
                  {`Section ${sectionReadout.index} read${sectionReadout.lastFrameAtSec != null ? ` · last frame at ${sectionReadout.lastFrameAtSec.toFixed(1)}s` : ""}${sectionReadout.audioLine ? ` · ${sectionReadout.audioLine}` : ""}`}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Next-step offer card: the agent spotted a scenario in
            the frame and is offering the tool it calls for —
            offered, never forced. "Put it up" sends the offer's
            build order through the normal placement path (which
            builds it); "No thanks"
            dismisses it and the pairing stays declined for the
            session, so it is never offered twice. */}
        {offer && source !== "none" && (
          <div className="absolute inset-x-0 top-12 z-20 flex justify-center px-3">
            <div className="pin-card w-full max-w-md rounded-[var(--radius)] border border-[var(--accent-dim)] bg-[rgba(6,10,7,0.94)] p-3 shadow-lg">
              <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-[var(--accent)]">
                Next step?
              </p>
              <p className="mt-1 text-sm leading-snug text-[var(--text)]">
                {offer.scenario}
              </p>
              <p className="mt-0.5 text-sm leading-snug text-[var(--dim)]">
                Want {offer.tool} on the screen?
              </p>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  aria-label={`Put it up: ${offer.tool}`}
                  onClick={() => {
                    const o = offer;
                    offerRef.current = null;
                    setOffer(null);
                    placeOverlay(o.instruction, false);
                  }}
                  className="flex-1 rounded-full bg-[var(--accent)] px-3 py-2 text-sm font-bold text-black"
                >
                  Put it up
                </button>
                <button
                  type="button"
                  aria-label="No thanks — dismiss this offer"
                  onClick={() => {
                    declinedOffersRef.current.add(offerKey(offer));
                    offerRef.current = null;
                    setOffer(null);
                  }}
                  className="flex-1 rounded-full border border-[var(--border)] bg-[var(--surface-raised)] px-3 py-2 text-sm text-[var(--text)]"
                >
                  No thanks
                </button>
              </div>
            </div>
          </div>
        )}

        {/* No voice caption overlay: spoken replies are audio
            only — their words live in the chat bubble and the
            transcript. (The animated 3D-letter caption that used
            to ride the stage here was removed at the owner's word:
            redundant once the agent answers through its bubble.) */}

        {/* Camera off: no start screen, no info text — the stage
            is blank (or holds whatever the agent built) and the
            only camera control is the small chip in the corner
            below. The hybrid holds: the chat bar is live, the
            agent turns the camera on itself when it needs to see,
            and turning the camera off returns here. */}
        {/* Camera chip: the one camera control on the stage, in
            every state — the same chip, the same drop-down menu.
            The drop-down is a row of little chips, each an image
            with a tiny caption: the camera chip (crossed out
            while the camera is off — tapping it starts the
            camera and the cross is gone; tapping it on stops
            the feed and returns the stage to the plain canvas),
            the sections clock chip with the set length as the
            number inside it, the selfie face chip, and the
            media chip while the camera is off. Nothing else
            sits on top of the canvas or the
            agent's pieces. The chat below never went anywhere.
            Like the dock chip, the camera chip is the user's to
            place: drag it anywhere on the stage and it stays
            there (the spot is saved — see the movable chips
            state above and camChipStyle for how the expanded
            menu anchors to the moved spot). A drag that ends on
            the chip is a move, not a tap: the click it produces
            is swallowed, so dropping the chip never opens the
            menu by accident. */}
        <div
          className={`absolute z-[18] flex flex-col items-end gap-2 ${
            camSpot ? "" : "bottom-3 right-3"
          }`}
          style={camChipStyle}
        >
            {camError && (
              <p
                role="alert"
                className="max-w-[240px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-right text-xs text-[var(--danger)]"
              >
                {camError}
              </p>
            )}
            {startMenuOpen ? (
              <div className="pin-card flex flex-col items-end gap-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)]/95 p-2 shadow-lg">
                {/* The drop-down is a row of little chips, not
                    text rows (the user's design, 2026-12-10):
                    each control is a small round chip carrying
                    an image, with a tiny caption under it. */}
                <div className="flex items-start gap-2">
                {/* The camera on/off chip — a little round chip
                    with the camera image on it. Off wears the
                    circle-cross (prohibition) mark over the
                    camera; tap it, the camera turns on and the
                    cross is gone. On → off stops the feed and
                    returns the stage to the original canvas (the
                    chat, canvas, and voice stay live); off → on
                    starts the camera, conversation kept. */}
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={source !== "none"}
                    aria-label={
                      source !== "none"
                        ? "Camera is on — turn the camera off"
                        : "Camera is off — turn the camera on"
                    }
                    onClick={() => {
                      setStartMenuOpen(false);
                      if (source !== "none") {
                        stopCamera();
                        setNotice({
                          kind: "ok",
                          text: "Camera off — back to the plain canvas. The chat stays live, and the camera chip is still here when you want eyes again.",
                        });
                      } else {
                        void startCamera({ keepChat: true });
                      }
                    }}
                    className={
                      source !== "none"
                        ? "relative flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent)] text-black shadow"
                        : "relative flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--dim)] shadow"
                    }
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 24 24"
                      className="h-5 w-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                      <circle cx="12" cy="13" r="4" />
                    </svg>
                    {source === "none" && (
                      <svg
                        aria-hidden
                        viewBox="0 0 24 24"
                        className="absolute inset-0 h-full w-full text-[var(--danger)]"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      >
                        <circle cx="12" cy="12" r="9.2" />
                        <line x1="5.4" y1="5.4" x2="18.6" y2="18.6" />
                      </svg>
                    )}
                  </button>
                  <span className="text-[10px] font-medium leading-none text-[var(--dim)]">
                    Camera
                  </span>
                </div>
                {/* Analysis mode chip: single frames or recorded
                    sections. The chip is a little clock image
                    with the set length as the number inside it —
                    the number changes with the setting (the
                    length timer in the app menu beside the chat
                    box, 10 seconds by default, 15 at most, sets
                    it). Lit green while sections are on. Tapping
                    switches the Live AI loop from one frame per
                    pass to one recorded SECTION per pass: the
                    feed is captured for the section's length,
                    stills are sampled across it, its sound is
                    measured on the device, and the agent reads
                    what HAPPENED across the whole stretch. Both
                    settings persist on the device. */}
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={analysisMode === "sections"}
                    aria-label={
                      analysisMode === "sections"
                        ? `Section analysis is on, ${sectionSecs}-second sections — switch back to single-frame analysis`
                        : `Turn on section analysis — the agent reads the feed in ${sectionSecs}-second recorded sections instead of single frames`
                    }
                    onClick={() => {
                      const next =
                        analysisMode === "sections" ? "frame" : "sections";
                      setAnalysisMode(next);
                      setNotice({
                        kind: "ok",
                        text:
                          next === "sections"
                            ? `Section analysis on — while Live AI watches, it reads the feed in ${sectionSecs}-second sections, sound included, instead of single frames.`
                            : "Frame analysis — the agent reads the feed one frame at a time again.",
                      });
                    }}
                    className={
                      analysisMode === "sections"
                        ? "flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent)] text-black shadow"
                        : "flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-raised)] text-[var(--dim)] shadow"
                    }
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 48 48"
                      className="h-9 w-9"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                    >
                      <circle cx="24" cy="24" r="19" strokeWidth="2.6" />
                      <line x1="24" y1="8.5" x2="24" y2="12" strokeWidth="2.2" />
                      <line x1="39.5" y1="24" x2="36" y2="24" strokeWidth="2.2" />
                      <line x1="24" y1="39.5" x2="24" y2="36" strokeWidth="2.2" />
                      <line x1="8.5" y1="24" x2="12" y2="24" strokeWidth="2.2" />
                      <text
                        x="24"
                        y="30"
                        textAnchor="middle"
                        fontSize="16"
                        fontWeight="700"
                        fill="currentColor"
                        stroke="none"
                        fontFamily="ui-monospace, monospace"
                      >
                        {sectionSecs}
                      </text>
                    </svg>
                  </button>
                  <span className="text-[10px] font-medium leading-none text-[var(--dim)]">
                    Sections
                  </span>
                </div>
                {/* The selfie chip — a face. With the camera
                    running it flips between the selfie (front)
                    and rear cameras (lit green while the selfie
                    camera is the live one); with the camera off
                    it starts the selfie camera. */}
                {(source === "camera" || source === "none") && (
                  <div className="flex flex-col items-center gap-1">
                    <button
                      type="button"
                      aria-pressed={source !== "none" && facing === "user"}
                      aria-label={
                        source === "camera"
                          ? facing === "user"
                            ? "Selfie camera is on — switch to the rear camera"
                            : "Switch to the selfie (front) camera"
                          : "Start the selfie (front) camera"
                      }
                      onClick={() => {
                        setStartMenuOpen(false);
                        if (source === "camera") {
                          setFacingAndRestart(
                            facing === "user" ? "environment" : "user",
                            true,
                          );
                        } else {
                          setFacingAndRestart("user", true);
                        }
                      }}
                      className={
                        source !== "none" && facing === "user"
                          ? "flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent)] shadow"
                          : "flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-raised)] shadow"
                      }
                    >
                      <span aria-hidden className="text-[22px] leading-none">
                        😀
                      </span>
                    </button>
                    <span className="text-[10px] font-medium leading-none text-[var(--dim)]">
                      Selfie
                    </span>
                  </div>
                )}
                {/* The Look chip — an eye. The robot looks
                    WITHOUT showing the feed: the camera hides
                    (waking hidden first when it was off), snaps
                    one still, saves it, and reacts with its
                    recreation as a window. The tap twin of
                    saying "look at this" / "scan this". */}
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    aria-label="Look — the robot looks without showing the camera feed and shows you its recreation of what it sees"
                    onClick={() => {
                      setStartMenuOpen(false);
                      performLookRef.current?.({
                        reason: "asked",
                        instruction:
                          "Take a look around and show me what you see.",
                        wantSpeak: voiceOnRef.current,
                      });
                    }}
                    className={
                      looking
                        ? "flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent)] text-black shadow"
                        : "flex h-11 w-11 items-center justify-center rounded-full border border-[var(--accent-dim)] bg-[var(--surface-raised)] text-[var(--accent)] shadow"
                    }
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 24 24"
                      className="h-5 w-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  </button>
                  <span className="text-[10px] font-medium leading-none text-[var(--dim)]">
                    Look
                  </span>
                </div>
                {source === "none" && (
                  <div className="flex flex-col items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setStartMenuOpen(false);
                        mediaInputRef.current?.click();
                      }}
                      aria-label="Open the file picker to choose a photo or a video to analyze as the feed"
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--pin)] bg-[var(--surface-raised)] text-[var(--pin)] shadow"
                    >
                      <svg
                        aria-hidden
                        viewBox="0 0 24 24"
                        className="h-5 w-5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <path d="M21 15l-5-5L5 21" />
                      </svg>
                    </button>
                    <span className="text-[10px] font-medium leading-none text-[var(--dim)]">
                      Media
                    </span>
                  </div>
                )}
                </div>
                <button
                  type="button"
                  aria-label="Hide camera options"
                  onClick={() => setStartMenuOpen(false)}
                  className="rounded-xl px-4 py-1.5 text-xs font-semibold text-[var(--dim)]"
                >
                  Hide ×
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Show camera options"
                aria-expanded={false}
                onPointerDown={chipPointerDown("camera")}
                onPointerMove={chipPointerMove}
                onPointerUp={(e) => chipPointerEnd(e, false)}
                onPointerCancel={(e) => chipPointerEnd(e, true)}
                onClick={() => {
                  if (chipClickWasDrag("camera")) return;
                  setStartMenuOpen(true);
                }}
                className={`flex h-10 w-10 touch-none select-none items-center justify-center rounded-full border bg-[var(--surface)]/90 shadow-lg backdrop-blur-sm ${
                  chipDragging === "camera"
                    ? "cursor-grabbing border-[var(--accent)]"
                    : "cursor-grab border-[var(--border)]"
                }`}
              >
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  className="h-5 w-5 text-[var(--accent)]"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                  <circle cx="12" cy="13" r="4" />
                </svg>
              </button>
            )}
        </div>
        {/* Tracker toggle: the manual tracker switch — a little
            chip, and ONLY a chip (the owner's call, 2026-12-10): it
            displays only once the camera is on (a feed is up —
            with no feed there is nothing to track, so the stage
            stays clean), and it carries nothing but an image —
            the running tracker's picture, no words on it. The
            image is the ONE tracker running right now; keep
            tapping the chip and it cycles through all of them:
            Off → Objects → Hands → Body → back to Off. One
            tracker at a time — the new one replaces the old.
            The tracker's name lives in the aria-label, for
            anyone who needs it spoken. Bottom-left: the camera
            chip owns the bottom-right, the dock chip the left
            edge. The agent switches the same cycle by
            voice/order. */}
        {introDone && source !== "none" && (
          <button
            type="button"
            aria-label={`Tracker: ${TRACKER_INFO[activeTracker].label}. Tap to switch to ${TRACKER_INFO[TRACKER_CYCLE[(TRACKER_CYCLE.indexOf(activeTracker) + 1) % TRACKER_CYCLE.length] ?? "off"].label} tracker`}
            aria-pressed={activeTracker !== "off"}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={cycleTracker}
            className={`pin-card absolute bottom-3 left-3 z-[22] flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-sm ${
              activeTracker === "off"
                ? "border-[var(--border)] bg-[var(--surface)]/90"
                : "border-[var(--accent-dim)] bg-[var(--surface)]/90"
            }`}
          >
            <span aria-hidden className="text-lg leading-none">
              {TRACKER_INFO[activeTracker].icon}
            </span>
          </button>
        )}
        {/* Tracker status for Hands/Body loading + errors ride
            just above the toggle, so switching to a tracker that
            is still loading says so right there. */}
        {introDone && source !== "none" && activeTracker === "body" && poseStatus !== "ready" && (
          <p className="pointer-events-none absolute bottom-14 left-3 z-[22] rounded-full bg-[rgba(6,10,7,0.85)] px-3 py-1 font-mono text-[11px] text-[var(--dim)]">
            {poseStatus === "loading"
              ? "Body tracker: loading the pose model…"
              : poseStatus === "error"
                ? "Body tracker couldn't load on this device."
                : "Body tracker: show your whole body to the camera."}
          </p>
        )}
        {introDone && source !== "none" && activeTracker === "hands" && bodyStatus !== "ready" && (
          <p className="pointer-events-none absolute bottom-14 left-3 z-[22] rounded-full bg-[rgba(6,10,7,0.85)] px-3 py-1 font-mono text-[11px] text-[var(--dim)]">
            {bodyStatus === "loading"
              ? "Hands tracker: loading the landmark model…"
              : bodyStatus === "error"
                ? "Hands tracker couldn't load on this device."
                : "Hands tracker: show a hand or your face."}
          </p>
        )}
        {/* Dock chip: the orb dock's home on the stage — it
            starts on the left edge, the mirror of the camera
            chip on the right, for balance, but it is the
            USER's to place: drag it anywhere on the stage and
            it stays there (the spot is saved; see the movable
            chips state above). The dock lives as this chip —
            and ONLY as this chip until it is tapped: the dock
            starts hidden and every close returns it to hidden,
            so tap the chip and the machine appears; tap it
            again and the dock hides and goes back to being just
            the chip. (A window pinched small enough still raises
            the dock on its own.) A drag that ends on the chip
            is a move, not a tap — the click it produces is
            swallowed, so dropping the chip never opens or
            closes the dock. Same build as the camera chip —
            icon-only, a small glowing orb for the dock — and
            the same z-level: the dock layer lets touches fall
            through outside its own controls, so the chip stays
            tappable while the machine is up, and a saved-window
            count rides it as a badge when there are any. Like
            the dock itself, the chip stays hidden while the
            boot-up intro is playing — it appears only once the
            intro settles. */}
        {introDone && (
        <button
          type="button"
          aria-label={
            dockOpen
              ? "Hide the orb dock"
              : dockMode === "library"
                ? "Open the orb dock — the tool library (the dock was left as the tool)"
                : "Open the orb dock — saved windows"
          }
          aria-expanded={dockOpen}
          onPointerDown={chipPointerDown("dock")}
          onPointerMove={chipPointerMove}
          onPointerUp={(e) => chipPointerEnd(e, false)}
          onPointerCancel={(e) => chipPointerEnd(e, true)}
          onClick={() => {
            if (chipClickWasDrag("dock")) return;
            toggleDockChip();
          }}
          className={`absolute z-[18] flex h-10 w-10 touch-none select-none items-center justify-center rounded-full border bg-[var(--surface)]/90 shadow-lg backdrop-blur-sm ${
            chipSpots.dock
              ? "-translate-x-1/2 -translate-y-1/2"
              : "left-3 top-1/2 -translate-y-1/2"
          } ${
            chipDragging === "dock"
              ? "cursor-grabbing border-[var(--accent)]"
              : "cursor-grab border-[var(--border)]"
          }`}
          style={
            chipSpots.dock
              ? {
                  left: `${chipSpots.dock.x}%`,
                  top: `${chipSpots.dock.y}%`,
                }
              : undefined
          }
        >
          {dockMode === "library" ? (
            // The chip wears the SAVED mode: while the dock is
            // in its tool state, the chip is the tool — an amber
            // disc with the wrench — so the state shows even
            // with the dock away. Its badge counts what the
            // user saved into the library.
            <span
              aria-hidden
              className="flex h-5 w-5 items-center justify-center rounded-full text-[11px] leading-none"
              style={{
                background:
                  "radial-gradient(circle at 35% 32%, #ffeec2 0%, #ffb02e 42%, #8a5a10 78%, #241a03 100%)",
                boxShadow: "0 0 10px rgba(255,176,46,0.55)",
              }}
            >
              🔧
            </span>
          ) : (
            <span
              aria-hidden
              className="block h-5 w-5 rounded-full"
              style={{
                background:
                  "radial-gradient(circle at 35% 32%, #b8ffd0 0%, #3dff73 38%, #1d5c33 72%, #0a2013 100%)",
                boxShadow: "0 0 10px rgba(61,255,115,0.55)",
              }}
            />
          )}
          {(dockMode === "library"
            ? libraryWindows.length
            : dockWindows.length) > 0 && (
            <span
              aria-hidden
              className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-0.5 font-mono text-[9px] font-bold text-black"
            >
              {dockMode === "library"
                ? libraryWindows.length
                : dockWindows.length}
            </span>
          )}
        </button>
        )}
        {/* Chat chip: the page toggle — the third stage chip,
            built like the other two (icon-only, draggable, its
            spot saved). It sits mid-right, mirroring the dock
            chip's mid-left home. Its icon is a speech bubble:
            a tap switches to the chat page. No words on it —
            the icon shows where a tap goes, and on the chat
            page the same chip shows the stage frame instead
            (tap switches back to the canvas). Like the dock
            chip, it appears only once the intro settles. See
            renderChatChip above. */}
        {introDone && renderChatChip()}
        {/* Thinking chip — the FALLBACK working line: while a
            chat-sent request is in flight, the avatar on screen
            wears its thinking state and this chip stays away;
            it floats here only when NO avatar is visibly on
            screen to think with (see avatarThinking above).
            Same wording as always, a small green pill over the
            bottom of the stage — an overlay, so it takes no
            canvas space and shows even when the panels below
            are minimized all the way down. Bottom-center: the
            camera chip owns the bottom-right corner. */}
        {thinkingLabel && !avatarThinking && (
          <div
            role="status"
            className="pointer-events-none absolute bottom-3 left-1/2 z-[21] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-[var(--accent-dim)] bg-[rgba(6,10,7,0.88)] px-3 py-1.5 font-mono text-xs text-[var(--accent)] shadow-lg"
          >
            <span
              aria-hidden
              className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
              style={{ animation: "track-pulse 1s ease-in-out infinite" }}
            />
            {thinkingLabel}
          </div>
        )}
        {/* Reset canvas chip: shows only while the overlay is
            pinch-zoomed or panned away from home; one tap puts
            the overlay back to full size (the feed never moved).
            Outside the transform wrapper, so it never scales or
            drifts out of reach. */}
        {viewZoomed && (
          <button
            type="button"
            aria-label="Reset canvas to full size"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={resetView}
            className="pin-card absolute right-3 top-3 z-[22] flex items-center gap-1.5 rounded-full border border-[var(--accent-dim)] bg-[rgba(6,10,7,0.88)] px-3 py-1.5 font-mono text-xs font-bold text-[var(--accent)] shadow-lg"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
              <path d="M8 11h6" />
            </svg>
            {viewScalePct}% · Reset canvas
          </button>
        )}
        {/* Feed-hidden chip: while mirror mode is on, this is
            the one piece of stage chrome that names it — the
            camera is still watching (hand tracking and the
            agent's passes run as usual), only the picture is
            hidden. One tap brings the feed back. Top-left: the
            Reset chip owns the top-right, the camera chip the
            bottom-right. */}
        {feedHiddenActive && (
          <button
            type="button"
            aria-label="Show the camera feed"
            aria-pressed={true}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => applyFeedHidden(false)}
            className="pin-card absolute left-3 top-3 z-[22] flex items-center gap-1.5 rounded-full border border-[var(--accent-dim)] bg-[rgba(6,10,7,0.88)] px-3 py-1.5 font-mono text-xs font-bold text-[var(--accent)] shadow-lg"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2 12s3.5-7 10-7c2 0 3.7.6 5.2 1.5M22 12s-3.5 7-10 7c-2 0-3.7-.6-5.2-1.5" />
              <path d="m3 3 18 18" />
            </svg>
            Feed hidden · Show feed
          </button>
        )}
        {/* Simulated-feed chip: while a video is playing as the
            feed, this amber pill names it on the stage itself —
            the feed is a recording being used for testing, never
            the live camera — and its button switches straight
            back to the real camera. Top-left, where the
            feed-hidden chip also lives (the two never show at
            once: mirror mode is a live-camera mode). */}
        {source === "video" && (
          <div className="pin-card absolute left-3 top-3 z-[22] flex max-w-[92%] items-center gap-2 rounded-full border border-[var(--pin)] bg-[rgba(6,10,7,0.9)] py-1.5 pl-3 pr-1.5 shadow-lg">
            <span
              aria-hidden
              className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--pin)]"
              style={{ animation: "track-pulse 1.6s ease-in-out infinite" }}
            />
            <p className="min-w-0 truncate font-mono text-xs font-bold uppercase tracking-wide text-[var(--pin)]">
              Simulated feed{simName ? ` · ${simName}` : ""}
            </p>
            <button
              type="button"
              aria-label="Switch back to the live camera"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => void startCamera({ keepChat: true })}
              className="shrink-0 rounded-full bg-[var(--pin)] px-3 py-1.5 font-mono text-xs font-bold text-black"
            >
              Live camera
            </button>
          </div>
        )}
        {/* Intro animation: the interface robot boots up,
            greets in Muse's voice, dances through its tools,
            and assembles its first interface over the stage,
            once per session when the app opens. Last child of
            the stage so it paints over everything else here; a
            tap anywhere on it ends the show early and settles
            the robot onto its perch. See RobotIntro above.
            When the intro ends, the robot STAYS: the idle
            avatar (IntroIdleBot) takes its perch at the stage's
            bottom-left and runs its state machine for the rest
            of the session — tapping it there is how the user
            talks to it (tap-avatar-to-talk: the microphone
            lives on the avatar, the words show in the input
            bar below), never dismisses it. While the app works on an ask it wears its
            thinking state on the perch (and the Thinking chip
            stays away — the chip is only the fallback for when
            no avatar is on screen). While a takeover is up
            there is only one robot:
            the perch robot merges into it (glides to center,
            grows, fades) and glides back to its perch, idle,
            when the takeover ends. See IntroIdleBot above.
            A show response's intro in stay or drift mode never
            merges at all: the robot performs it in place (the
            perform prop below) and the reply's held work lands
            as the performance ends. */}
        {!introDone && (
          <RobotIntro
            onDone={dismissIntro}
            voiceOn={voiceOn}
            wallpaper={introWallpaper}
          />
        )}
        {introDone && (
          <IntroIdleBot
            pinching={bodyParts.hands.some((h) => h.pinching)}
            merged={
              avatarShow != null &&
              !(
                avatarShow.intro === true &&
                (avatarShow.mode === "stay" || avatarShow.mode === "drift")
              )
            }
            slowMerge={
              avatarShow?.intro === true && avatarShow.mode === "stage"
            }
            perform={
              avatarShow?.intro === true &&
              (avatarShow.mode === "stay" || avatarShow.mode === "drift")
                ? {
                    spec: avatarShow.spec,
                    line: avatarShow.line,
                    drift: avatarShow.mode === "drift",
                    onDone: () => {
                      setAvatarShow(null);
                      // An in-place intro's end is the reveal,
                      // same as a stage intro's: the reply's job
                      // starts now, as its own pass.
                      flushHeldReveal();
                    },
                  }
                : closingShow
                  ? {
                      spec: closingShow.spec,
                      line: closingShow.line,
                      drift: false,
                      closing: true,
                      onDone: () => setClosingShow(null),
                    }
                  : lookHostShow
                    ? {
                        spec: lookHostShow.spec,
                        line: lookHostShow.line,
                        drift: false,
                        host: true,
                        onDone: () => setLookHostShow(null),
                      }
                    : null
            }
            thinking={thinkingLabel != null}
            listening={listening}
            onTapToTalk={toggleMic}
            reaction={reaction}
            onDismissReaction={() => setReaction(null)}
          />
        )}
        {/* Avatar takeover: when a reply lands with an avatar,
            the agent takes the stage in person — the chosen
            avatar springs up full-screen over the stage and
            delivers the reply, and tapping it (after any
            playful dodging) returns to the view as it was.
            Above the intro: a takeover is a reply, and replies
            outrank chrome. See AvatarTakeover above. An intro
            in stay or drift mode renders NO takeover — the
            perch robot performs it in place instead. */}
        {avatarShow &&
          !(
            avatarShow.intro === true &&
            (avatarShow.mode === "stay" || avatarShow.mode === "drift")
          ) && (
            <AvatarTakeover
              spec={avatarShow.spec}
              line={avatarShow.line}
              intro={avatarShow.intro === true}
              pinching={bodyParts.hands.some((h) => h.pinching)}
              thinking={thinkingLabel != null}
              onDone={() => {
                setAvatarShow(null);
                // When the stage act was an intro, its end is the
                // reveal: the reply's job starts now, as its
                // own pass.
                flushHeldReveal();
              }}
            />
          )}
      </div>

      {/* Tab strip: the open windows, one tab each, in a row
          under the stage. The active tab's window is the one on
          the canvas; tapping another tab switches to it (its
          window exactly as it was left, still running — the
          others stay open and keep running in the background,
          timers included), a tab's × closes just that tab
          (the only thing that stops its code), and + opens a fresh
          blank tab without closing anything. Tabs stay until
          they are closed: opening another window — from the
          dock, the library, or a new build — adds a tab instead
          of replacing the window that is up. The strip shows
          whenever at least one window is open. */}
      {page === "canvas" && introDone && tabs.length > 0 && (
        <div
          role="tablist"
          aria-label="Open windows"
          className="z-20 flex items-center gap-1.5 overflow-x-auto border-t border-[var(--border)] bg-[var(--surface)] px-2 py-1.5"
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const thumb = deriveDockThumb(
              isActive ? slots : tab.slots,
            );
            // An armed autonomous chain badges its worker tab
            // (→📝: this tab will minimize itself and hand off
            // when its task completes); a tab that just handed
            // off flashes its ✓ where it minimized to.
            const armedChain = pendingChains.find(
              (c) => c.sourceAppId === tab.libraryId,
            );
            const justDone = chainDoneTabId === tab.id;
            return (
              <div
                key={tab.id}
                className={
                  justDone
                    ? "flex shrink-0 items-center overflow-hidden rounded-full border border-[var(--pin)] bg-[var(--surface-raised)]"
                    : isActive
                      ? "flex shrink-0 items-center overflow-hidden rounded-full border border-[var(--accent)] bg-[var(--surface-raised)]"
                      : "flex shrink-0 items-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface-raised)] opacity-75"
                }
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`Switch to the “${tab.name}” tab${armedChain ? ` — chain armed${armedChain.script.purpose ? ` for ${armedChain.script.purpose}` : ""}: it minimizes itself${scriptProofCamera(armedChain.script) ? ", snaps a proof photo," : ""} and hands its result to Notes when done` : ""}${justDone ? " — just finished and handed off" : ""}`}
                  onClick={() => switchTab(tab.id)}
                  className="flex min-w-0 items-center gap-1.5 py-1.5 pl-3 pr-1"
                >
                  <span
                    aria-hidden
                    className="text-sm leading-none"
                    style={{ color: thumb.color }}
                  >
                    {thumb.glyph}
                  </span>
                  <span
                    className={
                      isActive
                        ? "max-w-[7.5rem] truncate text-xs font-bold text-[var(--accent)]"
                        : "max-w-[7.5rem] truncate text-xs text-[var(--text)]"
                    }
                  >
                    {tab.name}
                  </span>
                  {armedChain && (
                    <span
                      aria-hidden
                      className="shrink-0 rounded-full border border-[var(--pin)] px-1.5 py-px font-mono text-[10px] font-bold leading-tight text-[var(--pin)]"
                    >
                      {scriptProofCamera(armedChain.script)
                        ? "→📝📸"
                        : "→📝"}
                    </span>
                  )}
                  {justDone && (
                    <span
                      aria-hidden
                      className="shrink-0 rounded-full border border-[var(--pin)] px-1.5 py-px font-mono text-[10px] font-bold leading-tight text-[var(--pin)]"
                    >
                      ✓ done
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Close the “${tab.name}” tab`}
                  onClick={() => closeTab(tab.id)}
                  className="px-2 py-1.5 text-sm leading-none text-[var(--dim)]"
                >
                  ×
                </button>
              </div>
            );
          })}
          <button
            type="button"
            aria-label="Open a new tab"
            onClick={openNewTab}
            className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface-raised)] px-3 py-1.5 text-sm leading-none text-[var(--text)]"
          >
            +
          </button>
        </div>
      )}

      {/* Control deck / zoom / selection sheet — behind the menu
          button now: the whole block renders only while the deck
          is open (from the menu, or by voice), or while a notice
          or live error needs a row of its own, so the clean state
          shows nothing between the stage and the chat bar. The
          chat bar below never moves. */}
      {(deckOpen || notice || liveError) && (
      <div className="z-20 border-t border-[var(--border)] bg-[var(--surface)] px-3">
        {liveError && (
          <p role="alert" className="pt-2 text-sm text-[var(--danger)]">
            {liveError}
          </p>
        )}
        {notice && (
          <p
            role={notice.kind === "err" ? "alert" : "status"}
            className={
              notice.kind === "err"
                ? "pt-2 text-sm text-[var(--danger)]"
                : "pt-2 font-mono text-xs text-[var(--accent)]"
            }
          >
            {notice.text}
          </p>
        )}
        {deckOpen &&
          (zoomTrack ? (
          <div className="max-h-[52dvh] overflow-y-auto py-3">
            <div className="flex items-center gap-2">
              <p className="font-mono text-sm font-bold text-[var(--pin)]">
                ZOOM · RECTANGLE {tracks.indexOf(zoomTrack) + 1}
              </p>
              {liveLabels[zoomTrack.id] && (
                <p className="min-w-0 truncate font-mono text-xs uppercase tracking-wide text-[var(--accent)]">
                  {liveLabels[zoomTrack.id]?.label}
                </p>
              )}
              <button
                type="button"
                aria-label="Close zoom view"
                onClick={() => setZoomId(null)}
                className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-lg"
              >
                ×
              </button>
            </div>
            {zoomUrl ? (
              <img
                src={zoomUrl}
                alt={`Zoomed live view of tracked rectangle ${tracks.indexOf(zoomTrack) + 1}`}
                className="mt-2 h-44 w-full rounded-xl border border-[var(--border)] bg-black object-contain"
                style={mirrored ? { transform: "scaleX(-1)" } : undefined}
              />
            ) : (
              <div className="mt-2 flex h-44 items-center justify-center rounded-xl border border-[var(--border)] bg-black">
                <p className="font-mono text-xs text-[var(--dim)]">
                  Zeroing in…
                </p>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={captureMutation.isPending}
                onClick={() => captureTrack(zoomTrack, false)}
                className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
              >
                {captureMutation.isPending ? "Saving…" : "Capture & save"}
              </button>
              <button
                type="button"
                disabled={askMutation.isPending}
                onClick={() => askAbout(zoomTrack, "What is this?", false)}
                className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm disabled:opacity-50"
              >
                What is this?
              </button>
              <button
                type="button"
                onClick={() => setZoomId(null)}
                className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm"
              >
                Zoom out
              </button>
            </div>
          </div>
        ) : selectedTrack ? (
          <div className="max-h-[46dvh] overflow-y-auto py-3">
            <div className="flex items-center gap-2">
              <p className="font-mono text-sm font-bold text-[var(--accent)]">
                RECTANGLE {tracks.indexOf(selectedTrack) + 1}
              </p>
              <p className="font-mono text-xs text-[var(--dim)]">
                {Math.round((selectedTrack.box.w / procSize.w) * 100)}% ×{" "}
                {Math.round((selectedTrack.box.h / procSize.h) * 100)}% of frame
              </p>
              <button
                type="button"
                aria-label="Close region panel"
                onClick={() => setSelectedId(null)}
                className="ml-auto flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-lg"
              >
                ×
              </button>
            </div>

            <div className="mt-3 flex gap-3">
              {cropUrl && (
                <img
                  src={cropUrl}
                  alt="Crop of the selected tracked region"
                  className="h-20 w-20 shrink-0 rounded-lg border border-[var(--border)] object-cover"
                  style={mirrored ? { transform: "scaleX(-1)" } : undefined}
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm text-[var(--dim)]">
                  Ask about this rectangle in the chat bar below — the answer
                  pins to it as a card and follows it.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {QUICK_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={askMutation.isPending}
                      onClick={() => {
                        setQuestion(q);
                        submitQuestion(q);
                      }}
                      className="rounded-full border border-[var(--border)] bg-[var(--surface-raised)] px-2.5 py-1 text-xs disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setZoomId(selectedTrack.id)}
                className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
              >
                Zoom in
              </button>
              <button
                type="button"
                disabled={captureMutation.isPending}
                onClick={() => captureTrack(selectedTrack, false)}
                className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm disabled:opacity-50"
              >
                {captureMutation.isPending ? "Saving…" : "Capture & save"}
              </button>
            </div>

            {askMutation.isPending && (
              <p className="mt-3 font-mono text-xs text-[var(--dim)]">
                Looking at rectangle {tracks.indexOf(selectedTrack) + 1}…
              </p>
            )}
            {captureMutation.isPending && (
              <p className="mt-2 font-mono text-xs text-[var(--dim)]">
                Saving capture…
              </p>
            )}
            {answer && (
              <div className="mt-3 rounded-xl border border-[var(--accent-dim)] bg-[var(--surface-raised)] p-3">
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                    {answer.label}
                  </p>
                  <button
                    type="button"
                    aria-label={`Listen to the answer about ${answer.label}`}
                    onClick={() => speakVoice(`${answer.label}. ${answer.answer}`)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--accent)]"
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 24 24"
                      className="h-4 w-4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                      <path d="M18.6 5.4a9 9 0 0 1 0 13.2" />
                    </svg>
                  </button>
                </div>
                <p className="mt-1 text-sm leading-relaxed">{answer.answer}</p>
                <AnswerSources sources={answer.sources} />
                <p className="mt-2 font-mono text-[11px] uppercase tracking-wide text-[var(--pin)]">
                  Pinned to rectangle {tracks.indexOf(selectedTrack) + 1}
                </p>
              </div>
            )}

          </div>
        ) : (
          <div className="py-3">
            {source !== "none" ? (
              <>
                {sceneMutation.isPending && (
                  <p className="mb-3 font-mono text-xs text-[var(--dim)]">
                    Looking at the whole scene — checking the web if the
                    answer isn't in view…
                  </p>
                )}
                {sceneAnswer && (
                  <div className="mb-3 rounded-xl border border-[var(--accent-dim)] bg-[var(--surface-raised)] p-3">
                    <div className="flex items-center gap-2">
                      <p className="min-w-0 flex-1 font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                        {sceneAnswer.label}
                      </p>
                      <span className="shrink-0 font-mono text-[10px] uppercase tracking-wide text-[var(--dim)]">
                        Whole scene
                      </span>
                      <button
                        type="button"
                        aria-label={`Listen to the answer about ${sceneAnswer.label}`}
                        onClick={() =>
                          speakVoice(`${sceneAnswer.label}. ${sceneAnswer.answer}`)
                        }
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--accent)]"
                      >
                        <svg
                          aria-hidden
                          viewBox="0 0 24 24"
                          className="h-4 w-4"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                          <path d="M18.6 5.4a9 9 0 0 1 0 13.2" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        aria-label="Dismiss scene answer"
                        onClick={() => setSceneAnswer(null)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-base text-[var(--dim)]"
                      >
                        ×
                      </button>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed">
                      {sceneAnswer.answer}
                    </p>
                    <AnswerSources sources={sceneAnswer.sources} />
                  </div>
                )}
                <div className="mb-3 rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-3">
                  <p className="font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                    Trackers · one at a time · now: {TRACKER_INFO[activeTracker].label}
                  </p>
                  <p className="mt-1 text-xs leading-snug text-[var(--dim)]">
                    {TRACKER_INFO[activeTracker].blurb} Change it in
                    Menu → Controls, tap the stage chip to cycle, or ask
                    the agent (“body tracking”, “next tracker”).
                  </p>
                  {activeTracker === "body" && (
                    <p className="mt-2 font-mono text-[11px] text-[var(--dim)]">
                      {poseStatus === "loading"
                        ? "Body pose: loading the on-device pose model…"
                        : poseStatus === "error"
                          ? "Body pose couldn't load on this device."
                          : poseParts
                            ? "Body pose: skeleton live — shoulders, elbows, hips, knees, and ankles are being followed."
                            : "Body pose: on — step back so your whole body is in frame."}
                    </p>
                  )}
                  {activeTracker === "hands" && (
                    <p className="mt-2 font-mono text-[11px] text-[var(--dim)]">
                      Hands: hand + face landmarks — show a hand or your face and overlays can stick to it.
                    </p>
                  )}
                </div>
                <div className="mb-3 rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-3">
                  <div className="flex items-center gap-2">
                    <p className="font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                      Targeting · {targeting.active ? "on" : "off"}
                      {" · "}Tracking · {trackingOn ? "on" : "off"}
                      {" · "}
                      {tracks.length === 0
                        ? "0 LOCKED — CAMERA / TRACKING OFF"
                        : `${lockedTargetCount} LOCKED`}
                    </p>
                    {(targeting.active || trackingOn) && (
                      <div className="ml-auto">
                        <button
                          type="button"
                          onClick={() => {
                            applyTrackingOrder("off");
                            setNotice({
                              kind: "ok",
                              text: "Tracking off — I've stopped watching: the rectangles and lock-on titles are gone.",
                            });
                          }}
                          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs"
                        >
                          Turn off
                        </button>
                      </div>
                    )}
                  </div>
                  {targeting.active ? (
                    <>
                      <ul className="mt-2 space-y-1.5">
                        {targeting.targets.map((tgt) => {
                          const lockNum =
                            tgt.trackId != null
                              ? displayNumber(tracks, tgt.trackId)
                              : null;
                          const boundTrack =
                            tgt.trackId != null
                              ? (tracks.find(
                                  (t) => t.id === tgt.trackId,
                                ) ?? null)
                              : null;
                          return (
                            <li
                              key={tgt.key}
                              className="flex items-start gap-2 text-xs"
                            >
                              <span
                                aria-hidden
                                className="mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{
                                  background:
                                    DRAW_COLORS[tgt.color] ?? "#3dff73",
                                }}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="font-mono font-bold uppercase tracking-wide">
                                  {lockOnTitle(
                                    tgt.title,
                                    autoLabelOn
                                      ? boundTrack?.label
                                      : null,
                                  )}
                                </span>
                                {tgt.detail ? (
                                  <span className="text-[var(--dim)]">
                                    {" "}
                                    — {tgt.detail}
                                  </span>
                                ) : null}
                                <span className="block font-mono text-[10px] uppercase tracking-wide text-[var(--dim)]">
                                  {lockNum != null
                                    ? `Locked · rectangle ${lockNum}`
                                    : "Searching — not in view right now"}
                                </span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                      <p className="mt-2 font-mono text-[11px] text-[var(--dim)]">
                        The targeting config JSON lives in Menu →
                        Windows → Advanced.
                      </p>
                    </>
                  ) : trackingOn ? (
                    <p className="mt-1.5 text-xs text-[var(--dim)]">
                      Tracking is on — the agent is watching, up to
                      three tracked objects at a time, but nothing
                      is locked on right now. Ask it to track
                      something — “track the red car”, “lock onto
                      my dog” — and it aims a lock-on title at the
                      thing itself.
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-[var(--dim)]">
                      Tracking is off — in camera mode the tracker
                      doesn&apos;t run on its own; the agent turns
                      it on when it needs to look. Ask it to track
                      something — “track the red car”, “lock onto my
                      dog”, “keep an eye on both kids” — and it
                      switches tracking on, decides what to lock
                      onto (up to three things, only what it has a
                      reason to track), and puts a lock-on title on
                      the thing itself. While tracking is on, the
                      rectangles and the Live AI label cards work
                      as usual.
                    </p>
                  )}
                </div>
                <div className="mb-3 rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-3">
                    <div className="flex items-center gap-2">
                      <p className="font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                        AI drawings · {drawings.length}
                      </p>
                      <div className="ml-auto flex gap-2">
                        <button
                          type="button"
                          disabled={drawMutation.isPending}
                          onClick={requestDraw}
                          className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-50"
                        >
                          {drawMutation.isPending ? "Drawing…" : "Redraw now"}
                        </button>
                        <button
                          type="button"
                          disabled={drawings.length === 0}
                          onClick={() => setDrawings([])}
                          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    {bodyStatus === "loading" && (
                      <p className="mt-1.5 font-mono text-[11px] text-[var(--dim)]">
                        Hand &amp; face tracking: loading the on-device
                        landmark model…
                      </p>
                    )}
                    {bodyStatus === "error" && (
                      <p className="mt-1.5 font-mono text-[11px] text-[var(--danger)]">
                        Hand &amp; face tracking couldn&apos;t load on
                        this device — no body overlays right now.
                      </p>
                    )}
                    {bodyStatus === "ready" &&
                      !bodyParts.face &&
                      bodyParts.hands.length === 0 && (
                        <p className="mt-1.5 font-mono text-[11px] text-[var(--dim)]">
                          Hand &amp; face tracking: on — real landmarks.
                          Show a hand or your face and overlays can
                          stick to it.
                        </p>
                      )}
                    {(bodyParts.face || bodyParts.hands.length > 0) && (
                      <p className="mt-1.5 font-mono text-[11px] text-[var(--dim)]">
                        Body tracking:{" "}
                        {[
                          bodyParts.face ? "face" : null,
                          bodyParts.hands.length > 0
                            ? `${bodyParts.hands.length} hand${bodyParts.hands.length > 1 ? "s" : ""}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}{" "}
                        — overlays stick to{" "}
                        {bodyParts.face && bodyParts.hands.length > 0
                          ? "them"
                          : bodyParts.face
                            ? "it"
                            : "them"}{" "}
                        while you move.
                      </p>
                    )}
                    {bodyStatus === "ready" && (
                      <p className="mt-1.5 font-mono text-[11px] text-[var(--dim)]">
                        Hand occlusion:{" "}
                        {handOcclusion
                          ? "on — your hand passes in front of the overlay layer and the cards stuck to the room."
                          : "off — say “hand occlusion on” or flip it in Menu → Settings."}
                      </p>
                    )}
                    {drawings.length === 0 ? (
                      <p className="mt-2 text-xs text-[var(--dim)]">
                        No marks yet. I only draw when you ask — the
                        whole screen is my canvas: I can mark anything
                        anywhere, stick marks to tracked rectangles, or
                        attach them to your face and hands so they
                        follow you while you move. And the screen
                        itself is an HTML canvas — ask me to put things
                        on it: “Put a party hat on my head”, “Put a 🎉 on
                        the screen”, “Put a score card in the corner.”
                        I author the pieces and stick them to whatever
                        they belong to. Steer me: “Put a robot hand on
                        my hand”, “Draw glasses on my face”, “Draw a
                        circle around rectangle one.”
                      </p>
                    ) : (
                      <ul className="mt-2 flex flex-col gap-1.5">
                        {drawings.map((a) => (
                          <li
                            key={a.id}
                            className="flex items-center gap-2 text-xs"
                          >
                            <span
                              aria-hidden
                              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ background: DRAW_COLORS[a.color] }}
                            />
                            <span className="min-w-0 flex-1 truncate">
                              <span className="font-semibold">{a.label}</span>
                              <span className="text-[var(--dim)]">
                                {" "}
                                · {a.shape} ·{" "}
                                {a.bodyPart === "face"
                                  ? "on your face"
                                  : a.bodyPart === "hand"
                                    ? `on your hand ${a.bodyIndex + 1}`
                                    : a.anchorTrackIds.length > 0
                                      ? `on ${a.anchorTrackIds
                                          .map((id) => {
                                            const n = displayNumber(
                                              tracks,
                                              id,
                                            );
                                            return n != null
                                              ? `rectangle ${n}`
                                              : `#${id}`;
                                          })
                                          .join(" + ")}`
                                      : "full screen"}
                                {a.note ? ` — ${a.note}` : ""}
                              </span>
                            </span>
                            <button
                              type="button"
                              aria-label={`Remove drawing ${a.label}`}
                              onClick={() =>
                                setDrawings((ds) =>
                                  ds.filter((d) => d.id !== a.id),
                                )
                              }
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-base text-[var(--dim)]"
                            >
                              ×
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-3 text-[11px] leading-snug text-[var(--dim)]">
                      Overlay code slots and canvas memory live in
                      Menu → Windows → Advanced.
                    </p>
                </div>
                <p className="font-mono text-[11px] leading-snug text-[var(--dim)]">
                  Camera controls — pause, selfie, flashlight, hide
                  feed, Media — live in Menu → Camera. Edge threshold
                  and the rest of the preferences live in Menu →
                  Settings. Tap a rectangle to select it.
                </p>
              </>
            ) : (
              <div className="py-1">
                <p className="font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                  Camera off · canvas &amp; windows
                </p>
                <p className="mt-1 text-xs leading-snug text-[var(--dim)]">
                  Tracking is paused, but the chat below is live: ask
                  the agent anything, have it build on the canvas, hear
                  it speak, or say “turn the camera on”.
                </p>
                <ul className="mt-2 flex flex-col gap-1 text-xs leading-snug">
                  <li>
                    <span className="text-[var(--dim)]">On the canvas: </span>
                    {slots.html || slots.css || slots.js
                      ? (tabs.find((t) => t.id === activeTabId)?.name ??
                        "a window the agent built")
                      : "blank — ask the robot to build something"}
                  </li>
                  <li>
                    <span className="text-[var(--dim)]">Open windows: </span>
                    {tabs.length === 0
                      ? "none"
                      : tabs
                          .map(
                            (t) =>
                              `${t.name}${t.id === activeTabId ? " (up)" : ""}`,
                          )
                          .join(" · ")}
                  </li>
                  <li>
                    <span className="text-[var(--dim)]">Saved: </span>
                    {dockWindows.length} window
                    {dockWindows.length === 1 ? "" : "s"} in the dock ·{" "}
                    {libraryWindows.length} in the library ·{" "}
                    {captureCount} capture{captureCount === 1 ? "" : "s"}
                  </li>
                  <li>
                    <span className="text-[var(--dim)]">Canvas memory: </span>
                    {creations.length === 0
                      ? "nothing built yet"
                      : `${creations.length} thing${creations.length === 1 ? "" : "s"} built — Menu → Windows → Advanced`}
                  </li>
                </ul>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-label="Open the orb dock"
                    onClick={openDock}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs"
                  >
                    Window dock
                    {dockWindows.length > 0
                      ? ` (${dockWindows.length})`
                      : ""}
                  </button>
                  <button
                    type="button"
                    aria-label="Open the general-purpose library in the dock"
                    onClick={openLibrary}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs"
                  >
                    Tool library
                  </button>
                  <button
                    type="button"
                    aria-label="Open a new tab"
                    onClick={openNewTab}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs"
                  >
                    New tab
                  </button>
                </div>
              </div>
            )}
          </div>
          ))}
      </div>
      )}

      {/* Chat bar — questions and voice commands attach to a rectangle.
          This bar is the whole bottom in the clean layout: the menu
          button on its left opens the four-tab sheet (Controls /
          Camera / Windows / Settings, rendered from the control
          registry), and closing the sheet returns the screen to
          just this bar and the canvas. No transcript bar, no info
          lines, no working-line row — the Thinking state floats
          over the stage instead. */}
      <div className="z-20 border-t border-[var(--border)] bg-[var(--surface)] px-3 pb-safe">
        {/* App menu sheet — the four-tab menu (Option A,
            the owner's pick, 2026-12-13), rendered from the control
            registry: status line on top, then Controls / Camera
            / Windows / Settings, one home per control.
            Unavailable controls stay visible, greyed with their
            reason. The stage chips and the camera dropdown are
            shortcuts onto the same controls. Closing it (the ×
            or the menu button again) returns the screen to the
            canvas and the chat bar alone. */}
        {menuOpen && (
          <div className="border-b border-[var(--border)] pb-3 pt-2">
            <div className="flex items-center gap-2">
              <span
                aria-hidden
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                style={{
                  background:
                    source === "none"
                      ? "var(--dim)"
                      : running
                        ? "var(--accent)"
                        : "var(--pin)",
                  animation:
                    running && source !== "none"
                      ? "track-pulse 1.6s ease-in-out infinite"
                      : undefined,
                }}
              />
              <p className="font-mono text-xs uppercase tracking-widest text-[var(--dim)]">
                {source === "none"
                  ? "Camera off · chat live"
                  : source === "camera"
                    ? feedHidden
                      ? "Live · feed hidden"
                      : running
                        ? "Live · tracking"
                        : "Live · paused"
                    : source === "video"
                      ? running
                        ? "Simulated feed · testing"
                        : "Simulated feed · paused"
                      : running
                        ? "Photo · tracking"
                        : "Photo · paused"}
              </p>
              <p className="font-mono text-xs text-[var(--accent)]">
                {source !== "none" ? `${tracks.length} tracked` : ""}
              </p>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMenuOpen(false)}
                className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-lg"
              >
                ×
              </button>
            </div>
            <div
              role="tablist"
              aria-label="Menu sections"
              className="mt-2.5 flex overflow-hidden rounded-xl border border-[var(--border)]"
            >
              {MENU_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={menuTab === tab.id}
                  aria-label={`${tab.label} tab`}
                  onClick={() => {
                    setMenuTab(tab.id);
                    setResetArmed(false);
                  }}
                  className={`min-w-0 flex-1 px-1 py-2.5 text-[13px] ${
                    menuTab === tab.id
                      ? "bg-[var(--accent)] font-bold text-black"
                      : "bg-[var(--surface-raised)] text-[var(--dim)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-snug text-[var(--dim)]">
              {MENU_TABS.find((t) => t.id === menuTab)?.hint}
            </p>
            <div className="mt-2 max-h-[56dvh] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface-raised)]">
              <div className="divide-y divide-[var(--border)]">
                {CONTROL_REGISTRY.filter(
                  (def) => def.tab === menuTab && !def.advanced,
                ).map((def) => (
                  <div key={def.id}>{renderMenuControl(def)}</div>
                ))}
              </div>
              {menuTab === "windows" && (
                <div className="border-t border-[var(--border)]">
                  <button
                    type="button"
                    aria-expanded={menuAdvancedOpen}
                    aria-label="Toggle advanced window controls"
                    onClick={() => setMenuAdvancedOpen((o) => !o)}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
                  >
                    <span className="flex-1 text-sm font-medium">
                      Advanced
                    </span>
                    <span className="text-xs text-[var(--dim)]">
                      Code slots · canvas memory · targeting JSON
                    </span>
                    <span
                      aria-hidden
                      className="text-base text-[var(--dim)]"
                      style={{
                        transform: menuAdvancedOpen
                          ? "rotate(90deg)"
                          : undefined,
                        transition: "transform 160ms ease",
                      }}
                    >
                      ›
                    </span>
                  </button>
                  {menuAdvancedOpen && (
                    <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                      {CONTROL_REGISTRY.filter(
                        (def) => def.tab === "windows" && def.advanced,
                      ).map((def) => (
                        <div key={def.id}>{renderMenuControl(def)}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        {chatLog.length > 0 && !fullyMinimized && (
          <>
            <button
              type="button"
              aria-expanded={!transcriptHidden}
              aria-label={
                transcriptHidden
                  ? "Show the chat transcript"
                  : "Hide the chat transcript for a full camera view"
              }
              onClick={() => setTranscriptHidden((h) => !h)}
              className="flex w-full items-center justify-center gap-1.5 pb-0.5 pt-2 font-mono text-[10px] uppercase tracking-widest text-[var(--dim)]"
            >
              {transcriptHidden
                ? `Transcript hidden · ${chatLog.length} ${chatLog.length === 1 ? "exchange" : "exchanges"}`
                : "Transcript · tap to hide"}
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="h-3.5 w-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                  transform: transcriptHidden ? "rotate(180deg)" : undefined,
                  transition: "transform 160ms ease",
                }}
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {!transcriptHidden && (
          <div
            ref={chatLogRef}
            aria-label="Chat transcript"
            className="max-h-44 overflow-y-auto pt-2"
          >
            <ul className="flex flex-col gap-2">
              {chatLog.map((entry) => (
                <li key={entry.id}>
                  <p className="text-sm">
                    <span className="mr-1.5 font-mono text-[10px] font-bold uppercase tracking-wide text-[var(--dim)]">
                      You · {entry.scope}
                    </span>
                    {entry.question}
                  </p>
                  {entry.status === "pending" && (
                    <p className="mt-0.5 flex items-center gap-2 font-mono text-xs text-[var(--accent)]">
                      <span
                        aria-hidden
                        className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
                        style={{
                          animation: "track-pulse 1s ease-in-out infinite",
                        }}
                      />
                      Thinking…
                    </p>
                  )}
                  {entry.status === "answered" && (
                    <>
                    <div className="mt-1 flex items-start gap-2 rounded-lg border border-[var(--accent-dim)] bg-[var(--surface-raised)] px-2.5 py-2">
                      <p className="min-w-0 flex-1 whitespace-pre-line text-sm leading-relaxed">
                        <span className="mr-1.5 font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                          {entry.label}
                        </span>
                        {entry.answer}
                      </p>
                      <button
                        type="button"
                        aria-label={`Listen to the answer: ${entry.label ?? "answer"}`}
                        onClick={() =>
                          speakVoice(`${entry.label ?? ""}. ${entry.answer ?? ""}`)
                        }
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--accent)]"
                      >
                        <svg
                          aria-hidden
                          viewBox="0 0 24 24"
                          className="h-4 w-4"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                          <path d="M18.6 5.4a9 9 0 0 1 0 13.2" />
                        </svg>
                      </button>
                    </div>
                    {entry.sources && (
                      <AnswerSources sources={entry.sources} />
                    )}
                    </>
                  )}
                  {entry.status === "failed" && (
                    <div className="mt-1 flex items-center gap-2">
                      <p
                        role="alert"
                        className="min-w-0 flex-1 text-sm text-[var(--danger)]"
                      >
                        {entry.error}
                      </p>
                      <button
                        type="button"
                        aria-label="Retry that question"
                        disabled={
                          askMutation.isPending || sceneMutation.isPending
                        }
                        onClick={() => retryChatEntry(entry)}
                        className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-50"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
            )}
          </>
        )}
        {askError && (
          <p role="alert" className="pt-2 text-sm text-[var(--danger)]">
            {askError}
          </p>
        )}
        <form
          className="flex items-center gap-2 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!question.trim()) {
              setAskError("Type a question or a command first.");
              return;
            }
            chatBusyRef.current = false;
            runCommand(question, false);
            // A send refused because the last one is still working
            // keeps its text in the box — a typed message never
            // just vanishes.
            if (!chatBusyRef.current) setQuestion("");
          }}
        >
          <button
            type="button"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className={
              menuOpen
                ? "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--accent)]"
                : "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-[var(--accent)]"
            }
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {menuOpen ? (
                <>
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </>
              ) : (
                <>
                  <path d="M4 9h16" />
                  <path d="M4 15h16" />
                </>
              )}
            </svg>
          </button>
          <label htmlFor="chat-question" className="sr-only">
            {selectedTrack
              ? `Ask about highlighted rectangle ${tracks.indexOf(selectedTrack) + 1}, or give a command`
              : "Ask about a highlighted rectangle, or give a command"}
          </label>
          <input
            id="chat-question"
            {...FIELDS.askAboutRegion.question}
            // The chat / search bar ALWAYS keeps the phone's
            // native clipboard menu (select, copy, paste) —
            // it lives outside the stage, so the canvas
            // clipboard toggle never reaches it, and this
            // class + style pin that explicitly.
            style={{
              WebkitTouchCallout: "default",
              WebkitUserSelect: "text",
              userSelect: "text",
            }}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              listening
                ? "Listening… say a command"
                : source === "none"
                  ? "Ask anything — camera's off, chat still works…"
                  : selectedTrack
                    ? `Ask about rectangle ${tracks.indexOf(selectedTrack) + 1}, or give a command…`
                    : "Say “zoom into rectangle one”…"
            }
            className={`chat-clipboard-always min-w-0 flex-1 rounded-full border bg-[var(--bg)] px-4 py-2.5 text-sm outline-none focus:border-[var(--accent)] disabled:opacity-50 ${
              listening
                ? "border-[var(--danger)]"
                : "border-[var(--border)]"
            }`}
          />
          <button
            type="submit"
            aria-label="Send question or command"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-black disabled:opacity-50"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 19V5" />
              <path d="m5 12 7-7 7 7" />
            </svg>
          </button>
        </form>
      </div>

      <input
        ref={mediaInputRef}
        type="file"
        accept="image/*,video/*"
        aria-label="Choose a photo or video to analyze as the feed"
        className="hidden"
        onChange={(e) => {
          onMediaPicked(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {/* History overlay */}
      {showHistory && (
        <div className="absolute inset-0 z-30 flex flex-col bg-[var(--bg)] pt-safe">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
            <h2 className="text-base font-semibold">Asked regions</h2>
            <button
              type="button"
              aria-label="Close history"
              onClick={() => setShowHistory(false)}
              className="ml-auto flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-lg"
            >
              ×
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            {history.isPending ? (
              <p className="text-sm text-[var(--dim)]">Loading…</p>
            ) : history.error ? (
              <p className="text-sm text-[var(--danger)]">
                Couldn't load history.
              </p>
            ) : history.data.entries.length === 0 ? (
              <p className="text-sm text-[var(--dim)]">
                Nothing asked yet. Tap a tracked rectangle and ask a question —
                it will show up here.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {history.data.entries.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
                  >
                    {entry.imageUrl && (
                      <img
                        src={entry.imageUrl}
                        alt={`Crop asked about: ${entry.label}`}
                        className="h-16 w-16 shrink-0 rounded-lg object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]">
                        {entry.label}
                      </p>
                      <p className="mt-0.5 text-sm font-medium">{entry.question}</p>
                      <p className="mt-0.5 text-sm text-[var(--dim)]">
                        {entry.answer}
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-[var(--dim)]">
                        {new Date(entry.createdAt).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete history entry ${entry.label}`}
                      disabled={deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(entry.id)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-base text-[var(--dim)]"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Saved captures overlay */}
      {showCaptures && (
        <div className="absolute inset-0 z-30 flex flex-col bg-[var(--bg)] pt-safe">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
            <h2 className="text-base font-semibold">Saved captures</h2>
            <button
              type="button"
              aria-label="Close saved captures"
              onClick={() => setShowCaptures(false)}
              className="ml-auto flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-lg"
            >
              ×
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            {captures.isPending ? (
              <p className="text-sm text-[var(--dim)]">Loading…</p>
            ) : captures.error ? (
              <p className="text-sm text-[var(--danger)]">
                Couldn't load captures.
              </p>
            ) : captures.data.entries.length === 0 ? (
              <p className="text-sm text-[var(--dim)]">
                No captures yet. Say “capture rectangle one and save it”, or
                tap Capture &amp; save on a highlighted rectangle — the still
                lands here.
              </p>
            ) : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {captures.data.entries.map((entry) => (
                  <li
                    key={entry.id}
                    className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
                  >
                    {entry.imageUrl && (
                      <img
                        src={entry.imageUrl}
                        alt={`Saved capture: ${entry.label}`}
                        className="h-28 w-full object-cover"
                      />
                    )}
                    <div className="p-2">
                      <div className="flex items-start gap-1">
                        <p className="min-w-0 flex-1 font-mono text-[11px] font-bold uppercase tracking-wide text-[var(--accent)]">
                          {entry.label}
                        </p>
                        <button
                          type="button"
                          aria-label={`Delete capture ${entry.label}`}
                          disabled={deleteCaptureMutation.isPending}
                          onClick={() =>
                            deleteCaptureMutation.mutate(entry.id)
                          }
                          className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded text-base text-[var(--dim)]"
                        >
                          ×
                        </button>
                      </div>
                      <p className="line-clamp-2 text-xs leading-snug text-[var(--dim)]">
                        {entry.note}
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-[var(--dim)]">
                        {new Date(entry.createdAt).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </p>
                      {entry.imageUrl && (
                        <a
                          href={entry.imageUrl}
                          download={`capture-${entry.id}.jpg`}
                          className="mt-1 inline-block py-1 text-xs font-semibold text-[var(--accent)]"
                        >
                          Download
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Chat page — the app's second page, a whole separate
          page over the canvas page (which stays mounted and
          untouched underneath: switching back lands exactly
          where the user left it). A plain, scrollable chat
          with its own instruction set (the chatReply action):
          read-only, answering questions about the app and the
          platform, with no connection to the canvas side yet.
          The conversation lives only in this session's state —
          nothing is stored — so it starts fresh every session
          and never builds up. The chat chip floats over this
          page too, in its saved spot, showing the stage frame:
          a tap switches back to the canvas page. The wiring
          map lives here: the Map button (or asking for it, or
          an answer about how the robot works) docks the diagram
          over the conversation, lighting the pieces the answer
          means; expanded, it takes the page and the input stays
          so the user can keep asking while looking. */}
      {page === "chat" && (
        <div
          ref={pageRootRef}
          className="absolute inset-0 z-40 flex flex-col bg-[var(--bg)] pt-safe"
        >
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
            <h2 className="text-base font-semibold">Chat</h2>
            <button
              type="button"
              aria-pressed={chatMapOpen}
              aria-label={
                chatMapOpen
                  ? "Close the wiring map"
                  : "Open the wiring map — the diagram of how the robot works, right here in chat"
              }
              onClick={() => {
                setChatMapOpen((o) => !o);
                setChatMapExpanded(false);
              }}
              className={
                chatMapOpen
                  ? "ml-auto flex items-center gap-1.5 rounded-lg border border-[var(--accent)] bg-[var(--surface-raised)] px-3 py-1.5 font-mono text-sm font-bold text-[var(--accent)]"
                  : "ml-auto flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] px-3 py-1.5 text-sm"
              }
            >
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="5" cy="6" r="2.5" />
                <circle cx="19" cy="6" r="2.5" />
                <circle cx="12" cy="18" r="2.5" />
                <path d="M7.5 6h9" />
                <path d="M6.5 8.2 10.5 16" />
                <path d="M17.5 8.2 13.5 16" />
              </svg>
              Map
            </button>
            <button
              type="button"
              aria-pressed={chatAudioOn}
              aria-label="Toggle automatic voice replies in chat mode — when on, every reply is spoken aloud along with the text"
              onClick={() => setChatAudio(!chatAudioOnRef.current)}
              className={
                chatAudioOn
                  ? "flex items-center gap-1.5 rounded-lg border border-[var(--accent)] bg-[var(--surface-raised)] px-3 py-1.5 font-mono text-sm font-bold text-[var(--accent)]"
                  : "flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] px-3 py-1.5 text-sm"
              }
            >
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                <path d="M18.6 5.4a9 9 0 0 1 0 13.2" />
              </svg>
              {chatAudioOn ? "Voice replies · on" : "Voice replies"}
            </button>
          </div>
          {chatMapOpen && (
            <div
              className={
                chatMapExpanded
                  ? "min-h-0 flex-1 border-b border-[var(--border)]"
                  : "h-[52%] min-h-[320px] shrink-0 border-b border-[var(--border)]"
              }
            >
              <RobotMap
                focusIds={chatMapFocus.ids}
                focusNonce={chatMapFocus.nonce}
                expanded={chatMapExpanded}
                onToggleExpanded={() =>
                  setChatMapExpanded((e) => !e)
                }
                onClose={() => {
                  setChatMapOpen(false);
                  setChatMapExpanded(false);
                }}
                onAskAbout={(label, kind) => {
                  sendPageChat(
                    `Explain the ${label} piece on your wiring map (${kind}) — what it does and what it connects to.`,
                  );
                }}
              />
            </div>
          )}
          <div
            ref={pageChatScrollRef}
            aria-label="Chat messages"
            className={
              chatMapOpen && chatMapExpanded
                ? "hidden"
                : "min-h-0 flex-1 overflow-y-auto px-3 py-3"
            }
          >
            {pageChat.length === 0 ? (
              <div className="flex flex-col items-start gap-3">
                <p className="max-w-md text-sm leading-relaxed text-[var(--dim)]">
                  Ask me anything about this app — what it can do,
                  how the canvas works, what a Space is. Or ask how
                  I work and I'll pull up my wiring map right here
                  and light up the pieces. Chat mode can't see or
                  change the canvas side yet. This chat starts
                  fresh every session — but the map, and any edits
                  you make to it, are kept.
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    "How do you work? Show me your wiring",
                    "What can this app do?",
                    "How do the stage chips work?",
                    "What is a Space?",
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      aria-label={`Ask: ${q}`}
                      onClick={() => sendPageChat(q)}
                      className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {pageChat.map((entry) => (
                  <li key={entry.id} className="flex flex-col gap-1.5">
                    <div className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-[var(--accent-dim)] px-3 py-2">
                      <p className="whitespace-pre-line text-sm leading-relaxed">
                        {entry.question}
                      </p>
                    </div>
                    {entry.status === "pending" && (
                      <p className="flex items-center gap-2 px-1 font-mono text-xs text-[var(--accent)]">
                        <span
                          aria-hidden
                          className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
                          style={{
                            animation:
                              "track-pulse 1s ease-in-out infinite",
                          }}
                        />
                        Thinking…
                      </p>
                    )}
                    {entry.status === "answered" && (
                      <div className="max-w-[92%] self-start rounded-2xl rounded-bl-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                        <p className="whitespace-pre-line text-sm leading-relaxed">
                          {entry.answer}
                        </p>
                        {entry.showMap && (
                          <button
                            type="button"
                            aria-label={`Show on the map${
                              entry.mapFocusLabels?.length
                                ? `: ${entry.mapFocusLabels.join(", ")}`
                                : ""
                            }`}
                            onClick={() =>
                              lightChatMap(entry.mapFocus ?? [])
                            }
                            className="mt-2 flex items-center gap-1.5 rounded-2xl border border-[var(--accent)] px-3 py-1.5 text-left font-mono text-xs font-bold text-[var(--accent)]"
                          >
                            <svg
                              aria-hidden
                              viewBox="0 0 24 24"
                              className="h-3.5 w-3.5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <circle cx="5" cy="6" r="2.5" />
                              <circle cx="19" cy="6" r="2.5" />
                              <circle cx="12" cy="18" r="2.5" />
                              <path d="M7.5 6h9" />
                              <path d="M6.5 8.2 10.5 16" />
                              <path d="M17.5 8.2 13.5 16" />
                            </svg>
                            Show on the map
                            {entry.mapFocusLabels?.length
                              ? ` — ${entry.mapFocusLabels.join(" · ")}`
                              : ""}
                          </button>
                        )}
                      </div>
                    )}
                    {entry.status === "failed" && (
                      <div className="flex items-center gap-2 px-1">
                        <p
                          role="alert"
                          className="min-w-0 flex-1 text-sm text-[var(--danger)]"
                        >
                          {entry.error}
                        </p>
                        <button
                          type="button"
                          aria-label="Retry that message"
                          disabled={chatReplyMutation.isPending}
                          onClick={() =>
                            sendPageChat(entry.question, entry.id)
                          }
                          className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-50"
                        >
                          Retry
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-3 pb-safe">
            {pageChatError && (
              <p role="alert" className="pt-2 text-sm text-[var(--danger)]">
                {pageChatError}
              </p>
            )}
            <form
              className="flex items-center gap-2 py-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!pageChatInput.trim()) {
                  setPageChatError("Type a message first.");
                  return;
                }
                // A refused send (one still being answered)
                // keeps its text in the box; a started send
                // clears it.
                if (sendPageChat(pageChatInput)) setPageChatInput("");
              }}
            >
              <label htmlFor="page-chat-input" className="sr-only">
                Message for chat mode
              </label>
              <input
                id="page-chat-input"
                {...FIELDS.chatReply.message}
                style={{
                  WebkitTouchCallout: "default",
                  WebkitUserSelect: "text",
                  userSelect: "text",
                }}
                value={pageChatInput}
                onChange={(e) => setPageChatInput(e.target.value)}
                placeholder="Ask about the app…"
                className="chat-clipboard-always min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                aria-label="Send message"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-black"
              >
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 19V5" />
                  <path d="m5 12 7-7 7 7" />
                </svg>
              </button>
            </form>
          </div>
          {renderChatChip()}
        </div>
      )}
    </div>
  );
}
