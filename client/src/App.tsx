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
//   terminal-window.tsx terminal window (tabs = sessions,
//                       xterm.js + WS client, overlay layer)
// App() itself was not refactored in that pass. Its hooks
// extraction (the cleanup's next slice) started 2026-12-14:
//   use-dock.ts         useDock — the orb dock + library
//                       hook, moved verbatim out of App()
//   use-chat.ts         useChat — the chat page hook,
//                       moved verbatim out of App()
//   use-camera.ts       useCamera — camera source control /
//                       feed lifecycle, moved verbatim
//   use-trackers.ts     useTrackers — tracker loops + mode
//                       state, moved verbatim
//   use-reaction.ts     useReaction — the reaction
//                       foundation, moved verbatim
//   use-sections.ts     useSections — section analysis,
//                       moved verbatim
//   use-look.ts         useLook — the hidden-camera look
//                       action, moved verbatim
//   use-passes.ts       usePasses — the analyze / draw /
//                       place passes, moved verbatim
import {
type CSSProperties,
type MouseEvent as ReactMouseEvent,
type PointerEvent as ReactPointerEvent,
type ReactNode,
useCallback,
useEffect, useRef,
useState,
type WheelEvent as ReactWheelEvent
} from "react";
import {
useMutation,
useQuery,
useQueryClient,
} from "@tanstack/react-query";
import {
api,
type ApiResponse,
} from "./api";
import { RobotMap } from "./robotmap";
import { SIDECAR } from "./cartridge-mount";
import { DockApp } from "./dock-app";
import { emitObservation, setObservationMuted } from "./observation-feed";
import { summarizeCardText } from "./card-text";
import {
CONTROL_REGISTRY,
type ControlDef,
MENU_TABS,
type MenuTabId,
orderedControls,
} from "./registry";
import {
LIBRARY_APPS,
type LibraryAction,
} from "./library";
import {
primeVoice,
setVoiceFailureListener,
setVoiceMuted,
speakVoice,
stopVoice,
subscribeVoiceEnded,
isVoiceSpeaking,
voiceBus,
} from "./voice";
import {
type Box,
DEFAULT_DETECT,
type Track,
} from "./tracker";
import {
HAND_LINKS,
type Pt,
} from "./pose";
import {
POSE_LINKS,
} from "./bodypose";
import {
AnswerSources,
type AskSource,
clamp,
type Crop,
DRAW_COLORS,
type DrawAnnotation,
EMPTY_SLOTS,
FIELDS,
isSimpleChatMessage,
isTerminalAsk,
type LiveLabel,
type LookRequest,
type Notice,
type OverlaySlots,
type Pin,
type PlaceChain,
PROC_WIDTH,
QUICK_QUESTIONS,
TRACKER_CYCLE,
TRACKER_INFO,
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
cleanWindowName,
deriveDockThumb,
type LibraryApp,
} from "./dock";
import {
getSRCtor,
type SpeechRecognitionLike,
} from "./voice-input";
import {
type ChipId,
  type ChipSpots,
clampSectionSecs,
displayNumber,
loadApprovalGatesMirror,
loadChipSpots,
loadOrbVoiceSetting,
lockOnTitle,
saveApprovalGatesMirror,
saveChipSpots,
saveOrbVoiceSetting,
SECTION_DEFAULT_SECS,
SECTION_MAX_SECS,
SECTION_MIN_SECS,
spokenTrackNumber,
type OrbVoiceSource,
} from "./settings";
import {
CHIP_BASKET_IDS,
putChipsInBasket,
takeChipsFromBasket,
} from "./chip-basket";
import {
DEFAULT_CANVAS_WALLPAPER,
DEFAULT_INTRO_WALLPAPER,
WallpaperLayer,
type WallpaperOrder,
type WallpaperSpec,
} from "./wallpaper";
import { RobotIntro } from "./intro";
import { IntroIdleBot } from "./intro-idle";
import { AvatarOrb, createFetchResponder, isSkinId, type SkinId } from "../../upgrades/avatar";
import { TabOverlay } from "./tab-overlay";
import { type DockTabsApi, useDock } from "./use-dock";
import { DOCK_COMMAND_EVENT, type DockCommandId } from "./dock-commands";
import {
  PREVIEW_COMMAND_EVENT,
  previewCommandId,
  previewCommandMeta,
  type PreviewCommandId,
} from "./preview-commands";
import { TerminalPreviewCard } from "./preview-terminal";
import { ChatPreviewCard } from "./preview-chat";
import { CameraPreviewCard } from "./preview-camera";
import {
  DEFAULT_PREVIEW_SHELL_DECLARATIONS,
  PREVIEW_SHELL_LABELS,
  cameraPreviewOwnsViewpoint,
  previewShellDeclarationFor,
  previewSpotForDeclaration,
  stageFeedSuppressedForCameraPreview,
  type PreviewShellDeclaration,
} from "./preview-piece";
import {
  INPUTBAR_COMMAND_EVENT,
  inputbarCommandMeta,
  type InputBarCommandId,
} from "./inputbar-commands";
import {
  BASKET_COMMAND_EVENT,
  basketCommandMeta,
  type BasketCommandId,
} from "./basket-commands";
import {
  MENU_COMMAND_EVENT,
  menuCommandMeta,
  type MenuCommandId,
} from "./menu-commands";
import {
  centerPositionFromSpot,
  centerSpotFromRect,
  dragPreviewPosition,
  hasShellPositionsToReset,
  INPUT_BAR_FALLBACK_HEIGHT,
  inputBarAccentStyle,
  inputBarPositionFromSpot,
  inputBarWidthFor,
  previewSpotForLabel,
  type PreviewPosition,
  type PreviewSpot,
} from "./preview-drag";
import { isMenuRearrangeRequest, moveMenuItem } from "./menu-order";
import {
  classifyLocalInput,
  isAvatarMuteControlMention,
  isCameraControlMention,
  isCapabilityAuthoringRequest,
  isWidgetRemoveRequest,
  mentionsPanelsDeck,
} from "./capability-authoring";
import {
  applyCapabilityPlacementOrder,
  defineCapability,
  getCapabilityDescriptor,
  invokeCapability,
  isRegisteredCapability,
  placementsForSurface,
  registerCapability,
  unregisterCapability,
  type CapabilityPlacement,
  type CapabilityPlacementOp,
  type CapabilityResult,
  type CapabilityState,
} from "./capability-bridge";
import {
  BUILTIN_CAPABILITY_SPECS,
  capabilityActive,
  capabilityHostContext,
  isUserOnlyCapabilityId,
  type BuiltinHostState,
} from "./capability-catalog";
import {
  HOST_SLOT_COLOR_HEX,
  HOST_SLOT_CSS_VARS,
  applyHostSlotPlacementOrder,
} from "./host-slot";
import {
  CHROME_PIECE_MAX_HEIGHT,
  DEFAULT_CHROME_PIECE_DECLARATIONS,
  DEFAULT_INPUTBAR_DECLARATION,
  chromePieceDeclarationFor,
  inputBarTintToAccent,
  normalizeChromePieceDeclarations,
  type ChromePieceDeclaration,
} from "./chrome-piece";
import { CapabilityPlacementControl } from "./capability-placement";
import { OverlayWidgetLayer } from "./overlay-widget-layer";
import {
  disablePushNotifications,
  enablePushNotifications,
  readPushStatus,
  refreshPushSubscriptionIfGranted,
} from "./push-client";
import {
  OpenCodeApprovalSurface,
  readApprovalDeepLink,
  type ApprovalDeepLink,
} from "./approval-surface";
import type { OverlayWidgetRecord } from "./overlay-widget-math";
import {
  compactOverlayWidgets,
  findNamedOverlayWidget,
} from "./overlay-widget-index";
import {
  WIDGET_COLOR_HEX,
  WIDGET_COMMAND_EVENT,
  WIDGET_SIZE_BY_LABEL,
  WIDGET_SPOT_POSITIONS,
  widgetCommandMeta,
  type WidgetCommandId,
} from "./widget-commands";
import {
  VOICE_COMMAND_EVENT,
  voiceCommandMeta,
  type VoiceCommandId,
} from "./voice-commands";
import {
  FEED_COMMAND_EVENT,
  feedCommandMeta,
  type FeedCommandId,
} from "./feed-commands";
import {
  CLIPBOARD_COMMAND_EVENT,
  clipboardCommandMeta,
  type ClipboardCommandId,
} from "./clipboard-commands";
import {
  CHATMAP_COMMAND_EVENT,
  chatmapCommandMeta,
  type ChatmapCommandId,
} from "./chatmap-commands";
import {
  AVATAR_MUTE_COMMAND_EVENT,
  avatarMuteCommandMeta,
  type AvatarMuteCommandId,
} from "./avatar-mute-commands";
import { updateCapabilityElement } from "./capability-dom";
import { useChat } from "./use-chat";
import { useTerminalWatch } from "./use-terminal-watch";
import { useCamera } from "./use-camera";
import { useTrackers } from "./use-trackers";
import { useReaction } from "./use-reaction";
import { useSections } from "./use-sections";
import {
type LookPassVars,
parseLookCommand,
useLook,
} from "./use-look";
import { usePasses } from "./use-passes";
import {
TerminalChip,
TerminalWindow,
useTerminalSessions,
} from "./terminal-window";
import { TERMINAL_COMMAND_EVENT } from "./terminal-commands";
import {
  CANVAS_COMMAND_EVENT,
  canvasCommandMeta,
  type CanvasCommandId,
} from "./canvas-commands";
import {
  CAMERA_COMMAND_EVENT,
  CAMERA_PASS_ORDER,
  cameraCommandMeta,
  type CameraCommandId,
} from "./camera-commands";
import {
  OVERLAY_COMMAND_EVENT,
  overlayCommandMeta,
  type OverlayCommandId,
} from "./overlay-commands";
import {
  CHAT_COMMAND_EVENT,
  chatCommandMeta,
  type ChatCommandId,
} from "./chat-commands";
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // The occlusion / processing canvases and the Tracker
  // itself live in useTrackers (use-trackers.ts); the
  // occlusion canvas ref destructures back below for the
  // stage JSX.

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

  // The feed state — source, facing, torch, mirror mode,
  // photo / simulated feed, running, camera error — lives in
  // useCamera (use-camera.ts), called at the source-control
  // section far below where its functions sat; the names
  // destructure back under their original identifiers there.
  // The edge threshold and the track store likewise live
  // in useTrackers (use-trackers.ts), called at the
  // processing loops far below.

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
  const transcriptHiddenRef = useRef(transcriptHidden);
  transcriptHiddenRef.current = transcriptHidden;
  const [capabilityPlacements, setCapabilityPlacements] = useState<
    CapabilityPlacement[]
  >([]);
  const capabilityPlacementsLoadedRef = useRef(false);
  const lastSavedPlacementsRef = useRef("");
  const applyTranscriptHiddenRef = useRef<
    (hidden: boolean, activeAfter?: boolean) => Promise<CapabilityResult>
  >(async () => ({ ok: true, changed: false }));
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
        (e) =>
          e.status === "answered" &&
          !!e.answer &&
          !!e.question &&
          e.id !== excludeId,
      )
      .slice(-8)
      .map((e) => ({
        question: e.question.slice(0, 1000),
        answer: (e.answer ?? "").slice(0, 2000),
      }));
  // Keep the newest exchange in view as entries land — and when
  // the transcript is brought back from minimized.
  useEffect(() => {
    const el = chatLogRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatLog, transcriptHidden]);
  const [pins, setPins] = useState<Pin[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showCaptures, setShowCaptures] = useState(false);
  // Ref mirrors for capability current() (batch six): the descriptors
  // read host truth synchronously, never a stale render closure.
  const showHistoryRef = useRef(showHistory);
  showHistoryRef.current = showHistory;
  const showCapturesRef = useRef(showCaptures);
  showCapturesRef.current = showCaptures;
  const [notice, setNotice] = useState<Notice | null>(null);

  // ---- Collapsible control deck ----
  // The panels under the stage (AI drawings, controls, threshold,
  // hints, selection/zoom sheets) live behind the menu button by
  // the chat box: closed, they render nothing at all and the
  // screen is just the canvas and the chat bar. Open them from
  // the menu (or by asking the robot — Panels words ride to its
  // pass, which decides); closing them returns the screen to the
  // button.
  // Notices and live-loop errors still surface on their own even
  // while the deck is closed, so a failure is never silent.
  const [deckOpen, setDeckOpen] = useState(false);
  // Ref mirror for capability current() (batch five): the descriptor
  // reads host truth synchronously, never a stale render closure.
  const deckOpenRef = useRef(deckOpen);
  deckOpenRef.current = deckOpen;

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
  const menuOpenRef = useRef(menuOpen);
  menuOpenRef.current = menuOpen;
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
  // Ref mirror for capability current() (batch eight): the descriptor reads
  // host truth synchronously, never a stale registration-effect closure.
  const canvasClipboardOnRef = useRef(canvasClipboardOn);
  canvasClipboardOnRef.current = canvasClipboardOn;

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
  // Ref mirror for capability current() (batch seven): the descriptor reads
  // host truth synchronously, never a stale registration-effect closure.
  const autoLabelOnRef = useRef(autoLabelOn);
  autoLabelOnRef.current = autoLabelOn;

  // ---- React to the camera (the reaction foundation) ----
  // The React setting, the NoticeWatcher, and the reaction
  // the perch robot wears live in useReaction
  // (use-reaction.ts), extracted verbatim in the
  // 2026-12-14 cleanup; the hook is called below, right
  // after useCamera and before useTrackers, whose noticing
  // branch consumes its seam. The look action's state
  // lives in useLook, called between them.

  // ---- The look action ----
  // The hidden-camera look — its state, foundation, host
  // beat, landing, and trigger matching — lives in useLook
  // (use-look.ts), extracted verbatim in the 2026-12-14
  // cleanup; the hook is called below, right after
  // useCamera and before useReaction, whose curious-look
  // branch consumes its seam. Two forward handles stay
  // here: performLookRef, which the camera-order executor
  // (in useCamera) and the reaction engine reach before
  // the hook fills it in — the same forward-ref pattern
  // as startCameraRef — and fireLookPassRef, through
  // which the look fires its recreation pass; the
  // placement pass itself lives in usePasses, called far
  // below, and fills that handle in beside the mutation.
  const performLookRef = useRef<((req: LookRequest) => void) | null>(null);
  const fireLookPassRef = useRef<((vars: LookPassVars) => void) | null>(
    null,
  );

  // ---- Collapsed start controls ----
  // Once the agent has anything on the stage, the full-size start
  // buttons (Start camera / Selfie camera / Media) tuck away
  // into one small camera chip in the stage corner so nothing
  // overlaps what the agent built; tapping the chip expands them
  // back, and starting a feed (or clearing the stage) collapses
  // them again.
  const [startMenuOpen, setStartMenuOpen] = useState(false);

  // ---- Two pages: canvas and chat ----
  // The page switch and the whole chat page — its session-only
  // conversation, the wiring map docked in it, the auto-voice
  // toggle, the read-only chatReply send path — live in
  // useChat (use-chat.ts), extracted verbatim from here in
  // the 2026-12-14 cleanup. The hook is called where the
  // two-pages section sat; the movable-chips section below
  // (shared by the dock / camera / chat chips) stays here and
  // reads `page` / `pageRootRef` from the destructure. The
  // names come back under their original identifiers for
  // everything below.
  const {
    page,
    pageRootRef,
    chatMapOpen,
    setChatMapOpen,
    chatMapExpanded,
    setChatMapExpanded,
    chatMapFocus,
    lightChatMap,
    pageChat,
    pageChatInput,
    setPageChatInput,
    pageChatError,
    setPageChatError,
    pageChatScrollRef,
    chatAudioOn,
    chatAudioOnRef,
    setChatAudio,
    chatReplyMutation,
    sendPageChat,
    togglePage,
    showChatPage,
    showCanvasPage,
  } = useChat();
  // Ref mirror for capability current() (batch eight): chatMapOpen host truth.
  const chatMapOpenRef = useRef(chatMapOpen);
  chatMapOpenRef.current = chatMapOpen;
  const pageRef = useRef(page);
  pageRef.current = page;

  // ---- The chat command dispatch (one path for chip, voice, and seam) ----
  const runChatCommandRef = useRef<
    (
      id: ChatCommandId,
      params?: Record<string, unknown>,
    ) => void | Promise<CapabilityResult>
  >(() => {});
  // One handler per registry id: ChatCommandId derives from
  // CHAT_COMMANDS, so adding a registry row without a handler here is a
  // compile error, not a silent no-op behind the meta gate (the dock shape).
  // transcript.show/hide route through the capability bridge's host descriptor
  // (registered below) so user taps and agent commands share one id.
  const chatCommandHandlers: Record<
    ChatCommandId,
    () => void | Promise<CapabilityResult>
  > = {
    "chat.show": () => showChatPage(),
    "chat.hide": () => showCanvasPage(),
    "chat.toggle": () => togglePage(),
    "transcript.show": () => applyTranscriptHiddenRef.current(false, true),
    "transcript.hide": () => applyTranscriptHiddenRef.current(true, true),
    "transcript.toggle": () => {
      const next = !transcriptHiddenRef.current;
      return applyTranscriptHiddenRef.current(next, !next);
    },
  };
  runChatCommandRef.current = (id, params) => {
    if (isRegisteredCapability(id)) {
      return invokeCapability(id, params ?? {}, { caller: "user" }).then(
        (result) => {
          if (!result.ok && result.error.code !== "save-failed") {
            setNotice({ kind: "err", text: result.error.message });
          }
          return result;
        },
      );
    }
    return chatCommandHandlers[id]();
  };
  useEffect(() => {
    const onChatCommand = (event: Event) => {
      const detail = (
        event as CustomEvent<{ command?: unknown; params?: unknown }>
      ).detail;
      if (typeof detail?.command !== "string") return;
      if (!chatCommandMeta(detail.command)) return;
      const id = detail.command as ChatCommandId;
      if (isRegisteredCapability(id)) {
        const params =
          detail.params &&
          typeof detail.params === "object" &&
          !Array.isArray(detail.params)
            ? (detail.params as Record<string, unknown>)
            : {};
        void invokeCapability(id, params, {
          caller: "agent",
          explicitAsk: true,
        }).then((result) => {
          if (!result.ok && result.error.code !== "save-failed") {
            setNotice({ kind: "err", text: result.error.message });
          }
        });
        return;
      }
      runChatCommandRef.current(id);
    };
    window.addEventListener(CHAT_COMMAND_EVENT, onChatCommand);
    return () => window.removeEventListener(CHAT_COMMAND_EVENT, onChatCommand);
  }, []);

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

  // ---- Chip wrangler (the orb's chips.* commands) ----
  // The orb may move, recolor, or basket the stage chips. Every action
  // is harmless and reversible: named spots (home = its own), "default"
  // color, and take-out-of-basket.
  const CHIP_GLYPHS: Record<ChipId, string> = {
    dock: "◉",
    camera: "◌",
    chat: "✉",
    terminal: ">_",
    canvas: "▣",
    avatar: "☺",
  };
  const CHIP_SPOT_PRESETS: Record<string, { x: number; y: number } | null> = {
    home: null,
    "top-left": { x: 10, y: 12 },
    "top-right": { x: 90, y: 12 },
    "bottom-left": { x: 10, y: 88 },
    "bottom-right": { x: 90, y: 88 },
    center: { x: 50, y: 50 },
  };
  const CHIP_COLOR_HEX: Record<string, string | null> = {
    default: null,
    green: "#3dff73",
    amber: "#ffb020",
    pink: "#ff6bd6",
    blue: "#6bd6ff",
  };
  const [chipBasket, setChipBasket] = useState<ChipId[]>([]);
  const chipBasketRef = useRef(chipBasket);
  chipBasketRef.current = chipBasket;
  const [chipBasketTrayHidden, setChipBasketTrayHiddenState] = useState(false);
  const chipBasketTrayHiddenRef = useRef(chipBasketTrayHidden);
  chipBasketTrayHiddenRef.current = chipBasketTrayHidden;
  // The shared spot (center percents) for the basket tray and its restore
  // pill. null = the original bottom-left anchor. Persisted as
  // chip_arrangement.basketTray; clamped against the viewport on render.
  const [basketTraySpot, setBasketTraySpot] = useState<PreviewSpot | null>(
    null,
  );
  const [basketTrayColor, setBasketTrayColor] = useState<string | null>(null);
  const [basketTrayDragPos, setBasketTrayDragPos] =
    useState<PreviewPosition | null>(null);
  const [basketTraySize, setBasketTraySize] = useState({ w: 0, h: 0 });
  const basketTrayRef = useRef<HTMLElement | null>(null);
  const [chipColors, setChipColors] = useState<Partial<Record<ChipId, string>>>(
    {},
  );
  // ---- The chips' stored arrangement (the UI Manager's second document) ----
  // Spots were localStorage-only and the basket was session memory; both now
  // live in the server document. localStorage stays the instant-paint cache:
  // the server document overwrites the state once it lands, and a device with
  // local spots but no stored document migrates them up.
  const chipArrangementQuery = useQuery({
    queryKey: ["chip-arrangement"],
    queryFn: () => api.getChipArrangement({}),
  });
  const saveChipArrangementMutation = useMutation({
    mutationFn: (doc: {
      spots?: Partial<Record<ChipId, { x: number; y: number } | null>>;
      basket?: string[];
      preview?: {
        terminal?: { x: number; y: number } | null;
        chat?: { x: number; y: number } | null;
        camera?: { x: number; y: number } | null;
      };
      inputBar?: {
        spot?: { x: number; y: number } | null;
        color?: "default" | "green" | "amber" | "pink" | "blue" | null;
      };
      trayHidden?: boolean;
      basketTray?: { x: number; y: number } | null;
      basketTrayColor?:
        | "default"
        | "green"
        | "amber"
        | "pink"
        | "blue"
        | null;
    }) => api.saveChipArrangement(doc),
    onSuccess: (data) => {
      queryClient.setQueryData(["chip-arrangement"], data);
    },
    onError: () => {
      setNotice({
        kind: "err",
        text: "The chip arrangement didn't save — it may come back the way it was next time you open the app. Try again.",
      });
      void queryClient.invalidateQueries({ queryKey: ["chip-arrangement"] });
    },
  });
  const saveChipArrangementMutateRef = useRef(
    saveChipArrangementMutation.mutate,
  );
  saveChipArrangementMutateRef.current = saveChipArrangementMutation.mutate;
  /** Write the arrangement through: every spot/basket change funnels here. */
  const persistChipArrangement = useCallback(
    (spots: ChipSpots, basket: ChipId[]) => {
      saveChipArrangementMutateRef.current({
        spots,
        basket,
      });
    },
    [],
  );
  const persistBasketTrayHidden = useCallback((hidden: boolean) => {
    chipBasketTrayHiddenRef.current = hidden;
    setChipBasketTrayHiddenState(hidden);
    saveChipArrangementMutateRef.current({ trayHidden: hidden });
  }, []);
  const persistBasketTraySpot = useCallback((spot: PreviewSpot | null) => {
    setBasketTraySpot(spot);
    saveChipArrangementMutateRef.current({ basketTray: spot });
  }, []);
  const persistBasketTrayColor = useCallback(
    (color: "default" | "green" | "amber" | "pink" | "blue" | null) => {
      setBasketTrayColor(color);
      saveChipArrangementMutateRef.current({ basketTrayColor: color });
    },
    [],
  );
  const applyBasket = useCallback(
    (next: ChipId[]) => {
      chipBasketRef.current = next;
      setChipBasket(next);
      persistChipArrangement(chipSpotsRef.current, next);
    },
    [persistChipArrangement],
  );
  const putBasketTargets = useCallback(
    (targets: ChipId[]) => {
      const next = putChipsInBasket(chipBasketRef.current, targets);
      if (next.length === chipBasketRef.current.length) return;
      applyBasket(next);
    },
    [applyBasket],
  );
  const takeBasketTargets = useCallback(
    (targets: ChipId[]) => {
      const next = takeChipsFromBasket(chipBasketRef.current, targets);
      if (next.length === chipBasketRef.current.length) return;
      applyBasket(next);
    },
    [applyBasket],
  );
  const chipDocAppliedRef = useRef(false);
  useEffect(() => {
    if (chipDocAppliedRef.current || !chipArrangementQuery.data) return;
    chipDocAppliedRef.current = true;
    const doc = chipArrangementQuery.data;
    if (doc.stored) {
      chipSpotsRef.current = doc.spots;
      setChipSpots(doc.spots);
      saveChipSpots(doc.spots);
      const basket = doc.basket as ChipId[];
      chipBasketRef.current = basket;
      setChipBasket(basket);
      setChipBasketTrayHiddenState(!!doc.trayHidden);
      setBasketTraySpot(doc.basketTray ?? null);
      setBasketTrayColor(doc.basketTrayColor ?? null);
      if (doc.preview?.terminal) setTerminalPreviewSpot(doc.preview.terminal);
      if (doc.preview?.chat) setChatPreviewSpot(doc.preview.chat);
      if (doc.preview?.camera) setCameraPreviewSpot(doc.preview.camera);
      if (doc.inputBar?.spot) setInputBarSpot(doc.inputBar.spot);
      if (doc.inputBar?.color) setInputBarColor(doc.inputBar.color);
    } else if (Object.values(chipSpotsRef.current).some(Boolean)) {
      // First device to arrive: migrate its local spots into the document.
      saveChipArrangementMutateRef.current({
        spots: chipSpotsRef.current,
        basket: [],
        trayHidden: false,
      });
    }
  }, [chipArrangementQuery.data]);
  // Several chips to one spot would stack; lay them out in a spaced
  // grid instead (chips are 40px, centers 56/52px apart, whole grid
  // clamped on screen). Percent coords, like the drag spots.
  const layoutChipSpots = (
    ids: ChipId[],
    anchor: { x: number; y: number },
  ): Map<ChipId, { x: number; y: number }> => {
    const W = window.innerWidth || 412;
    const H = window.innerHeight || 915;
    const gapX = 56;
    const gapY = 52;
    const cols = ids.length <= 2 ? Math.max(1, ids.length) : 2;
    const rows = Math.ceil(ids.length / cols);
    const gridW = (cols - 1) * gapX;
    const gridH = (rows - 1) * gapY;
    const centered = anchor.x === 50 && anchor.y === 50;
    let x0 = centered
      ? W / 2 - gridW / 2 - 20
      : anchor.x <= 50
        ? (anchor.x / 100) * W - 20
        : (anchor.x / 100) * W - gridW - 20;
    let y0 = centered
      ? H / 2 - gridH / 2 - 20
      : anchor.y <= 50
        ? (anchor.y / 100) * H - 20
        : (anchor.y / 100) * H - gridH - 20;
    x0 = Math.min(Math.max(12, x0), W - gridW - 52);
    y0 = Math.min(Math.max(12, y0), H - gridH - 52);
    const out = new Map<ChipId, { x: number; y: number }>();
    ids.forEach((id, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      out.set(id, {
        x: Math.round(((x0 + col * gapX + 20) / W) * 1000) / 10,
        y: Math.round(((y0 + row * gapY + 20) / H) * 1000) / 10,
      });
    });
    return out;
  };
  useEffect(() => {
    const onChipCommand = (event: Event) => {
      const detail = (
        event as CustomEvent<{ op?: unknown; chip?: unknown; value?: unknown }>
      ).detail;
      if (!detail || typeof detail.chip !== "string" || typeof detail.value !== "string") {
        return;
      }
      // One ask may target one chip, several, or every chip ("all").
      const chip = detail.chip as ChipId;
      const targets: ChipId[] =
        detail.chip === "all"
          ? (Object.keys(CHIP_GLYPHS) as ChipId[])
          : chip in CHIP_GLYPHS
            ? [chip]
            : [];
      if (!targets.length) return;
      if (detail.op === "move") {
        const preset = CHIP_SPOT_PRESETS[detail.value];
        if (preset === undefined) return;
        const next = { ...chipSpotsRef.current };
        if (!preset) {
          // home: every target back to its own spot.
          for (const target of targets) next[target] = null;
        } else if (targets.length === 1) {
          next[targets[0]!] = preset;
        } else {
          // Several chips, one spot: arrange them, never stack them.
          for (const [id, spot] of layoutChipSpots(targets, preset)) {
            next[id] = spot;
          }
        }
        chipSpotsRef.current = next;
        setChipSpots(next);
        saveChipSpots(next);
        persistChipArrangement(next, chipBasketRef.current);
      } else if (detail.op === "recolor") {
        const hex = CHIP_COLOR_HEX[detail.value];
        if (hex === undefined) return;
        setChipColors((prev) => {
          const next = { ...prev };
          for (const target of targets) {
            if (hex) next[target] = hex;
            else delete next[target];
          }
          return next;
        });
      } else if (detail.op === "basket") {
        // Basket commands work whether or not the tray is currently hidden,
        // and every stage chip (including chat) can be put in or taken out.
        if (detail.value === "put") {
          putBasketTargets(targets);
        } else if (detail.value === "take") {
          takeBasketTargets(targets);
        }
      }
    };
    window.addEventListener("interface-robot:chip-command", onChipCommand);
    return () =>
      window.removeEventListener("interface-robot:chip-command", onChipCommand);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Per-chip style add-ons: the wrangler's color, and the basket's hide.
  // (Moving reuses chipSpots, the same spots the drag saves.)
  const chipColorStyle = (id: ChipId): CSSProperties =>
    chipColors[id]
      ? ({ "--accent": chipColors[id], borderColor: chipColors[id] } as CSSProperties)
      : {};
  const chipBasketStyle = (id: ChipId): CSSProperties =>
    chipBasket.includes(id) ? { display: "none" } : {};
  // Which chip is mid-drag right now (its ring lights up).
  const [chipDragging, setChipDragging] = useState<ChipId | null>(null);
  const chipDragRef = useRef<{
    which: ChipId;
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
  const chipClickGuardRef = useRef<ChipId | null>(null);

  // The element a chip drag is measured against: the chat chip
  // on the chat page drags within that page; everything else
  // drags within the stage.
  const chipBoundsEl = (which: ChipId) =>
    which === "chat" && page === "chat"
      ? pageRootRef.current
      : stageRef.current;

  const chipPointerDown =
    (which: ChipId) =>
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
    setChipSpots((prev) => ({ ...prev, [drag.which]: spot }));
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
    persistChipArrangement(chipSpotsRef.current, chipBasketRef.current);
    if (!cancelled) chipClickGuardRef.current = drag.which;
    setNotice({
      kind: "ok",
      text: `${drag.which[0]!.toUpperCase()}${drag.which.slice(1)} chip moved — it will stay there.`,
    });
  };

  /** True (once) when this chip's click is really the tail of
   *  a drag that just ended — the caller swallows the click. */
  const chipClickWasDrag = (which: ChipId): boolean => {
    if (chipClickGuardRef.current !== which) return false;
    chipClickGuardRef.current = null;
    return true;
  };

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
        runChatCommandRef.current("chat.toggle");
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
      style={{
        ...(chipSpots.chat
          ? { left: `${chipSpots.chat.x}%`, top: `${chipSpots.chat.y}%` }
          : {}),
        ...chipColorStyle("chat"),
        ...chipBasketStyle("chat"),
      }}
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
  // browser session when the app opens. When it finishes (or is
  // skipped), the robot does not disappear: `introDone` flips
  // and the render below swaps the intro overlay for the
  // robot's idle perch (IntroIdleBot) — the same robot, settled
  // on the stage for the rest of the session, running its idle
  // state machine. Completion is kept in sessionStorage so switching
  // to/from the detached terminal (even if the webview reloads)
  // does not replay the boot show on every return; a fresh browser
  // session still gets the intro once.
  const [introDone, setIntroDone] = useState(() => {
    try {
      return window.sessionStorage.getItem("interface-robot.intro-seen-v1") === "1";
    } catch {
      return false;
    }
  });
  const dismissIntro = useCallback(() => {
    try {
      window.sessionStorage.setItem("interface-robot.intro-seen-v1", "1");
    } catch {}
    setIntroDone(true);
  }, []);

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
  // The UI Manager's first document: the menu's arrangement (per-group
  // control order; protected controls are enforced server-side). Fetched
  // when the sheet opens, so an agent reorder shows on the next open; the
  // registry's own order is the default and the fallback.
  const menuArrangementQuery = useQuery({
    queryKey: ["menu-arrangement"],
    queryFn: () => api.getMenuArrangement({}),
    enabled: menuOpen,
  });
  // The supervisor's typed status report, projected read-only (the UI
  // Manager renders it; lifecycle stays with the supervisor's gated shell
  // and MCP commands). Fetched only while the sheet's Settings tab is up.
  const supervisorStatusQuery = useQuery({
    queryKey: ["supervisor-status"],
    queryFn: () => api.getSupervisorStatus({}),
    enabled:
      (menuOpen && menuTab === "settings") ||
      capabilityPlacements.some((p) => p.capabilityId === "supervisor-status"),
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

  // The menu arrangement (the UI Manager's first document): the sheet reads
  // it when it opens, and a pass's `menu` order saves a new order.
  const saveMenuMutation = useMutation({
    mutationFn: (order: { version?: 1; tabs?: Record<string, string[]> }) =>
      api.saveMenuArrangement(order),
    onSuccess: (data) => {
      queryClient.setQueryData(["menu-arrangement"], data);
    },
    onError: () => {
      setNotice({
        kind: "err",
        text: "The menu order didn't save — it may be back to the old one next time you open the menu. Try again.",
      });
      void queryClient.invalidateQueries({ queryKey: ["menu-arrangement"] });
    },
  });
  const saveMenuMutateRef = useRef(saveMenuMutation.mutate);
  saveMenuMutateRef.current = saveMenuMutation.mutate;
  /** Carry out a pass's menu order: the sheet picks it up on its next open. */
  const applyMenuResult = useCallback(
    (data: {
      menu?: { version?: 1; tabs?: Record<string, string[]> } | null;
    }) => {
      const order = data.menu;
      if (!order) return;
      saveMenuMutateRef.current(order);
    },
    [],
  );
  /** Carry out a pass's capability placement ops (place/update/remove menu
   *  controls on the freeform canvas). Unknown ids never place. Persistence
   *  rides the dedicated capabilityPlacements -> shell_layout save effect. */
  const applyCapabilityPlacementResult = useCallback(
    (data: { capabilityPlacements?: CapabilityPlacementOp[] | null }) => {
      const ops = data.capabilityPlacements;
      if (!ops || ops.length === 0) return;
      const resolveLabel = (id: string): string | undefined =>
        getCapabilityDescriptor(id)?.label ??
        CONTROL_REGISTRY.find(
          (def) => def.id === id && def.tab !== "stage",
        )?.label;
      setCapabilityPlacements((prev) => {
        const genericOps = ops.filter(
          (op) => !isUserOnlyCapabilityId(op.capabilityId),
        );
        const hostOps = ops.filter((op) =>
          isUserOnlyCapabilityId(op.capabilityId),
        );
        let next =
          genericOps.length > 0
            ? applyCapabilityPlacementOrder(prev, genericOps, resolveLabel)
            : prev;
        if (hostOps.length > 0) {
          next = applyHostSlotPlacementOrder(next, hostOps);
        }
        return next;
      });
      const last = ops[ops.length - 1];
      const lastLabel = last ? resolveLabel(last.capabilityId) : undefined;
      if (last && (last.op === "remove" || lastLabel)) {
        const hostSlot =
          last !== undefined && isUserOnlyCapabilityId(last.capabilityId);
        setNotice({
          kind: "ok",
          text:
            last.op === "remove"
              ? `Removed ${lastLabel ?? last.capabilityId} from the ${hostSlot ? "stage" : "canvas"}.`
              : `Placed ${lastLabel} on the ${hostSlot ? "stage" : "canvas"}.`,
        });
      }
    },
    [],
  );

  /** Carry out a pass's Robot overlay-widget result: the widget ops already
   *  applied server-side, so invalidate/refetch the overlayWidgets query
   *  immediately (the 15s poll in OverlayWidgetLayer is only a backup). */
  const applyOverlayWidgetResult = useCallback(
    (data: { overlayWidgetOps?: unknown[] | null }) => {
      const ops = data.overlayWidgetOps;
      if (!ops || ops.length === 0) return;
      void queryClient.invalidateQueries({ queryKey: ["overlayWidgets"] });
      const failed = ops.filter(
        (op): op is { ok?: boolean; error?: unknown } =>
          !!op &&
          typeof op === "object" &&
          (op as { ok?: boolean }).ok === false,
      );
      if (failed.length > 0) {
        const first = failed[0];
        const why =
          typeof first?.error === "string" && first.error
            ? first.error
            : "the widget change didn't apply.";
        setNotice({
          kind: "err",
          text: `Widget edit failed: ${why}`,
        });
      }
    },
    [queryClient],
  );

  // ---- Direct menu-row reordering ----
  // Drag the handle (or long-press a row without touching its controls)
  // within its own tab; the dropped full tab order is saved to the same
  // menu_arrangement ledger the agent writes.
  const [menuDragOrder, setMenuDragOrder] = useState<{
    tab: MenuTabId;
    ids: string[];
  } | null>(null);
  const [menuDraggingId, setMenuDraggingId] = useState<string | null>(null);
  const menuDragClickGuardRef = useRef(false);
  const menuDragGuardTimerRef = useRef<number | null>(null);
  const menuDragRef = useRef<{
    pointerId: number;
    tab: MenuTabId;
    id: string;
    startX: number;
    startY: number;
    armed: boolean;
    moved: boolean;
    fromHandle: boolean;
    order: string[];
    lockedIds: string[];
    timer: number | null;
  } | null>(null);
  const clearMenuDragGuardTimer = () => {
    if (menuDragGuardTimerRef.current != null) {
      window.clearTimeout(menuDragGuardTimerRef.current);
      menuDragGuardTimerRef.current = null;
    }
  };
  const persistMenuTabOrder = useCallback(
    (tab: MenuTabId, ids: string[]) => {
      queryClient.setQueryData<
        { version: 1; tabs: Record<string, string[]> } | undefined
      >(["menu-arrangement"], (cur) =>
        cur ? { ...cur, tabs: { ...cur.tabs, [tab]: ids } } : cur,
      );
      saveMenuMutateRef.current({ tabs: { [tab]: ids } });
    },
    [queryClient],
  );
  const onMenuRowPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    tab: MenuTabId,
    id: string,
    locked: boolean,
  ) => {
    if (locked || menuDragRef.current) return;
    // Wait for the stored order so a drag never overwrites a custom saved
    // arrangement with the registry's default order.
    if (!menuArrangementQuery.data) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as HTMLElement;
    const onHandle = !!target.closest("[data-menu-drag-handle]");
    if (
      !onHandle &&
      target.closest(
        'button, input, textarea, select, a, label, [role="switch"]',
      )
    ) {
      return;
    }
    const base = orderedControls(
      tab,
      menuArrangementQuery.data?.tabs[tab],
    ).map((def) => def.id);
    const order =
      menuDragOrder?.tab === tab
        ? menuDragOrder.ids
        : base;
    const lockedIds = orderedControls(
      tab,
      menuArrangementQuery.data?.tabs[tab],
    )
      .filter((def) => def.protected)
      .map((def) => def.id);
    const wrapper = e.currentTarget;
    clearMenuDragGuardTimer();
    const drag = {
      pointerId: e.pointerId,
      tab,
      id,
      startX: e.clientX,
      startY: e.clientY,
      armed: onHandle,
      moved: false,
      fromHandle: onHandle,
      order: [...order],
      lockedIds,
      timer: null as number | null,
    };
    menuDragRef.current = drag;
    if (onHandle) {
      e.preventDefault();
      try {
        wrapper.setPointerCapture(e.pointerId);
      } catch {}
    } else {
      // Long-press: arm only after a steady hold so scrolling the sheet or
      // tapping a control never starts a drag.
      drag.timer = window.setTimeout(() => {
        if (menuDragRef.current !== drag) return;
        drag.armed = true;
        drag.timer = null;
        setMenuDraggingId(id);
        try {
          wrapper.setPointerCapture(e.pointerId);
        } catch {}
      }, 450);
    }
  };
  const cancelMenuRowPress = (
    drag: NonNullable<typeof menuDragRef.current>,
  ) => {
    if (drag.timer != null) {
      window.clearTimeout(drag.timer);
      drag.timer = null;
    }
    menuDragRef.current = null;
    setMenuDraggingId(null);
    setMenuDragOrder(null);
  };
  const onMenuRowPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = menuDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    if (!drag.armed) {
      if (dist > 8) cancelMenuRowPress(drag);
      return;
    }
    if (!drag.moved) {
      if (dist <= 4) return;
      drag.moved = true;
      setMenuDraggingId(drag.id);
    }
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>(
        `[data-menu-row-tab="${drag.tab}"]`,
      ),
    );
    const others = rows.filter(
      (row) => row.dataset.menuRowId !== drag.id,
    );
    let targetIndex = 0;
    for (const row of others) {
      const rect = row.getBoundingClientRect();
      if (e.clientY > rect.top + rect.height / 2) targetIndex += 1;
    }
    const next = moveMenuItem(
      drag.order,
      drag.id,
      targetIndex,
      drag.lockedIds,
    );
    if (next.join("\u0000") !== drag.order.join("\u0000")) {
      drag.order = next;
      setMenuDragOrder({ tab: drag.tab, ids: next });
    }
  };
  const endMenuRowDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    cancelled = false,
  ) => {
    const drag = menuDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.timer != null) {
      window.clearTimeout(drag.timer);
      drag.timer = null;
    }
    const moved = drag.moved;
    const armed = drag.armed;
    const tab = drag.tab;
    const order = drag.order;
    menuDragRef.current = null;
    setMenuDraggingId(null);
    if (moved && !cancelled) {
      persistMenuTabOrder(tab, order);
      menuDragClickGuardRef.current = true;
      menuDragGuardTimerRef.current = window.setTimeout(() => {
        menuDragClickGuardRef.current = false;
      }, 400);
    } else if (armed && !drag.fromHandle && !cancelled) {
      // A long-press that never moved still must not toggle the row on release.
      menuDragClickGuardRef.current = true;
      menuDragGuardTimerRef.current = window.setTimeout(() => {
        menuDragClickGuardRef.current = false;
      }, 400);
    }
    setMenuDragOrder(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };
  useEffect(
    () => () => {
      clearMenuDragGuardTimer();
      if (menuDragRef.current?.timer != null) {
        window.clearTimeout(menuDragRef.current.timer);
      }
    },
    [],
  );

  // ---- Approval gates: ask before external actions ----
  // The Settings toggle for the laptop capability layer's
  // approval prompts (the user, 2026-12-15 — they get annoying).
  // OFF (default) = the agent runs external / computer
  // actions without asking; ON = it asks first. The state of
  // record is server-side (approval_gate_state via
  // get/setApprovalGates) so the standalone server's
  // capability routing reads the same choice; the
  // localStorage mirror only paints the switch instantly on
  // open, and the server value overwrites it when it lands.
  const approvalGatesQuery = useQuery({
    queryKey: ["approval-gates"],
    queryFn: async () => {
      const data = await api.getApprovalGates({});
      saveApprovalGatesMirror(data.enabled);
      return data;
    },
    placeholderData: () => ({ enabled: loadApprovalGatesMirror() }),
  });
  const approvalGatesOn = approvalGatesQuery.data?.enabled ?? false;
  const approvalGatesOnRef = useRef(approvalGatesOn);
  approvalGatesOnRef.current = approvalGatesOn;
  const setApprovalGatesMutation = useMutation({
    mutationFn: (enabled: boolean) => api.setApprovalGates({ enabled }),
    onSuccess: (data) => {
      queryClient.setQueryData(["approval-gates"], data);
      saveApprovalGatesMirror(data.enabled);
    },
    onError: () => {
      setNotice({
        kind: "err",
        text: "That flip didn't save — the approval gates are back to how they were. Try the toggle again.",
      });
      void queryClient.invalidateQueries({ queryKey: ["approval-gates"] });
    },
  });
  const setApprovalGatesMutateRef = useRef(setApprovalGatesMutation.mutate);
  setApprovalGatesMutateRef.current = setApprovalGatesMutation.mutate;
  /** Flip the gates: optimistic on screen + mirror, then the
   *  server save makes it the state every session (and the
   *  laptop's capability routing) reads. */
  const setApprovalGates = useCallback(
    (enabled: boolean) => {
      approvalGatesOnRef.current = enabled;
      queryClient.setQueryData(["approval-gates"], { enabled });
      saveApprovalGatesMirror(enabled);
      setApprovalGatesMutateRef.current(enabled);
    },
    [queryClient],
  );

  // ---- Terminal window: its own place, tabs are sessions ----
  // the user's shape (2026-12-15): not a transcript toggle — a
  // dockable window popped up from its chip (or the menu, or
  // "open terminal"), tabs = sessions, the real OpenCode
  // harness in one tab and the agent writing in its own tab
  // beside it once the laptop host answers. In the Space
  // there is no PTY host, so the window wears its honest
  // unavailable state and the registry holds remembered tabs
  // for relaunch on the computer version (terminal-window.tsx
  // + server/src/actions/terminal.ts). Putting the window
  // away never tears a session down: it stays mounted,
  // hidden, streaming; output that lands while it is away
  // lights the chip's activity dot. The approval gates above
  // govern the agent's terminal channel on the laptop; the user's
  // own typing is never gated.
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalEverOpen, setTerminalEverOpen] = useState(false);
  const [terminalFullscreen, setTerminalFullscreen] = useState(false);
  const [terminalTermux, setTerminalTermux] = useState(false);
  // The separated canvas surface: toggled show/hide on this page
  // like the terminal window — mounted once, kept mounted hidden,
  // never a cloned page. The separated AVATAR is different: it is
  // a permanent widget (always mounted, always on top) and its
  // chip is a MUTE toggle, never a show/hide. Muted silences
  // spoken lines and avatar bubble comments until unmuted by the
  // chip or by poking the avatar; the chip wears a struck-through
  // icon while muted. (Stage/pinch plumbing below simply keeps
  // reading "no embedded terminal" (false), as before.)
  const [avatarMuted, setAvatarMuted] = useState(false);
  // Ref mirror for capability current() (avatar-mute user-only pair): reads
  // host truth synchronously from the registration effect's closure.
  const avatarMutedRef = useRef(avatarMuted);
  avatarMutedRef.current = avatarMuted;
  // The orb's format: mirrored from the orb's remembered choice so the
  // settings menu can show and change it (voice skin.set stays the
  // orb's own path; both land on the same event).
  const [avatarSkin, setAvatarSkin] = useState<SkinId>(() => {
    try {
      const saved = window.localStorage.getItem("interface-robot-avatar-skin");
      return isSkinId(saved) ? saved : "orb";
    } catch {
      return "orb";
    }
  });
  useEffect(() => {
    const onChange = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail;
      if (isSkinId(next)) setAvatarSkin(next);
    };
    window.addEventListener("interface-robot:avatar-skin-changed", onChange);
    return () =>
      window.removeEventListener("interface-robot:avatar-skin-changed", onChange);
  }, []);
  // The orb's spoken voice: the app's TTS audio ("api", the default) or
  // the browser's own synthesis ("synth"). Persisted on the device; the
  // orb falls back to whichever engine exists when the chosen one can't.
  const [orbVoice, setOrbVoiceState] = useState<OrbVoiceSource>(
    loadOrbVoiceSetting,
  );
  const setOrbVoice = useCallback((next: OrbVoiceSource) => {
    setOrbVoiceState(next);
    saveOrbVoiceSetting(next);
  }, []);
  // The canvas chip's state: hide the creation without tearing it down
  // (the window stays mounted, its scripts and timers keep running),
  // and show the latest one again on the next tap. The cartridge view
  // (mounted outside App, in main.tsx) follows the same flag through a
  // window event.
  const [canvasHidden, setCanvasHidden] = useState(false);
  const canvasHiddenRef = useRef(canvasHidden);
  canvasHiddenRef.current = canvasHidden;
  const terminalMode = false;
  useEffect(() => {
    setVoiceMuted(avatarMuted);
    // Muted avatar = no observer comments are even produced.
    setObservationMuted(avatarMuted);
  }, [avatarMuted]);
  useEffect(() => {
    // The shared flag (a cartridge mounting later seeds from it) plus
    // the live event for everything already mounted.
    (window as unknown as { __irCanvasHidden?: boolean }).__irCanvasHidden =
      canvasHidden;
    window.dispatchEvent(
      new CustomEvent("interface-robot:canvas-hidden", { detail: canvasHidden }),
    );
  }, [canvasHidden]);
  const terminalModeRef = useRef(terminalMode);
  terminalModeRef.current = terminalMode;
  const termLongPressRef = useRef<{
    timer: number;
    x: number;
    y: number;
    id: number;
  } | null>(null);
  const clearTermLongPress = () => {
    const lp = termLongPressRef.current;
    if (lp) {
      window.clearTimeout(lp.timer);
      termLongPressRef.current = null;
    }
  };
  /** The >_ chip (and voice/menu doors) toggle the terminal WINDOW
   *  on this page: mounted once first opened, kept mounted hidden
   *  after (sessions stream on; scrollback replays on reconnect
   *  either way) — never a cloned page, never leaving the robot
   *  page. Long-press carries fullscreen; the stage long-press
   *  carries Termux mode. The detached terminal app remains
   *  reachable by its own URL; the chip just no longer goes there. */
  function openTerminalSurface(opts?: { fullscreen?: boolean; termux?: boolean }) {
    setTerminalEverOpen(true);
    if (opts?.fullscreen) setTerminalFullscreen(true);
    if (opts?.termux) setTerminalTermux(true);
    setTerminalActivity(false);
    setTerminalOpen(true);
  }
  function toggleTerminalSurface() {
    setTerminalActivity(false);
    setTerminalEverOpen(true);
    setTerminalOpen((v) => !v);
  }
  function putTerminalAway() {
    setTerminalOpen(false);
    setTerminalFullscreen(false);
    setTerminalTermux(false);
  }
  // The toggle seam for terminal.show: the avatar (or any surface) asks by
  // command id; the App owns opening, so this works even before the window
  // has ever been mounted. Once mounted, the window's own listener runs
  // the same id through its onShow prop — both end at openTerminalSurface.
  useEffect(() => {
    const onTerminalCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (detail?.command === "terminal.show") openTerminalSurface();
    };
    window.addEventListener(TERMINAL_COMMAND_EVENT, onTerminalCommand);
    return () =>
      window.removeEventListener(TERMINAL_COMMAND_EVENT, onTerminalCommand);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Stage long-press enters the window straight in Termux mode.
  const enterTerminalMode = () => openTerminalSurface({ termux: true });
  /** Mirror for the passes: the embedded window is retired, so this
   *  stays false — terminal work is named per ask or arrives as an
   *  explicit terminalAction, and applyTerminalResult lights the
   *  >_ chip's activity dot when the agent works in a tab. */
  const terminalOpenRef = useRef(false);
  terminalOpenRef.current = terminalOpen;
  const [terminalActivity, setTerminalActivity] = useState(false);
  const terminalSessionsQuery = useTerminalSessions();
  const terminalSessions = terminalSessionsQuery.data?.sessions ?? [];
  // ---- Terminal preview card (beside the orb; see preview-commands) ----
  // A live VIEW into a session (second socket attach), never a second
  // owner: expanding hands off to the real terminal window. Session
  // state is UI-session only, like the other toggles.
  const [terminalPreviewOpen, setTerminalPreviewOpen] = useState(false);
  // Persisted preview spot (chip-arrangement doc, preview.terminal):
  // loaded with the arrangement, saved on drag end (partial update —
  // spots/basket stay untouched server-side).
  const [terminalPreviewSpot, setTerminalPreviewSpot] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const persistTerminalPreviewSpot = useCallback(
    (spot: PreviewSpot | null) => {
      setTerminalPreviewSpot(spot);
      saveChipArrangementMutateRef.current({ preview: { terminal: spot } });
    },
    [],
  );
  // Chat preview: same pattern, its own persisted spot. Expanding
  // hands off to the chat page (chat.show) — distinct from the
  // preview open/close itself.
  const [chatPreviewOpen, setChatPreviewOpen] = useState(false);
  const [chatPreviewSpot, setChatPreviewSpot] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const persistChatPreviewSpot = useCallback(
    (spot: PreviewSpot | null) => {
      setChatPreviewSpot(spot);
      saveChipArrangementMutateRef.current({ preview: { chat: spot } });
    },
    [],
  );
  const expandChatPreview = useCallback(() => {
    setChatPreviewOpen(false);
    runChatCommandRef.current("chat.show");
  }, []);
  // Canvas preview: the feed miniature. Expanding returns to the
  // canvas page (the stage itself), distinct from chat page switches.
  const [cameraPreviewOpen, setCameraPreviewOpen] = useState(false);
  const terminalPreviewOpenRef = useRef(terminalPreviewOpen);
  terminalPreviewOpenRef.current = terminalPreviewOpen;
  const chatPreviewOpenRef = useRef(chatPreviewOpen);
  chatPreviewOpenRef.current = chatPreviewOpen;
  const cameraPreviewOpenRef = useRef(cameraPreviewOpen);
  cameraPreviewOpenRef.current = cameraPreviewOpen;
  const [cameraPreviewSpot, setCameraPreviewSpot] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const persistCameraPreviewSpot = useCallback(
    (spot: PreviewSpot | null) => {
      setCameraPreviewSpot(spot);
      saveChipArrangementMutateRef.current({ preview: { camera: spot } });
    },
    [],
  );
  const expandCameraPreview = useCallback(() => {
    setCameraPreviewOpen(false);
    runChatCommandRef.current("chat.hide");
  }, []);
  const getFeedStream = useCallback(() => {
    const s = videoRef.current?.srcObject;
    return s instanceof MediaStream ? s : null;
  },
    // videoRef is declared further down (useCamera destructure); the
    // callback only reads it at call time, after mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // ---- Input bar piece: hide/show/move/recolor the ACTUAL bar ----
  // Spot (center percents) and tint persist in the chip arrangement
  // doc; hiding is session-only (the restore pill stays reachable).
  // There is deliberately no preview copy of the bar.
  const [inputBarHidden, setInputBarHidden] = useState(false);
  const inputBarHiddenRef = useRef(inputBarHidden);
  inputBarHiddenRef.current = inputBarHidden;
  const [inputBarSpot, setInputBarSpot] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [inputBarColor, setInputBarColor] = useState<string | null>(null);
  const inputBarColorRef = useRef<string | null>(inputBarColor);
  inputBarColorRef.current = inputBarColor;
  const recolorInputBarDeclarationRef = useRef<(tint: string) => void>(() => {});
  const inputBarRef = useRef<HTMLFormElement | null>(null);
  const [inputBarDragPos, setInputBarDragPos] =
    useState<PreviewPosition | null>(null);
  const [inputBarViewport, setInputBarViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  useEffect(() => {
    const onResize = () =>
      setInputBarViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const inputBarDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPos: PreviewPosition;
    w: number;
    h: number;
  } | null>(null);
  const persistInputBar = useCallback(
    (patch: {
      spot?: { x: number; y: number } | null;
      color?: "default" | "green" | "amber" | "pink" | "blue" | null;
    }) => {
      if (patch.spot !== undefined) setInputBarSpot(patch.spot);
      if (patch.color !== undefined) setInputBarColor(patch.color);
      saveChipArrangementMutateRef.current({ inputBar: patch });
    },
    [],
  );
  const inputBarCommandHandlers: Record<
    InputBarCommandId,
    (value?: string) => void
  > = {
    "inputbar.hide": () => setInputBarHidden(true),
    "inputbar.show": () => setInputBarHidden(false),
    "inputbar.move": (label) => {
      const preset = label ? CHIP_SPOT_PRESETS[label] : undefined;
      if (preset === undefined) return;
      persistInputBar({ spot: preset });
    },
    "inputbar.recolor": (color) => {
      if (!color || !(color in CHIP_COLOR_HEX)) return;
      const name = color as "default" | "green" | "amber" | "pink" | "blue";
      persistInputBar({ color: name === "default" ? null : name });
      recolorInputBarDeclarationRef.current(name);
    },
  };
  const runInputBarCommandRef = useRef<
    (id: InputBarCommandId, value?: string) => void
  >(() => {});
  runInputBarCommandRef.current = (id, value) =>
    inputBarCommandHandlers[id](value);
  useEffect(() => {
    const onInputBarCommand = (event: Event) => {
      const detail = (
        event as CustomEvent<{ command?: unknown; value?: unknown }>
      ).detail;
      if (typeof detail?.command !== "string") return;
      if (!inputbarCommandMeta(detail.command)) return;
      runInputBarCommandRef.current(
        detail.command as InputBarCommandId,
        typeof detail.value === "string" ? detail.value : undefined,
      );
    };
    window.addEventListener(INPUTBAR_COMMAND_EVENT, onInputBarCommand);
    return () =>
      window.removeEventListener(INPUTBAR_COMMAND_EVENT, onInputBarCommand);
  }, []);
  // The basket-tray command seam: hide/show/move/recolor the tray without
  // changing its contents. The orb dispatches its explicit-ask subset through
  // this event; move/recolor carry the spot label / color name as value.
  const basketCommandHandlers: Record<
    BasketCommandId,
    (value?: string) => void
  > = {
    "basket.tray.hide": () => persistBasketTrayHidden(true),
    "basket.tray.show": () => persistBasketTrayHidden(false),
    "basket.tray.move": (label) => {
      const preset = label ? CHIP_SPOT_PRESETS[label] : undefined;
      if (preset === undefined) return;
      persistBasketTraySpot(preset);
    },
    "basket.tray.recolor": (color) => {
      if (!color || !(color in CHIP_COLOR_HEX)) return;
      const name = color as "default" | "green" | "amber" | "pink" | "blue";
      persistBasketTrayColor(name === "default" ? null : name);
    },
  };
  const runBasketCommandRef = useRef<
    (id: BasketCommandId, value?: string) => void
  >(() => {});
  runBasketCommandRef.current = (id, value) =>
    basketCommandHandlers[id](value);
  useEffect(() => {
    const onBasketCommand = (event: Event) => {
      const detail = (
        event as CustomEvent<{ command?: unknown; value?: unknown }>
      ).detail;
      if (typeof detail?.command !== "string") return;
      if (!basketCommandMeta(detail.command)) return;
      runBasketCommandRef.current(
        detail.command as BasketCommandId,
        typeof detail.value === "string" ? detail.value : undefined,
      );
    };
    window.addEventListener(BASKET_COMMAND_EVENT, onBasketCommand);
    return () =>
      window.removeEventListener(BASKET_COMMAND_EVENT, onBasketCommand);
  }, []);
  // The menu sheet's command seam: open/close/toggle the hamburger sheet.
  // The orb's explicit-ask subset dispatches the same ids.
  const menuCommandHandlers: Record<MenuCommandId, () => void> = {
    "menu.open": () => setMenuOpen(true),
    "menu.close": () => setMenuOpen(false),
    "menu.toggle": () => setMenuOpen((open) => !open),
    // Batch five: the Panels deck pair, same existing setter the
    // Controls-tab row drives. Not in the orb subset (AVATAR_MENU_
    // COMMANDS unchanged) — fences unchanged.
    "panels.show": () => setDeckOpen(true),
    "panels.hide": () => setDeckOpen(false),
  };
  const runMenuCommandRef = useRef<(id: MenuCommandId) => void>(() => {});
  runMenuCommandRef.current = (id) => menuCommandHandlers[id]();
  useEffect(() => {
    const onMenuCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!menuCommandMeta(detail.command)) return;
      runMenuCommandRef.current(detail.command as MenuCommandId);
    };
    window.addEventListener(MENU_COMMAND_EVENT, onMenuCommand);
    return () => window.removeEventListener(MENU_COMMAND_EVENT, onMenuCommand);
  }, []);
  // The overlay pages' command seam (batch six): open/close the Saved
  // captures gallery and the Asked-regions history. Same compile-enforced
  // Record shape as the menu handlers; only open/close exist — delete,
  // clear, and the media picker stay off this surface.
  const overlayCommandHandlers: Record<OverlayCommandId, () => void> = {
    "captures.open": () => setShowCaptures(true),
    "captures.close": () => setShowCaptures(false),
    "history.open": () => setShowHistory(true),
    "history.close": () => setShowHistory(false),
  };
  const runOverlayCommandRef = useRef<(id: OverlayCommandId) => void>(() => {});
  runOverlayCommandRef.current = (id) => overlayCommandHandlers[id]();
  useEffect(() => {
    const onOverlayCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!overlayCommandMeta(detail.command)) return;
      runOverlayCommandRef.current(detail.command as OverlayCommandId);
    };
    window.addEventListener(OVERLAY_COMMAND_EVENT, onOverlayCommand);
    return () => window.removeEventListener(OVERLAY_COMMAND_EVENT, onOverlayCommand);
  }, []);
  // User-only avatar mute command seam. Compile-enforced Record; canvas,
  // agent, and observer callers are refused before this is reached.
  const avatarMuteCommandHandlers: Record<AvatarMuteCommandId, () => void> = {
    "avatar.muteOn": () => setAvatarMuted(true),
    "avatar.muteOff": () => setAvatarMuted(false),
  };
  const runAvatarMuteCommandRef = useRef<(id: AvatarMuteCommandId) => void>(() => {});
  runAvatarMuteCommandRef.current = (id) => avatarMuteCommandHandlers[id]();
  useEffect(() => {
    const onAvatarMuteCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!avatarMuteCommandMeta(detail.command)) return;
      runAvatarMuteCommandRef.current(detail.command as AvatarMuteCommandId);
    };
    window.addEventListener(AVATAR_MUTE_COMMAND_EVENT, onAvatarMuteCommand);
    return () => window.removeEventListener(AVATAR_MUTE_COMMAND_EVENT, onAvatarMuteCommand);
  }, []);

  // Batch eight command seams: canvas clipboard on/off and chat wiring map
  // show/hide. Compile-enforced Records like the other command tables.
  const clipboardCommandHandlers: Record<ClipboardCommandId, () => void> = {
    "clipboard.on": () => setCanvasClipboardOn(true),
    "clipboard.off": () => setCanvasClipboardOn(false),
  };
  const runClipboardCommandRef = useRef<(id: ClipboardCommandId) => void>(() => {});
  runClipboardCommandRef.current = (id) => clipboardCommandHandlers[id]();
  useEffect(() => {
    const onClipboardCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!clipboardCommandMeta(detail.command)) return;
      runClipboardCommandRef.current(detail.command as ClipboardCommandId);
    };
    window.addEventListener(CLIPBOARD_COMMAND_EVENT, onClipboardCommand);
    return () => window.removeEventListener(CLIPBOARD_COMMAND_EVENT, onClipboardCommand);
  }, []);
  const chatmapCommandHandlers: Record<ChatmapCommandId, () => void> = {
    "chatmap.show": () => setChatMapOpen(true),
    "chatmap.hide": () => setChatMapOpen(false),
  };
  const runChatmapCommandRef = useRef<(id: ChatmapCommandId) => void>(() => {});
  runChatmapCommandRef.current = (id) => chatmapCommandHandlers[id]();
  useEffect(() => {
    const onChatmapCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!chatmapCommandMeta(detail.command)) return;
      runChatmapCommandRef.current(detail.command as ChatmapCommandId);
    };
    window.addEventListener(CHATMAP_COMMAND_EVENT, onChatmapCommand);
    return () => window.removeEventListener(CHATMAP_COMMAND_EVENT, onChatmapCommand);
  }, []);
  const onInputBarGripDown = (
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    const form = inputBarRef.current;
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = form.getBoundingClientRect();
    inputBarDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPos: { left: rect.left, top: rect.top },
      w: rect.width,
      h: rect.height,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };
  const onInputBarGripMove = (
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    const drag = inputBarDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    setInputBarDragPos(
      dragPreviewPosition(
        drag.startPos,
        e.clientX - drag.startX,
        e.clientY - drag.startY,
        window.innerWidth,
        window.innerHeight,
        drag.w,
        drag.h,
      ),
    );
  };
  const endInputBarDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = inputBarDragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      inputBarDragRef.current = null;
      const final = dragPreviewPosition(
        drag.startPos,
        e.clientX - drag.startX,
        e.clientY - drag.startY,
        window.innerWidth,
        window.innerHeight,
        drag.w,
        drag.h,
      );
      persistInputBar({
        spot: centerSpotFromRect(
          { left: final.left, top: final.top, width: drag.w, height: drag.h },
          window.innerWidth,
          window.innerHeight,
        ),
      });
      setInputBarDragPos(null);
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };
  // The basket tray and its restore pill share one draggable spot (saved in
  // chip_arrangement.basketTray as centre percents). The tray is rendered at
  // the root, above the chat page, so a basketed chat chip can always be
  // retrieved on either page.
  const basketTrayDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPos: PreviewPosition;
    w: number;
    h: number;
    moved: boolean;
  } | null>(null);
  const basketTrayClickGuardRef = useRef(false);
  const setBasketTrayNode = useCallback((el: HTMLElement | null) => {
    basketTrayRef.current = el;
  }, []);
  const startBasketTrayDrag = (e: React.PointerEvent<HTMLElement>) => {
    const el = basketTrayRef.current;
    if (!el) return;
    e.stopPropagation();
    basketTrayClickGuardRef.current = false;
    const rect = el.getBoundingClientRect();
    basketTrayDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPos: { left: rect.left, top: rect.top },
      w: rect.width,
      h: rect.height,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };
  const moveBasketTrayDrag = (e: React.PointerEvent<HTMLElement>) => {
    const drag = basketTrayDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (
      !drag.moved &&
      Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4
    ) {
      drag.moved = true;
    }
    if (!drag.moved) return;
    setBasketTrayDragPos(
      dragPreviewPosition(
        drag.startPos,
        e.clientX - drag.startX,
        e.clientY - drag.startY,
        window.innerWidth,
        window.innerHeight,
        drag.w,
        drag.h,
      ),
    );
  };
  const endBasketTrayDrag = (
    e: React.PointerEvent<HTMLElement>,
    cancelled: boolean,
  ) => {
    const drag = basketTrayDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    basketTrayDragRef.current = null;
    if (drag.moved && !cancelled) {
      const final = dragPreviewPosition(
        drag.startPos,
        e.clientX - drag.startX,
        e.clientY - drag.startY,
        window.innerWidth,
        window.innerHeight,
        drag.w,
        drag.h,
      );
      persistBasketTraySpot(
        centerSpotFromRect(
          { left: final.left, top: final.top, width: drag.w, height: drag.h },
          window.innerWidth,
          window.innerHeight,
        ),
      );
      basketTrayClickGuardRef.current = true;
    }
    setBasketTrayDragPos(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };
  useEffect(() => {
    const el = basketTrayRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (
      Math.abs(r.width - basketTraySize.w) > 0.5 ||
      Math.abs(r.height - basketTraySize.h) > 0.5
    ) {
      setBasketTraySize({ w: r.width, h: r.height });
    }
  });
  const basketTrayWidth =
    basketTraySize.w || (chipBasketTrayHidden ? 64 : 72);
  const basketTrayHeight =
    basketTraySize.h ||
    (chipBasketTrayHidden ? 28 : 40 + chipBasket.length * 36);
  const basketTrayClamped = basketTraySpot
    ? centerPositionFromSpot(
        basketTraySpot,
        inputBarViewport.w,
        inputBarViewport.h,
        basketTrayWidth,
        basketTrayHeight,
      )
    : null;
  const basketTrayColorHex = basketTrayColor
    ? (CHIP_COLOR_HEX[basketTrayColor] ?? null)
    : null;
  const basketTrayColorStyle: CSSProperties | undefined = basketTrayColorHex
    ? { backgroundColor: basketTrayColorHex }
    : undefined;
  const basketTrayPositioned = basketTrayDragPos != null || basketTrayClamped != null;
  const basketTrayFloatingStyle: CSSProperties | undefined = basketTrayDragPos
    ? {
        position: "fixed",
        left: basketTrayDragPos.left,
        top: basketTrayDragPos.top,
        zIndex: 50,
        ...(basketTrayColorStyle ?? {}),
      }
    : basketTrayClamped
      ? {
          position: "fixed",
          left: basketTrayClamped.left,
          top: basketTrayClamped.top,
          zIndex: 50,
          ...(basketTrayColorStyle ?? {}),
        }
      : basketTrayColorStyle;
  const basketTrayDefaultClass = basketTrayPositioned
    ? ""
    : "bottom-20 left-3";
  const previewSession =
    terminalSessions.find((s) => s.state === "running") ??
    terminalSessions[0] ??
    null;
  const expandTerminalPreview = useCallback(() => {
    setTerminalPreviewOpen(false);
    window.dispatchEvent(
      new CustomEvent(TERMINAL_COMMAND_EVENT, {
        detail: { command: "terminal.show" },
      }),
    );
  }, []);
  const applyPreviewSpotLabel = (
    label: string | undefined,
    persist: (spot: PreviewSpot | null) => void,
  ) => {
    const next = previewSpotForLabel(
      label ?? "",
      window.innerWidth,
      window.innerHeight,
    );
    if (next === undefined) return;
    persist(next);
  };
  // One handler per registry id (the dock shape): a preview command
  // row without a handler here is a compile error. Move carries a named
  // spot in the command's value (home/top-left/.../center).
  const previewCommandHandlers: Record<
    PreviewCommandId,
    (value?: string) => void
  > = {
    "preview.terminal.open": () => setTerminalPreviewOpen(true),
    "preview.terminal.close": () => setTerminalPreviewOpen(false),
    "preview.terminal.fullscreen": expandTerminalPreview,
    "preview.terminal.move": (label) =>
      applyPreviewSpotLabel(label, persistTerminalPreviewSpot),
    "preview.chat.open": () => setChatPreviewOpen(true),
    "preview.chat.close": () => setChatPreviewOpen(false),
    "preview.chat.fullscreen": expandChatPreview,
    "preview.chat.move": (label) =>
      applyPreviewSpotLabel(label, persistChatPreviewSpot),
    "preview.camera.open": () => setCameraPreviewOpen(true),
    "preview.camera.close": () => setCameraPreviewOpen(false),
    "preview.camera.fullscreen": expandCameraPreview,
    "preview.camera.move": (label) =>
      applyPreviewSpotLabel(label, persistCameraPreviewSpot),
  };
  const runPreviewCommandRef = useRef<
    (id: PreviewCommandId, value?: string) => void
  >(() => {});
  runPreviewCommandRef.current = (id, value) =>
    previewCommandHandlers[id](value);
  const dispatchPreviewCommand = useCallback(
    (id: PreviewCommandId, value?: string) =>
      runPreviewCommandRef.current(id, value),
    [],
  );
  useEffect(() => {
    const onPreviewCommand = (event: Event) => {
      const detail = (
        event as CustomEvent<{ command?: unknown; value?: unknown }>
      ).detail;
      if (typeof detail?.command !== "string") return;
      if (!previewCommandMeta(detail.command)) return;
      runPreviewCommandRef.current(
        detail.command as PreviewCommandId,
        typeof detail.value === "string" ? detail.value : undefined,
      );
    };
    window.addEventListener(PREVIEW_COMMAND_EVENT, onPreviewCommand);
    return () =>
      window.removeEventListener(PREVIEW_COMMAND_EVENT, onPreviewCommand);
  }, []);
  const terminalSessionCount = terminalSessions.length;
  // Tabs are sessions, and an exited session stays a remembered tab until it
  // is closed. Keep the two numbers apart wherever a count is shown: "four
  // terminals" when only one process runs is exactly the confusion this
  // avoids.
  const terminalLiveCount = terminalSessions.filter(
    (s) => s.state !== "exited",
  ).length;
  const terminalRememberedCount = terminalSessionCount - terminalLiveCount;

  // The embedded Termux-mode persisted flag is retired with the
  // embedded window; the detached app owns its display mode.
  useEffect(() => {
    try {
      window.localStorage.removeItem("interface-robot.terminal-mode");
    } catch {}
  }, []);

  // A stale same-tab flag must not survive into this doc: session
  // storage is cloned into window.open'd tabs, and the terminal
  // toggle re-sets the flag right before it navigates this page.
  useEffect(() => {
    try {
      window.sessionStorage.removeItem("interface-robot.terminal-nav");
    } catch {}
  }, []);

  // ---- Zoom view: a big live crop that follows one track ----
  const [zoomId, setZoomId] = useState<number | null>(null);
  const zoomIdRef = useRef<number | null>(null);
  zoomIdRef.current = zoomId;
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);

  // ---- Voice input ----
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  // The cross-document listening lease (voice-bus.ts); swapped per claim,
  // and a stale release is a no-op.
  const micLeaseRef = useRef<(() => void) | null>(null);

  // ---- Live AI loop ----
  const [liveMode, setLiveMode] = useState(false);
  const [liveLabels, setLiveLabels] = useState<Record<number, LiveLabel>>({});
  const [focusId, setFocusId] = useState<number | null>(null);
  const [narration, setNarration] = useState<string | null>(null);
  // The section analysis state (mode, length, capture /
  // readout) lives in useSections (use-sections.ts),
  // called beside the live loop far below where its engine
  // sat; the names destructure back under their original
  // identifiers there.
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
  // The tracking gate and the active-tracker mode state
  // (off / objects / hands / body), with the order wrappers
  // the passes call, live in useTrackers (use-trackers.ts),
  // called at the processing loops far below; the names
  // destructure back under their original identifiers
  // there. applyTargeting below reads the gate ref and the
  // tracking-order ref from that destructure when it runs.
  // applyTargeting and buildTargetingPayload live in
  // usePasses (use-passes.ts), called beside the live
  // loop far below, where the passes that land and
  // send the config run; useSections below that call
  // takes buildTargetingPayload as a dep from the
  // destructure.
  // ---- Next-step offers + the show response ----
  // The offer, the avatar takeover, the closing, and
  // the held reveal live in usePasses (use-passes.ts),
  // called beside the live loop far below; the scene
  // clearing above that call clears the offer from its
  // closure, and the offer card / perch robot below
  // resolve the destructured names.
  const [liveError, setLiveError] = useState<string | null>(null);
  const liveBusyRef = useRef(false);
  const liveFailRef = useRef(0);
  const lastLiveOkRef = useRef(0);
  // Spoken replies are ON by default: every answer, confirmation,
  // and narration the app produces is read aloud in Muse's voice —
  // no button to find first. The menu's Voice toggle (or "voice
  // off") is the only off switch. The ref mirrors the state for the
  // mutation callbacks that decide whether a landed result speaks.
  // Silent by default: the orb is the one voice on the page. The
  // menu toggle still turns the robot's spoken replies back on.
  const [voiceOn, setVoiceOnState] = useState(false);
  const voiceOnRef = useRef(voiceOn);
  // Set when a result should be spoken back as it lands — armed by
  // every user ask (voice, typed, or tapped) while voice replies are
  // on, and by voice asks even if the toggle was just flipped;
  // cleared when the result lands.
  const speakResultRef = useRef(false);

  // Background completion watcher: when the robot delegates work
  // to a terminal tab (a write lands in applyTerminalResult),
  // the watcher's cheap screen polls notice the tab's agent
  // finish, and the robot reports back here unprompted — the
  // avatar narration bubble carries it in canvas mode, voice
  // speaks it when voice replies are on.
  const pendingTermReportRef = useRef<string | null>(null);
  const flushTermReportRef = useRef<() => void>(() => {});
  const { registerTask: registerTerminalTask } = useTerminalWatch({
    enabled: terminalSessionsQuery.data?.host.available ?? false,
    onComplete: (task, screenText) => {
      const lines = screenText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const tail = lines.slice(-3).join(" ").slice(0, 240);
      const text = tail
        ? `The agent finished in the “${task.title}” tab: ${tail}`
        : `The agent finished in the “${task.title}” tab — open the terminal to see its answer.`;
      // Queue behind any avatar response already in flight —
      // cutting across it (or overwriting its narration) is
      // what tangled the first watcher reports. The flush
      // itself is assigned below, beside the busy refs.
      pendingTermReportRef.current = text;
      setNotice({
        kind: "ok",
        text: `Terminal task finished (${task.title}) — reporting once the current reply finishes.`,
      });
      flushTermReportRef.current();
    },
  });

  // ---- The agent's drawn marks (tracking's drawing layer) ----
  const [drawings, setDrawings] = useState<DrawAnnotation[]>([]);
  const drawingsRef = useRef<DrawAnnotation[]>([]);
  drawingsRef.current = drawings;
  // The draw busy / failure bookkeeping lives in
  // usePasses (use-passes.ts) with the drawing
  // mutation.
  // A "draw a circle around…" instruction waiting for the next pass.
  const pendingInstructionRef = useRef<string | null>(null);
  // The draw pass's voice-armed flag lives in usePasses
  // (use-passes.ts) with the drawing mutation.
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
  const tabsApiRef = useRef<DockTabsApi | null>(null);
  const placeBusyRef = useRef(false);
  // The terminal watcher's report flush: delivers the queued
  // completion report only once the avatar is idle (nothing
  // speaking, no pass in flight), with a 30s force-flush so a
  // report can never get stuck behind a stuck response.
  flushTermReportRef.current = () => {
    const deliver = (force: boolean) => {
      const text = pendingTermReportRef.current;
      if (!text) return true;
      if (
        !force &&
        (isVoiceSpeaking() || placeBusyRef.current || askBusyRef.current)
      ) {
        return false;
      }
      pendingTermReportRef.current = null;
      setNarration(text);
      if (voiceOnRef.current) speakVoice(text);
      return true;
    };
    if (deliver(false)) return;
    let done = false;
    const finish = (force: boolean) => {
      // Only stop waiting once the report actually delivered;
      // a voice-end while a pass is still busy must not drop it.
      if (done || !deliver(force)) return;
      done = true;
      unsub();
      window.clearInterval(iv);
      window.clearTimeout(forceTimer);
    };
    const unsub = subscribeVoiceEnded(() => finish(false));
    const iv = window.setInterval(() => finish(false), 1000);
    const forceTimer = window.setTimeout(() => finish(true), 30_000);
  };
  // ---- The follow-up pass (the first multi-step chain) ----
  // True while a camera-order chain is between its two passes:
  // the first pass ordered the camera on (or flipped the lens)
  // so it could look, the camera is starting, and the follow-up
  // pass that actually looks is still to come. While it is set,
  // the first pass's onSettled must NOT release the placement
  // busy flag — the chain is one ask, still in flight, and a
  // second ask starting over it would race the follow-up.
  const followUpChainRef = useRef(false);
  // The follow-up runner and its forward ref live in
  // usePasses (use-passes.ts) with the placement
  // mutation they fire.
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
  // (The PlaceChain type itself lives in app-shared.tsx:
  // the look hook re-arms a chain step's watchdog and
  // ends the chain on a failed look, so it names the type
  // too.)
  const placeChainRef = useRef<PlaceChain | null>(null);
  // The chain id sequence lives in usePasses with the
  // chain execution.
  // The step runner and its forward ref live in
  // usePasses (use-passes.ts) with the placement
  // mutation they fire.
  // A chain step that never lands must not hang the chain:
  // the watchdog settles the step as failed after its budget
  // and stops the chain there.
  const chainWatchdogRef = useRef<number | null>(null);
  // Chain progress for the working line lives in
  // usePasses (use-passes.ts), called beside the live
  // loop far below; the watchdog above useLook clears
  // it from its closure, which resolves the
  // destructured setter when it runs.
  // The placement-chat flag lives in usePasses
  // (use-passes.ts), called beside the live loop far
  // below; the thinking label resolves it from the
  // destructure there.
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
      // Authored capability buttons: <button data-capability="transcript.toggle">
      // invokes the registered capability through the host bridge, then pushes
      // the new state back onto every matching button.
      const capabilityEl = (ev.target as HTMLElement).closest<HTMLElement>(
        "[data-capability]",
      );
      if (capabilityEl && ev.currentTarget.contains(capabilityEl)) {
        const id = (capabilityEl.getAttribute("data-capability") ?? "").trim();
        if (!id) return;
        let params: Record<string, unknown> = {};
        const rawParams = capabilityEl.getAttribute("data-capability-params");
        if (rawParams) {
          try {
            const parsed = JSON.parse(rawParams);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              params = parsed as Record<string, unknown>;
            }
          } catch {}
        }
        void invokeCapability(id, params, { caller: "canvas" }).then(
          (result) => {
            document
              .querySelectorAll<HTMLElement>("[data-capability]")
              .forEach((el) => {
                if ((el.getAttribute("data-capability") ?? "").trim() === id) {
                  updateCapabilityElement(el, id, result, { force: true });
                }
              });
            if (!result.ok && result.error.code !== "save-failed") {
              setNotice({ kind: "err", text: result.error.message });
            }
          },
        );
        return;
      }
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
  // The newest card add/remove/update announced by the canvas SSE stream.
  // hostContext reads it at ask time, so the orb can say what just left even
  // when the canvas is now empty.
  const lastCardChangeRef = useRef<{
    op: string;
    title: string;
    summary: string;
    at: number;
  } | null>(null);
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

  // The body / pose / object-detection state and the hand
  // occlusion toggle live in useTrackers (use-trackers.ts),
  // called at the processing loops far below; the names
  // destructure back under their original identifiers
  // there.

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

  // The saved-still photo merge (lookPhotos, for
  // hydrating data-look-photo pieces) lives in useLook,
  // called after useCamera far below; it takes this
  // query's entries as a dep.

  // ---- Canvas memory wiring ----
  // Load the agent's saved canvas (slots + build log) once. The
  // saved slots come back onto the canvas if this session hasn't
  // built anything yet; the build log feeds every agent pass.
  const repairSweepDoneRef = useRef(false);
  const canvasMemory = useQuery({
    queryKey: ["canvasMemory"],
    // Light polling is the server->client bridge for delegated
    // imports: the coding agent writes slot files, the server
    // imports them into canvas memory, and this refetch is how
    // an already-open app sees them land (see the delegated-
    // import watcher effect below). Local server, tiny payload.
    refetchInterval: 15_000,
    queryFn: async () => {
      // Heal first: a saved script with a syntax error (one
      // missing closing brace is the classic) runs nothing at
      // all when restored — the piece renders, but every button
      // on it is dead and no error shows. The repair sweep
      // checks the saved canvas and dock windows server-side
      // and restores provably-missing braces before the slots
      // are loaded, so a game saved broken comes back working.
      if (!repairSweepDoneRef.current) {
        repairSweepDoneRef.current = true;
        try {
          await api.repairSavedScripts({});
        } catch {
          // Best-effort: a failed repair never blocks the load.
        }
      }
      return api.getCanvasMemory({});
    },
  });

  // Loud save failures, throttled per streak: the first failure of
  // each kind says so in a notice (the live canvas keeps working,
  // but a restart would lose the change); repeats stay quiet until
  // a save lands again. Every failure is console.error'd.
  const canvasSaveWarnedRef = useRef(false);
  const tabsSaveWarnedRef = useRef(false);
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
      canvasSaveWarnedRef.current = false;
      setCreations(data.creations);
    },
    onError: (e) => {
      console.error("Canvas memory save failed", e);
      if (!canvasSaveWarnedRef.current) {
        canvasSaveWarnedRef.current = true;
        setNotice({
          kind: "err",
          text: "Couldn't save the canvas memory — your window is still here, but it may not come back exactly as left after a restart. It retries on the next change.",
        });
      }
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

  // Server-change bridge: when canvas memory on the server
  // differs from what we last persisted/applied, another writer
  // changed the slots — a delegated import (final or mid-authoring
  // preview from the coding agent) landing via the SSE/refetch
  // below. Our own saves update lastPersistedRef first, so their
  // echo is a no-op here and local edits are never clobbered by
  // ordinary polls; only genuine external changes apply live.
  useEffect(() => {
    if (!memoryRestoredRef.current) return;
    const saved = canvasMemory.data?.slots;
    if (!saved) return;
    const last = lastPersistedRef.current;
    if (
      last &&
      last.html === saved.html &&
      last.css === saved.css &&
      last.js === saved.js
    ) {
      return;
    }
    lastPersistedRef.current = saved;
    setSlots(saved);
    if (canvasMemory.data?.creations) {
      setCreations(canvasMemory.data.creations);
    }
  }, [canvasMemory.data]);

  // SSE push of the same bridge: the server streams canvas-change
  // events (delegated imports/previews landing, saves from other
  // surfaces); each one just invalidates the memory query and the
  // effect above applies the difference. The 15s poll remains as a
  // fallback if the stream drops.
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    // Heartbeat watchdog: the server beats every 15s; an OPEN stream
    // silent for 45s+ is half-open (no FIN through the Serve proxy),
    // which EventSource cannot notice — replace it ourselves. The
    // 15s poll below remains the backstop for the memory query.
    let lastSeen = Date.now();
    const onCanvas = (event: Event) => {
      lastSeen = Date.now();
      void queryClient.invalidateQueries({ queryKey: ["canvasMemory"] });
      // The same stream feeds the avatar's observations: what landed
      // on the canvas (a card, a delegation) is exactly what a
      // bystander would notice.
      try {
        const { reason, card } = JSON.parse((event as MessageEvent).data) as {
          reason?: string;
          card?: { op?: string; title?: string; summary?: string };
        };
        if (reason === "delegated-import")
          emitObservation("task_done", "an OpenCode delegation finished and imported its build");
        else if (reason === "delegated-preview")
          emitObservation("task_delegated", "an OpenCode delegation is building something");
        else if (reason === "save") {
          if (card) {
            const op =
              card.op === "added"
                ? "card_added"
                : card.op === "removed"
                  ? "card_removed"
                  : "card_updated";
            const verb =
              card.op === "added"
                ? "added"
                : card.op === "removed"
                  ? "removed"
                  : "changed";
            const title = (card.title ?? "").trim() || "card";
            const summary = (card.summary ?? "").trim();
            lastCardChangeRef.current = {
              op: card.op ?? "updated",
              title,
              summary,
              at: Date.now(),
            };
            emitObservation(
              op,
              `card ${verb}: “${title}”${
                summary && summary !== title ? ` — ${summary}` : ""
              }`,
            );
          } else {
            emitObservation("card_updated", "the canvas card changed");
          }
        }
      } catch {}
    };
    const attach = (s: EventSource) => {
      s.addEventListener("heartbeat", () => {
        lastSeen = Date.now();
      });
      s.addEventListener("canvas", onCanvas);
    };
    let source = new EventSource("/events/canvas");
    attach(source);
    const watchdog = window.setInterval(() => {
      if (
        source.readyState === EventSource.OPEN &&
        Date.now() - lastSeen > 45_000
      ) {
        source.close();
        lastSeen = Date.now();
        source = new EventSource("/events/canvas");
        attach(source);
      }
    }, 5_000);
    return () => {
      window.clearInterval(watchdog);
      source.close();
    };
  }, [queryClient]);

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
    () =>
      creationsRef.current
        .slice(0, 10)
        .map((c) => c.summary.slice(0, 300)),
    [],
  );

  // ---- The orb dock (slot machine) ----
  // The dock — open/close, its two lists (saved windows and
  // the general-purpose library), swipe-up orb/tool flip,
  // drag-to-save, restore, thumbnails, the linked window's
  // auto-sync — lives in useDock (use-dock.ts), extracted
  // verbatim from here in the 2026-12-14 cleanup. The hook is
  // called at the exact spot its section sat, so hook and
  // effect order are unchanged; the names come back under
  // their original identifiers for everything below.
  const dockApi = useDock({
    slots,
    slotsRef,
    setSlots,
    canvasMemoryData: canvasMemory.data,
    linkedDockIdRef,
    viewScalePct,
    resetView,
    introDone,
    setNotice,
    tabsApiRef,
    explicitEmptySaveRef,
    persistSlots,
    creationsRef,
    voiceOnRef,
  });
  const {
    dockOpen,
    dockMode,
    setDockMode,
    setMiniDrag,
    miniDragRef,
    allDockEntries,
    dockWindows,
    libraryWindows,
    dockHasWindow,
    restoredNameRef,
    linkedDockRef,
    linkedDock,
    dockSyncedRef,
    setDockLink,
    dockRelinkRef,
    windowIsIcon,
    setWindowIsIcon,
    setWindowDraggingRef,
    closeDock,
    toggleDockChip,
    dockWindowName,
    saveWindowToDock,
    restoreDockWindow,
    applyDockResult,
  } = dockApi;
  const dockOpenRef = useRef(dockOpen);
  dockOpenRef.current = dockOpen;
  const dockModeRef = useRef(dockMode);
  dockModeRef.current = dockMode;

  // ---- The shell layout document (the UI Manager's composition) ----
  // One stored document over the surfaces' layout state: page, transcript
  // and canvas visibility, terminal mode/font/folder, dock list mode, and
  // the avatar's skin/scale/mute. Menu and chip arrangements keep their own
  // documents. localStorage values remain the instant-paint cache and
  // migrate up on first read (like the chip spots); after that the server
  // document is the source and every setter below saves through one funnel.
  const shellLayoutQuery = useQuery({
    queryKey: ["shell-layout"],
    queryFn: () => api.getShellLayout({}),
  });
  // Overlay widgets: one shared query for the App-root layer AND the avatar's
  // hostContext (compact index via overlay-widget-index.ts). Immediate updates
  // come from invalidating this query on pass results/widget commands; the
  // 15s poll is only a backup for out-of-band changes.
  const overlayWidgetsQuery = useQuery({
    queryKey: ["overlayWidgets"],
    queryFn: () => api.listOverlayWidgets({}),
    refetchInterval: 15_000,
  });
  const overlayWidgets = overlayWidgetsQuery.data?.widgets ?? [];
  const overlayWidgetsRef = useRef<OverlayWidgetRecord[]>(overlayWidgets);
  overlayWidgetsRef.current = overlayWidgets;

  // Web Push notifications: permission is requested only from the Settings
  // toggle tap. Status is read from the browser (permission + subscription).
  const [pushStatus, setPushStatusState] = useState<{
    supported: boolean;
    permission: string;
    subscribed: boolean;
    configured: boolean;
    busy?: boolean;
  }>({
    supported: false,
    permission: "default",
    subscribed: false,
    configured: false,
  });
  const pushStatusRef = useRef(pushStatus);
  pushStatusRef.current = pushStatus;
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next = await readPushStatus();
      if (cancelled) return;
      setPushStatusState(next);
      if (next.permission === "granted") {
        const refreshed = await refreshPushSubscriptionIfGranted();
        if (cancelled) return;
        if (refreshed) {
          const again = await readPushStatus();
          if (!cancelled) setPushStatusState(again);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const togglePushNotifications = async () => {
    setPushStatusState((prev) => ({ ...prev, busy: true }));
    const wasSubscribed = pushStatusRef.current.subscribed;
    const result = wasSubscribed
      ? await disablePushNotifications()
      : await enablePushNotifications();
    if (!result.ok) {
      setNotice({ kind: "err", text: result.error });
    } else {
      setNotice({
        kind: "ok",
        text: wasSubscribed
          ? "Push notifications turned off for this device."
          : "Push notifications on for this device.",
      });
    }
    const next = await readPushStatus();
    setPushStatusState({ ...next, busy: false });
  };

  // Deep link from a push notification: /?approval=<id>&session=<id> opens
  // the manual OpenCode approval surface. Never auto-approves.
  const [approvalLink, setApprovalLink] = useState<ApprovalDeepLink | null>(
    () => {
      try {
        return readApprovalDeepLink();
      } catch {
        return null;
      }
    },
  );
  useEffect(() => {
    const sync = () => {
      try {
        setApprovalLink(readApprovalDeepLink());
      } catch {
        setApprovalLink(null);
      }
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const closeApprovals = useCallback(() => {
    setApprovalLink(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("approval");
      url.searchParams.delete("session");
      window.history.replaceState(
        {},
        "",
        url.pathname + url.search + url.hash,
      );
    } catch {}
  }, []);

  // Overlay-widget instance control for the avatar (explicit-ask only,
  // enforced by the avatar sanitizer): move, hide, show, resize, recolor,
  // remove-from-screen (hides; never deletes). The avatar never creates,
  // edits a definition, or erases a widget row — those stay with the Robot.
  const saveWidgetInstance = (
    widget: OverlayWidgetRecord,
    patch: { x?: number; y?: number; size?: number; color?: string },
  ) =>
    api.saveOverlayWidget({
      id: widget.id,
      name: widget.name,
      capabilityId: widget.capabilityId,
      slotsJson: widget.slotsJson,
      x: patch.x ?? widget.x,
      y: patch.y ?? widget.y,
      size: patch.size ?? widget.size,
      color: patch.color ?? widget.color,
      label: widget.label,
    });

  const resolveWidgetForCommand = (widgetId: string) => {
    const widget = findNamedOverlayWidget(overlayWidgetsRef.current, widgetId);
    if (!widget) {
      setNotice({
        kind: "err",
        text: `No overlay widget matches "${widgetId}" — nothing was changed.`,
      });
      return null;
    }
    return widget;
  };

  const widgetCommandHandlers: Record<
    WidgetCommandId,
    (widgetId: string, value?: string) => void
  > = {
    "widget.move": (widgetId, value) => {
      const widget = resolveWidgetForCommand(widgetId);
      if (!widget) return;
      const spot = value ? WIDGET_SPOT_POSITIONS[value] : undefined;
      if (!spot) {
        setNotice({
          kind: "err",
          text: `Unknown spot "${value ?? ""}" for a widget — use home, top-left, top-right, bottom-left, bottom-right, or center.`,
        });
        return;
      }
      void saveWidgetInstance(widget, spot)
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["overlayWidgets"] });
          setNotice({ kind: "ok", text: `Moved "${widget.name}" to ${value}.` });
        })
        .catch((err: unknown) =>
          setNotice({
            kind: "err",
            text: err instanceof Error ? err.message : "Couldn't move that widget.",
          }),
        );
    },
    "widget.hide": (widgetId) => {
      const widget = resolveWidgetForCommand(widgetId);
      if (!widget) return;
      void api
        .hideOverlayWidget({ id: widget.id, hidden: true })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["overlayWidgets"] });
          setNotice({
            kind: "ok",
            text: `Hid "${widget.name}" — the widget is kept, just hidden from the screen.`,
          });
        })
        .catch((err: unknown) =>
          setNotice({
            kind: "err",
            text: err instanceof Error ? err.message : "Couldn't hide that widget.",
          }),
        );
    },
    "widget.show": (widgetId) => {
      const widget = resolveWidgetForCommand(widgetId);
      if (!widget) return;
      void api
        .hideOverlayWidget({ id: widget.id, hidden: false })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["overlayWidgets"] });
          setNotice({ kind: "ok", text: `Showed "${widget.name}".` });
        })
        .catch((err: unknown) =>
          setNotice({
            kind: "err",
            text: err instanceof Error ? err.message : "Couldn't show that widget.",
          }),
        );
    },
    "widget.resize": (widgetId, value) => {
      const widget = resolveWidgetForCommand(widgetId);
      if (!widget) return;
      const size = value ? WIDGET_SIZE_BY_LABEL[value] : undefined;
      if (!size) {
        setNotice({
          kind: "err",
          text: `Unknown size "${value ?? ""}" for a widget — use tiny, small, normal, big, or huge.`,
        });
        return;
      }
      void saveWidgetInstance(widget, { size })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["overlayWidgets"] });
          setNotice({
            kind: "ok",
            text: `Resized "${widget.name}" to ${value}.`,
          });
        })
        .catch((err: unknown) =>
          setNotice({
            kind: "err",
            text: err instanceof Error ? err.message : "Couldn't resize that widget.",
          }),
        );
    },
    "widget.recolor": (widgetId, value) => {
      const widget = resolveWidgetForCommand(widgetId);
      if (!widget) return;
      const color = value ? WIDGET_COLOR_HEX[value] : undefined;
      if (!color) {
        setNotice({
          kind: "err",
          text: `Unknown color "${value ?? ""}" for a widget — use default, green, amber, pink, or blue.`,
        });
        return;
      }
      void saveWidgetInstance(widget, { color })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["overlayWidgets"] });
          setNotice({
            kind: "ok",
            text: `Recolored "${widget.name}" to ${value}.`,
          });
        })
        .catch((err: unknown) =>
          setNotice({
            kind: "err",
            text: err instanceof Error ? err.message : "Couldn't recolor that widget.",
          }),
        );
    },
    "widget.removeFromScreen": (widgetId) => {
      const widget = resolveWidgetForCommand(widgetId);
      if (!widget) return;
      // Remove-from-screen is hide, never delete: the row and its definition stay.
      void api
        .hideOverlayWidget({ id: widget.id, hidden: true })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["overlayWidgets"] });
          setNotice({
            kind: "ok",
            text: `Took "${widget.name}" off the screen (hidden — the widget is kept).`,
          });
        })
        .catch((err: unknown) =>
          setNotice({
            kind: "err",
            text: err instanceof Error ? err.message : "Couldn't remove that widget from the screen.",
          }),
        );
    },
  };
  const runWidgetCommandRef = useRef<
    (command: WidgetCommandId, widgetId: string, value?: string) => void
  >(() => {});
  runWidgetCommandRef.current = (command, widgetId, value) =>
    widgetCommandHandlers[command](widgetId, value);
  useEffect(() => {
    const onWidgetCommand = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          command?: unknown;
          widgetId?: unknown;
          value?: unknown;
        }>
      ).detail;
      if (typeof detail?.command !== "string") return;
      if (!widgetCommandMeta(detail.command)) return;
      runWidgetCommandRef.current(
        detail.command as WidgetCommandId,
        typeof detail.widgetId === "string" ? detail.widgetId : "",
        typeof detail.value === "string" ? detail.value : undefined,
      );
    };
    window.addEventListener(WIDGET_COMMAND_EVENT, onWidgetCommand);
    return () => window.removeEventListener(WIDGET_COMMAND_EVENT, onWidgetCommand);
  }, []);
  const saveShellLayoutMutation = useMutation({
    mutationFn: (doc: {
      chat?: { page?: "canvas" | "chat"; transcriptHidden?: boolean };
      canvas?: { hidden?: boolean };
      terminal?: {
        fullscreen?: boolean;
        termux?: boolean;
        fontSize?: number;
        cwd?: string;
      };
      dock?: { mode?: "windows" | "library" };
      avatar?: { skin?: SkinId; scale?: number; muted?: boolean };
      capabilities?: {
        placements?: CapabilityPlacement[];
        previewShells?: PreviewShellDeclaration[];
        chromePieces?: ChromePieceDeclaration[];
      };
    }) => api.saveShellLayout(doc),
    onSuccess: (data) => {
      queryClient.setQueryData(["shell-layout"], data);
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ["shell-layout"] });
    },
  });
  const saveShellLayoutMutateRef = useRef(saveShellLayoutMutation.mutate);
  saveShellLayoutMutateRef.current = saveShellLayoutMutation.mutate;
  const shellDocAppliedRef = useRef(false);
  // A capability-driven write saves explicitly and awaits the result, so the
  // generic state-change effect must skip that one render (no duplicate write).
  const skipShellAutoSaveRef = useRef(false);
  const shellCapabilityBusyRef = useRef(false);
  const runCanvasCommandRef = useRef<(id: CanvasCommandId) => void>(() => {});

  /** Apply one boolean shell state locally (through the existing handler),
   *  await its shell_layout save, and return a truthful ack or roll back on
   *  save failure. */
  const commitShellBoolean = async (opts: {
    prev: boolean;
    next: boolean;
    label: string;
    ledgerKey: string;
    apply: (next: boolean) => void;
    patch: (next: boolean) => {
      chat?: { page?: "canvas" | "chat"; transcriptHidden?: boolean };
      canvas?: { hidden?: boolean };
    };
    state: (next: boolean) => CapabilityState;
  }): Promise<CapabilityResult> => {
    if (opts.prev === opts.next) {
      return {
        ok: true,
        changed: false,
        state: opts.state(opts.next),
        ledger: {
          table: "shell_layout",
          key: opts.ledgerKey,
          persisted: true,
        },
      };
    }
    if (shellCapabilityBusyRef.current) {
      return {
        ok: false,
        error: {
          code: "busy",
          message: "Still saving the last change — try again.",
        },
      };
    }
    shellCapabilityBusyRef.current = true;
    skipShellAutoSaveRef.current = true;
    opts.apply(opts.next);
    try {
      await saveShellLayoutMutation.mutateAsync(opts.patch(opts.next));
      return {
        ok: true,
        changed: true,
        state: opts.state(opts.next),
        ledger: {
          table: "shell_layout",
          key: opts.ledgerKey,
          persisted: true,
        },
      };
    } catch (err) {
      skipShellAutoSaveRef.current = true;
      opts.apply(opts.prev);
      const message =
        err instanceof Error ? err.message : "Couldn't save the shell layout.";
      setNotice({
        kind: "err",
        text: `The ${opts.label} didn't change — saving failed: ${message}`,
      });
      return {
        ok: false,
        error: { code: "save-failed", message },
      };
    } finally {
      shellCapabilityBusyRef.current = false;
    }
  };

  const applyTranscriptHidden = async (
    hidden: boolean,
    activeAfter = !hidden,
  ): Promise<CapabilityResult> =>
    commitShellBoolean({
      prev: transcriptHiddenRef.current,
      next: hidden,
      label: "transcript",
      ledgerKey: "chat.transcriptHidden",
      apply: (next) => setTranscriptHidden(next),
      patch: (next) => ({ chat: { transcriptHidden: next } }),
      state: (next) => ({ active: activeAfter, transcriptHidden: next }),
    });
  applyTranscriptHiddenRef.current = applyTranscriptHidden;

  const applyChatPage = async (
    show: boolean,
    activeAfter = show,
  ): Promise<CapabilityResult> =>
    commitShellBoolean({
      prev: pageRef.current === "chat",
      next: show,
      label: "chat page",
      ledgerKey: "chat.page",
      apply: (next) =>
        chatCommandHandlers[next ? "chat.show" : "chat.hide"](),
      patch: (next) => ({ chat: { page: next ? "chat" : "canvas" } }),
      state: (next) => ({
        active: activeAfter,
        page: next ? "chat" : "canvas",
      }),
    });

  const applyCanvasHidden = async (
    hidden: boolean,
    activeAfter = !hidden,
  ): Promise<CapabilityResult> =>
    commitShellBoolean({
      prev: canvasHiddenRef.current,
      next: hidden,
      label: "canvas visibility",
      ledgerKey: "canvas.hidden",
      apply: (next) =>
        runCanvasCommandRef.current(next ? "canvas.hide" : "canvas.show"),
      patch: (next) => ({ canvas: { hidden: next } }),
      state: (next) => ({ active: activeAfter, hidden: next }),
    });

  const runSessionCapability = (
    prev: boolean,
    next: boolean,
    apply: () => void,
    ledgerKey: string,
  ): CapabilityResult => {
    if (prev !== next) apply();
    return {
      ok: true,
      changed: prev !== next,
      state: { active: true, value: next },
      ledger: { table: "session", key: ledgerKey, persisted: false },
    };
  };

  /** Batch-two targeted invoke: the descriptor's own target is always
   *  achieved by its existing handler, so `changed` is whether that
   *  target was already active, and the ack state is the post-invoke
   *  host truth (active true by construction, plus the family fields).
   *  Persistence stays with the existing handler/effect path; the
   *  ledger here only classifies it truthfully. */
  const runTargetedCapability = (opts: {
    prevActive: boolean;
    apply: () => void;
    state: CapabilityState;
    ledger: { table: string; key?: string; persisted: boolean };
  }): CapabilityResult => {
    if (!opts.prevActive) opts.apply();
    return {
      ok: true,
      changed: !opts.prevActive,
      state: opts.state,
      ledger: opts.ledger,
    };
  };

  useEffect(() => {
    const handlers: Record<
      string,
      () => CapabilityResult | Promise<CapabilityResult>
    > = {
      "transcript.show": async () =>
        (await chatCommandHandlers["transcript.show"]()) ?? {
          ok: true,
          changed: false,
        },
      "transcript.hide": async () =>
        (await chatCommandHandlers["transcript.hide"]()) ?? {
          ok: true,
          changed: false,
        },
      "transcript.toggle": async () =>
        (await chatCommandHandlers["transcript.toggle"]()) ?? {
          ok: true,
          changed: false,
        },
      "chat.show": () => applyChatPage(true, true),
      "chat.hide": () => applyChatPage(false, true),
      "canvas.show": () => applyCanvasHidden(false, true),
      "canvas.hide": () => applyCanvasHidden(true, true),
      "menu.open": () =>
        runSessionCapability(
          menuOpenRef.current,
          true,
          () => menuCommandHandlers["menu.open"](),
          "menuOpen",
        ),
      "menu.close": () =>
        runSessionCapability(
          menuOpenRef.current,
          false,
          () => menuCommandHandlers["menu.close"](),
          "menuOpen",
        ),
      "panels.show": () =>
        runSessionCapability(
          deckOpenRef.current,
          true,
          () => menuCommandHandlers["panels.show"](),
          "deckOpen",
        ),
      "panels.hide": () =>
        runSessionCapability(
          deckOpenRef.current,
          false,
          () => menuCommandHandlers["panels.hide"](),
          "deckOpen",
        ),
      // Batch six: Saved captures / History open/close pairs through the
      // overlay command handlers (existing setShowCaptures/setShowHistory).
      "captures.open": () =>
        runSessionCapability(
          showCapturesRef.current,
          true,
          () => overlayCommandHandlers["captures.open"](),
          "showCaptures",
        ),
      "captures.close": () =>
        runSessionCapability(
          showCapturesRef.current,
          false,
          () => overlayCommandHandlers["captures.close"](),
          "showCaptures",
        ),
      "history.open": () =>
        runSessionCapability(
          showHistoryRef.current,
          true,
          () => overlayCommandHandlers["history.open"](),
          "showHistory",
        ),
      "history.close": () =>
        runSessionCapability(
          showHistoryRef.current,
          false,
          () => overlayCommandHandlers["history.close"](),
          "showHistory",
        ),
      // Batch seven: stop-direction singles only (no on/enable counterparts).
      "tracking.handOcclusionOff": () =>
        runTargetedCapability({
          prevActive: handOcclusionRef.current === false,
          apply: () => runCameraCommand("tracking.handOcclusionOff"),
          state: { active: true, handOcclusion: false },
          ledger: {
            table: "session",
            key: "handOcclusion",
            persisted: false,
          },
        }),
      "tracking.autoLabelOff": () =>
        runTargetedCapability({
          prevActive: autoLabelOnRef.current === false,
          apply: () => runCameraCommand("tracking.autoLabelOff"),
          state: { active: true, autoLabelOn: false },
          ledger: { table: "session", key: "autoLabelOn", persisted: false },
        }),
      "voice.canvasOff": () =>
        runTargetedCapability({
          prevActive: voiceOnRef.current === false,
          apply: () => voiceCommandHandlers["voice.canvasOff"](),
          state: { active: true, voiceOn: false },
          ledger: { table: "session", key: "voiceOn", persisted: false },
        }),
      "voice.chatOff": () =>
        runTargetedCapability({
          prevActive: chatAudioOnRef.current === false,
          apply: () => voiceCommandHandlers["voice.chatOff"](),
          state: { active: true, chatAudioOn: false },
          ledger: { table: "session", key: "chatAudioOn", persisted: false },
        }),
      // Batch nine: feed pause/resume pair over the existing running setter.
      // Explicit off-feed rule: with source === "none" both descriptors are
      // inactive and invoking either is an honest no-op — it never wakes the
      // camera or starts a feed.
      "feed.pause": () => {
        if (sourceRef.current === "none") {
          return {
            ok: true,
            changed: false,
            state: {
              active: false,
              feedAvailable: false,
              running: runningRef.current,
            },
            ledger: { table: "session", key: "running", persisted: false },
          };
        }
        return runTargetedCapability({
          prevActive: runningRef.current === false,
          apply: () => feedCommandHandlers["feed.pause"](),
          state: { active: true, feedAvailable: true, running: false },
          ledger: { table: "session", key: "running", persisted: false },
        });
      },
      "feed.resume": () => {
        if (sourceRef.current === "none") {
          return {
            ok: true,
            changed: false,
            state: {
              active: false,
              feedAvailable: false,
              running: runningRef.current,
            },
            ledger: { table: "session", key: "running", persisted: false },
          };
        }
        return runTargetedCapability({
          prevActive: runningRef.current === true,
          apply: () => feedCommandHandlers["feed.resume"](),
          state: { active: true, feedAvailable: true, running: true },
          ledger: { table: "session", key: "running", persisted: false },
        });
      },
      // Batch eight: paired session toggles over existing setters.
      "clipboard.on": () =>
        runSessionCapability(
          canvasClipboardOnRef.current,
          true,
          () => clipboardCommandHandlers["clipboard.on"](),
          "canvasClipboardOn",
        ),
      "clipboard.off": () =>
        runSessionCapability(
          canvasClipboardOnRef.current,
          false,
          () => clipboardCommandHandlers["clipboard.off"](),
          "canvasClipboardOn",
        ),
      "chatmap.show": () =>
        runSessionCapability(
          chatMapOpenRef.current,
          true,
          () => chatmapCommandHandlers["chatmap.show"](),
          "chatMapOpen",
        ),
      "chatmap.hide": () =>
        runSessionCapability(
          chatMapOpenRef.current,
          false,
          () => chatmapCommandHandlers["chatmap.hide"](),
          "chatMapOpen",
        ),
      // User-only avatar mute pair: USER_ONLY_PERMISSION in the catalog means
      // only caller "user" reaches these; the shell_layout ledger persists it.
      "avatar.muteOn": () =>
        runTargetedCapability({
          prevActive: avatarMutedRef.current === true,
          apply: () => avatarMuteCommandHandlers["avatar.muteOn"](),
          state: { active: true, avatarMuted: true },
          ledger: {
            table: "shell_layout",
            key: "avatar.muted",
            persisted: true,
          },
        }),
      "avatar.muteOff": () =>
        runTargetedCapability({
          prevActive: avatarMutedRef.current === false,
          apply: () => avatarMuteCommandHandlers["avatar.muteOff"](),
          state: { active: true, avatarMuted: false },
          ledger: {
            table: "shell_layout",
            key: "avatar.muted",
            persisted: true,
          },
        }),
      "inputbar.hide": () =>
        runSessionCapability(
          inputBarHiddenRef.current,
          true,
          () => inputBarCommandHandlers["inputbar.hide"](),
          "inputBarHidden",
        ),
      "inputbar.show": () =>
        runSessionCapability(
          inputBarHiddenRef.current,
          false,
          () => inputBarCommandHandlers["inputbar.show"](),
          "inputBarHidden",
        ),
      "preview.terminal.open": () =>
        runTargetedCapability({
          prevActive: terminalPreviewOpenRef.current,
          apply: () => previewCommandHandlers["preview.terminal.open"](),
          state: { active: true, open: true },
          ledger: {
            table: "session",
            key: "terminalPreviewOpen",
            persisted: false,
          },
        }),
      "preview.terminal.close": () =>
        runTargetedCapability({
          prevActive: !terminalPreviewOpenRef.current,
          apply: () => previewCommandHandlers["preview.terminal.close"](),
          state: { active: true, open: false },
          ledger: {
            table: "session",
            key: "terminalPreviewOpen",
            persisted: false,
          },
        }),
      "preview.chat.open": () =>
        runTargetedCapability({
          prevActive: chatPreviewOpenRef.current,
          apply: () => previewCommandHandlers["preview.chat.open"](),
          state: { active: true, open: true },
          ledger: {
            table: "session",
            key: "chatPreviewOpen",
            persisted: false,
          },
        }),
      "preview.chat.close": () =>
        runTargetedCapability({
          prevActive: !chatPreviewOpenRef.current,
          apply: () => previewCommandHandlers["preview.chat.close"](),
          state: { active: true, open: false },
          ledger: {
            table: "session",
            key: "chatPreviewOpen",
            persisted: false,
          },
        }),
      "preview.camera.open": () =>
        runTargetedCapability({
          prevActive: cameraPreviewOpenRef.current,
          apply: () => previewCommandHandlers["preview.camera.open"](),
          state: { active: true, open: true },
          ledger: {
            table: "session",
            key: "cameraPreviewOpen",
            persisted: false,
          },
        }),
      "preview.camera.close": () =>
        runTargetedCapability({
          prevActive: !cameraPreviewOpenRef.current,
          apply: () => previewCommandHandlers["preview.camera.close"](),
          state: { active: true, open: false },
          ledger: {
            table: "session",
            key: "cameraPreviewOpen",
            persisted: false,
          },
        }),
      "basket.tray.hide": () =>
        runTargetedCapability({
          prevActive: chipBasketTrayHiddenRef.current,
          apply: () => basketCommandHandlers["basket.tray.hide"](),
          state: { active: true, trayHidden: true },
          ledger: {
            table: "chip_arrangement",
            key: "trayHidden",
            persisted: true,
          },
        }),
      "basket.tray.show": () =>
        runTargetedCapability({
          prevActive: !chipBasketTrayHiddenRef.current,
          apply: () => basketCommandHandlers["basket.tray.show"](),
          state: { active: true, trayHidden: false },
          ledger: {
            table: "chip_arrangement",
            key: "trayHidden",
            persisted: true,
          },
        }),
      "dock.open": () =>
        runTargetedCapability({
          prevActive: dockOpenRef.current,
          apply: () => dispatchDockCommand("dock.open"),
          state: { active: true, dockOpen: true, mode: dockModeRef.current },
          ledger: { table: "session", key: "dockOpen", persisted: false },
        }),
      "dock.close": () =>
        runTargetedCapability({
          prevActive: !dockOpenRef.current,
          apply: () => dispatchDockCommand("dock.close"),
          state: { active: true, dockOpen: false, mode: dockModeRef.current },
          ledger: { table: "session", key: "dockOpen", persisted: false },
        }),
      "dock.library": () =>
        runTargetedCapability({
          prevActive:
            dockOpenRef.current && dockModeRef.current === "library",
          apply: () => dispatchDockCommand("dock.library"),
          state: { active: true, dockOpen: true, mode: "library" },
          ledger: { table: "shell_layout", key: "dock.mode", persisted: true },
        }),
      "dock.windows": () =>
        runTargetedCapability({
          prevActive:
            dockOpenRef.current && dockModeRef.current === "windows",
          apply: () => dispatchDockCommand("dock.windows"),
          state: { active: true, dockOpen: true, mode: "windows" },
          ledger: { table: "shell_layout", key: "dock.mode", persisted: true },
        }),
      "terminal.show": () =>
        runTargetedCapability({
          prevActive: terminalOpenRef.current,
          apply: () => openTerminalSurface(),
          state: { active: true, windowOpen: true },
          ledger: { table: "session", key: "terminalOpen", persisted: false },
        }),
      "terminal.putAway": () =>
        runTargetedCapability({
          prevActive: !terminalOpenRef.current,
          apply: () => putTerminalAway(),
          state: { active: true, windowOpen: false },
          ledger: { table: "session", key: "terminalOpen", persisted: false },
        }),
      // Batch four: stop-direction only. tracking.off stops the
      // watching layer through the same camera-command handler the
      // chip/voice/pass orders use (applyTrackingOrder("off") inside
      // runCameraCommand) — it never starts a tracker or the camera.
      "tracking.off": () =>
        runTargetedCapability({
          prevActive: activeTrackerRef.current === "off",
          apply: () => runCameraCommand("tracking.off"),
          state: { active: true, activeTracker: "off" },
          ledger: {
            table: "session",
            key: "activeTracker",
            persisted: false,
          },
        }),
      // camera.flashOff awaits the existing torch handler and reads
      // the torch back, so a failed/unsupported constraint reports
      // changed:false with the flash still on instead of a false ack.
      // Already off (or no camera running) is a truthful no-op. This
      // path never starts the camera — setTorch only touches a live
      // track, exactly like the menu row.
      "camera.flashOff": async (): Promise<CapabilityResult> => {
        const wasOn = torchOnRef.current;
        if (wasOn) await setTorch(false);
        const onNow = torchOnRef.current;
        return {
          ok: true,
          changed: wasOn && !onNow,
          state: { active: !onNow, torchOn: onNow },
          ledger: { table: "session", key: "torchOn", persisted: false },
        };
      },
    };
    const currentState = (): BuiltinHostState => ({
      transcriptHidden: transcriptHiddenRef.current,
      page: pageRef.current,
      canvasHidden: canvasHiddenRef.current,
      menuOpen: menuOpenRef.current,
      inputBarHidden: inputBarHiddenRef.current,
      previewTerminalOpen: terminalPreviewOpenRef.current,
      previewChatOpen: chatPreviewOpenRef.current,
      previewCameraOpen: cameraPreviewOpenRef.current,
      trayHidden: chipBasketTrayHiddenRef.current,
      dockOpen: dockOpenRef.current,
      dockMode: dockModeRef.current,
      terminalOpen: terminalOpenRef.current,
      activeTracker: activeTrackerRef.current,
      torchOn: torchOnRef.current,
      deckOpen: deckOpenRef.current,
      capturesOpen: showCapturesRef.current,
      historyOpen: showHistoryRef.current,
      handOcclusion: handOcclusionRef.current,
      autoLabelOn: autoLabelOnRef.current,
      voiceOn: voiceOnRef.current,
      chatAudioOn: chatAudioOnRef.current,
      canvasClipboardOn: canvasClipboardOnRef.current,
      chatMapOpen: chatMapOpenRef.current,
      feedAvailable: sourceRef.current !== "none",
      feedRunning: runningRef.current,
      avatarMuted: avatarMutedRef.current,
    });
    const descriptors = BUILTIN_CAPABILITY_SPECS.map((spec) =>
      defineCapability({
        id: spec.id,
        label: spec.label,
        params: spec.params,
        permission: spec.permission,
        stateSemantics: spec.stateSemantics,
        persistence: spec.ledger,
        ack: spec.ack,
        current: (): CapabilityState => {
          const snapshot = currentState();
          return {
            active: capabilityActive(spec, snapshot),
            ...(spec.family === "transcript"
              ? { transcriptHidden: snapshot.transcriptHidden }
              : spec.family === "chat"
                ? { page: snapshot.page }
                : spec.family === "canvas"
                  ? { hidden: snapshot.canvasHidden }
                  : spec.family === "menu"
                    ? { menuOpen: snapshot.menuOpen }
                    : spec.family === "preview-terminal"
                      ? { open: snapshot.previewTerminalOpen }
                      : spec.family === "preview-chat"
                        ? { open: snapshot.previewChatOpen }
                        : spec.family === "preview-camera"
                          ? { open: snapshot.previewCameraOpen }
                          : spec.family === "basket"
                            ? { trayHidden: snapshot.trayHidden }
                            : spec.family === "dock" ||
                                spec.family === "dock-library" ||
                                spec.family === "dock-windows"
                              ? {
                                  dockOpen: snapshot.dockOpen,
                                  mode: snapshot.dockMode,
                                }
                              : spec.family === "terminal-window"
                                ? { windowOpen: snapshot.terminalOpen }
                                : spec.family === "tracking"
                                  ? { activeTracker: snapshot.activeTracker }
                                  : spec.family === "camera-flash"
                                    ? { torchOn: snapshot.torchOn }
                                    : spec.family === "panels"
                                      ? { deckOpen: snapshot.deckOpen }
                                      : spec.family === "saved-captures"
                                        ? { open: snapshot.capturesOpen }
                                        : spec.family === "history"
                                          ? { open: snapshot.historyOpen }
                                          : spec.family === "hand-occlusion"
                                            ? {
                                                handOcclusion:
                                                  snapshot.handOcclusion,
                                              }
                                            : spec.family === "auto-label"
                                              ? {
                                                  autoLabelOn:
                                                    snapshot.autoLabelOn,
                                                }
                                              : spec.family === "voice-canvas"
                                                ? {
                                                    voiceOn: snapshot.voiceOn,
                                                  }
                                                : spec.family === "voice-chat"
                                                  ? {
                                                      chatAudioOn:
                                                        snapshot.chatAudioOn,
                                                    }
                                                  : spec.family === "feed"
                                                    ? {
                                                        feedAvailable:
                                                          snapshot.feedAvailable,
                                                        running:
                                                          snapshot.feedRunning,
                                                      }
                                                    : spec.family ===
                                                        "avatar-mute"
                                                      ? {
                                                          avatarMuted:
                                                            snapshot.avatarMuted,
                                                        }
                                                      : spec.family ===
                                                        "canvas-clipboard"
                                                    ? {
                                                        canvasClipboardOn:
                                                          snapshot.canvasClipboardOn,
                                                      }
                                                    : spec.family === "chat-map"
                                                      ? {
                                                          chatMapOpen:
                                                            snapshot.chatMapOpen,
                                                        }
                                                      : {
                                                          hidden:
                                                            snapshot.inputBarHidden,
                                                        }),
          };
        },
        invoke: async () => {
          const handler = handlers[spec.id];
          if (!handler) {
            return {
              ok: false,
              error: {
                code: "no-handler",
                message: `No host handler for ${spec.id}.`,
              },
            };
          }
          return await handler();
        },
      }),
    );
    for (const descriptor of descriptors) registerCapability(descriptor);
    return () => {
      for (const descriptor of descriptors) unregisterCapability(descriptor);
    };
  }, []);
  const assembleShellLayout = useCallback(() => {
    const lsNum = (key: string): number | undefined => {
      try {
        const v = Number(window.localStorage.getItem(key));
        return Number.isFinite(v) && v !== 0 ? v : undefined;
      } catch {
        return undefined;
      }
    };
    const lsStr = (key: string): string | undefined => {
      try {
        return window.localStorage.getItem(key) ?? undefined;
      } catch {
        return undefined;
      }
    };
    return {
      chat: { page, transcriptHidden },
      canvas: { hidden: canvasHidden },
      terminal: {
        fullscreen: terminalFullscreen,
        termux: terminalTermux,
        fontSize: lsNum("interface-robot.terminal-font-size") ?? 13,
        cwd: lsStr("interface-robot.terminal-cwd") ?? "",
      },
      dock: { mode: dockMode },
      avatar: {
        skin: avatarSkin,
        scale: lsNum("interface-robot-avatar-scale") ?? 1,
        muted: avatarMuted,
      },
    };
  }, [
    page,
    transcriptHidden,
    canvasHidden,
    terminalFullscreen,
    terminalTermux,
    dockMode,
    avatarSkin,
    avatarMuted,
  ]);
  useEffect(() => {
    const doc = shellLayoutQuery.data;
    if (!doc || shellDocAppliedRef.current) return;
    shellDocAppliedRef.current = true;
    if (!doc.stored) {
      // Nothing stored yet: migrate this device's current values up.
      setCapabilityPlacements(doc.capabilities.placements);
      lastSavedPlacementsRef.current = JSON.stringify(
        doc.capabilities.placements,
      );
      capabilityPlacementsLoadedRef.current = true;
      saveShellLayoutMutateRef.current({
        ...assembleShellLayout(),
        capabilities: { placements: doc.capabilities.placements },
      });
      return;
    }
    if (doc.chat.page === "chat") showChatPage();
    else showCanvasPage();
    setTranscriptHidden(doc.chat.transcriptHidden);
    setCapabilityPlacements(doc.capabilities.placements);
    lastSavedPlacementsRef.current = JSON.stringify(
      doc.capabilities.placements,
    );
    capabilityPlacementsLoadedRef.current = true;
    setCanvasHidden(doc.canvas.hidden);
    setTerminalFullscreen(doc.terminal.fullscreen);
    setTerminalTermux(doc.terminal.termux);
    setDockMode(doc.dock.mode);
    setAvatarMuted(doc.avatar.muted);
    if (doc.avatar.skin !== avatarSkin) {
      try {
        window.dispatchEvent(
          new CustomEvent("interface-robot:set-avatar-skin", {
            detail: doc.avatar.skin,
          }),
        );
      } catch {}
    }
    try {
      window.localStorage.setItem(
        "interface-robot.terminal-font-size",
        String(doc.terminal.fontSize),
      );
      window.localStorage.setItem("interface-robot.terminal-cwd", doc.terminal.cwd);
      window.localStorage.setItem(
        "interface-robot-avatar-scale",
        String(doc.avatar.scale),
      );
    } catch {}
    // Live-apply the doc scale too (the orb otherwise only reads
    // localStorage at mount): plain number detail = adopt silently.
    try {
      window.dispatchEvent(
        new CustomEvent("interface-robot:set-avatar-scale", {
          detail: doc.avatar.scale,
        }),
      );
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shellLayoutQuery.data]);
  useEffect(() => {
    if (!shellDocAppliedRef.current) return;
    if (skipShellAutoSaveRef.current) {
      skipShellAutoSaveRef.current = false;
      return;
    }
    saveShellLayoutMutateRef.current(assembleShellLayout());
  }, [
    assembleShellLayout,
    page,
    transcriptHidden,
    canvasHidden,
    terminalFullscreen,
    terminalTermux,
    dockMode,
    avatarSkin,
    avatarMuted,
  ]);
  // Capability placements persist on their own path: a generic shell save
  // (transcript, canvas, terminal, dock, avatar) never rewrites placements,
  // so a stale tab cannot resurrect a placement that another client removed.
  useEffect(() => {
    if (!capabilityPlacementsLoadedRef.current) return;
    const serialized = JSON.stringify(capabilityPlacements);
    if (serialized === lastSavedPlacementsRef.current) return;
    lastSavedPlacementsRef.current = serialized;
    saveShellLayoutMutateRef.current({
      capabilities: { placements: capabilityPlacements },
    });
  }, [capabilityPlacements]);

  /** The one way app-side code raises, switches, or puts away the
   *  dock: the dispatch seam (dock-commands) useDock listens on.
   *  Layout orders, typed/voice commands, and menu rows all land
   *  here, so "put the dock on the library list" visibly opens it
   *  there — merely storing the mode read as nothing happening.
   *  (Chip taps, boot restore, and the settings mode picker keep
   *  their direct setters: they change the mode without opening.) */
  const dispatchDockCommand = (command: DockCommandId) => {
    try {
      window.dispatchEvent(
        new CustomEvent(DOCK_COMMAND_EVENT, { detail: { command } }),
      );
    } catch {}
  };

  /** Carry out a pass's layout order: apply it to the live shell state
   *  first (page, visibility, modes, dock list, skin), then persist the
   *  order itself through the shell funnel. avatar.muted is deliberately
   *  ignored even if a stray sender includes it — the mute is the
   *  user's switch alone. */
  const applyLayoutResult = useCallback(
    (data: {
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
        avatar?: { skin?: SkinId; scale?: number };
        chromePieces?: unknown[];
      } | null;
    }) => {
      const order = data.layout;
      if (!order) return;
      const { chromePieces: rawChromePieces, ...shellOrder } = order;
      const cleanedChrome =
        rawChromePieces !== undefined
          ? normalizeChromePieceDeclarations(rawChromePieces)
          : undefined;
      if (order.chat?.page === "chat") showChatPage();
      else if (order.chat?.page === "canvas") showCanvasPage();
      if (order.chat?.transcriptHidden !== undefined) {
        setTranscriptHidden(order.chat.transcriptHidden);
      }
      if (order.canvas?.hidden !== undefined) {
        setCanvasHidden(order.canvas.hidden);
      }
      if (order.terminal?.fullscreen !== undefined) {
        setTerminalFullscreen(order.terminal.fullscreen);
      }
      if (order.terminal?.termux !== undefined) {
        setTerminalTermux(order.terminal.termux);
      }
      if (order.dock?.mode === "library") dispatchDockCommand("dock.library");
      else if (order.dock?.mode === "windows") dispatchDockCommand("dock.windows");
      if (order.avatar?.skin && order.avatar.skin !== avatarSkin) {
        try {
          window.dispatchEvent(
            new CustomEvent("interface-robot:set-avatar-skin", {
              detail: order.avatar.skin,
            }),
          );
        } catch {}
      }
      try {
        if (order.terminal?.fontSize !== undefined) {
          window.localStorage.setItem(
            "interface-robot.terminal-font-size",
            String(order.terminal.fontSize),
          );
        }
        if (order.terminal?.cwd !== undefined) {
          window.localStorage.setItem(
            "interface-robot.terminal-cwd",
            order.terminal.cwd,
          );
        }
        if (order.avatar?.scale !== undefined) {
          window.localStorage.setItem(
            "interface-robot-avatar-scale",
            String(order.avatar.scale),
          );
          // Live-apply on the mounted orb (bubble announcement: an
          // agent order resizing itself is worth a word), not just
          // persist for the next mount.
          try {
            window.dispatchEvent(
              new CustomEvent("interface-robot:set-avatar-scale", {
                detail: { scale: order.avatar.scale, announce: "bubble" },
              }),
            );
          } catch {}
        }
      } catch {}
      if (
        cleanedChrome?.some((decl) => decl.kind === "inputbar") &&
        inputBarColorRef.current !== null
      ) {
        setInputBarColor(null);
        saveChipArrangementMutateRef.current({ inputBar: { color: null } });
      }
      saveShellLayoutMutateRef.current({
        ...shellOrder,
        ...(cleanedChrome && cleanedChrome.length > 0
          ? { capabilities: { chromePieces: cleanedChrome } }
          : {}),
      });
    },
    [showChatPage, showCanvasPage, avatarSkin],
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
  // The library result loop: the last operated app's reported line,
  // held until the next instructed pass carries it to the brain
  // (consumed once by usePasses' takeLibraryResult). Without this
  // the exec line died in the notice banner and the model narrated
  // results it never saw.
  const lastLibraryResultRef = useRef<string | null>(null);
  const takeLibraryResult = useCallback((): string | null => {
    const v = lastLibraryResultRef.current;
    lastLibraryResultRef.current = null;
    return v;
  }, []);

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
          onDone: (line) => {
            lastLibraryResultRef.current =
              `${execAction.appId}.${execAction.op} -> ${line ?? ""}`.slice(
                0,
                2000,
              );
            // Responses the user asked for (a calculation, a read)
            // are spoken from the app's own line, same turn — the
            // pass's narration only ever promised the app was on it.
            if (
              voiceOnRef.current &&
              line &&
              (execAction.op === "calculate" || execAction.op === "read")
            ) {
              speakVoice(line);
            }
          },
          onFail: () => {
            lastLibraryResultRef.current =
              `${execAction.appId}.${execAction.op} -> failed: the app didn't come up, so nothing ran.`.slice(
                0,
                2000,
              );
          },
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

  /** The terminal channel's landing (see terminalLines in
   *  actions/terminal.ts): the server already executed the
   *  action under the approval gates. The robot works in its
   *  tabs whether or not the window is up — the view belongs
   *  to the user — so this only marks chip activity, focuses
   *  the tab the action ran in for the next open, and refreshes
   *  the session list (an executed `open` adds a tab).
   *  Refused/absent actions land null and mark nothing. */
  const applyTerminalResult = useCallback(
    (data: {
      terminalAction?: {
        op: string;
        id?: string;
        text?: string;
        submit?: boolean;
        command?: string;
        title?: string;
      } | null;
    }) => {
      if (!data.terminalAction) return;
      if (
        data.terminalAction.op === "write" &&
        data.terminalAction.id &&
        data.terminalAction.text
      ) {
        const knownTitle =
          terminalSessionsQuery.data?.sessions.find(
            (s) => s.id === data.terminalAction!.id,
          )?.title ?? "terminal";
        registerTerminalTask(
          data.terminalAction.id,
          knownTitle,
          data.terminalAction.text,
        );
      }
      setTerminalActivity(true);
      void queryClient.invalidateQueries({
        queryKey: ["terminal-sessions"],
      });
    },
    [queryClient, registerTerminalTask, terminalSessionsQuery.data],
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
    onSuccess: () => {
      tabsSaveWarnedRef.current = false;
    },
    onError: (e) => {
      console.error("Canvas tabs save failed", e);
      if (!tabsSaveWarnedRef.current) {
        tabsSaveWarnedRef.current = true;
        setNotice({
          kind: "err",
          text: "Couldn't save the open tabs — the strip keeps working here, but tabs may not all come back after a restart. It retries on the next tab change.",
        });
      }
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

  /** Clear the canvas (the menu's Clear overlay row and the canvas.clear
   *  command share this one path): close the active tab, or empty the
   *  slots explicitly when no tab is up. */
  const clearOverlay = useCallback(() => {
    if (!closeActiveTab()) {
      explicitEmptySaveRef.current = true;
      setSlots(EMPTY_SLOTS);
    }
  }, [closeActiveTab]);

  // The canvas dispatch seam: show/hide/toggle/clear by command id, the
  // same CustomEvent shape the terminal and dock seams use. The App owns
  // the hidden flag, so this handler record lives here, always mounted.
  // One handler per registry id (CanvasCommandId derives from
  // CANVAS_COMMANDS): a registry row without a handler here is a compile
  // error, not a silent no-op behind the meta gate.
  const canvasCommandHandlers: Record<CanvasCommandId, () => void> = {
    "canvas.show": () => setCanvasHidden(false),
    "canvas.hide": () => setCanvasHidden(true),
    "canvas.toggle": () => setCanvasHidden((v) => !v),
    "canvas.clear": () => clearOverlay(),
  };
  runCanvasCommandRef.current = (id) => canvasCommandHandlers[id]();
  useEffect(() => {
    const onCanvasCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!canvasCommandMeta(detail.command)) return;
      runCanvasCommandRef.current(detail.command as CanvasCommandId);
    };
    window.addEventListener(CANVAS_COMMAND_EVENT, onCanvasCommand);
    return () => window.removeEventListener(CANVAS_COMMAND_EVENT, onCanvasCommand);
  }, []);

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

  // ---- Scene clearing for feed changes ----
  // A fresh feed (resetScene) and a stopped feed
  // (clearSceneOnStop) clear the scene state — tracks, live
  // labels, targeting, the tracking gate, offers, drawings,
  // body parts. That state belongs to sections still in
  // App(), so the clearing stays here and useCamera (called
  // below, where the source-control functions sat) invokes
  // it through deps at the exact seams it ran inline. The
  // tracker names it clears destructure from useTrackers
  // below that; the closures resolve them when they run.
  // setTrackingOn is not in the dependency arrays below:
  // the arrays evaluate before that destructure, and the
  // setter is a stable useCallback, so naming it changed
  // nothing.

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
  }, [setTargeting]);

  // The scene half of stopping the camera: stopCamera (in
  // useCamera) tears the feed down, then calls this — the
  // tracker / live / targeting / offer / zoom / drawings /
  // body clearing that used to run inline as stopCamera's
  // tail, verbatim, at the same seam (right after the torch
  // state clears). It stays here with resetScene because the
  // state it clears belongs to sections still in App().
  const clearSceneOnStop = useCallback(() => {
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
  }, [setTargeting]);

  // ---- Camera source control / feed lifecycle ----
  // The feed elements and stream, the source / facing /
  // torch / mirror-mode state, and the source-control
  // functions (start / stop / flip, flashlight, hide-feed,
  // the agent's camera orders, picked photo / simulated
  // video, pause / resume) live in useCamera
  // (use-camera.ts), extracted verbatim from here in the
  // 2026-12-14 cleanup. The hook is called at the exact spot
  // the source-control functions sat, so effect order is
  // unchanged; the names come back under their original
  // identifiers for everything below (and for the callbacks
  // above that read the feed refs when they run). The
  // tracker loops consume these refs and state through
  // useTrackers, called right below, the look action
  // through useLook between them, and the reaction
  // foundation through useReaction after that; the passes
  // live in usePasses and section analysis in useSections,
  // both beside the live loop far below.
  // resetScene / clearSceneOnStop above are the
  // scene-clearing deps: that state is still App()'s.
  const {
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
  } = useCamera({
    resetScene,
    clearSceneOnStop,
    setNotice,
    startCameraRef,
    prepareProofCameraRef,
    performLookRef,
  });
  // Ref mirror for capability current() (batch nine): live running state.
  // feedAvailable gates both feed descriptors on source !== "none".
  const runningRef = useRef(running);
  runningRef.current = running;

  // ---- General-chain watchdog ----
  // The watchdog and endChain sat beside the placement
  // mutation, far below; they moved up here verbatim
  // because useLook (called next) takes them as deps — a
  // look completing a chain step re-arms the step's
  // watchdog as its pass fires, and a failed look ends
  // the chain through endChain. They only ever needed
  // state declared above (the chain refs, the transcript
  // and narration setters, the voice and busy refs), and
  // the placement pass and step runner below call them
  // exactly as before.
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

  // ---- The look action ----
  // The hidden-camera look — its state (looking, the
  // autonomous pacing, the fresh stills, the opening host
  // beat), the foundation that hides the feed, wakes the
  // camera hidden when asked, snaps and saves one still,
  // and fires the recreation pass, the landing beats when
  // that pass returns or fails (scan ends, still named,
  // look-only camera back to sleep), and the spoken
  // triggers' matching — lives in useLook (use-look.ts),
  // extracted verbatim from here in the 2026-12-14
  // cleanup. The hook is called right after useCamera:
  // the foundation drives the camera through its refs and
  // functions as deps, and the reaction engine (called
  // next) consumes this hook's seam for its curious look.
  // The names come back under their original identifiers
  // for everything below — the scan sweep, the thinking
  // label, the perch robot, the eye chip and menu row,
  // and the placement pass's landing. The analyze / draw
  // / place passes live in usePasses, called beside the
  // live loop far below; a look fires its pass through
  // fireLookPassRef, filled in beside the mutation there.
  const {
    looking,
    lastAutonomousLookRef,
    lookHostShow,
    setLookHostShow,
    lookPhotos,
    requestLookAround,
    settleLookLanding,
    settleLookFailure,
  } = useLook({
    performLookRef,
    fireLookPassRef,
    capturesEntries: captures.data?.entries,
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
  });

  // ---- Cropping + the reaction foundation ----
  // cropRegion sat beside the zoom view, far below; it moved
  // up here verbatim because the reaction engine's naming
  // pass crops the noticed thing through it and useReaction
  // (called next) takes it as a dep — the same move setLive
  // made for the tracker switch below. It only ever needed
  // the feed refs and sizes, all live by here; the zoom view
  // and the ask paths below crop through it exactly as
  // before.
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

  // ---- The reaction foundation ----
  // The React setting, the NoticeWatcher wiring, the
  // noticed-thing handler, the naming pass, and the pending
  // bookkeeping live in useReaction (use-reaction.ts),
  // extracted verbatim from here in the 2026-12-14 cleanup.
  // The hook is called right after useCamera and before
  // useTrackers: it consumes useCamera's feed refs and state
  // as deps, and the tracker loop's noticing branch consumes
  // its seam (reactOn + noticeWatcherRef +
  // noticedHandlerRef) through useTrackers' deps, exactly as
  // it consumed the inline declarations. The names come back
  // under their original identifiers for everything below —
  // the menu's React toggle, the "react on/off" commands,
  // the busy gate beside the thinking label, and the perch
  // robot's reaction prop. The look action lives in
  // useLook (called above) and the analyze / draw / place
  // passes in usePasses; section analysis lives in
  // useSections beside the live loop far below. A curious
  // look fires through performLookRef, passed as a dep,
  // paced by useLook's lastAutonomousLookRef.
  const {
    reactOn,
    reactOnRef,
    setReactOn,
    reaction,
    setReaction,
    noticeWatcherRef,
    noticedHandlerRef,
    reactionBusyRef,
    flushPendingNoticeRef,
  } = useReaction({
    cropRegion,
    source,
    facing,
    mirrored,
    sourceRef,
    facingRef,
    feedHiddenRef,
    voiceOnRef,
    placeBusyRef,
    looking,
    performLookRef,
    lastAutonomousLookRef,
  });

  // The collapsed camera chip starts shut every time the stage
  // gains content or a feed starts — it never reopens expanded
  // on its own. (This effect sat beside the slots state; it
  // moved down here with the feed state it reads — `source`
  // is useCamera's now. It touches nothing else, so
  // registering after the sections between changes nothing.)
  useEffect(() => {
    setStartMenuOpen(false);
  }, [slots, source]);

  // ---- Live watching on/off ----
  // setLive sat beside toggleLive, far below; it moved up
  // here verbatim because the tracker switch (in
  // useTrackers, called next) drives it — switching to
  // Objects starts the live watching, switching away puts
  // it down — and takes it as a dep. Its state (liveMode,
  // labels, focus, narration, live error) is all declared
  // above; toggleLive stays below where it sat.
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

  // ---- Tracker loops + tracker mode ----
  // The object processing loop (detector-first, edge
  // fallback), the hand/face landmark loop, the full-body
  // pose loop, the hand-occlusion layer, the tracking gate
  // and active-tracker mode state (off / objects / hands /
  // body) with its switching implementation, and the state
  // those loops produce (tracks, body parts, pose,
  // statuses) live in useTrackers (use-trackers.ts),
  // extracted verbatim from here in the 2026-12-14 cleanup.
  // The hook is called at the exact spot the processing
  // loops sat, right after useCamera, so effect order is
  // unchanged; it consumes useCamera's feed refs and state
  // as deps, and the names come back under their original
  // identifiers for everything below (and for the callbacks
  // above that read them when they run). The look action
  // lives in useLook above and the analyze / draw / place
  // passes in usePasses, and section analysis lives in
  // useSections beside the live
  // loop far below; the object loop's noticing branch
  // reaches the reaction engine (useReaction, called above)
  // through the watcher / handler refs passed as deps.
  const {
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
  } = useTrackers({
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
  });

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

  // The crop helper moved up beside the useReaction call
  // (the naming pass crops through it); the zoom view
  // below re-crops through it exactly as before.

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

  // ---- The agent passes ----
  // The composite snapshot and payload builders, the
  // analyze / draw / place / remove mutations and their
  // landings, the chain execution, the show response's
  // intro / closing beats, the next-step offer, the
  // targeting applier, the quickReply fast lane, and
  // the place / remove wrappers live in usePasses
  // (use-passes.ts), extracted verbatim from here in
  // the 2026-12-14 cleanup. The hook is called at the
  // exact spot the live loop's snapshot helper sat,
  // after the overlay drawing effect and before the
  // live loop's own effect below, which stays here:
  // it stands down in sections mode through
  // useSections' analysisModeRef, called after it, so
  // the effect keeps its forward-closure seam and its
  // registration order. The names come back under
  // their original identifiers for everything below —
  // useSections' payload deps, the thinking label,
  // the command interpreter, the offer card, the
  // perch robot's show props — and for the closures
  // above that clear the offer or end a chain when
  // they run. A look still fires its recreation pass
  // through fireLookPassRef, filled in inside the
  // hook beside the placement mutation.
  const {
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
  } = usePasses({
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
  });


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

  // ---- Section analysis: the engine, meter, and pass ----
  // The sections mode and length setting, the capture /
  // readout status, the analyzeSection pass, the on-device
  // sound meter, and the capture engine live in useSections
  // (use-sections.ts), extracted verbatim from here in the
  // 2026-12-14 cleanup. The hook is called at the exact
  // spot the audio meter and engine sat, right after the
  // live loop's effect above, so the engine effect
  // registers in the same order it always did; the names
  // come back under their original identifiers for
  // everything below (the camera chip's sections toggle,
  // the Settings length timer, the section commands, the
  // status line) and for the live loop effect above, whose
  // sections stand-down reads analysisModeRef from its
  // closure when it runs. The analyze / draw / place
  // passes live in usePasses, called just above the live
  // loop effect, and the look action in useLook far
  // above; a finished
  // section's result lands through applyLivePassResult,
  // passed as a dep.
  const {
    analysisMode,
    analysisModeRef,
    sectionSecs,
    sectionSecsRef,
    setAnalysisMode,
    setSectionSecs,
    sectionCapture,
    sectionReadout,
  } = useSections({
    liveMode,
    running,
    trackingOn,
    source,
    sourceRef,
    facingRef,
    videoRef,
    captureFrame,
    buildTracksPayload,
    buildTargetingPayload,
    buildCameraState,
    applyLivePassResult,
    trackingOnRef,
    activeTrackerRef,
    liveBusyRef,
    liveFailRef,
    setLiveMode,
    setLiveError,
  });

  // setLive and the tracker switch that drives it: setLive
  // moved up beside the useTrackers call (the switch, in
  // use-trackers.ts, takes it as a dep), and the switch
  // implementation itself lives in useTrackers with the
  // gate / mode state it switches. toggleLive below still
  // works the whole watching state through applyTrackingOrder.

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

  // ---- The camera command dispatch (one vocabulary for chip, voice, seam) ----
  // Camera ids run through applyCameraAction (the pass-order handler, notices
  // included) — except flash, which stays on the direct setTorch path so a
  // voice "flashlight on" never starts the camera unasked. Tracker ids set
  // the active tracker; tracking ids work the gate. The avatar's camera
  // subset is camera.on/off only, behind the explicit-ask gate in the orb
  // sanitizer; lens/flash/feed-visibility/look/tracker ops stay with the
  // user and the charter-gated agent orders.
  const runCameraCommand = useCallback(
    (id: CameraCommandId) => {
      if (id === "camera.flashOn") {
        void setTorch(true);
        return;
      }
      if (id === "camera.flashOff") {
        void setTorch(false);
        return;
      }
      if (id.startsWith("tracker.")) {
        setActiveTracker(id.slice("tracker.".length) as "off" | "objects" | "hands" | "body");
        return;
      }
      if (id === "tracking.on") {
        applyTrackingOrder("on");
        return;
      }
      if (id === "tracking.off") {
        applyTrackingOrder("off");
        return;
      }
      if (id === "tracking.handOcclusionOff") {
        setHandOcclusion(false);
        return;
      }
      if (id === "tracking.autoLabelOff") {
        setAutoLabelOn(false);
        return;
      }
      const order = CAMERA_PASS_ORDER[id];
      if (order) void applyCameraAction(order);
    },
    [
      applyCameraAction,
      applyTrackingOrder,
      setActiveTracker,
      setAutoLabelOn,
      setHandOcclusion,
      setTorch,
    ],
  );
  const runCameraCommandRef = useRef(runCameraCommand);
  runCameraCommandRef.current = runCameraCommand;
  useEffect(() => {
    const onCameraCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!cameraCommandMeta(detail.command)) return;
      runCameraCommandRef.current(detail.command as CameraCommandId);
    };
    window.addEventListener(CAMERA_COMMAND_EVENT, onCameraCommand);
    return () => window.removeEventListener(CAMERA_COMMAND_EVENT, onCameraCommand);
  }, []);

  // Spoken replies on/off. Silent is the default (the orb is the one
  // voice on the page) and not persisted; turning on primes the shared
  // audio element from inside this tap so the next reply plays, and
  // turning off also silences a reply mid-playback.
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

  // Voice-reply stop commands (batch seven): canvas voice and chat voice off.
  // Stop-only — there are no voice.canvasOn / voice.chatOn commands.
  const voiceCommandHandlers: Record<VoiceCommandId, () => void> = {
    "voice.canvasOff": () => setVoice(false),
    "voice.chatOff": () => setChatAudio(false),
  };
  const runVoiceCommandRef = useRef<(id: VoiceCommandId) => void>(() => {});
  runVoiceCommandRef.current = (id) => voiceCommandHandlers[id]();
  useEffect(() => {
    const onVoiceCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!voiceCommandMeta(detail.command)) return;
      runVoiceCommandRef.current(detail.command as VoiceCommandId);
    };
    window.addEventListener(VOICE_COMMAND_EVENT, onVoiceCommand);
    return () => window.removeEventListener(VOICE_COMMAND_EVENT, onVoiceCommand);
  }, []);

  // Feed pause/resume command seam (batch nine). Off-feed is an honest
  // no-op: source === "none" returns before touching running/video and
  // never wakes the camera or starts a feed.
  const feedCommandHandlers: Record<FeedCommandId, () => void> = {
    "feed.pause": () => {
      if (sourceRef.current === "none") return;
      setRunningBoth(false);
    },
    "feed.resume": () => {
      if (sourceRef.current === "none") return;
      setRunningBoth(true);
    },
  };
  const runFeedCommandRef = useRef<(id: FeedCommandId) => void>(() => {});
  runFeedCommandRef.current = (id) => feedCommandHandlers[id]();
  useEffect(() => {
    const onFeedCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!feedCommandMeta(detail.command)) return;
      runFeedCommandRef.current(detail.command as FeedCommandId);
    };
    window.addEventListener(FEED_COMMAND_EVENT, onFeedCommand);
    return () => window.removeEventListener(FEED_COMMAND_EVENT, onFeedCommand);
  }, []);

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
    // Long-press a still finger on any non-interactive stage
    // surface (wallpaper included — onControl above counts those
    // as controls, so this gate is interactive-only): enter the
    // in-app Termux mode (full-viewport terminal + robot chip).
    // Moving, lifting, or a second finger cancels.
    if (pointers.size === 1 && !terminalModeRef.current) {
      const onInteractive = !!target.closest(
        "button, input, textarea, select, a, [data-touch]",
      );
      if (!onInteractive) {
        const timer = window.setTimeout(() => {
          termLongPressRef.current = null;
          enterTerminalMode();
        }, 850);
        termLongPressRef.current = {
          timer,
          x: e.clientX,
          y: e.clientY,
          id: e.pointerId,
        };
      }
    }
    if (pointers.size === 2) {
      // Second finger down: a pinch begins. Whatever the first
      // finger was starting (a tap, a pan) is cancelled.
      clearTermLongPress();
      tapRef.current = null;
      panRef.current = null;
      // While the terminal window is open canvas pinch is OFF:
      // two-finger touches belong to the terminal (selection,
      // scrolling), and a pinch starting there would zoom/pan
      // the canvas behind the user's back.
      const [a, b] = [...pointers.values()];
      if (a && b && !terminalOpen) {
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
    const lp = termLongPressRef.current;
    if (
      lp &&
      lp.id === e.pointerId &&
      Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 14
    ) {
      clearTermLongPress();
    }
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
        // Only a pinch SHRINKING toward the icon threshold peeks
        // the dock (the put-away path: below 60% the window becomes
        // its mini-card and the dock opens). Zoom-in/resize pinches
        // must not light the dock up over a game.
        if (v.scale < 0.85) setWindowDraggingRef.current(true);
      }
      return;
    }
    const tap = tapRef.current;
    if (tap && tap.pointerId === e.pointerId) {
      if (
        Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > 10
      ) {
        tap.moved = true;
        // No dock peek here: a drag at home scale doesn't move the
        // window (the pan below only bites when zoomed), and most
        // such drags are game controls (steering, drag-the-ship).
        // The peek lit the orb dock up over games for nothing —
        // saving still works via pinch-shrink (below 60% opens the
        // dock + mini-card, dragged onto the orb by its own
        // handlers).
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
        // No dock peek while panning a zoomed view either: put-away
        // is the pinch-shrink + mini-card drop, which has its own
        // signals. Panning over a zoomed game must stay quiet.
      }
      pan.lastX = p.x;
      pan.lastY = p.y;
    }
  };

  const endStagePointer = (
    e: ReactPointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    clearTermLongPress();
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
        !terminalModeRef.current &&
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
        "textarea, input, select, [data-touch], [data-terminal-window]",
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
    if (askBusyRef.current || placeBusyRef.current) {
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
    if (askBusyRef.current || placeBusyRef.current) {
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
  // The quickReply pass and askQuick live in usePasses
  // (use-passes.ts), called beside the live loop far
  // above; the retry below reaches the lane through
  // quickMutateRef, and the command interpreter fires
  // askQuick under its original name.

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
      if (placeBusyRef.current || askBusyRef.current) {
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
    if (askBusyRef.current || placeBusyRef.current) {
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

  // The place / remove wrappers and the canvas-piece
  // vocabulary live in usePasses (use-passes.ts), called
  // beside the live loop far above; the command
  // interpreter below fires them under their original
  // names.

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

    // Menu rearrangement is a placement-pass job even when phrased as a
    // question or naming a control ("can you move the live AI toggle to the
    // bottom"). Route it before the local shell-command branches (the live-AI
    // toggle below would otherwise swallow the message) and regardless of
    // whether the camera is on.
    if (isMenuRearrangeRequest(text)) {
      placeOverlay(text, viaVoice);
      return;
    }

    // Capability-authoring asks naming a batch-four stop id
    // ("create a panel with tracking.off and camera.flashOff
    // buttons") are authoring jobs, not stop orders: route them to
    // the Robot pass before the local tracking/flash branches below
    // can swallow the stop words inside the ask. Direct stop
    // commands ("tracking off", "flashlight off") never name the
    // literal ids and keep their local routes. See
    // capability-authoring.ts.
    if (isCapabilityAuthoringRequest(text)) {
      placeOverlay(text, viaVoice);
      return;
    }

    // Panels mentions are the Robot's call: it understands the intent
    // and either invokes panels.show/hide or authors the surface asked
    // for. No local pre-trigger for the Panels words (the deck stays
    // reachable through the menu's Panels row and the registered
    // capability pair). See capability-authoring.ts.
    if (mentionsPanelsDeck(text)) {
      placeOverlay(text, viaVoice);
      return;
    }

    // Widget removal/hide is the Robot's job: any request naming
    // widget(s) with remove/erase/delete/hide/clear rides to the Robot
    // pass (its overlayWidgetOps remove erases the named row, hide only
    // hides) BEFORE the local clear-overlay and named-piece removal
    // branches below could ever clear/rewrite the canvas instead.
    // Direct canvas commands that name the canvas (or overlay/elements)
    // and no widget keep their local routes. See capability-authoring.ts.
    if (isWidgetRemoveRequest(text)) {
      placeOverlay(text, viaVoice);
      return;
    }

    // Questions/explanations ABOUT camera on/off, selfie, hide-feed, look,
    // tracker, or capture controls are conversation, not commands: route
    // them to the Interface Robot pass so they never execute locally (no
    // camera wake, no hidden look, no capture, no tracker switch). Direct
    // imperatives ("camera on", "hide the feed", "look at this", …) keep
    // their local routes below. See capability-authoring.ts.
    if (isCameraControlMention(text)) {
      placeOverlay(text, viaVoice);
      return;
    }

    // Avatar mute controls follow the same mention-vs-command rule: a
    // create/place/add/show/remove request or button/control/placement/stage
    // wording, and any question/hypothetical, route to the Robot pass for
    // host stage placements; they must never hit the local mute branch below.
    // Direct "mute avatar" / "unmute avatar" stays local.
    if (isAvatarMuteControlMention(text)) {
      placeOverlay(text, viaVoice);
      return;
    }

    // Exact-bare local gate: after the mention/authoring guards, only a
    // fully anchored allowlisted command (camera on/off, avatar mute/unmute,
    // approval gates, live-AI/tracking/pause/resume safety, exact clear
    // canvas/drawings, exact tab/select) may reach the loose local branches
    // below. Everything else goes to the Robot intent pass, so prose,
    // questions, and hypotheticals never execute local state changes.
    if (classifyLocalInput(text) !== "local") {
      placeOverlay(text, viaVoice);
      return;
    }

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
      const look = parseLookCommand(
        t,
        sourceRef.current === "none" || feedHiddenRef.current,
      );
      if (look) {
        performLookRef.current?.({
          reason: "asked",
          instruction: text,
          ...(look.facing ? { facing: look.facing } : {}),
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
      runCameraCommand("camera.off");
      return;
    }
    if (
      /\bcamera on\b|\bturn on the camera\b|\bstart the camera\b/.test(t)
    ) {
      runCameraCommand("camera.on");
      return;
    }

    // Flashlight (torch) on/off — setTorch reports back through the
    // notice, including when this camera can't be controlled.
    if (/\bflashlight\b|\bflash\b|\btorch\b/.test(t)) {
      runCameraCommand(/\boff\b/.test(t) ? "camera.flashOff" : "camera.flashOn");
      return;
    }

    // Avatar mute: the orb's own quiet switch (chip tap / poke / this) —
    // checked before the generic voice mute below, which is the Robot's
    // spoken replies, a different mute.
    if (
      /\b(mute|unmute|silence|quiet)\b[^.]*\b(avatar|orb)\b|\b(avatar|orb)\b[^.]*\b(mute|unmute|quiet|silence)\b/.test(
        t,
      )
    ) {
      const unmute = /\bunmute\b/.test(t);
      setAvatarMuted(!unmute);
      setNotice({
        kind: "ok",
        text: unmute
          ? "Avatar unmuted — the orb speaks and comments again."
          : "Avatar muted — the orb stays quiet until you unmute it (its chip or a poke).",
      });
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

    // Approval gates on/off: "approval gates off" stops the
    // asking before external / computer actions; "approval
    // gates on" brings the prompts back. Same saved state as
    // the Settings toggle — it survives the session either
    // way the user flips it.
    if (/\bapproval gates?\s+(on|off)\b/.test(t)) {
      const off = /\bapproval gates?\s+off\b/.test(t);
      setApprovalGates(!off);
      setNotice({
        kind: "ok",
        text: off
          ? "Approval gates off — the agent runs computer and external actions without asking. Saved for next session too; say “approval gates on” to bring the prompts back."
          : "Approval gates on — the agent asks before edits, shell, web, and browser actions again. Saved for next session too.",
      });
      return;
    }

    // Input bar piece: hide/show/move/recolor the ACTUAL bar (spot
    // and tint persist; hiding is session-only behind its pill).
    if (/\binput bar\b/.test(t)) {
      const spotWord = t.match(
        /\b(top left|top right|bottom left|bottom right|center|home)\b/,
      )?.[1];
      const colorWord = t.match(/\b(green|amber|pink|blue|default)\b/)?.[1];
      if (/\bmove\b/.test(t) && spotWord) {
        runInputBarCommandRef.current(
          "inputbar.move",
          spotWord.replace(" ", "-"),
        );
        setNotice({ kind: "ok", text: "Input bar moved." });
        return;
      }
      if (
        /\b(recolor|recolour|color|colour|paint|tint)\b/.test(t) &&
        colorWord
      ) {
        runInputBarCommandRef.current("inputbar.recolor", colorWord);
        setNotice({ kind: "ok", text: "Input bar recolored." });
        return;
      }
      if (/\b(hide|dismiss)\b/.test(t)) {
        runInputBarCommandRef.current("inputbar.hide");
        setNotice({
          kind: "ok",
          text: "Input bar hidden — its pill at the bottom brings it back, or say “show input bar”.",
        });
        return;
      }
      if (/\b(show|bring back|unhide)\b/.test(t)) {
        runInputBarCommandRef.current("inputbar.show");
        setNotice({ kind: "ok", text: "Input bar back." });
        return;
      }
    }

    // Terminal preview beside the orb: open / close / expand / move the live
    // view into the session. Checked BEFORE the generic terminal-open
    // phrases below, whose "open ... terminal" would otherwise claim
    // "open the terminal preview" for the full window.
    if (
      /\b(move|send|put)\b[^.]*\bpreview\b/.test(t) ||
      /\bpreview\b[^.]*\b(move|send|put)\b/.test(t)
    ) {
      const spotWord = t.match(
        /\b(top left|top right|bottom left|bottom right|center|home)\b/,
      )?.[1];
      if (spotWord) {
        const kind = /\bcamera\b/.test(t)
          ? "camera"
          : /\bchat\b/.test(t)
            ? "chat"
            : "terminal";
        const spot = spotWord.replace(" ", "-");
        runPreviewCommandRef.current(previewCommandId(kind, "move"), spot);
        setNotice({
          kind: "ok",
          text: `${kind[0]!.toUpperCase()}${kind.slice(1)} preview moved to ${spot}.`,
        });
        return;
      }
    }
    if (/\b(close|hide|dismiss)\b[^.]*\bpreview\b/.test(t)) {
      if (/\bcamera\b/.test(t)) {
        runPreviewCommandRef.current("preview.camera.close");
        setNotice({ kind: "ok", text: "Camera preview closed." });
      } else if (/\bchat\b/.test(t)) {
        runPreviewCommandRef.current("preview.chat.close");
        setNotice({ kind: "ok", text: "Chat preview closed." });
      } else {
        runPreviewCommandRef.current("preview.terminal.close");
        setNotice({ kind: "ok", text: "Terminal preview closed." });
      }
      return;
    }
    if (
      /\b(expand|fullscreen|full screen|open up)\b[^.]*\bpreview\b/.test(t) ||
      /\bpreview\b[^.]*\b(fullscreen|full screen)\b/.test(t)
    ) {
      runPreviewCommandRef.current(
        /\bcamera\b/.test(t)
          ? "preview.camera.fullscreen"
          : /\bchat\b/.test(t)
            ? "preview.chat.fullscreen"
            : "preview.terminal.fullscreen",
      );
      return;
    }
    if (
      /\bpreview\b[^.]*\bterminal\b/.test(t) ||
      /\bterminal preview\b/.test(t)
    ) {
      runPreviewCommandRef.current("preview.terminal.open");
      setNotice({
        kind: "ok",
        text: "Terminal preview beside the orb — tap it (or say “expand preview”) for the full window.",
      });
      return;
    }
    if (/\bpreview\b[^.]*\bchat\b/.test(t) || /\bchat preview\b/.test(t)) {
      runPreviewCommandRef.current("preview.chat.open");
      setNotice({
        kind: "ok",
        text: "Chat preview beside the orb — tap it (or say “expand preview”) for the chat page.",
      });
      return;
    }
    if (/\bpreview\b[^.]*\bcamera\b/.test(t) || /\bcamera preview\b/.test(t)) {
      runPreviewCommandRef.current("preview.camera.open");
      setNotice({
        kind: "ok",
        text: "Camera preview beside the orb — tap it (or say “expand preview”) for the canvas page.",
      });
      return;
    }

    // Terminal window up / away: opening it here is the same door
    // as the >_ chip and the menu row — the window toggles on this
    // page (never a cloned page); putting it away keeps it mounted
    // hidden and its sessions running server-side either way.
    if (
      /\b(open|show|bring up|pull up)\b[^.]*\bterminal\b/.test(t) ||
      /\bterminal\s+(open|up)\b/.test(t)
    ) {
      openTerminalSurface();
      setNotice({
        kind: "ok",
        text: terminalSessionsQuery.data?.host.available
          ? "Terminal opening on this page — the session tabs are live on this machine."
          : "Terminal opening on this page — the session tabs are remembered only here. The terminal host is off, so they run live on your computer version; enable TERMINAL_HOST=pty on the server to run them here.",
      });
      return;
    }
    if (
      /\b(close|hide|put away)\b[^.]*\bterminal\b/.test(t) ||
      /\bterminal\s+(close|away|down)\b/.test(t)
    ) {
      putTerminalAway();
      setNotice({
        kind: "ok",
        text: terminalSessionsQuery.data?.host.available
          ? "Terminal put away on this page — tap >_ to bring it back; its sessions keep running either way."
          : "Terminal put away on this page — tap >_ to bring it back; its sessions stay remembered here and run live on your computer version.",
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

    // Chat page switches: "open chat" / "back to canvas" — checked before
    // the transcript phrases below, whose bare "chat" would otherwise
    // claim "open chat" for the transcript bar.
    if (/\b(open|switch to|go to|bring up)\b[^.]*\bchat\b/.test(t)) {
      runChatCommandRef.current("chat.show");
      return;
    }
    if (/\b(back to|switch to|go to|return to)\b[^.]*\bcanvas\b/.test(t)) {
      runChatCommandRef.current("chat.hide");
      return;
    }

    // Chat transcript: minimize the answers away for a full feed,
    // or bring them back — mirrors the panel deck commands.
    if (
      /\b(hide|minimize|collapse|close)\b[^.]*\b(transcript|chat|answers?|responses?)\b/.test(
        t,
      )
    ) {
      runChatCommandRef.current("transcript.hide");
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
      runChatCommandRef.current("transcript.show");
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

    // Fullscreen shortcut only: the Panels words themselves no longer
    // trigger local panel actions (they ride to the Robot pass, which
    // understands the intent). "fullscreen" still clears the deck and
    // the transcript for a fuller feed.
    if (/\bfull ?screen\b/.test(t)) {
      setDeckOpen(false);
      setTranscriptHidden(true);
      setNotice({
        kind: "ok",
        text: "Panels hidden — the transcript hides too, and the screen is just the canvas and the chat bar. Menu → Controls brings them back, or ask the robot.",
      });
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
      dispatchDockCommand("dock.windows");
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
      dispatchDockCommand("dock.library");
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
      dispatchDockCommand("dock.open");
      setNotice({
        kind: "ok",
        text:
          dockMode === "library"
            ? dockHasWindow
              ? "The dock is up as the tool, library open — tap an app to bring it out, drag the window's icon into the tool to save it there, or tap the tool to put the library away."
              : "The dock is up as the tool, library open — tap an app to bring it out, or tap the tool to put the library away."
            : dockHasWindow
              ? "The orb dock is up — scroll your saved windows, drag the window's icon into the orb to save it, or tap the orb to hide the icons."
              : "The orb dock is up — scroll your saved windows and tap one to bring it back, or tap the orb to hide the icons.",
      });
      return;
    }
    if (/\b(close|hide|dismiss)\b[^.]*\b(dock|slot machine)\b/.test(t)) {
      dispatchDockCommand("dock.close");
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
    // itself the moment a feed returns. Only an explicit on/off
    // command matches: a sentence that merely names the live AI
    // toggle (e.g. a menu rearrangement ask) is not a toggle flip.
    const liveAiCommand =
      /^(please\s+)?(can you\s+)?(the\s+)?live\s*ai(\s+(on|off))?[.!]?$/.test(t) ||
      /^(please\s+)?(turn|switch)\s+(on|off)\s+(the\s+)?live\s*ai[.!]?$/.test(t) ||
      /^(please\s+)?(turn|switch)\s+(the\s+)?live\s*ai\s+(on|off)[.!]?$/.test(t) ||
      /^(please\s+)?(enable|disable|arm)\s+(the\s+)?live\s*ai[.!]?$/.test(t) ||
      /^(please\s+)?(start|stop)\s+watching[.!]?$/.test(t);
    if (liveAiCommand) {
      const off = /\boff\b|\bstop\b|\bdisable\b/.test(t);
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

    // Clear the HTML overlay layer (the feed and marks stay). A request
    // naming the canvas with a clear verb is this direct command too;
    // widget-named requests were already routed to the Robot above.
    if (
      /\b(clear|remove|erase)\b[^.]*\b(overlays?|elements?|canvas)\b/.test(t) ||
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

    // Terminal work rides the placement pass (the terminalAction
    // channel lives there and on drawFrame — never on askScene,
    // which is where an unmatched camera-on ask would otherwise
    // fall through and never reach a terminal at all).
    if (isTerminalAsk(text)) {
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
      micLeaseRef.current?.();
      micLeaseRef.current = null;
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
          chatBusyRef.current = false;
          runCommand(finalText, true);
          if (!chatBusyRef.current) setQuestion("");
        } else if (interim) {
          setQuestion(interim);
        }
      };
      rec.onerror = (e) => {
        if (recognitionRef.current !== rec) return;
        micLeaseRef.current?.();
        micLeaseRef.current = null;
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
        micLeaseRef.current?.();
        micLeaseRef.current = null;
        recognitionRef.current = null;
        setListening(false);
      };
      recognitionRef.current = rec;
      // One listener across documents: the lease preempts any mic in
      // another window; the event below stands down the other mic
      // surfaces in this one.
      micLeaseRef.current?.();
      micLeaseRef.current = voiceBus.claim("listening", () => {
        const cur = recognitionRef.current;
        recognitionRef.current = null;
        try {
          cur?.stop();
        } catch {
          // Already stopped.
        }
        setListening(false);
        stopVoice();
      });
      // One mic at a time: the other mic surfaces (the avatar orb)
      // stand down when they hear this claim.
      window.dispatchEvent(
        new CustomEvent("interface-robot:mic-claimed", { detail: "robot" }),
      );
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

  // One mic at a time: when another surface claims it (the orb), this
  // one stands down silently (no command runs), and its pending voice
  // stops too so the other mic never transcribes it.
  useEffect(() => {
    const onClaimed = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail === "robot") return;
      const rec = recognitionRef.current;
      if (rec) {
        recognitionRef.current = null;
        try {
          rec.stop();
        } catch {
          // Already stopped.
        }
        setListening(false);
      }
      stopVoice();
    };
    window.addEventListener("interface-robot:mic-claimed", onClaimed);
    return () =>
      window.removeEventListener("interface-robot:mic-claimed", onClaimed);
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

  // ---- The avatar bridge (the sidecar hub) ----
  // One brain, the avatar's face possibly in another window: this app
  // publishes the avatar directives over the sidecar's bridge
  // (WS /api/avatar-bridge) and hears completion notes back. The
  // sidecar is the shared hub for the separated pieces; the bridge
  // itself is a relay with no state, and with no other surface
  // connected all of this is a no-op. Avatar transcripts are not
  // robot input and are deliberately not interpreted here.
  const avatarBridgeRef = useRef<WebSocket | null>(null);
  const avatarDirectiveRef = useRef<string | null>(null);
  useEffect(() => {
    let closed = false;
    let retry: number | undefined;
    let ws: WebSocket | null = null;
    const connect = () => {
      try {
        ws = new WebSocket(
          `${SIDECAR.replace(/^http/, "ws")}/api/avatar-bridge`,
        );
        avatarBridgeRef.current = ws;
        ws.onopen = () => {
          // Flush the latest directive: a late connection is current.
          if (avatarDirectiveRef.current) {
            try {
              ws?.send(avatarDirectiveRef.current);
            } catch {}
          }
        };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as {
              type?: string;
              text?: unknown;
              kind?: unknown;
            };
            // The separated avatar widget owns perform/takeover
            // completion now (the stage originals are retired): its
            // done notes clear the show state here and flush any
            // held reveal, exactly as the local onDone used to.
            if (msg.type === "takeover-done") {
              setAvatarShow(null);
              flushHeldReveal();
              return;
            }
            if (msg.type === "perform-done") {
              if (msg.kind === "closing") setClosingShow(null);
              else if (msg.kind === "look") setLookHostShow(null);
              else {
                setAvatarShow(null);
                flushHeldReveal();
              }
              return;
            }
            // Transcripts from an avatar surface are NOT robot input:
            // the input bar is the Interface Robot's channel, the
            // avatar only observes and comments (it answers through its
            // own respond loop). Dropped here on purpose.
            if (msg.type !== "transcript" || typeof msg.text !== "string") return;
          } catch {}
        };
        ws.onclose = () => {
          avatarBridgeRef.current = null;
          if (!closed) retry = window.setTimeout(connect, 3000);
        };
        ws.onerror = () => ws?.close();
      } catch {
        retry = window.setTimeout(connect, 3000);
      }
    };
    connect();
    return () => {
      closed = true;
      if (retry) window.clearTimeout(retry);
      try {
        ws?.close();
      } catch {}
      avatarBridgeRef.current = null;
    };
  }, []);
  useEffect(() => {
    // The whole avatar state as JSON, verbatim: the spec (form, color,
    // mood, machine, bubbles, dodge, idle), the line, the intro mode,
    // and the closing / look-host / reaction channels. The detached
    // surface decides exactly like this app does what to render:
    // a stage intro is a takeover, a stay/drift intro performs in place.
    const payload = JSON.stringify({
      type: "directive",
      thinking: thinkingLabel != null,
      avatarShow,
      closingShow,
      lookHostShow,
      reaction,
    });
    avatarDirectiveRef.current = payload;
    const ws = avatarBridgeRef.current;
    if (ws && ws.readyState === 1) {
      try {
        ws.send(payload);
      } catch {}
    }
  }, [avatarShow, closingShow, lookHostShow, reaction, thinkingLabel]);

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
    setApprovalGates(true);
    setVoice(true);
    setChatAudio(false);
    setReactOn(true);
    setAutoLabelOn(true);
    setHandOcclusion(true);
    setCanvasClipboardOn(false);
    setAnalysisMode("frame");
    setSectionSecs(SECTION_DEFAULT_SECS);
    setThreshold(DEFAULT_DETECT.threshold);
    setOrbVoice("api");
    const home: ChipSpots = { dock: null, camera: null, chat: null, terminal: null, canvas: null, avatar: null };
    setChipSpots(home);
    saveChipSpots(home);
    chipBasketRef.current = [];
    setChipBasket([]);
    chipBasketTrayHiddenRef.current = false;
    setChipBasketTrayHiddenState(false);
    setBasketTraySpot(null);
    setBasketTrayColor(null);
    saveChipArrangementMutateRef.current({
      spots: home,
      basket: [],
      trayHidden: false,
      basketTray: null,
      basketTrayColor: null,
    });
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
              onToggle={() => {
                void runChatCommandRef.current("transcript.toggle");
              }}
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
              requestLookAround();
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
              dispatchDockCommand("dock.open");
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
              dispatchDockCommand("dock.library");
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
      case "terminal": {
        const host = terminalSessionsQuery.data?.host;
        return (
          <MenuRowShell
            label={def.label}
            sub={
              host?.available
                ? `${terminalSessionCount} tab${terminalSessionCount === 1 ? "" : "s"} · ${terminalLiveCount} live${
                    terminalRememberedCount > 0
                      ? ` · ${terminalRememberedCount} exited`
                      : ""
                  } · live on this computer`
                : `${terminalSessionCount} remembered ${terminalSessionCount === 1 ? "tab" : "tabs"} · terminals run on your computer version`
            }
          >
            <MenuSwitch
              label="Terminal window"
              on={terminalOpen}
              onToggle={() => {
                setMenuOpen(false);
                toggleTerminalSurface();
              }}
            />
          </MenuRowShell>
        );
      }
      case "canvas-app":
        return (
          <MenuActionRow
            label={def.label}
            sub="Hide or show the canvas creation (it keeps running while hidden)"
            buttonLabel={canvasHidden ? "Show" : "Hide"}
            buttonAriaLabel={
              canvasHidden
                ? "Show the canvas creation"
                : "Hide the canvas creation"
            }
            onAction={() => {
              setMenuOpen(false);
              setCanvasHidden((v) => !v);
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
            onAction={() => clearOverlay()}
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
      case "approval-gates":
        return (
          <MenuRowShell
            label={def.label}
            sub={
              approvalGatesOn
                ? `Agent asks before computer / external actions · ${saved}`
                : `Agent runs computer / external actions without asking · ${saved}`
            }
          >
            <MenuSwitch
              label={
                approvalGatesOn
                  ? "Approval gates are on — turn them off so the agent runs without asking"
                  : "Approval gates are off — turn them on so the agent asks first"
              }
              on={approvalGatesOn}
              onToggle={() => {
                const next = !approvalGatesOnRef.current;
                setApprovalGates(next);
                setNotice({
                  kind: "ok",
                  text: next
                    ? "Approval gates on — the agent asks before edits, shell, web, and browser actions again. Saved, so it stays on next session."
                    : "Approval gates off — the agent runs computer and external actions without asking. Saved, so it stays off next session; flip this back whenever you want the prompts back.",
                });
              }}
            />
          </MenuRowShell>
        );
      case "notifications":
        return (
          <MenuRowShell
            label={def.label}
            sub={
              !pushStatus.supported
                ? "Web Push isn't supported in this browser (HTTPS + service worker required)."
                : pushStatus.permission === "denied"
                  ? "Notifications are blocked in this browser's site settings."
                  : pushStatus.subscribed
                    ? "On — this device gets OpenCode approval, done, and failed notifications."
                    : pushStatus.permission === "granted"
                      ? pushStatus.configured
                        ? "Permission granted — tap Enable to subscribe this device."
                        : "Push isn't configured on the server yet (missing VAPID key)."
                      : "Off — tap Enable to allow notifications for OpenCode approvals, done, and failures."
            }
          >
            <MenuSwitch
              label={
                pushStatus.subscribed
                  ? "Turn push notifications off"
                  : "Enable push notifications"
              }
              on={pushStatus.subscribed}
              disabled={
                !pushStatus.supported ||
                pushStatus.permission === "denied" ||
                !!pushStatus.busy
              }
              onToggle={() => {
                void togglePushNotifications();
              }}
            />
          </MenuRowShell>
        );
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
            sub={`The phone's select / copy / paste menu on the canvas and in the terminal (long-press + drag to select there) · ${saved}`}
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
      case "avatar-skin":
        return (
          <MenuSegmentedRow
            label={def.label}
            sub="The orb's format. Every skin runs the same commands; pinch, drag, mic, and bubble carry across untouched."
            options={[
              { value: "orb", label: "Orb" },
              { value: "retro", label: "Retro" },
              { value: "3d", label: "3D" },
            ]}
            value={avatarSkin}
            onPick={(skin) => {
              setAvatarSkin(skin);
              try {
                window.dispatchEvent(
                  new CustomEvent("interface-robot:set-avatar-skin", { detail: skin }),
                );
              } catch {}
            }}
          />
        );
      case "avatar-mute":
        return (
          <MenuRowShell
            label={def.label}
            sub={
              avatarMuted
                ? `Orb is quiet — no comments or spoken lines until unmuted · ${saved}`
                : `Orb speaks and comments · ${saved}`
            }
          >
            <MenuSwitch
              label={avatarMuted ? "Unmute the avatar" : "Mute the avatar"}
              on={avatarMuted}
              onToggle={() => setAvatarMuted((v) => !v)}
            />
          </MenuRowShell>
        );
      case "orb-voice":
        return (
          <MenuRowShell
            label={def.label}
            sub={`${
              orbVoice === "api"
                ? "API voice (the app's TTS)"
                : "Synthesized (eSpeak NG, local)"
            } · ${saved}`}
          >
            <MenuSwitch
              label={
                orbVoice === "api"
                  ? "Switch the orb to the local synthesized voice"
                  : "Switch the orb to the API voice"
              }
              on={orbVoice === "api"}
              onToggle={() => {
                const next: OrbVoiceSource =
                  orbVoice === "api" ? "synth" : "api";
                setOrbVoice(next);
                setNotice({
                  kind: "ok",
                  text:
                    next === "api"
                      ? "Orb voice: API voice."
                      : "Orb voice: synthesized voice.",
                });
              }}
            />
          </MenuRowShell>
        );
      case "supervisor-status": {
        const report = supervisorStatusQuery.data;
        const pieceNames: Record<string, string> = {
          main: "App",
          terminal: "Terminal",
          frontdoor: "Front door",
        };
        const stateLabel = (state: string): string =>
          (
            {
              ok: "Healthy",
              asleep: "Stopped on purpose",
              stale: "Stale record",
              "stale+orphan": "Stale · port busy",
              orphan: "No pidfile",
              unhealthy: "Not responding",
              unreachable: "No answer",
              down: "Not running",
              "pid-mismatch": "PID mismatch",
            } as Record<string, string>
          )[state] ?? state;
        const statusLine = (
          key: string,
          name: string,
          detail: string,
          state?: string,
        ) => (
          <li
            key={key}
            className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-[var(--border)] px-2.5 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-medium leading-snug">
                {name}
              </p>
              <p className="mt-0.5 break-all text-[11px] leading-snug text-[var(--dim)]">
                {detail}
              </p>
            </div>
            {state ? (
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                  state === "ok" || state === "asleep"
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-[var(--danger)] text-[var(--danger)]"
                }`}
              >
                {stateLabel(state)}
              </span>
            ) : null}
          </li>
        );
        return (
          <div className="px-3 py-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 flex-1 text-sm font-medium leading-snug">
                {def.label}
              </p>
              <button
                type="button"
                aria-label="Refresh supervisor status"
                disabled={supervisorStatusQuery.isFetching}
                onClick={() => void supervisorStatusQuery.refetch()}
                className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-medium disabled:opacity-60"
              >
                {supervisorStatusQuery.isFetching ? "Refreshing…" : "Refresh"}
              </button>
            </div>
            <p className="mt-0.5 break-words text-xs leading-snug text-[var(--dim)]">
              {supervisorStatusQuery.isPending
                ? "Reading the supervisor's report…"
                : supervisorStatusQuery.isError
                  ? "Couldn't read the supervisor's report. Refresh tries again."
                  : report?.ok
                    ? "Supervised pieces are healthy or intentionally stopped. Read-only view."
                    : "Something needs attention — details below. Read-only view."}
            </p>
            {report ? (
              <ul className="mt-2 flex flex-col gap-1.5">
                {report.pieces.map((piece) =>
                  statusLine(
                    piece.piece,
                    pieceNames[piece.piece] ?? piece.piece,
                    [
                      piece.pid == null
                        ? "no pidfile"
                        : `pid ${piece.pid}`,
                      piece.port == null
                        ? "no port recorded"
                        : `:${piece.port}`,
                      piece.alive ? "process alive" : "process not alive",
                      piece.health.reachable
                        ? `HTTP ${piece.health.status ?? "?"}`
                        : (piece.health.error ?? "no answer"),
                    ].join(" · "),
                    piece.state,
                  ),
                )}
                {statusLine(
                  "sidecar",
                  "Cartridges",
                  [
                    report.sidecar.reachable
                      ? `HTTP ${report.sidecar.status ?? "?"}`
                      : (report.sidecar.error ?? "no answer"),
                    "shares the app process",
                  ].join(" · "),
                  report.sidecar.reachable && report.sidecar.status === 200
                    ? "ok"
                    : report.sidecar.reachable
                      ? "unhealthy"
                      : "unreachable",
                )}
                {statusLine(
                  "brain",
                  "Brain",
                  "configured" in report.brain
                    ? "Not configured · not supervised"
                    : report.brain.reachable
                      ? "Answers · not supervised"
                      : `${report.brain.error ?? "no answer"} · not supervised`,
                )}
              </ul>
            ) : null}
          </div>
        );
      }
      case "chip-basket": {
        return (
          <div className="px-3 py-2.5">
            <p className="text-sm font-medium leading-snug">{def.label}</p>
            <p className="mt-0.5 text-xs leading-snug text-[var(--dim)]">
              Hide stage chips from the stage and retrieve them here or from
              the tray · {saved}
            </p>
            <div className="mt-2 flex flex-col gap-1.5">
              {CHIP_BASKET_IDS.map((id) => {
                const hidden = chipBasket.includes(id);
                return (
                  <div key={id} className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className="w-5 text-center font-mono text-xs text-[var(--accent)]"
                    >
                      {CHIP_GLYPHS[id]}
                    </span>
                    <span className="min-w-0 flex-1 text-xs capitalize">
                      {id}
                    </span>
                    <button
                      type="button"
                      aria-label={
                        hidden
                          ? `Retrieve the ${id} chip from the basket`
                          : `Hide the ${id} chip in the basket`
                      }
                      aria-pressed={hidden}
                      onClick={() =>
                        hidden
                          ? takeBasketTargets([id])
                          : putBasketTargets([id])
                      }
                      className={`shrink-0 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium ${
                        hidden
                          ? "border-[var(--accent)] text-[var(--accent)]"
                          : "border-[var(--border)] bg-[var(--bg)]"
                      }`}
                    >
                      {hidden ? "Retrieve" : "Hide"}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                aria-label={
                  chipBasketTrayHidden
                    ? "Show basket tray from the menu"
                    : "Hide basket tray from the menu"
                }
                onClick={() =>
                  persistBasketTrayHidden(!chipBasketTrayHidden)
                }
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-medium"
              >
                {chipBasketTrayHidden ? "Show tray" : "Hide tray"}
              </button>
              <span className="font-mono text-[10px] text-[var(--dim)]">
                {chipBasket.length} in basket
                {chipBasketTrayHidden ? " · tray hidden" : ""}
              </span>
            </div>
          </div>
        );
      }
      case "chip-positions-reset": {
        const moved = hasShellPositionsToReset({
          spots: chipSpots,
          basket: chipBasket,
          preview: {
            terminal: terminalPreviewSpot,
            chat: chatPreviewSpot,
            camera: cameraPreviewSpot,
          },
          inputBar: { spot: inputBarSpot, color: inputBarColor },
          trayHidden: chipBasketTrayHidden,
          basketTray: basketTraySpot,
          basketTrayColor,
        });
        return (
          <MenuActionRow
            label={def.label}
            sub={
              moved
                ? "All chips, preview cards, and the input bar go back to their home spots"
                : "Everything is at its home spot — drag a chip, preview card, or the input bar to move it"
            }
            reason={moved ? null : "Nothing to reset"}
            buttonLabel="Reset"
            buttonAriaLabel="Reset every chip, preview card, and the input bar to their home spots"
            onAction={() => {
              const home: ChipSpots = { dock: null, camera: null, chat: null, terminal: null, canvas: null, avatar: null };
              setChipSpots(home);
              saveChipSpots(home);
              chipBasketRef.current = [];
              setChipBasket([]);
              setTerminalPreviewSpot(null);
              setChatPreviewSpot(null);
              setCameraPreviewSpot(null);
              setInputBarSpot(null);
              setInputBarColor(null);
              chipBasketTrayHiddenRef.current = false;
              setChipBasketTrayHiddenState(false);
              setBasketTraySpot(null);
              setBasketTrayColor(null);
              saveChipArrangementMutateRef.current({
                spots: home,
                basket: [],
                preview: { terminal: null, chat: null, camera: null },
                inputBar: { spot: null, color: null },
                trayHidden: false,
                basketTray: null,
                basketTrayColor: null,
              });
              setNotice({
                kind: "ok",
                text: "Chips, preview cards, and the input bar are back at their home spots. Drag any of them to move them again.",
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
                  tap the robot to talk; drag any chip, preview card, or the
                  input bar anywhere; pinch to zoom the overlay (never the
                  feed). The chat chip brings you back to chat (if you basket
                  it, retrieve it from the tray) — the wiring map lives there.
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

  const orderedMenuDefs = (() => {
    const base = orderedControls(
      menuTab,
      menuArrangementQuery.data?.tabs[menuTab],
    );
    if (menuDragOrder?.tab !== menuTab) return base;
    const byId = new Map(base.map((def) => [def.id, def] as const));
    const out: ControlDef[] = [];
    for (const id of menuDragOrder.ids) {
      const def = byId.get(id);
      if (def) {
        out.push(def);
        byId.delete(id);
      }
    }
    for (const def of base) {
      if (byId.has(def.id)) out.push(def);
    }
    return out;
  })();
  const renderMenuRow = (def: ControlDef) => (
    <div
      key={def.id}
      data-menu-row-id={def.id}
      data-menu-row-tab={menuTab}
      data-menu-row-locked={def.protected ? "true" : undefined}
      onPointerDown={(e) =>
        onMenuRowPointerDown(e, menuTab, def.id, !!def.protected)
      }
      onPointerMove={onMenuRowPointerMove}
      onPointerUp={(e) => endMenuRowDrag(e, false)}
      onPointerCancel={(e) => endMenuRowDrag(e, true)}
      onClickCapture={(e) => {
        if (menuDragClickGuardRef.current) {
          e.preventDefault();
          e.stopPropagation();
          menuDragClickGuardRef.current = false;
          clearMenuDragGuardTimer();
        }
      }}
      className={`flex items-stretch ${
        menuDraggingId === def.id
          ? "relative z-10 rounded-lg bg-[var(--surface)] outline outline-1 outline-[var(--accent)]"
          : ""
      }`}
    >
      {def.protected ? (
        <span aria-hidden className="w-5 shrink-0" />
      ) : (
        <button
          type="button"
          data-menu-drag-handle
          aria-label={`Drag to reorder ${def.label}`}
          title="Drag to reorder"
          className="flex w-5 shrink-0 cursor-grab touch-none items-center justify-center font-mono text-[10px] text-[var(--dim)] active:cursor-grabbing"
        >
          ⠿
        </button>
      )}
      <div className="min-w-0 flex-1">{renderMenuControl(def)}</div>
    </div>
  );

  const canvasCapabilityPlacements = placementsForSurface(
    capabilityPlacements,
    "canvas",
  ).filter((placement) => !isUserOnlyCapabilityId(placement.capabilityId));
  // Non-user-only stage placements stay in the stage layer; user-only stage
  // placements render in the App-root trusted host layer (z-[75]) so authored
  // canvas/widget/menu layers cannot cover or intercept them.
  const stageCapabilityPlacements = placementsForSurface(
    capabilityPlacements,
    "stage",
  ).filter((placement) => !isUserOnlyCapabilityId(placement.capabilityId));
  const hostSlotPlacements = placementsForSurface(
    capabilityPlacements,
    "stage",
  ).filter((placement) => isUserOnlyCapabilityId(placement.capabilityId));
  // Preview shells are UI Manager-declared host primitives. The declaration
  // carries only kind/surface/accent/size/zone; the host resolves the label,
  // live open state, data dependency, and the existing chip_arrangement spot.
  const previewShells =
    shellLayoutQuery.data?.capabilities.previewShells ??
    DEFAULT_PREVIEW_SHELL_DECLARATIONS;
  const terminalPreviewDeclaration = previewShellDeclarationFor(
    previewShells,
    "terminal",
  );
  const chatPreviewDeclaration = previewShellDeclarationFor(
    previewShells,
    "chat",
  );
  const cameraPreviewDeclaration = previewShellDeclarationFor(
    previewShells,
    "camera",
  );
  // Host-rendered shell chrome declarations; slice 1 covers transcript only.
  const chromePieces =
    shellLayoutQuery.data?.capabilities.chromePieces ??
    DEFAULT_CHROME_PIECE_DECLARATIONS;
  const transcriptDeclaration =
    chromePieceDeclarationFor(chromePieces, "transcript") ??
    DEFAULT_CHROME_PIECE_DECLARATIONS[0]!;
  const transcriptAccentVar =
    transcriptDeclaration ?
      HOST_SLOT_CSS_VARS[transcriptDeclaration.accent]
      : HOST_SLOT_CSS_VARS.accent;
  const transcriptMaxHeight =
    transcriptDeclaration ?
      CHROME_PIECE_MAX_HEIGHT[transcriptDeclaration.size]
      : CHROME_PIECE_MAX_HEIGHT.md;
  const inputBarDeclaration =
    chromePieceDeclarationFor(chromePieces, "inputbar") ??
    DEFAULT_INPUTBAR_DECLARATION;
  // Host declaration is the canonical accent source.
  // Legacy chip_arrangement.inputBar.color stays stored but does not override.
  // The bar background stays transparent.
  const inputBarColorHex = HOST_SLOT_COLOR_HEX[inputBarDeclaration.accent];
  const inputBarAccent = inputBarAccentStyle(inputBarColorHex) as CSSProperties | null;
  const inputBarWidth = inputBarWidthFor(inputBarViewport.w, inputBarDeclaration.size);
  const inputBarHeight =
    inputBarRef.current?.getBoundingClientRect().height ||
    INPUT_BAR_FALLBACK_HEIGHT;
  const inputBarClamped = inputBarSpot
    ? inputBarPositionFromSpot(
        inputBarSpot,
        inputBarViewport.w,
        inputBarViewport.h,
        inputBarWidth,
        inputBarHeight,
      )
    : null;
  const inputBarStyle: CSSProperties | undefined = inputBarDragPos
    ? {
        position: "fixed",
        left: inputBarDragPos.left,
        top: inputBarDragPos.top,
        width: inputBarWidth,
        zIndex: 36,
        ...(inputBarAccent ?? {}),
      }
    : inputBarClamped
      ? {
          position: "fixed",
          left: inputBarClamped.left,
          top: inputBarClamped.top,
          width: inputBarWidth,
          zIndex: 36,
          ...(inputBarAccent ?? {}),
        }
      : {
          width: "100%",
          maxWidth: inputBarWidth,
          ...(inputBarAccent ?? {}),
        };
  const inputBarChromeAttrs = {
    "data-chrome-piece": "inputbar",
    "data-chrome-piece-surface": inputBarDeclaration.surface,
    "data-chrome-piece-accent": inputBarDeclaration.accent,
    "data-chrome-piece-size": inputBarDeclaration.size,
    "data-chrome-piece-zone": inputBarDeclaration.zone,
  } as const;
  recolorInputBarDeclarationRef.current = (tint: string) => {
    const accent = inputBarTintToAccent(tint);
    const base =
      chromePieces.length > 0 ?
chromePieces : DEFAULT_CHROME_PIECE_DECLARATIONS;
    const hasInputBar = base.some((decl) => decl.kind === "inputbar");
    const next = hasInputBar
      ?
base.map((decl) =>
          decl.kind === "inputbar" ?
{ ...decl, accent } : decl,
        )
      : [...base, { ...DEFAULT_INPUTBAR_DECLARATION, accent }];
    saveShellLayoutMutateRef.current({
      capabilities: { chromePieces: next },
    });
  };
  const terminalPreviewEffectiveSpot =
    terminalPreviewSpot ??
    previewSpotForDeclaration(
      terminalPreviewDeclaration,
      inputBarViewport.w,
      inputBarViewport.h,
    );
  const chatPreviewEffectiveSpot =
    chatPreviewSpot ??
    previewSpotForDeclaration(
      chatPreviewDeclaration,
      inputBarViewport.w,
      inputBarViewport.h,
    );
  const cameraPreviewEffectiveSpot =
    cameraPreviewSpot ??
    previewSpotForDeclaration(
      cameraPreviewDeclaration,
      inputBarViewport.w,
      inputBarViewport.h,
    );
  // One camera viewpoint at a time: while the declared camera preview is
  // actually mounted, suppress the stage feed picture (tracking and canvas
  // overlays keep running; the media element keeps playing hidden).
  const avatarTakeoverHidesPreview =
    avatarShow != null &&
    !(
      avatarShow.intro === true &&
      (avatarShow.mode === "stay" || avatarShow.mode === "drift")
    );
  const cameraPreviewVisible = cameraPreviewOwnsViewpoint({
    cameraPreviewOpen,
    declared: cameraPreviewDeclaration !== null,
    introDone,
    avatarTakeover: avatarTakeoverHidesPreview,
  });
  const stageFeedSuppressedByPreview = stageFeedSuppressedForCameraPreview({
    cameraPreviewVisible,
    source,
    feedHidden: feedHiddenActive,
  });
  const renderPlacementControl = (
    placement: CapabilityPlacement,
    i: number,
  ) => {
    const key = `${placement.capabilityId}-${i}`;
    // User-only descriptors invoke only from a host stage placement; a
    // canvas-surface placement is never rendered as a working control.
    if (
      isUserOnlyCapabilityId(placement.capabilityId) &&
      placement.surface !== "stage"
    ) {
      return null;
    }
    if (getCapabilityDescriptor(placement.capabilityId)) {
      return (
        <CapabilityPlacementControl
          key={key}
          placement={placement}
          hostStackIndex={
            isUserOnlyCapabilityId(placement.capabilityId) ? i : 0
          }
          onError={(message) => setNotice({ kind: "err", text: message })}
        />
      );
    }
    // Real menu controls placed by their CONTROL_REGISTRY id render the same
    // live row component the sheet uses (one generic path for every
    // non-stage control, no per-control renderer).
    const def = CONTROL_REGISTRY.find(
      (item) => item.tab !== "stage" && item.id === placement.capabilityId,
    );
    if (!def) return null;
    const color = /^#[0-9a-fA-F]{3,8}$/.test(placement.color ?? "")
      ? placement.color
      : "#3dff73";
    const stageW = stageSize.w || window.innerWidth;
    const stageH = stageSize.h || window.innerHeight;
    const maxLeft = Math.max(8, stageW - Math.min(360, stageW * 0.92) - 8);
    const maxTop = Math.max(8, stageH - 88);
    const px = typeof placement.x === "number" ? placement.x : 20;
    const py = typeof placement.y === "number" ? placement.y : 40;
    const psize =
      typeof placement.size === "number" ? placement.size : 44;
    const left = Math.min(Math.max(8, (px / 100) * stageW), maxLeft);
    const top = Math.min(Math.max(8, (py / 100) * stageH), maxTop);
    return (
      <div
        key={key}
        data-capability-placement={placement.capabilityId}
        data-capability-surface={placement.surface ?? "canvas"}
        aria-label={placement.label || def.label}
        style={{
          left,
          top,
          minHeight: psize,
          borderColor: color,
        }}
        className="pointer-events-auto absolute z-[19] w-[min(360px,92vw)] overflow-hidden rounded-2xl border bg-[var(--surface)]/95 shadow-lg backdrop-blur-sm"
      >
        {renderMenuControl(def)}
      </div>
    );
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
            ? { touchAction: terminalOpen ? "auto" : "none" }
            : {
                // Belt-and-braces alongside .canvas-no-clipboard:
                // iOS Safari reads the callout / selection off
                // the stage element itself.
                WebkitTouchCallout: "none",
                WebkitUserSelect: "none",
                userSelect: "none",
                // The terminal owns its screen gestures. Its extra-key
                // strips keep native horizontal scrolling in either layout.
                touchAction: terminalOpen ? "auto" : "none",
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
          data-stage-feed-suppressed={
            stageFeedSuppressedByPreview ? "camera-preview" : undefined
          }
          className="absolute inset-0"
          style={
            feedHiddenActive || stageFeedSuppressedByPreview
              ? { visibility: "hidden" }
              : undefined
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

        {stageFeedSuppressedByPreview && (
          <div
            data-stage-feed-suppressed-notice
            className="pointer-events-none absolute inset-x-0 top-3 z-[22] flex justify-center"
          >
            <span className="rounded-full border border-[var(--accent-dim)] bg-[rgba(6,10,7,0.88)] px-3 py-1.5 font-mono text-xs text-[var(--accent)] shadow-lg">
              Camera preview open · stage feed hidden
            </span>
          </div>
        )}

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
          ? (overlayLive || canvasCapabilityPlacements.length > 0) && (
              <TabOverlay
                key="__canvas"
                tabId="__canvas"
                slots={slots}
                active={!canvasHidden}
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
                capabilityLayer={canvasCapabilityPlacements.map(
                  renderPlacementControl,
                )}
              />
            )
          : tabs.map((tab) => {
              // The active tab always reads the live slots (hidden or
              // not): hiding must never swap in the saved copy, or the
              // next tap would show an older creation. Hidden = inactive
              // (visibility hidden + inert, still mounted and running).
              const isActiveTab = tab.id === activeTabId;
              const isActive = isActiveTab && !canvasHidden;
              const tabSlots = isActiveTab ? slots : tab.slots;
              if (
                !tabSlots.html &&
                !tabSlots.css &&
                !tabSlots.js &&
                !(isActiveTab && canvasCapabilityPlacements.length > 0)
              ) {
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
                  capabilityLayer={
                    isActiveTab
                      ? canvasCapabilityPlacements.map(renderPlacementControl)
                      : null
                  }
                />
              );
            })}


        {/* Separated surfaces, toggled on this page by their chips
            (the terminal window's own design): each mounts once
            first opened and stays mounted hidden after — putting
            away never tears a session/surface down, and no chip
            ever spawns a cloned page or leaves the robot page. The
            detached apps remain reachable at their own URLs; the
            chips no longer go there. */}
        {terminalEverOpen && (
          <TerminalWindow
            open={terminalOpen}
            onPutAway={putTerminalAway}
            onShow={() => openTerminalSurface()}
            onActivity={(_id, title, what) => {
              setTerminalActivity(true);
              emitObservation(
                what === "exited" ? "terminal_exited" : "terminal_started",
                `terminal “${title}”: ${
                  what === "exited"
                    ? "the session exited"
                    : "output arrived while you were away"
                }`,
              );
            }}
            clipboardAllowed={canvasClipboardOn}
            fullscreen={terminalFullscreen}
            termuxMode={terminalTermux}
          />
        )}
        {(terminalTermux || terminalFullscreen) && terminalOpen && (
          <button
            type="button"
            aria-label="Close terminal"
            onClick={putTerminalAway}
            className="fixed right-3 top-3 z-[60] flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]/90 font-mono text-sm text-[var(--accent)] shadow-lg"
          >
            ×
          </button>
        )}

        {/* The separated avatar is a permanent widget: always
            mounted, always on top (above terminal, chips, menu
            sheet), pass-through except the avatar figure itself.
            Its chip mutes/unmutes — it never hides. */}
        <div
          data-avatar-surface
          className="fixed inset-0 z-[70]"
          style={{ pointerEvents: "none" }}
        >
          <AvatarOrb
            embedded
            respond={createFetchResponder("/sidecar/api/avatar/respond")}
            muted={avatarMuted}
            voiceSource={orbVoice}
            hostContext={() => ({
              chipWrangler: {
                note: "positions are percentages of the stage; home = the chip's own default spot",
                chips: (Object.keys(CHIP_GLYPHS) as ChipId[]).map((id) => ({
                  id,
                  spot: chipSpots[id]
                    ? { x: Math.round(chipSpots[id]!.x), y: Math.round(chipSpots[id]!.y) }
                    : "home",
                  color: chipColors[id] ?? "default",
                  inBasket: chipBasket.includes(id),
                })),
              },
              card: (() => {
                const html = slots.html ?? "";
                const present = html.trim().length > 0;
                const { title, summary } = summarizeCardText(html);
                return {
                  note: "present/title/summary is the card on the canvas now; lastChange is the newest add/remove/update and names a removed card even when nothing is present",
                  present,
                  title: present ? title : null,
                  summary: present ? summary : null,
                  lastChange: lastCardChangeRef.current,
                };
              })(),
              terminal: {
                note: "tabs are sessions; an exited tab is remembered, not running",
                windowOpen: terminalOpen,
                hostAvailable: terminalSessionsQuery.data?.host.available ?? false,
                tabs: terminalSessionCount,
                live: terminalLiveCount,
                remembered: terminalRememberedCount,
                open: terminalSessions.slice(0, 8).map((s) => ({
                  title: s.title,
                  state: s.state,
                })),
              },
              capabilities: capabilityHostContext({
                transcriptHidden,
                page,
                canvasHidden,
                menuOpen,
                inputBarHidden,
                previewTerminalOpen: terminalPreviewOpenRef.current,
                previewChatOpen: chatPreviewOpenRef.current,
                previewCameraOpen: cameraPreviewOpenRef.current,
                trayHidden: chipBasketTrayHidden,
                dockOpen,
                dockMode,
                terminalOpen,
                activeTracker: activeTrackerRef.current,
                torchOn: torchOnRef.current,
                deckOpen: deckOpenRef.current,
                capturesOpen: showCapturesRef.current,
                historyOpen: showHistoryRef.current,
                handOcclusion: handOcclusionRef.current,
                autoLabelOn: autoLabelOnRef.current,
                voiceOn: voiceOnRef.current,
                chatAudioOn: chatAudioOnRef.current,
                canvasClipboardOn: canvasClipboardOnRef.current,
                chatMapOpen: chatMapOpenRef.current,
                feedAvailable: sourceRef.current !== "none",
                feedRunning: runningRef.current,
                avatarMuted: avatarMutedRef.current,
              }),
              // Deterministic compact index (id,name,label,capabilityId,x,y,
              // size,hidden) for the avatar's widget.command.* controls.
              widgets: compactOverlayWidgets(overlayWidgetsRef.current),
              basket: {
                note: "chips are the basketed chips in order; trayHidden hides only the tray while contents stay saved; traySpot is the tray/restore pill centre-percent spot or home; trayColor is its tint name",
                chips: chipBasket,
                count: chipBasket.length,
                trayHidden: chipBasketTrayHidden,
                traySpot: basketTraySpot
                  ? {
                      x: Math.round(basketTraySpot.x),
                      y: Math.round(basketTraySpot.y),
                    }
                  : "home",
                trayColor: basketTrayColor ?? "default",
              },
            })}
            onUnmute={() => {
              // One sync for both voices: the chip state and the app's
              // spoken replies unmute together (the effect covers the
              // chip path; this makes the poke path explicit).
              setAvatarMuted(false);
              setVoiceMuted(false);
            }}
            showControls={false}
          />
        </div>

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
        <DockApp
          dock={dockApi}
          setNotice={setNotice}
          stageRef={stageRef}
          eraseIconWindow={eraseIconWindow}
          openLibraryApp={openLibraryApp}
        />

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
            to ride the stage here was removed at the user's word:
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
          style={{
            ...camChipStyle,
            ...chipColorStyle("camera"),
            ...chipBasketStyle("camera"),
          }}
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
                      runCameraCommand(source !== "none" ? "camera.off" : "camera.on");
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
                      requestLookAround();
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
            chip, and ONLY a chip (the user's call, 2026-12-10): it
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
          style={{
            ...(chipSpots.dock
              ? { left: `${chipSpots.dock.x}%`, top: `${chipSpots.dock.y}%` }
              : {}),
            ...chipColorStyle("dock"),
            ...chipBasketStyle("dock"),
          }}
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
        {/* Terminal chip: the original >_ chip, kept as the door to
            the detached terminal app. Tap toggles to it in this
            tab; long-press opens it in Termux mode. Its top badge counts
            sessions (how many tabs are open) — the only dot on it.
            Like the other stage chips it is draggable anywhere (spot
            saved; a drag cancels the long-press), and it appears only
            once the intro settles. */}
        {introDone && (
          <div
            style={{
              ...chipColorStyle("terminal"),
              ...chipBasketStyle("terminal"),
            }}
          >
            <TerminalChip
              open={terminalOpen}
              sessionCount={terminalSessionCount}
              activity={terminalActivity}
              onToggle={toggleTerminalSurface}
              onLongPress={() => openTerminalSurface({ fullscreen: true })}
              spot={chipSpots.terminal}
              dragging={chipDragging === "terminal"}
              onPointerDown={chipPointerDown("terminal")}
              onPointerMove={chipPointerMove}
              onPointerUp={(e) => chipPointerEnd(e, false)}
              onPointerCancel={(e) => chipPointerEnd(e, true)}
              wasDragClick={() => chipClickWasDrag("terminal")}
            />
          </div>
        )}
        {/* Canvas chip: hides or shows the canvas creation on this
            page. Hiding only flips visibility (the window stays
            mounted, its scripts and timers keep running, the slots
            keep the latest content) and the cartridge view follows
            through the same flag; the next tap shows the last
            creation. Built like the other stage chips — 40px,
            icon-only, draggable anywhere with its spot saved; a tap
            toggles, a drag just moves it. It appears once the intro
            settles, below the terminal chip. */}
        {introDone && (
          <button
            type="button"
            aria-label={
              canvasHidden
                ? "Show the canvas creation"
                : "Hide the canvas creation"
            }
            aria-pressed={canvasHidden}
            onPointerDown={chipPointerDown("canvas")}
            onPointerMove={chipPointerMove}
            onPointerUp={(e) => chipPointerEnd(e, false)}
            onPointerCancel={(e) => chipPointerEnd(e, true)}
            onClick={() => {
              if (chipClickWasDrag("canvas")) return;
              setCanvasHidden((v) => !v);
            }}
            className={`absolute z-[36] flex h-10 w-10 touch-none select-none items-center justify-center rounded-full border bg-[var(--surface)]/90 shadow-lg backdrop-blur-sm ${
              chipSpots.canvas
                ? "-translate-x-1/2 -translate-y-1/2"
                : "left-3 top-[calc(50%+10.5rem)] -translate-y-1/2"
            } ${
              chipDragging === "canvas"
                ? "cursor-grabbing border-[var(--accent)]"
                : canvasHidden
                  ? "cursor-grab border-[var(--accent)]"
                  : "cursor-grab border-[var(--border)]"
            }`}
            style={{
              ...(chipSpots.canvas
                ? { left: `${chipSpots.canvas.x}%`, top: `${chipSpots.canvas.y}%` }
                : {}),
              ...chipColorStyle("canvas"),
              ...chipBasketStyle("canvas"),
            }}
          >
            <span aria-hidden className="font-mono text-sm text-[var(--accent)]">
              ▣
            </span>
          </button>
        )}
        {/* Avatar chip: the MUTE toggle for the always-on avatar
            widget — a tap mutes/unmutes its voice and comments
            (poking the avatar also unmutes); the widget itself
            never hides. Same draggable chip pattern; a drag moves
            it, a tap toggles mute. While muted the icon is struck
            through and dimmed so the state reads at a glance. */}
        {introDone && (
          <button
            type="button"
            aria-label={avatarMuted ? "Unmute avatar" : "Mute avatar"}
            aria-pressed={avatarMuted}
            title={avatarMuted ? "Avatar muted — tap to unmute" : "Mute avatar voice"}
            onPointerDown={chipPointerDown("avatar")}
            onPointerMove={chipPointerMove}
            onPointerUp={(e) => chipPointerEnd(e, false)}
            onPointerCancel={(e) => chipPointerEnd(e, true)}
            onClick={() => {
              if (chipClickWasDrag("avatar")) return;
              setAvatarMuted((v) => !v);
            }}
            className={`absolute z-[36] flex h-10 w-10 touch-none select-none items-center justify-center rounded-full border bg-[var(--surface)]/90 shadow-lg backdrop-blur-sm ${
              chipSpots.avatar
                ? "-translate-x-1/2 -translate-y-1/2"
                : "left-3 top-[calc(50%+14rem)] -translate-y-1/2"
            } ${
              chipDragging === "avatar"
                ? "cursor-grabbing border-[var(--accent)]"
                : avatarMuted
                  ? "cursor-grab border-[var(--accent)]"
                  : "cursor-grab border-[var(--border)]"
            }`}
            style={{
              ...(chipSpots.avatar
                ? { left: `${chipSpots.avatar.x}%`, top: `${chipSpots.avatar.y}%` }
                : {}),
              ...chipColorStyle("avatar"),
              ...chipBasketStyle("avatar"),
            }}
          >
            <span
              aria-hidden
              className="font-mono text-sm text-[var(--accent)]"
              style={{
                textDecoration: avatarMuted ? "line-through" : undefined,
                opacity: avatarMuted ? 0.55 : undefined,
              }}
            >
              ☺
            </span>
          </button>
        )}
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
        {/* While the separated avatar surface is up it owns the
            robot (widget on top): the perch hides in place
            instantly (no merge glide/scale flash on toggle), but
            stays mounted so its perform timers still clear
            show state normally. One avatar. */}
        {introDone && (
          <IntroIdleBot
            pinching={bodyParts.hands.some((h) => h.pinching)}
            hideInstantly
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
        {/* Terminal preview card: a live view beside the perch orb
            (second socket attach to the session; tap expands into the
            real terminal window). Hidden while a takeover owns the
            robot, like the perch itself. */}
        {terminalPreviewOpen &&
          introDone &&
          terminalPreviewDeclaration &&
          !(
            avatarShow != null &&
            !(
              avatarShow.intro === true &&
              (avatarShow.mode === "stay" || avatarShow.mode === "drift")
            )
          ) && (
            <TerminalPreviewCard
              sessionId={previewSession?.id ?? null}
              title={previewSession?.title ?? PREVIEW_SHELL_LABELS.terminal}
              cols={previewSession?.cols}
              rows={previewSession?.rows}
              spot={terminalPreviewEffectiveSpot}
              declaration={terminalPreviewDeclaration}
              onSpotChange={persistTerminalPreviewSpot}
              onCommand={dispatchPreviewCommand}
            />
          )}
        {chatPreviewOpen &&
          introDone &&
          chatPreviewDeclaration &&
          !(
            avatarShow != null &&
            !(
              avatarShow.intro === true &&
              (avatarShow.mode === "stay" || avatarShow.mode === "drift")
            )
          ) && (
            <ChatPreviewCard
              entries={pageChat}
              spot={chatPreviewEffectiveSpot}
              declaration={chatPreviewDeclaration}
              onSpotChange={persistChatPreviewSpot}
              onCommand={dispatchPreviewCommand}
            />
          )}
        {cameraPreviewVisible && cameraPreviewDeclaration && (
            <CameraPreviewCard
              source={source}
              feedHidden={feedHiddenActive}
              mirrored={mirrored}
              photoUrl={photoUrl}
              getStream={getFeedStream}
              spot={cameraPreviewEffectiveSpot}
              declaration={cameraPreviewDeclaration}
              onSpotChange={persistCameraPreviewSpot}
              onCommand={dispatchPreviewCommand}
            />
          )}
        {/* Stage-surface capability placements stay stage-owned: always on
            the stage, not clipped to or hidden with the canvas. Canvas-surface
            placements live in TabOverlay's canvas layer. */}
        {stageCapabilityPlacements.map(renderPlacementControl)}
        {/* Takeovers render only in the separated avatar widget
            (always mounted above): it shows the same takeover from
            the bridge directive and reports completion back
            (takeover-done / perform-done), which clears the show
            state here. No second takeover on this stage. */}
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
                    onClick={() => dispatchDockCommand("dock.open")}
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
                    onClick={() => dispatchDockCommand("dock.library")}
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
      <div className={`${menuOpen ? "z-[60]" : "z-20"} border-t border-[var(--border)] bg-[var(--surface)] px-3 pb-safe`}>
        {/* App menu sheet — the four-tab menu (Option A,
            the user's pick, 2026-12-13), rendered from the control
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
                    setMenuDragOrder(null);
                    setMenuDraggingId(null);
                    menuDragRef.current = null;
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
                {orderedMenuDefs
                  .filter((def) => !def.advanced)
                  .map((def) => renderMenuRow(def))}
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
                      {orderedMenuDefs
                        .filter((def) => def.advanced)
                        .map((def) => renderMenuRow(def))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        {transcriptDeclaration && chatLog.length > 0 && !fullyMinimized && (
          <section
            data-chrome-piece="transcript"
            data-chrome-piece-surface={transcriptDeclaration.surface}
            data-chrome-piece-accent={transcriptDeclaration.accent}
            data-chrome-piece-size={transcriptDeclaration.size}
            data-chrome-piece-zone={transcriptDeclaration.zone}
            style={{ "--chrome-accent": transcriptAccentVar } as CSSProperties}
          >
            <button
              type="button"
              aria-expanded={!transcriptHidden}
              style={{ color: transcriptAccentVar }}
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
            style={{ maxHeight: transcriptMaxHeight }}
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
                    <p
                      className="mt-0.5 flex items-center gap-2 font-mono text-xs text-[var(--accent)]"
                      style={{ color: transcriptAccentVar }}
                    >
                      <span
                        aria-hidden
                        className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
                        style={{
                          animation: "track-pulse 1s ease-in-out infinite",
                          backgroundColor: transcriptAccentVar,
                        }}
                      />
                      Thinking…
                    </p>
                  )}
                  {entry.status === "answered" && (
                    <>
                    <div
                      className="mt-1 flex items-start gap-2 rounded-lg border border-[var(--accent-dim)] bg-[var(--surface-raised)] px-2.5 py-2"
                      style={{ borderColor: transcriptAccentVar }}
                    >
                      <p className="min-w-0 flex-1 whitespace-pre-line text-sm leading-relaxed">
                        <span
                          className="mr-1.5 font-mono text-xs font-bold uppercase tracking-wide text-[var(--accent)]"
                          style={{ color: transcriptAccentVar }}
                        >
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
                        style={{ color: transcriptAccentVar }}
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
          </section>
        )}
        {askError && (
          <p role="alert" className="pt-2 text-sm text-[var(--danger)]">
            {askError}
          </p>
        )}
        {!inputBarHidden && (
        <form
          ref={inputBarRef}
          style={inputBarStyle}
          {...inputBarChromeAttrs}
          className="flex items-center gap-2 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!question.trim()) {
              setAskError("Type a question or a command first.");
              return;
            }
            chatBusyRef.current = false;
            // The input bar is the Robot's channel: the avatar only
            // gets to observe that it was used (never the text as a
            // prompt to answer).
            emitObservation(
              "user_message_sent",
              `the user sent the Robot a message (${question.trim().slice(0, 80)})`,
            );
            runCommand(question, false);
            // A send refused because the last one is still working
            // keeps its text in the box — a typed message never
            // just vanishes.
            if (!chatBusyRef.current) setQuestion("");
          }}
        >
          <button
            type="button"
            aria-label="Move input bar"
            title="Drag to move the bar"
            onPointerDown={onInputBarGripDown}
            onPointerMove={onInputBarGripMove}
            onPointerUp={endInputBarDrag}
            onPointerCancel={endInputBarDrag}
            className="flex h-10 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-full font-mono text-xs text-[var(--dim)] active:cursor-grabbing"
          >
            ⠿
          </button>
          <button
            type="button"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            onClick={() => runMenuCommandRef.current("menu.toggle")}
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
        )}
        {inputBarHidden && (
          <button
            type="button"
            aria-label="Show input bar"
            {...inputBarChromeAttrs}
            onClick={() => setInputBarHidden(false)}
            className="mx-auto flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-mono text-xs text-[var(--dim)]"
          >
            ⌨ Input bar
          </button>
        )}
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
        <div className="absolute inset-0 z-[60] flex flex-col bg-[var(--bg)] pt-safe">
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
        <div className="absolute inset-0 z-[60] flex flex-col bg-[var(--bg)] pt-safe">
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

      {/* Persistent overlay widgets (slice 2): visible rows from the
          overlay_widgets ledger, App-root fixed inset-0 z-[65],
          pointer-events-none on the layer (children pointer-events-auto),
          above captures/history/menu z-[60], below the orb z-[70]. Each
          widget is its own data-ov-root and never id="ov-root". Authored
          [data-capability] buttons use the canvas handler below (caller
          "canvas" only). */}
      {approvalLink && (
        <OpenCodeApprovalSurface link={approvalLink} onClose={closeApprovals} />
      )}
      <OverlayWidgetLayer
        widgets={overlayWidgets}
        onSayClick={onOvSayClick}
        onError={(message) => setNotice({ kind: "err", text: message })}
      />

      {/* Trusted host-owned slots for user-only descriptors: App-root layer
          above overlay widgets (z-[65]) and below the approval dialog
          (z-[80]). Robot-authored canvas/widget HTML/CSS/JS never lives here;
          the host renders the control, label, state, tokens, and bounds. The
          layer itself ignores pointer events outside the controls. */}
      <div
        data-host-slot-layer
        className="pointer-events-none fixed inset-0 z-[75]"
      >
        {hostSlotPlacements.map(renderPlacementControl)}
      </div>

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
      {/* The chip basket floats above the chat page too, so a basketed chat
          chip (or any hidden chip) can be retrieved on either page. Both the
          tray and the restore pill are draggable; their shared spot persists
          in chip_arrangement.basketTray. */}
      {chipBasket.length > 0 && !chipBasketTrayHidden && (
        <div
          ref={setBasketTrayNode}
          role="group"
          aria-label="Chip basket"
          style={basketTrayFloatingStyle}
          className={`fixed ${basketTrayDefaultClass} z-[50] flex flex-col gap-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)]/95 p-1.5 shadow-lg`}
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Move chip basket tray"
              title="Drag to move the basket tray"
              onPointerDown={startBasketTrayDrag}
              onPointerMove={moveBasketTrayDrag}
              onPointerUp={(e) => endBasketTrayDrag(e, false)}
              onPointerCancel={(e) => endBasketTrayDrag(e, true)}
              className="flex h-6 flex-1 cursor-grab touch-none items-center justify-center rounded-full border border-[var(--border)] font-mono text-[10px] text-[var(--dim)] active:cursor-grabbing"
            >
              ⠿
            </button>
            <button
              type="button"
              aria-label="Hide chip basket tray"
              onClick={() => persistBasketTrayHidden(true)}
              className="flex h-6 w-7 items-center justify-center rounded-full border border-[var(--border)] font-mono text-[10px] text-[var(--dim)]"
            >
              ⌄
            </button>
          </div>
          {chipBasket.map((id) => (
            <button
              key={id}
              type="button"
              aria-label={`Take the ${id} chip out of the basket`}
              onClick={() => takeBasketTargets([id])}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] font-mono text-xs text-[var(--accent)]"
            >
              {CHIP_GLYPHS[id]}
            </button>
          ))}
        </div>
      )}
      {chipBasket.length > 0 && chipBasketTrayHidden && (
        <button
          ref={setBasketTrayNode}
          type="button"
          aria-label="Show chip basket tray"
          title="Tap to show · drag to move the basket tray"
          style={basketTrayFloatingStyle}
          onPointerDown={startBasketTrayDrag}
          onPointerMove={moveBasketTrayDrag}
          onPointerUp={(e) => endBasketTrayDrag(e, false)}
          onPointerCancel={(e) => endBasketTrayDrag(e, true)}
          onClick={() => {
            if (basketTrayClickGuardRef.current) {
              basketTrayClickGuardRef.current = false;
              return;
            }
            persistBasketTrayHidden(false);
          }}
          className={`fixed ${basketTrayDefaultClass} z-[50] flex touch-none items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)]/95 px-2.5 py-1 font-mono text-[10px] text-[var(--accent)] shadow-lg`}
        >
          <span aria-hidden>▤</span>
          <span>{chipBasket.length}</span>
        </button>
      )}
    </div>
  );
}
