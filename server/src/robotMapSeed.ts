// The seed map: the Interface Robot as it actually stands, extracted
// from its live source (the `edge-tracker` Space, 2026-12-13) —
// instruction guides and which passes compose them, the library
// catalog and its ops, the client tracker engines, and the storage
// tables. It first shipped as its own Space (Interface Robot Map);
// on 2026-12-12 Marco had it built INTO chat mode, so the map now
// lives inside this app: chat answers can light up the pieces they
// are talking about, and the diagram (with its JSON underneath) is
// edited right there in chat. Inserted once by seedMap, only when
// no map exists yet; after that the stored JSON is Marco's to edit
// and this file is only the reset point. Since 2026-12-12 the map
// is LIVE: instruction pieces carry their actual guide text in
// the document (filled from the built-in defaults when read) and
// the instruction->pass wires below are the true composition —
// editing text or wires in chat changes what the robot runs.

export type NodeKind =
  | "instruction"
  | "pass"
  | "tool"
  | "sense"
  | "foundation"
  | "storage";

export interface SeedNode {
  id: string;
  label: string;
  kind: NodeKind;
  detail: string;
}

export interface SeedEdge {
  from: string;
  to: string;
  label?: string;
}

const N = (id: string, label: string, kind: NodeKind, detail: string): SeedNode => ({
  id,
  label,
  kind,
  detail,
});

