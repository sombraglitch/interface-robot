// Actions for Edge Tracker.
//
// The camera feed and all detection / tracking run on the client
// (an on-device object detector first, edge detection as the
// fallback, plus the MediaPipe hand/face landmarkers).
// The server is involved in two vision paths:
//  - `askAboutRegion`: the user taps a tracked rectangle and asks about
//    it; the client sends a JPEG crop of that region, the action answers
//    with vision inference, stores the crop as a blob, and saves the
//    Q&A to the history table.
//  - `askAboutScene`: the whole-screen counterpart — the user asks
//    "what is that?" without picking a rectangle; the client sends a
//    full-frame snapshot and the action answers about the scene as a
//    whole, saved to the same history table.
//  - Sensing, not just seeing (both ask actions, `placeOverlay`, and
//    instructed `drawFrame` passes): the agent treats the camera as
//    its eyes, not its only source. When a question or request needs
//    facts the frame cannot hold — the weather outside an indoor
//    frame, a price, news, a schedule — the model returns a
//    `lookupQuery` instead of dead-ending at "I can't see that"; the
//    action runs a real web search (`ctx.tool.web_search`) and runs a
//    second pass that composes the answer (or builds the piece) from
//    the results ONLY, with source URLs copied from the results
//    verbatim. The ask actions return those sources with the answer.
//  - `analyzeFrame` (Live AI loop): while live mode is on, the client
//    periodically sends a downscaled full-frame snapshot plus the
//    current track list; the action returns a scene narration, labels
//    with relevance ratings for the tracks it recognizes, and the
//    most relevant track to focus on. Nothing is persisted.
//  - `analyzeSection` (Live AI loop, section mode): the camera chip
//    menu's toggle switches the loop from single frames to recorded
//    SECTIONS of the feed — the client captures a stretch of seconds
//    (10 by default, 15 at most, set by the timer in the app menu
//    beside the chat box), samples
//    stills in order across it, measures its sound on the device
//    (per-second loudness + pitch-band split — measurements only,
//    never heard, never transcribed), and the action returns what
//    happened across the section in the same response shape as
//    `analyzeFrame`, so the client applies it identically. Nothing
//    is persisted.
//  - `saveCapture` / `listCaptures` / `deleteCapture`: stills the user
//    told the scanner to capture from a tracked rectangle, labeled by
//    vision inference and stored as blobs + rows.
//  - `speakReply`: turns reply text into spoken audio in the app's
//    configured text-to-speech voice via the privileged
//    `synthesizeSpeech` contract (in-process against the seam's TTS
//    adapter standalone); the client plays the returned MP3 instead of
//    using the device's speech-synthesis voice. Nothing is
//    persisted.
//  - `chatReply` (chat mode): the app's second page — a plain,
//    scrollable chat with its own instruction set. Read-only
//    toward the canvas: it answers questions about the app and
//    the platform it runs on, with NO connection to the
//    canvas side (it cannot see the camera or change anything
//    there). The client holds the chat and sends the session's
//    exchanges per call; nothing of the conversation is
//    persisted, so every session starts fresh. What chat mode
//    DOES hold is the robot's wiring map (below): when the talk
//    turns to how the robot works, the reply lights up the
//    pieces it means on the diagram docked in the chat page.
//  - The wiring map (`getMap` / `seedMap` / `saveMap` /
//    `resetMap`): the Interface Robot Map, built into chat mode
//    (2026-12-12) after first shipping as its own Space — every
//    instruction set, brain pass, sense, tool, foundation piece
//    and storage table as one diagram, stored as ONE JSON
//    document in `map_doc`. The JSON is the source of truth —
//    and since 2026-12-12 it is the source of truth for the
//    robot's INSTRUCTION SETS too: each instruction piece (and
//    each library tool) carries its actual guide text in the
//    document, the wires from an instruction set into a brain
//    pass decide which passes receive it, and every pass loads
//    its guides from the stored document (see loadGuides).
//    Editing the map — text, wires, deleting a piece — edits
//    what the robot actually runs; the *_GUIDE constants below
//    are only the built-in defaults a piece falls back to when
//    its text was never written into the document.
//    seedMap inserts the extracted map (robotMapSeed.ts) once,
//    only when nothing is stored; it never overwrites edits.
//  - `drawFrame` (drawing passes inside the single tracking
//    mode): like `analyzeFrame`, but instead of auditing the edge
//    tracker's rectangles, the agent freely chooses what to mark anywhere on
//    the whole screen, how many marks, their shapes and colors.
//    Each mark links to zero, one, or several tracked rectangles,
//    or to a body part (face / hand) the client's on-device body
//    tracker is following, and is positioned in a grid relative to
//    its anchor's box, with out-of-range values allowed so a mark
//    can sit outside its anchor. Unanchored marks use the
//    whole-frame grid. The snapshot it receives is a COMPOSITE —
//    the camera frame with the rendered overlay composited on
//    top — so the agent sees its own work, and the request
//    carries its build log (canvas memory, below).
//  - `placeOverlay` (HTML overlay canvas): the user asks in the
//    chat bar to put something on the screen ("put a party hat on
//    my head", "put a score card on the screen"); the action
//    authors the overlay as real code in three slots — HTML, CSS,
//    and JS — and returns one edit per slot (keep it, replace it
//    whole, or patch one exact snippet) alongside the drawn
//    marks. The client renders the HTML into a DOM root over the
//    live camera feed, applies the CSS, and runs the JS against
//    that real DOM with the live tracks and body parts exposed,
//    so pieces can stick to moving things and tools can really
//    work: the feed stays, this is an AR layer on top of it.
//    `drawFrame` passes edit the same three slots, and receive
//    the same composite snapshot (camera + rendered overlay).
//  - Canvas memory (`getCanvasMemory` / `saveCanvasMemory` /
//    `clearCanvasMemory`): the overlay's current slots plus a
//    build log of what the agent created on the canvas persist
//    server-side. The client restores the saved slots when the
//    app opens (the agent's work is still there), saves them
//    again whenever they change — with the pass narration as a
//    log entry when the agent made something — and sends the
//    recent log entries with each drawing/placement pass, so
//    the agent remembers what it built across passes and
//    sessions instead of starting fresh every time.
//  - The wallpapers (`getWallpaper` / `setWallpaper`): the
//    boot-up intro and the blank canvas each wear a customizable
//    wallpaper — raining ones and zeros on the intro, a
//    wireframe 3D space on the blank canvas, by default. The
//    defaults play until the USER asks for a change; only then
//    does an instructed pass return a `wallpaper` order (the
//    same JSON shape as the avatar's idle field: style, count,
//    color, speed), which the client persists through
//    `setWallpaper` so the look survives reopening. No pass
//    restyles a wallpaper on its own.
//  - The hybrid (camera control): the camera is a tool the agent
//    operates, not a requirement for the app to work. `drawFrame`
//    and `placeOverlay` receive the camera's state (feed on/off/
//    photo, torch on/off/supported) and return a `camera` order —
//    on, off, selfie, rear, flashOn, flashOff, or none — which the
//    client carries out on the real hardware, the same functions
//    the buttons and chat commands drive. `placeOverlay` also
//    accepts NO image at all: with the camera off, the pass runs
//    on the conversation, the canvas slots, and the build log
//    alone — the agent still answers (narration + voice slot),
//    builds on the canvas over the blank screen, and looks things
//    up. How the agent works the camera is governed by the CAMERA
//    CHARTER (see the constant below): look when something is
//    happening or when asked, otherwise watch quietly; switch
//    cameras only when the scenario calls for it, saying why out
//    loud; hide the feed in mirror mode or when asked, never
//    silently; ask first before turning the camera on from off,
//    and before building anything unasked.

//  - Approval gates (`getApprovalGates` / `setApprovalGates`,
//    2026-12-15): the Settings toggle for whether the agent
//    asks before external / computer actions. The gate logic
//    itself lives on the laptop-setup branch (capabilities);
//    what lives here is the persisted state — one row in
//    approval_gate_state, default OFF — stored server-side so
//    the standalone server / capability routing reads the
//    same choice the toggle shows (loadApprovalGates in
//    actions/settings.ts). Off (the default) = run without asking; On = ask first. The
//    choice survives sessions until flipped back.
//  - Structured templates (2026-12-14, first slice): proven
//    window shapes kept as editable code under
//    client/src/templates/ (one folder per template:
//    template.html/css/js with {{field}} holes), managed by
//    manifest.json there (enabled, order, typed fields with
//    limits/defaults, motion/audio, checklist). drawFrame and
//    placeOverlay may return a nullable template: { id, fields }
//    beside their slot edits; the foundation validates the fill
//    against the manifest and injects it deterministically into
//    the template code, shipping rendered slots. Always
//    optional: template null (or an invalid fill, or the
//    catalog wire cut in the wiring map, or enabled:false in
//    the manifest) means freeform slot code exactly as before.
//    The dock saves the rendered slots like any window.

//  - The terminal window (`listTerminalSessions` /
//    `openTerminalSession` / `closeTerminalSession`,
//    2026-12-15 first slice): its own dockable window, tabs =
//    sessions, one tab for the real OpenCode harness, one
//    for the agent writing live beside it — not locked to
//    OpenCode, a session is a command + cwd. These actions
//    are the control plane (the JSON session registry in
//    terminal_registry); the data plane is WS
//    /terminal/:sessionId, spoken by the client and
//    implemented by the PTY host on the user's laptop behind
//    the seam in actions/terminal-host.ts. In the Space
//    there is no host, so the registry is remembered tabs
//    ready to relaunch on the computer version and the
//    window shows that unavailable state honestly. The full
//    WS protocol is documented in actions/terminal.ts. The
//    agent capability channel (`terminalWrite` /
//    `terminalRead`) types into live sessions and reads their
//    scrollback back, gated by approval gates; it refuses
//    honestly where no host runs.