export const SEED_NODES: SeedNode[] = [
  // ---- Instruction sets: the *_GUIDE / CHARTER constants the brain
  // is handed, composed per pass. ----
  N("ins-slot", "Slot guide", "instruction", "SLOT_GUIDE — you can see your own work: each pass gets a composite snapshot (camera frame + everything on screen) and edits the canvas's three code slots (HTML / CSS / JS)."),
  N("ins-sense", "Sense guide", "instruction", "SENSE_GUIDE — a sensing agent, not a narrow job-runner: camera, web, library, dock and memory are senses and sources to reach for on its own judgment."),
  N("ins-charter", "Camera charter", "instruction", "CAMERA_CHARTER — the camera rules it lives by on every pass: look when it matters, switch lenses only when the scenario calls for it, hide the feed only openly, ask first, see without showing."),
  N("ins-look", "Look guide", "instruction", "LOOK_GUIDE — you just looked and the user never saw the feed: build your recreation of the still, the photo itself is a placeable piece, reaction size follows the reason for looking."),
  N("ins-tracking", "Tracking guide", "instruction", "TRACKING_GUIDE — tracking is off by default; the agent switches it on. Camera starting does not mean rectangles run."),
  N("ins-tracker", "Tracker guide", "instruction", "TRACKER_GUIDE — three trackers, exactly one at a time: objects (rectangles), landmarks (hands/face), body pose. Never two together."),
  N("ins-targeting", "Targeting guide", "instruction", "TARGETING_GUIDE — the tracker is your tool and you aim it: on-device object detector first, edge detector fallback for unknown things, up to 3 targets."),
  N("ins-next-step", "Next-step guide", "instruction", "NEXT_STEP_GUIDE — offer the next step: watch for a scenario actually underway in the frame and propose the useful move, not just answers."),
  N("ins-avatar", "Avatar guide", "instruction", "AVATAR_GUIDE — taking the stage in person: form (orb / robot / intro / blob / star / ghost / heart), color, mood, bubbles, dodge, hover field, and the optional state machine that programs it."),
  N("ins-balance", "Balance guide", "instruction", "BALANCE_GUIDE — match the response to the ask in three tiers; a guide, not a rulebook — the agent chooses which shape fits."),
  N("ins-show", "Show guide", "instruction", "SHOW_GUIDE — open with an intro, then the work, then a close. Intro and job are separate passes; the closing beat seals the deal. Movement plan is freeform choreography."),
  N("ins-quick-intro", "Quick-intro guide", "instruction", "QUICK_INTRO_GUIDE — the same intro a show opens with, as the whole response: a line plus an avatar movement plan for simple conversational messages."),
  N("ins-visual-answer", "Visual-answer guide", "instruction", "VISUAL_ANSWER_GUIDE — a question that describes its layout is a build order: answer by building the described window, not with plain text."),
  N("ins-video", "Video guide", "instruction", "VIDEO_GUIDE — real video from the internet: an embeddable player piece on the canvas; Marco's own channel is a channel card, not a player load."),
  N("ins-wallpaper", "Wallpaper guide", "instruction", "WALLPAPER_GUIDE — only when the user asks: restyle the boot-up intro and blank-canvas wallpapers (style, count, color, speed)."),
  N("ins-dock", "Dock guide", "instruction", "DOCK_GUIDE — working with the dock: every saved window is readable (title, thumbnail, saved JSON); restore, update in place, or save the current window on order."),
  N("ins-library", "Library instructions", "instruction", "The catalog pattern: a one-line pointer per app rides every pass (spliced in at the {{app pointers}} line of this set's text); the full instructions for an app — carried on that tool piece itself — are injected only when that app is in play. Never rebuild a library app in the slots."),
  N("ins-templates", "Template catalog", "instruction", "TEMPLATE_GUIDE — proven window shapes kept as editable code under a JSON manifest (client/src/templates/); the agent may select a template and fill its fields instead of hand-writing slot code, and may always choose freeform instead. The catalog spliced into this set is generated from the manifest each pass; cutting this wire returns the robot to pure freeform."),
  N("ins-terminal", "Terminal instructions", "instruction", "TERMINAL_GUIDE — the agent's terminal channel: type into live PTY sessions and read their screens back, through terminalAction. The full instructions live on the Terminal tool piece and are injected only when the terminal is in play (the ask names it), with the live session list and gates state; ordinary passes pay nothing for the capability."),
  N("ins-chat", "Chat-mode instructions", "instruction", "Chat mode's own instruction set: a separate plain chat page, read-only toward the canvas — answers about the app and the platform, builds nothing on the canvas, and lights up this wiring map when the talk turns to how the robot works."),
  N("ins-driver", "Driver instructions", "instruction", "DRIVER_GUIDE — the pre-instructions for the OpenCode driver instance behind the input bar (capability roadmap P2): compose every response in three beats (avatar intro first so it feels instant, then interface reply, then visualizer work), answer with ONLY the {avatar, interface, visualizer} JSON envelope, ground every id in a read, and let the approval gates say no out loud. Wired into pass-driver alongside the broad instruction set it may draw on."),
  N("ins-cartridge", "Cartridge explainer", "instruction", "CARTRIDGE_GUIDE — what a cartridge is (a folder with manifest, entry files, and its own state, served by the sidecar), how it differs from the orb dock's stored windows, and that the window→cartridge migration has not happened yet."),

  // ---- Brain passes: the server actions that run inference. ----
  N("pass-place", "placeOverlay", "pass", "The main build pass: put something on the screen at the user's request (or take a named piece off). Composes the most guides of any pass; opens as a show."),
  N("pass-draw", "drawFrame", "pass", "Drawing pass over one full-frame snapshot: freely chooses what to mark anywhere on screen and how — labels, outlines, pieces over the feed."),
  N("pass-quick", "quickReply", "pass", "The fast lane for a simple conversational message in the chat bar: one inference, an intro-style avatar reaction, no build."),
  N("pass-driver", "driverReply (planned)", "pass", "The input-bar driver pass (capability roadmap P2, unwired): frames the user's turn with the ins-driver pre-instructions plus capability summary into the OpenCode driver instance's terminal session, reads the staged envelope back, and validates it against the same schemas the seam passes return — avatar beat first, then interface, then visualizer. Seam passes remain the fallback."),
  N("pass-chat", "chatReply", "pass", "Answers one message in chat mode — the separate chat page with its own instruction set. Runs on the ins-chat instruction set from the stored map document, and reads that same document, so its answers (and the pieces it lights up) follow Marco's edits to the diagram."),
  N("pass-region", "askAboutRegion", "pass", "Answers a question about a cropped region of the camera feed, as one turn of a continuing conversation."),
  N("pass-scene", "askAboutScene", "pass", "Answers a question about the whole camera scene — 'what is that?' with no rectangle picked."),
  N("pass-analyze-frame", "analyzeFrame", "pass", "Analyzes one full-frame snapshot: one-sentence narration, labels with relevance ratings for tracked rectangles, next-step offers."),
  N("pass-analyze-section", "analyzeSection", "pass", "Analyzes one recorded section of the live feed — the section mode of the Live AI loop, toggled in the camera chip's menu."),
  N("pass-analyze-media", "analyzeMedia", "pass", "Analyzes a file the user opened in Media — only when asked. Stills sampled from the file; the write-up lands in Media's panel."),
  N("pass-react", "reactToNoticed", "pass", "The avatar's reaction to a thing the camera just noticed: names it honestly, one short line in the slightly-rude gangster register, roast as the joke."),
  N("pass-save", "saveCapture", "pass", "Labels a still captured from a tracked rectangle with vision inference (a short label plus an honest note), stores the image blob, and lists it in Saved captures."),

  // ---- Tools: the library shelf, agent-operable via libraryAction. ----
  N("tool-calculator", "Calculator", "tool", "A real four-function calculator on the canvas. Ops: calculate (expression), clear. The agent works it instead of doing long math in its head."),
  N("tool-notes", "Notes", "tool", "The user's notepad, saved on the phone. Ops: append, replace, read, clear. Proof photos pin above the pad beside the note they prove."),
  N("tool-timer", "Timer", "tool", "Countdown timer and stopwatch. Ops: start, set, stopwatch, pause, reset, read. A timer with a purpose gets a chain scripted ahead of time."),
  N("tool-weather", "Weather", "tool", "Live weather for Springdale, Arkansas, fetched by the app itself from Open-Meteo. Ops: check, refresh, read. Never state a temperature unseen."),
  N("tool-media", "Media", "tool", "Opens the user's own files (image, video, audio) and plays YouTube/Vimeo links. Ops: load, open, stop, analyze, ask, read. Analysis on request only."),
  N("tool-terminal", "Terminal", "tool", "Live PTY sessions in the detached terminal app — a shell tab, the real OpenCode harness tab, the agent's own tab. Ops via terminalAction: write (type, optionally without Enter), read (screen output back — the awareness loop), open (new session). An explicit user terminal ask approves its own action (unasked actions stay gated); injected only when the terminal is in play and executed server-side, then outcomes ride follow-up passes (up to three rounds per ask)."),

  // ---- Senses: client-side engines that feed the brain. ----
  N("sense-camera", "Camera feed", "sense", "Front/rear camera as a sense, not just a display: live feed, hidden feed, or off. The composite snapshot is what the brain sees each pass."),
  N("sense-look", "Look (hidden still)", "sense", "See without showing: wakes the camera hidden, snaps and saves one still, reacts with a recreation window. Asked, curious, or agent-ordered; never wakes a sleeping camera unasked."),
  N("sense-objects", "Object detector", "sense", "On-device object detection (MediaPipe ObjectDetector) — finds whole objects first; the tracker aims it."),
  N("sense-edge", "Edge tracker", "sense", "Rectangle tracker with edge-detection fallback for unknown things; up to 3 tracks held on screen."),
  N("sense-landmarks", "Hand / face landmarks", "sense", "Landmark tracking for hands and face — one of the three trackers, runs alone."),
  N("sense-body", "Body pose", "sense", "Full body-pose tracking with joint names and smoothing — the workout-coach sense; one tracker at a time."),
  N("sense-notice", "Notice watcher", "sense", "Watches the feed for things entering or being held up; stirs a reaction — and can trigger a curious look of its own."),

  // ---- Foundation: deterministic client machinery the agent scripts. ----
  N("found-canvas", "Canvas (3 slots)", "foundation", "The stage: HTML / CSS / JS overlay slots over the feed or the blank canvas. Everything the agent builds lands here as pieces; the user can pinch, drag, dock."),
  N("found-chatbar", "Chat bar + voice in", "foundation", "Ask anything: typed or spoken. Routes to quickReply, placeOverlay, or a look, depending on the ask."),
  N("found-chatpage", "Chat page", "foundation", "Separate chat page, movable icon chip, fresh per session, optional auto-voice. Canvas untouched — but the wiring map lives here now, docked over the conversation."),
  N("found-avatar", "Orb / avatar host", "foundation", "The host: idle orb with hover rings, swipe up flips it to the tool; intros, reactions and closings are its expression channel — optional movement, guaranteed presence."),
  N("found-dock", "Orb dock", "foundation", "The slot machine: saved windows with glyph, color, animation and thumbnail; restore with photo and slots intact. × clears the canvas, the dock keeps its copy."),
  N("found-shelf", "Tool library shelf", "foundation", "The dock's second list: real working apps as overlay slots, tappable by the user and operable by the agent through the same code (root.__lib exec)."),
  N("found-chains", "Chains foundation", "foundation", "Deterministic plumbing, agent decides outcome: the agent pre-scripts the job in JSON (purpose / steps / camera / note / spoken line); the foundation executes exactly that."),
  N("found-tabs", "Tab strip", "foundation", "Open windows as tabs, each with its slots, dock link and library app id — survives reopening."),
  N("found-wallpaper", "Wallpapers", "foundation", "Boot-up intro and blank-canvas backdrops, restylable on request (style, count, color, speed)."),
  N("found-voice", "Voice out", "foundation", "Spoken lines: server-synthesized reply audio plus device voice; listen buttons on cards read them aloud."),
  N("found-templates", "Template library", "foundation", "Editable code templates managed with JSON: each template is a folder of real HTML/CSS/JS with {{field}} holes, registered in manifest.json (enabled, order, typed fields with limits/defaults). The foundation validates a fill against the manifest and injects it deterministically; an invalid fill falls back to freeform. Always optional — enabled:false ships a template dark, and freeform stays first-class."),
  N("found-map", "Wiring map (in chat)", "foundation", "The robot's picture of its own brain, built into chat mode: every instruction set, brain pass, sense, tool, foundation piece and storage table as one pan-and-zoom diagram. Chat answers light up the pieces they mean; tap any piece for what it does and what it connects to, ask the robot about it, or edit the diagram — JSON underneath — without leaving chat. The map is live: instruction pieces carry their actual guide text, and their wires decide which passes receive them, so editing the map edits what the robot runs."),
  N("found-terminal", "Detached terminal app", "foundation", "The standalone terminal app/PWA: tabs are live PTY sessions (WS /terminal/:id), owned by the PTY host on this machine (the robot server by default, or the detached terminal service when TERMINAL_SERVICE_URL proxies delegation to it); its >_ chip in the robot app opens it in its own tab/task. The agent's channel into it is terminalAction (gated); the user's own typing is never gated."),

  // ---- Storage: the robot's own tables. ----
  N("store-captures", "captures", "storage", "Saved stills: tracked-rectangle captures, chain proof photos, and look pictures — image blobs with labels."),
  N("store-dock", "dock_windows", "storage", "Docked windows: name, slots JSON, glyph/color/animation thumbnail."),
  N("store-canvas", "canvas_state + creations", "storage", "Canvas memory: the three slots as the agent last left them, plus the build log of what it made."),
  N("store-tabs", "canvas_tabs", "storage", "The tab strip's memory: open windows, slots, dock links."),
  N("store-wallpaper", "wallpaper_state", "storage", "Intro and canvas wallpaper configs."),
  N("store-history", "region_questions", "storage", "History of questions asked about tracked regions."),
  N("store-map", "map_doc", "storage", "The wiring map itself: one JSON document (nodes, edges, positions, instruction texts) — the source of truth behind the diagram in chat AND the instruction ledger every brain pass loads its guides from."),
  N("store-terminal", "terminal_registry", "storage", "The detached terminal app's session tabs as remembered metadata (id, title, command, cwd, owner, last state, size) — relaunched on the computer version after a restart; scrollback itself is never stored."),
  N("store-approvals", "approval_gate_state", "storage", "Approval-gates toggle state: whether the agent must ask before external/computer actions and terminal delegation. Saved server-side; the Settings toggle and the 'approval gates on/off' commands read and write it."),
];