// ---- Where the code lives now ----
// This file used to hold everything (6,775 lines). It is now
// just the entry: the actions and their machinery live in
// domain modules under ./actions/, moved verbatim, and this
// file registers all 62 actions (the original 52 in their original
// order, plus the 4 overlay-widget foundation actions and 6 Web Push /
// OpenCode approval actions).
//   actions/chat.ts          chat mode, quick lane, voice
//   actions/map.ts           wiring map + instruction ledger
//   actions/camera.ts        vision passes, captures, history
//   actions/canvas.ts        draw / place passes
//   actions/canvas-state.ts  canvas memory, tabs, repair
//   actions/wallpaper.ts     intro + blank-canvas wallpapers
//   actions/dock.ts          orb dock + library apps/chains
//   actions/shared.ts        schemas/helpers domains share
//   actions/avatar.ts        avatar/show/intro/closing schemas
//   actions/guides.ts        built-in instruction-set defaults
//   actions/search.ts        web + video search channels
//   actions/slots.ts         overlay slot sanitize/repair
//   actions/templates.ts     structured templates (below)
//   actions/settings.ts      approval-gates toggle state
//   actions/menu.ts          the UI Manager's menu arrangement
//   actions/supervisor.ts    the read-only supervisor status projection
//   actions/chips.ts         the stage chips' stored arrangement
//   actions/shell.ts         the shell layout document
//   actions/terminal.ts      terminal registry + WS protocol
//   actions/terminal-host.ts the PTY host seam (stub in main)
//   actions/widgets.ts       persistent overlay-widget ledger (foundation)
//   actions/push.ts          Web Push subscriptions, notify API, OpenCode approval proxy

import type { ActionsModule } from "./sdk-shim";
import { cameraActions } from "./actions/camera";
import { canvasActions } from "./actions/canvas";
import { canvasStateActions } from "./actions/canvas-state";
import { chatActions } from "./actions/chat";
import { dockActions } from "./actions/dock";
import { mapActions } from "./actions/map";
import { menuActions } from "./actions/menu";
import { settingsActions } from "./actions/settings";
import { supervisorActions } from "./actions/supervisor";
import { chipActions } from "./actions/chips";
import { shellActions } from "./actions/shell";
import { widgetActions } from "./actions/widgets";
import { pushActions } from "./actions/push";
import { terminalActions } from "./actions/terminal";
import { wallpaperActions } from "./actions/wallpaper";
export { MAX_TARGETS, cleanTargeting } from "./actions/shared";

export const Actions = {
  speakReply: chatActions.speakReply,
  chatReply: chatActions.chatReply,
  getMap: mapActions.getMap,
  seedMap: mapActions.seedMap,
  saveMap: mapActions.saveMap,
  resetMap: mapActions.resetMap,
  quickReply: chatActions.quickReply,
  askAboutRegion: cameraActions.askAboutRegion,
  askAboutScene: cameraActions.askAboutScene,
  analyzeMedia: cameraActions.analyzeMedia,
  analyzeFrame: cameraActions.analyzeFrame,
  analyzeSection: cameraActions.analyzeSection,
  reactToNoticed: cameraActions.reactToNoticed,
  drawFrame: canvasActions.drawFrame,
  placeOverlay: canvasActions.placeOverlay,
  listHistory: cameraActions.listHistory,
  deleteHistoryEntry: cameraActions.deleteHistoryEntry,
  saveCapture: cameraActions.saveCapture,
  saveProofCapture: cameraActions.saveProofCapture,
  saveLookCapture: cameraActions.saveLookCapture,
  updateCaptureLabel: cameraActions.updateCaptureLabel,
  listCaptures: cameraActions.listCaptures,
  deleteCapture: cameraActions.deleteCapture,
  getCanvasMemory: canvasStateActions.getCanvasMemory,
  saveCanvasMemory: canvasStateActions.saveCanvasMemory,
  importDelegationSlots: canvasStateActions.importDelegationSlots,
  clearCanvasMemory: canvasStateActions.clearCanvasMemory,
  getWallpaper: wallpaperActions.getWallpaper,
  setWallpaper: wallpaperActions.setWallpaper,
  getCanvasTabs: canvasStateActions.getCanvasTabs,
  saveCanvasTabs: canvasStateActions.saveCanvasTabs,
  repairSavedScripts: canvasStateActions.repairSavedScripts,
  saveDockWindow: dockActions.saveDockWindow,
  listDockWindows: dockActions.listDockWindows,
  deleteDockWindow: dockActions.deleteDockWindow,
  updateDockWindowThumb: dockActions.updateDockWindowThumb,
  updateDockWindow: dockActions.updateDockWindow,
  getApprovalGates: settingsActions.getApprovalGates,
  setApprovalGates: settingsActions.setApprovalGates,
  getMenuArrangement: menuActions.getMenuArrangement,
  saveMenuArrangement: menuActions.saveMenuArrangement,
  getSupervisorStatus: supervisorActions.getSupervisorStatus,
  getChipArrangement: chipActions.getChipArrangement,
  saveChipArrangement: chipActions.saveChipArrangement,
  getShellLayout: shellActions.getShellLayout,
  saveShellLayout: shellActions.saveShellLayout,
  listTerminalSessions: terminalActions.listTerminalSessions,
  openTerminalSession: terminalActions.openTerminalSession,
  closeTerminalSession: terminalActions.closeTerminalSession,
  renameTerminalSession: terminalActions.renameTerminalSession,
  terminalWrite: terminalActions.terminalWrite,
  terminalRead: terminalActions.terminalRead,
  listOverlayWidgets: widgetActions.listOverlayWidgets,
  saveOverlayWidget: widgetActions.saveOverlayWidget,
  hideOverlayWidget: widgetActions.hideOverlayWidget,
  removeOverlayWidget: widgetActions.removeOverlayWidget,
  getPushPublicKey: pushActions.getPushPublicKey,
  subscribePush: pushActions.subscribePush,
  unsubscribePush: pushActions.unsubscribePush,
  notify: pushActions.notify,
  listOpenCodeApprovals: pushActions.listOpenCodeApprovals,
  replyOpenCodePermission: pushActions.replyOpenCodePermission,
} satisfies ActionsModule;