const E = (from: string, to: string, label?: string): SeedEdge =>
  label ? { from, to, label } : { from, to };

export const SEED_EDGES: SeedEdge[] = [
  // Instruction sets composed into passes (from the composition sites).
  // These wires are the live composition: a pass receives an
  // instruction set exactly where a wire runs into it (some
  // only under a condition — the look guide on a look pass,
  // the charter when camera state rides along). Cutting a
  // wire takes the guide out of that pass; wiring a guide
  // somewhere new hands it to that pass too.
  E("ins-slot", "pass-place"), E("ins-sense", "pass-place"),
  E("ins-visual-answer", "pass-place"), E("ins-video", "pass-place"),
  E("ins-avatar", "pass-place"), E("ins-wallpaper", "pass-place"),
  E("ins-balance", "pass-place"), E("ins-show", "pass-place"),
  E("ins-library", "pass-place"), E("ins-dock", "pass-place"),
  E("ins-templates", "pass-place"), E("ins-terminal", "pass-place"),
  E("ins-charter", "pass-place"),
  E("ins-tracking", "pass-place"), E("ins-targeting", "pass-place"),
  E("ins-tracker", "pass-place", "tracking lines"),
  E("ins-look", "pass-place", "look pass"),
  E("ins-slot", "pass-draw"), E("ins-sense", "pass-draw"),
  E("ins-video", "pass-draw"), E("ins-next-step", "pass-draw"),
  E("ins-avatar", "pass-draw"), E("ins-wallpaper", "pass-draw"),
  E("ins-library", "pass-draw"), E("ins-dock", "pass-draw"),
  E("ins-templates", "pass-draw"), E("ins-terminal", "pass-draw"),
  E("ins-charter", "pass-draw"),
  E("ins-tracking", "pass-draw"), E("ins-tracker", "pass-draw"),
  E("ins-targeting", "pass-draw"),
  E("ins-avatar", "pass-quick"), E("ins-quick-intro", "pass-quick"),
  E("ins-chat", "pass-chat"), E("ins-cartridge", "pass-chat"),
  // Driver pass wires (capability roadmap P2): the broad set the
  // driver instance may draw on, mirroring GUIDE_WIRING's
  // pass-driver entries — the chat page's own guide stays out.
  E("ins-driver", "pass-driver", "driver turn"),
  E("ins-slot", "pass-driver"), E("ins-sense", "pass-driver"),
  E("ins-charter", "pass-driver"), E("ins-look", "pass-driver"),
  E("ins-tracking", "pass-driver"), E("ins-tracker", "pass-driver"),
  E("ins-targeting", "pass-driver"), E("ins-next-step", "pass-driver"),
  E("ins-avatar", "pass-driver"), E("ins-balance", "pass-driver"),
  E("ins-show", "pass-driver"), E("ins-quick-intro", "pass-driver"),
  E("ins-visual-answer", "pass-driver"), E("ins-video", "pass-driver"),
  E("ins-wallpaper", "pass-driver"), E("ins-dock", "pass-driver"),
  E("ins-library", "pass-driver"), E("ins-templates", "pass-driver"),
  E("ins-terminal", "pass-driver"), E("ins-cartridge", "pass-driver"),
  E("ins-charter", "pass-analyze-frame"), E("ins-next-step", "pass-analyze-frame"),
  E("ins-tracking", "pass-analyze-frame"), E("ins-tracker", "pass-analyze-frame"),
  E("ins-targeting", "pass-analyze-frame"),
  E("ins-charter", "pass-analyze-section"), E("ins-next-step", "pass-analyze-section"),
  E("ins-tracking", "pass-analyze-section"), E("ins-tracker", "pass-analyze-section"),
  E("ins-targeting", "pass-analyze-section"),

  // Senses feeding passes.
  E("sense-camera", "pass-place", "composite snapshot"),
  E("sense-camera", "pass-draw"), E("sense-camera", "pass-analyze-frame"),
  E("sense-camera", "pass-analyze-section"), E("sense-camera", "pass-scene"),
  E("sense-look", "pass-place", "the still + why"),
  E("sense-notice", "pass-react", "noticed thing"),
  E("sense-notice", "sense-look", "curiosity"),
  E("sense-objects", "sense-edge", "detector first"),
  E("sense-edge", "pass-region", "picked region"),

  // Passes driving foundation + tools.
  E("pass-place", "found-canvas", "slot edits"),
  E("pass-draw", "found-canvas", "marks + pieces"),
  E("pass-place", "found-avatar", "intro / close"),
  E("pass-quick", "found-avatar", "reaction"),
  E("pass-react", "found-avatar", "bubble + line"),
  E("pass-place", "found-dock", "restore / save"),
  E("pass-place", "tool-calculator", "libraryAction"),
  E("pass-place", "tool-notes", "libraryAction"),
  E("pass-place", "tool-timer", "libraryAction + chain"),
  E("pass-place", "tool-weather", "libraryAction"),
  E("pass-place", "tool-media", "libraryAction"),
  E("pass-place", "tool-terminal", "terminalAction"),
  E("pass-draw", "tool-terminal", "terminalAction"),
  E("tool-terminal", "found-terminal", "types / reads"),
  E("found-terminal", "store-terminal"),
  E("pass-analyze-media", "tool-media", "analysis panel"),
  E("pass-chat", "found-chatpage"),
  E("ins-chat", "found-map", "when to light it"),
  E("pass-chat", "found-map", "lights the pieces"),
  E("found-chatpage", "found-map", "map panel"),
  E("found-map", "pass-chat", "ask about this piece"),
  E("sense-edge", "pass-save", "rectangle still"),
  E("pass-save", "store-captures", "labeled still"),
  E("found-chatbar", "pass-place", "build ask"),
  E("found-chatbar", "pass-quick", "simple ask"),
  E("found-chatbar", "sense-look", "'look at this'"),

  // Foundation wiring.
  E("found-shelf", "tool-calculator"), E("found-shelf", "tool-notes"),
  E("found-shelf", "tool-timer"), E("found-shelf", "tool-weather"),
  E("found-shelf", "tool-media"),
  E("found-avatar", "found-shelf", "swipe up = tool"),
  E("found-avatar", "found-dock", "orb dock"),
  E("found-canvas", "found-dock", "pinch to dock"),
  E("found-canvas", "found-tabs"),
  E("ins-templates", "found-templates", "catalog"),
  E("pass-place", "found-templates", "template fill"),
  E("found-templates", "found-canvas", "rendered slots"),
  E("found-wallpaper", "found-canvas", "blank stage"),
  E("tool-timer", "found-chains", "scripts the job"),
  E("found-chains", "sense-camera", "proof snap"),
  E("found-chains", "tool-notes", "writes the note"),
  E("found-chains", "found-voice", "spoken line"),

  // Storage.
  E("sense-look", "store-captures", "saveLookCapture"),
  E("found-chains", "store-captures", "proof photo"),
  E("sense-edge", "store-captures", "rectangle stills"),
  E("found-dock", "store-dock"),
  E("found-canvas", "store-canvas", "canvas memory"),
  E("found-tabs", "store-tabs"),
  E("found-wallpaper", "store-wallpaper"),
  E("pass-region", "store-history"),
  E("found-map", "store-map", "JSON underneath"),
  E("found-chatbar", "store-approvals", "approval gates"),
];

const COLUMN_X: Record<NodeKind, number> = {
  instruction: 0,
  pass: 330,
  sense: 660,
  tool: 990,
  foundation: 1320,
  storage: 1650,
};

export function buildSeedMap() {
  const perKind = new Map<NodeKind, number>();
  const nodes = SEED_NODES.map((n) => {
    const i = perKind.get(n.kind) ?? 0;
    perKind.set(n.kind, i + 1);
    return { ...n, x: COLUMN_X[n.kind], y: i * 72 };
  });
  return { version: 8, nodes, edges: SEED_EDGES };
}
