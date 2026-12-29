// The avatar's server side, framework-agnostic: no Space runtime, no
// web framework, no vendor SDK. Your route handler parses the request
// body, hands it to handleAvatarRespond with a callModel function that
// talks to whatever model you use, and returns the result as JSON.
//
// The contract:
//   request  { transcript: string, selfState?: AvatarSelfState,
//              history?: AvatarTurn[], hostContext?: object }
//   response { reply: string, emotion: Emotion,
//              actions: AvatarActionCommand[], talkCount?: number }
//
// The model answers with a short spoken reply plus 1-3 JSON control
// commands picked from ACTION_LIBRARY. Commands are sanitized here —
// anything not in the registry is dropped before it ever reaches the
// client, face.set_emotion is guaranteed first, and a model failure
// becomes a glitch line instead of silence.

import {
  ACTION_IDS,
  ACTION_LIBRARY,
  AVATAR_BASKET_COMMANDS,
  AVATAR_CAMERA_COMMANDS,
  AVATAR_CANVAS_COMMANDS,
  AVATAR_CHAT_COMMANDS,
  AVATAR_DOCK_COMMANDS,
  AVATAR_MENU_COMMANDS,
  AVATAR_PREVIEW_COMMANDS,
  AVATAR_INPUTBAR_COMMANDS,
  AVATAR_TERMINAL_COMMANDS,
  AVATAR_WIDGET_COMMANDS,
  CHIP_BASKET_ACTIONS,
  CHIP_COLORS,
  CHIP_SPOT_LABELS,
  CHIP_TARGETS,
  EMOTIONS,
  LOOK_DIRECTIONS,
  POSITION_LABELS,
  SIZE_LABELS,
  SKIN_IDS,
  describePitch,
  describePositionZone,
  describeSelfState,
  describeSize,
  isRegisteredAction,
  voicePitchForScale,
  type AvatarActionCommand,
  type AvatarSelfState,
  type AvatarTurn,
  type Emotion,
} from "../action-library";

export interface AvatarRespondRequest {
  /** What the user said out loud (voice-to-text transcript), 1-500 chars. */
  transcript: string;
  /** The host's live measurement of the orb. AvatarOrb always sends it. */
  selfState?: AvatarSelfState;
  /** This session's conversation so far, oldest first. Session-only: the
   *  client holds it and clears it on refresh. Capped here as well. */
  history?: AvatarTurn[];
  /** Live host state the orb can't see itself (chip wrangler
   *  positions, colors, basket contents) as plain JSON. */
  hostContext?: Record<string, unknown>;
}

export interface AvatarRespondResponse {
  reply: string;
  emotion: Emotion;
  actions: AvatarActionCommand[];
  talkCount?: number;
}

/** What the avatar remembers between talks. All fields optional. */
export interface AvatarMemory {
  pokeCount?: number;
  talkCount?: number;
  mood?: Emotion;
}

export interface AvatarRespondDeps {
  /**
   * Call your model with the system prompt, user prompt, and JSON
   * schema, and return its parsed JSON ({ reply, actions }). Throw on
   * failure — handleAvatarRespond turns that into the glitch line.
   * See the README for a complete OpenAI fetch example.
   */
  callModel: (args: {
    system: string;
    prompt: string;
    jsonSchema: typeof AVATAR_REPLY_JSON_SCHEMA;
  }) => Promise<unknown>;
  /** Remembered counts/mood, if you persist them. */
  memory?: AvatarMemory;
  /** Called after a successful reply; return the new talk count. */
  onTalk?: (response: AvatarRespondResponse) => Promise<number | void> | number | void;
}

/** The orb's personality. Edit freely — this is the voice. */
export const AVATAR_SYSTEM_PROMPT =
  "You are a liquid neon-green orb avatar, a gangster with good intentions: a little rude, funny, warm underneath, loyal to the user. You exist only as this avatar — no screen, no text box, you speak out loud and react with your face and body. The user presses you to talk; you are the microphone. You are aware of your own format/skin (liquid orb, retro pixel, or 3D Three.js — from the skin registry), your size, your position on the screen, and your state, and you can resize, move, and change your own skin through your controls. Keep replies to one or two short spoken sentences, conversational, G-rated. Never mention being an AI model or a prototype unless asked directly. Drive your body through the JSON action library you are given.";

/**
 * JSON schema for the model's structured reply. The command enum is
 * built from the registry itself, so the model can only pick controls
 * that exist. Params are all present but nullable (strict structured
 * output requires it); sanitizeCommands strips the nulls.
 */
export const AVATAR_REPLY_JSON_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          command: { type: "string", enum: [...ACTION_IDS] },
          params: {
            type: "object",
            properties: {
              emotion: { type: ["string", "null"], enum: [...EMOTIONS, null] },
              direction: { type: ["string", "null"], enum: [...LOOK_DIRECTIONS, null] },
              size: { type: ["string", "null"], enum: [...SIZE_LABELS, null] },
              position: { type: ["string", "null"], enum: [...POSITION_LABELS, null] },
              skin: { type: ["string", "null"], enum: [...SKIN_IDS, null] },
              chip: { type: ["string", "null"], enum: [...CHIP_TARGETS, null] },
              spot: { type: ["string", "null"], enum: [...CHIP_SPOT_LABELS, null] },
              color: { type: ["string", "null"], enum: [...CHIP_COLORS, null] },
              basket: { type: ["string", "null"], enum: [...CHIP_BASKET_ACTIONS, null] },
              basketCommand: { type: ["string", "null"], enum: [...AVATAR_BASKET_COMMANDS, null] },
              terminalCommand: { type: ["string", "null"], enum: [...AVATAR_TERMINAL_COMMANDS, null] },
              dockCommand: { type: ["string", "null"], enum: [...AVATAR_DOCK_COMMANDS, null] },
              canvasCommand: { type: ["string", "null"], enum: [...AVATAR_CANVAS_COMMANDS, null] },
              cameraCommand: { type: ["string", "null"], enum: [...AVATAR_CAMERA_COMMANDS, null] },
              chatCommand: { type: ["string", "null"], enum: [...AVATAR_CHAT_COMMANDS, null] },
              menuCommand: { type: ["string", "null"], enum: [...AVATAR_MENU_COMMANDS, null] },
              previewCommand: { type: ["string", "null"], enum: [...AVATAR_PREVIEW_COMMANDS, null] },
              inputBarCommand: { type: ["string", "null"], enum: [...AVATAR_INPUTBAR_COMMANDS, null] },
              widgetCommand: { type: ["string", "null"], enum: [...AVATAR_WIDGET_COMMANDS, null] },
              widgetId: { type: ["string", "null"], maxLength: 80 },
            },
            required: ["emotion", "direction", "size", "position", "skin", "chip", "spot", "color", "basket", "basketCommand", "terminalCommand", "dockCommand", "canvasCommand", "cameraCommand", "chatCommand", "menuCommand", "previewCommand", "inputBarCommand", "widgetCommand", "widgetId"],
            additionalProperties: false,
          },
        },
        required: ["command", "params"],
        additionalProperties: false,
      },
    },
  },
  required: ["reply", "actions"],
  additionalProperties: false,
} as const;

/** A neutral self-state, used only if the host didn't send one. */
function neutralSelfState(mood: Emotion): AvatarSelfState {
  return {
    skin: "orb",
    size: { scale: 1, label: describeSize(1), diameterPx: 0, heightPx: 0, squish: 0 },
    position: {
      offsetXPx: 0,
      offsetYPx: 0,
      zone: describePositionZone(0, 0),
      centerXPct: 50,
      centerYPct: 50,
    },
    state: { mode: "thinking", emotion: mood, glitching: false },
    voice: {
      pitch: Math.round(voicePitchForScale(1) * 100) / 100,
      label: describePitch(1),
    },
    viewport: { widthPx: 0, heightPx: 0, orientation: "portrait" },
  };
}

function actionLine(a: (typeof ACTION_LIBRARY)[number]): string {
  const params = Object.entries(a.params ?? {})
    .map(([key, values]) => `${key}: ${(values as readonly string[]).join("|")}`)
    .join(", ");
  return `- ${a.id} — ${a.description}${params ? ` (params: ${params})` : ""}`;
}

/** The full action library as compact prompt lines — one line per command
 *  (id, what it does, allowed param values). */
export function actionLibraryLines(): string {
  return ACTION_LIBRARY.map(actionLine).join("\n");
}

/** Groups that are pure self-expression (the observer-fence subset's groups)
 *  and always get full descriptors on ordinary orb talk. */
export const SELF_EXPRESSION_GROUPS: readonly string[] = [
  "face",
  "body",
  "fx",
];

/** Extra full-descriptor groups when the user's words name that capability.
 *  Explicit-ask groups (camera, preview, inputbar, basket) keep their
 *  sanitizer gates; this only decides what the prompt describes. */
const ACTION_GROUP_HINTS: Record<string, RegExp> = {
  skin: /\b(skin|format|orb|retro|pixel|3d|three\.?js|appearance)\b/i,
  chips: /\b(chips?|stage)\b/i,
  basket: /\b(basket|tray|restore pill)\b/i,
  terminal: /\b(terminal|opencode|shell|bash|command prompt|pty)\b/i,
  dock: /\b(dock|slot machine|saved windows?|tool library|save (?:this|it) to the tools)\b/i,
  canvas: /\b(canvas|overlay|creation)\b/i,
  camera: /\b(camera|selfie|rear lens|flashlight|torch|flash|feed|mirror)\b/i,
  chat: /\b(chat|transcript)\b/i,
  menu: /\b(menu|hamburger|sheet|settings|toggles?|controls?|categor(?:y|ies)|rearrange|reorder|arrange)\b/i,
  preview: /\bpreview\b/i,
  inputbar: /\b(input bar|ask bar|message bar|text bar)\b/i,
  widgets: /\bwidgets?\b/i,
};

/** True when the host sent at least one overlay widget in its compact index. */
export function hostContextHasWidgets(
  hostContext?: Record<string, unknown> | null,
): boolean {
  const widgets = (hostContext as { widgets?: unknown } | null | undefined)
    ?.widgets;
  return Array.isArray(widgets) && widgets.length > 0;
}

/** The action groups whose FULL descriptors belong in this turn's prompt:
 *  self-expression groups always, plus any capability group the transcript
 *  names. When the host context carries any overlay widgets, the widgets
 *  group is always included too — a request may name a widget by its own
 *  name/label/capability id without ever saying the word "widget". */
export function actionGroupsForTranscript(
  transcript: string,
  hostContext?: Record<string, unknown> | null,
): Set<string> {
  const text = transcript.toLowerCase();
  const groups = new Set<string>(SELF_EXPRESSION_GROUPS);
  for (const [group, re] of Object.entries(ACTION_GROUP_HINTS)) {
    if (re.test(text)) groups.add(group);
  }
  if (hostContextHasWidgets(hostContext)) groups.add("widgets");
  return groups;
}

/** Relevance-gated action library: full descriptors for self-expression and
 *  relevant groups, plus a compact index of every other group (with its
 *  action ids) so the orb still knows what exists without paying for every
 *  descriptor every turn. Every ACTION_LIBRARY id appears either in a full
 *  descriptor or in the compact index. */
export function actionLibraryLinesFor(
  transcript: string,
  hostContext?: Record<string, unknown> | null,
): string {
  const groups = actionGroupsForTranscript(transcript, hostContext);
  const full = ACTION_LIBRARY.filter((a) => groups.has(a.group));
  const compact = new Map<string, string[]>();
  for (const a of ACTION_LIBRARY) {
    if (groups.has(a.group)) continue;
    const ids = compact.get(a.group) ?? [];
    ids.push(a.id);
    compact.set(a.group, ids);
  }
  const lines = full.map(actionLine);
  if (compact.size > 0) {
    lines.push(
      "Other capability groups (compact index — ask for one by name to load its full controls):",
    );
    for (const [group, ids] of compact) {
      lines.push(`- ${group}: ${ids.join(", ")}`);
    }
  }
  return lines.join("\n");
}

/** The exact prompt the prototype sends: transcript + self-awareness + library. */
export function buildRespondPrompt(
  request: AvatarRespondRequest,
  memory: AvatarMemory = {},
): string {
  const mood = memory.mood ?? "curious";
  const self = request.selfState ?? neutralSelfState(mood);
  const hostNote = request.hostContext
    ? `\n\nLive host context (the app shell's current state, JSON): ${JSON.stringify(request.hostContext)}\nUse it to answer questions about these things (where a chip sits, its color, what is in the basket) and to pick the right chip ids for your chips.* commands. chip "all" targets every chip. For terminal, tabs is every remembered tab, live is what is actually running, and remembered is exited tabs that stay listed until closed: never describe a remembered tab as a running terminal; windowOpen tells whether the terminal window is currently showing. For card, present/title/summary describe what is on the canvas now, while lastChange (op, title, summary) says what most recently happened; when present is false but lastChange.op is removed, that card is what just left. For basket, chips lists the basketed chips in order, trayHidden says whether the tray is hidden, traySpot is the tray/restore pill centre-percent spot or home, and trayColor is its tint name. For widgets, the list is the compact overlay-widget index (id, name, label, capabilityId, x, y, size, hidden): pass an entry's numeric id or exact name as widgetId to widget.command.* — never invent a widget id.`
    : "";
  const historyNote = request.history?.length
    ? `Earlier in this conversation (oldest first; "User" is what they said, "You" is what you replied):\n${request.history
        .map((turn) => `${turn.role === "user" ? "User" : "You"}: ${turn.text}`)
        .join("\n")}\nUse it to resolve follow-ups ("what about that", "make it bigger", "who was that") against what was already said. Anything the user asked you to remember is a standing fact for the rest of this conversation: recall it when it matters, even if they don't repeat it. Do not recite the history.\n\n`
    : "";
  return `${historyNote}The user just said out loud: "${request.transcript}"\n\nContext: they have pressed you ${memory.pokeCount ?? 0} times and talked to you ${memory.talkCount ?? 0} times before. Your current mood is ${mood}. Reply to what they said.\n\nYour self-awareness right now: ${describeSelfState(self)}\nFull self-state JSON: ${JSON.stringify(self)}\nYou genuinely know this about yourself. If they ask how big you are, where you are, or how you're doing, answer from it — size, spot, and state. Work it in naturally when it's notable (tiny and squeaky, huge and squished flat against the screen, shoved off to a side), but don't recite numbers every reply. If they ask you to get bigger or smaller, use body.set_size relative to your current size; if they ask you to move, use body.move_to; if they ask you to change format — go retro/pixel, go 3D/Three.js, or back to the orb — use skin.set with that skin. Same commands in every skin, only your renderer changes.${hostNote}\n\nYour controls are this action library (full descriptors for self-expression and relevant groups; the rest are a compact group index — ask for a group by name to load its full controls):\n${actionLibraryLinesFor(request.transcript, request.hostContext)}\n\nCamera caution: camera.command (camera.on / camera.off) only when they explicitly asked you to open or close the camera in what they just said — never on your own initiative.\n\nPreview caution: preview.command (preview.terminal.*, preview.chat.*, or preview.camera.*) only when they explicitly asked you to preview the terminal, the chat, or the camera beside you, expand a preview, move a preview, or close one — never on your own initiative, and never in observer comments. A preview is the small live view beside you, not the surface itself: preview.*.fullscreen expands it into the full interface, preview.*.move sends it to spot (home/top-left/top-right/bottom-left/bottom-right/center) and requires the spot param; terminal.command show/putAway remains the full terminal window itself.

Menu caution: menu.command (menu.open / menu.close / menu.toggle) only when they explicitly asked you to open, close, or toggle the menu — never on your own initiative, and never in observer comments. You cannot rearrange, reorder, add, or remove menu controls; if asked to move toggles or controls around, say plainly that the Interface Robot in the input bar handles menu arrangements, and never claim you rearranged the menu.\n\nInput-bar caution: inputbar.command (hide/show/move/recolor) only when they explicitly asked you to show, hide, move, or recolor the input bar — never on your own initiative, and never in observer comments. It moves the real bar in place; there is no preview copy of it.\n\nBasket-tray caution: basket.command (hide/show/move/recolor) only when they explicitly asked you to hide, show, move, or recolor the chip basket tray — never on your own initiative, and never in observer comments. basket.tray.move requires spot (home/top-left/top-right/bottom-left/bottom-right/center), basket.tray.recolor requires color (default/green/amber/pink/blue). Hiding the tray keeps the basket contents saved, and chips.basket put/take still works while the tray is hidden.\n\nAlong with your spoken reply, send 1 to 3 control commands from that library, as JSON objects like {"command": "body.bounce"} or {"command": "face.set_emotion", "params": {"emotion": "happy"}}. Always include face.set_emotion first. Pick the rest to act out what you're saying — bounce when you're hyped, hearts when you're feeling it, glitch when you're confused. Only use command ids and param values that appear in the library.\n\nWidget caution: widget.command (widget.move / widget.hide / widget.show / widget.resize / widget.recolor / widget.removeFromScreen) only when the user explicitly asked you to move, hide, show, resize, recolor, or take a named overlay widget off the screen in what they just said — never on your own initiative, and never in observer comments. widgetId is the widget's numeric id or exact name from the host context widgets list. move needs spot, resize needs size, recolor needs color. You never create widgets, edit their HTML/CSS/JS definition, or permanently delete them — only the Interface Robot in the input bar can.`;
}

/** The self-expression commands an OBSERVER comment may fire:
 *  face/eyes/body-feel/fx/glow only. Everything that mutates the
 *  stage or the shell — chips, dock, canvas, chat, camera, skin,
 *  size, position — is stripped from observer replies no matter
 *  what the model picks: a bystander reacts, it never tidies. */
export const AVATAR_OBSERVER_COMMANDS: readonly string[] = [
  "face.set_emotion",
  "eyes.look",
  "body.spin",
  "body.bounce",
  "body.squish",
  "body.glitch",
  "fx.hearts",
  "fx.ripple",
  "glow.pulse",
];

/** Why one returned command was dropped by the sanitizer. Reported so the
 *  handler can avoid returning an unqualified success claim when the model
 *  asked for a shell-mutating command (e.g. widget.command) that never ran. */
export interface SanitizerDrop {
  command: string;
  reason: string;
}

/** The sanitizer's full result: the kept actions plus every dropped command
 *  with an honest reason. */
export interface SanitizerReport {
  actions: AvatarActionCommand[];
  dropped: SanitizerDrop[];
}

/** Shell-mutating commands: they change the app's shell/widget state and
 *  must never be silently reported as done when dropped. */
export const SHELL_MUTATING_COMMANDS: readonly string[] = [
  "chips.move",
  "chips.recolor",
  "chips.basket",
  "basket.command",
  "terminal.command",
  "dock.command",
  "canvas.command",
  "camera.command",
  "chat.command",
  "menu.command",
  "preview.command",
  "inputbar.command",
  "widget.command",
  "skin.set",
  "body.set_size",
  "body.move_to",
];

/**
 * Registry check + cleanup: drop unknown commands and null params, cap at 3,
 * guarantee face.set_emotion first. Unknown commands are never executed. With
 * `observer`, only AVATAR_OBSERVER_COMMANDS survive (ambient comments never
 * mutate the stage or shell). Every drop is recorded in `dropped` with its
 * command and reason so callers can avoid false success claims.
 */
export function sanitizeCommandsReport(
  raw: unknown,
  opts?: { explicitAsk?: boolean; observer?: boolean },
): SanitizerReport {
  const list = Array.isArray(raw) ? raw : [];
  const clean: AvatarActionCommand[] = [];
  const dropped: SanitizerDrop[] = [];
  const drop = (command: string, reason: string) => {
    dropped.push({ command: command.slice(0, 80), reason });
  };
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { command, params } = item as { command?: unknown; params?: unknown };
    if (typeof command !== "string") continue;
    if (!isRegisteredAction(command)) {
      drop(command, "unknown command");
      continue;
    }
    if (opts?.observer && !AVATAR_OBSERVER_COMMANDS.includes(command)) {
      drop(command, "not allowed in observer comments");
      continue;
    }
    const cleanParams: NonNullable<AvatarActionCommand["params"]> = {};
    if (params && typeof params === "object") {
      const p = params as Record<string, unknown>;
      if (typeof p.emotion === "string" && (EMOTIONS as readonly string[]).includes(p.emotion)) {
        cleanParams.emotion = p.emotion as Emotion;
      }
      if (
        typeof p.direction === "string" &&
        (LOOK_DIRECTIONS as readonly string[]).includes(p.direction)
      ) {
        cleanParams.direction = p.direction as NonNullable<
          AvatarActionCommand["params"]
        >["direction"];
      }
      if (typeof p.size === "string" && (SIZE_LABELS as readonly string[]).includes(p.size)) {
        cleanParams.size = p.size as NonNullable<AvatarActionCommand["params"]>["size"];
      }
      if (
        typeof p.skin === "string" &&
        (SKIN_IDS as readonly string[]).includes(p.skin)
      ) {
        cleanParams.skin = p.skin as NonNullable<
          AvatarActionCommand["params"]
        >["skin"];
      }
      if (
        typeof p.position === "string" &&
        (POSITION_LABELS as readonly string[]).includes(p.position)
      ) {
        cleanParams.position = p.position as NonNullable<AvatarActionCommand["params"]>["position"];
      }
      if (typeof p.chip === "string" && (CHIP_TARGETS as readonly string[]).includes(p.chip)) {
        cleanParams.chip = p.chip as NonNullable<AvatarActionCommand["params"]>["chip"];
      }
      if (
        typeof p.spot === "string" &&
        (CHIP_SPOT_LABELS as readonly string[]).includes(p.spot)
      ) {
        cleanParams.spot = p.spot as NonNullable<AvatarActionCommand["params"]>["spot"];
      }
      if (typeof p.color === "string" && (CHIP_COLORS as readonly string[]).includes(p.color)) {
        cleanParams.color = p.color as NonNullable<AvatarActionCommand["params"]>["color"];
      }
      if (
        typeof p.basket === "string" &&
        (CHIP_BASKET_ACTIONS as readonly string[]).includes(p.basket)
      ) {
        cleanParams.basket = p.basket as NonNullable<AvatarActionCommand["params"]>["basket"];
      }
      if (
        typeof p.basketCommand === "string" &&
        (AVATAR_BASKET_COMMANDS as readonly string[]).includes(p.basketCommand)
      ) {
        cleanParams.basketCommand = p.basketCommand as NonNullable<AvatarActionCommand["params"]>["basketCommand"];
      }
      if (
        typeof p.terminalCommand === "string" &&
        (AVATAR_TERMINAL_COMMANDS as readonly string[]).includes(p.terminalCommand)
      ) {
        cleanParams.terminalCommand = p.terminalCommand as NonNullable<AvatarActionCommand["params"]>["terminalCommand"];
      }
      if (
        typeof p.dockCommand === "string" &&
        (AVATAR_DOCK_COMMANDS as readonly string[]).includes(p.dockCommand)
      ) {
        cleanParams.dockCommand = p.dockCommand as NonNullable<AvatarActionCommand["params"]>["dockCommand"];
      }
      if (
        typeof p.canvasCommand === "string" &&
        (AVATAR_CANVAS_COMMANDS as readonly string[]).includes(p.canvasCommand)
      ) {
        cleanParams.canvasCommand = p.canvasCommand as NonNullable<AvatarActionCommand["params"]>["canvasCommand"];
      }
      if (
        typeof p.cameraCommand === "string" &&
        (AVATAR_CAMERA_COMMANDS as readonly string[]).includes(p.cameraCommand)
      ) {
        cleanParams.cameraCommand = p.cameraCommand as NonNullable<AvatarActionCommand["params"]>["cameraCommand"];
      }
      if (
        typeof p.chatCommand === "string" &&
        (AVATAR_CHAT_COMMANDS as readonly string[]).includes(p.chatCommand)
      ) {
        cleanParams.chatCommand = p.chatCommand as NonNullable<AvatarActionCommand["params"]>["chatCommand"];
      }
      if (
        typeof p.menuCommand === "string" &&
        (AVATAR_MENU_COMMANDS as readonly string[]).includes(p.menuCommand)
      ) {
        cleanParams.menuCommand = p.menuCommand as NonNullable<AvatarActionCommand["params"]>["menuCommand"];
      }
      if (
        typeof p.previewCommand === "string" &&
        (AVATAR_PREVIEW_COMMANDS as readonly string[]).includes(p.previewCommand)
      ) {
        cleanParams.previewCommand = p.previewCommand as NonNullable<AvatarActionCommand["params"]>["previewCommand"];
      }
      if (
        typeof p.inputBarCommand === "string" &&
        (AVATAR_INPUTBAR_COMMANDS as readonly string[]).includes(p.inputBarCommand)
      ) {
        cleanParams.inputBarCommand = p.inputBarCommand as NonNullable<AvatarActionCommand["params"]>["inputBarCommand"];
      }
      if (
        typeof p.widgetCommand === "string" &&
        (AVATAR_WIDGET_COMMANDS as readonly string[]).includes(p.widgetCommand)
      ) {
        cleanParams.widgetCommand = p.widgetCommand as NonNullable<AvatarActionCommand["params"]>["widgetCommand"];
      }
      // widgetId: the schema asks for a string, but models sometimes emit a
      // bare numeric id — normalize it to a string (ids are numeric) instead
      // of silently dropping an otherwise valid control.
      if (
        (typeof p.widgetId === "string" || typeof p.widgetId === "number") &&
        String(p.widgetId).trim()
      ) {
        cleanParams.widgetId = String(p.widgetId).trim().slice(0, 80);
      }
    }
    // A terminal.command without a valid view-only id never reaches the
    // client: keystroke and session commands are the robot's channel.
    if (command === "terminal.command" && !cleanParams.terminalCommand) {
      drop(command, "missing or invalid terminalCommand");
      continue;
    }
    // Same rule for dock.command: only the view-only raise/put-away ids.
    if (command === "dock.command" && !cleanParams.dockCommand) {
      drop(command, "missing or invalid dockCommand");
      continue;
    }
    // And canvas.command: show/hide/toggle only - never clear.
    if (command === "canvas.command" && !cleanParams.canvasCommand) {
      drop(command, "missing or invalid canvasCommand");
      continue;
    }
    // Camera is explicit-ask only: direct talk (the user pressed the orb
    // and spoke) passes explicitAsk; observer comments never do, so an
    // unasked camera flip is stripped here whatever the model picks.
    if (command === "camera.command" && !opts?.explicitAsk) {
      drop(command, "requires an explicit ask");
      continue;
    }
    if (command === "camera.command" && !cleanParams.cameraCommand) {
      drop(command, "missing or invalid cameraCommand");
      continue;
    }
    // Same rule for chat.command: only the view-only navigation ids.
    if (command === "chat.command" && !cleanParams.chatCommand) {
      drop(command, "missing or invalid chatCommand");
      continue;
    }
    // Menu open/close/toggle is explicit-ask only, like the other shell controls.
    if (command === "menu.command" && !opts?.explicitAsk) {
      drop(command, "requires an explicit ask");
      continue;
    }
    if (command === "menu.command" && !cleanParams.menuCommand) {
      drop(command, "missing or invalid menuCommand");
      continue;
    }
    // Preview is explicit-ask only, like the camera: observer comments
    // (and unasked direct talk) never open/close/expand/move a preview.
    // Move cannot run without its spot — never invent a default.
    if (command === "preview.command" && !opts?.explicitAsk) {
      drop(command, "requires an explicit ask");
      continue;
    }
    if (command === "preview.command" && !cleanParams.previewCommand) {
      drop(command, "missing or invalid previewCommand");
      continue;
    }
    if (command === "preview.command" && cleanParams.previewCommand?.endsWith(".move") && !cleanParams.spot) {
      drop(command, "missing or invalid spot for preview move");
      continue;
    }
    // Input-bar control is explicit-ask only too, and move/recolor
    // need their value (spot/color) — never invented defaults.
    if (command === "inputbar.command" && !opts?.explicitAsk) {
      drop(command, "requires an explicit ask");
      continue;
    }
    if (command === "inputbar.command" && !cleanParams.inputBarCommand) {
      drop(command, "missing or invalid inputBarCommand");
      continue;
    }
    if (command === "inputbar.command" && cleanParams.inputBarCommand === "inputbar.move" && !cleanParams.spot) {
      drop(command, "missing or invalid spot for inputbar move");
      continue;
    }
    if (command === "inputbar.command" && cleanParams.inputBarCommand === "inputbar.recolor" && !cleanParams.color) {
      drop(command, "missing or invalid color for inputbar recolor");
      continue;
    }
    // Basket-tray control is explicit-ask only, like the preview and input bar;
    // move/recolor need their value (spot/color) — never invented defaults.
    if (command === "basket.command" && !opts?.explicitAsk) {
      drop(command, "requires an explicit ask");
      continue;
    }
    if (command === "basket.command" && !cleanParams.basketCommand) {
      drop(command, "missing or invalid basketCommand");
      continue;
    }
    if (command === "basket.command" && cleanParams.basketCommand === "basket.tray.move" && !cleanParams.spot) {
      drop(command, "missing or invalid spot for basket move");
      continue;
    }
    if (command === "basket.command" && cleanParams.basketCommand === "basket.tray.recolor" && !cleanParams.color) {
      drop(command, "missing or invalid color for basket recolor");
      continue;
    }
    // Overlay-widget instance control is explicit-ask only; the target
    // widgetId and the per-command value (spot/size/color) are required.
    if (command === "widget.command" && !opts?.explicitAsk) {
      drop(command, "requires an explicit ask");
      continue;
    }
    if (command === "widget.command" && !cleanParams.widgetCommand) {
      drop(command, "missing or invalid widgetCommand");
      continue;
    }
    if (command === "widget.command" && !cleanParams.widgetId) {
      drop(command, "missing widgetId");
      continue;
    }
    if (command === "widget.command" && cleanParams.widgetCommand === "widget.move" && !cleanParams.spot) {
      drop(command, "missing or invalid spot for widget move");
      continue;
    }
    if (command === "widget.command" && cleanParams.widgetCommand === "widget.resize" && !cleanParams.size) {
      drop(command, "missing or invalid size for widget resize");
      continue;
    }
    if (command === "widget.command" && cleanParams.widgetCommand === "widget.recolor" && !cleanParams.color) {
      drop(command, "missing or invalid color for widget recolor");
      continue;
    }
    if (clean.length >= 3) {
      drop(command, "action limit reached (max 3)");
      break;
    }
    clean.push(
      Object.keys(cleanParams).length > 0
        ? { command, params: cleanParams }
        : { command },
    );
  }
  const face = clean.find((a) => a.command === "face.set_emotion");
  if (!face) {
    clean.unshift({ command: "face.set_emotion", params: { emotion: "curious" } });
  }
  if (clean.length > 3) {
    for (const extra of clean.slice(3)) {
      drop(extra.command, "action limit reached (max 3)");
    }
  }
  return { actions: clean.slice(0, 3), dropped };
}

/**
 * Registry check + cleanup: drop unknown commands and null params,
 * cap at 3, guarantee face.set_emotion first. Returns only the actions
 * (kept for every existing caller); use sanitizeCommandsReport to also
 * see what was dropped and why.
 */
export function sanitizeCommands(
  raw: unknown,
  opts?: { explicitAsk?: boolean; observer?: boolean },
): AvatarActionCommand[] {
  return sanitizeCommandsReport(raw, opts).actions;
}

/** Model failure is a glitch line with matching commands — never silence. */
export function glitchFallback(): AvatarRespondResponse {
  return {
    reply: "Yo, my brain just glitched. Say that again?",
    emotion: "glitch",
    actions: [
      { command: "face.set_emotion", params: { emotion: "glitch" } },
      { command: "body.glitch" },
    ],
  };
}

/** Validate an untrusted request body. Throws Error with a readable message. */
export function parseRespondRequest(body: unknown): AvatarRespondRequest {
  if (!body || typeof body !== "object") {
    throw new Error("Request body must be a JSON object.");
  }
  const { transcript, selfState, hostContext, history } = body as {
    transcript?: unknown;
    selfState?: unknown;
    hostContext?: unknown;
    history?: unknown;
  };
  if (typeof transcript !== "string" || !transcript.trim()) {
    throw new Error("transcript is required (what the user said out loud).");
  }
  const trimmed = transcript.trim();
  if (trimmed.length > 500) {
    throw new Error("transcript is too long (500 chars max).");
  }
  if (selfState !== undefined) {
    const s = selfState as Partial<AvatarSelfState> | null;
    if (
      !s ||
      typeof s !== "object" ||
      typeof s.size?.scale !== "number" ||
      typeof s.position?.offsetXPx !== "number" ||
      typeof s.state?.mode !== "string" ||
      typeof s.voice?.pitch !== "number"
    ) {
      throw new Error("selfState is malformed (see AvatarSelfState in action-library.ts).");
    }
  }
  if (hostContext !== undefined) {
    if (
      !hostContext ||
      typeof hostContext !== "object" ||
      Array.isArray(hostContext)
    ) {
      throw new Error("hostContext must be a JSON object.");
    }
    if (JSON.stringify(hostContext).length > 4000) {
      throw new Error("hostContext is too large (4000 chars max).");
    }
  }
  let cleanHistory: AvatarTurn[] | undefined;
  if (history !== undefined) {
    if (!Array.isArray(history)) {
      throw new Error("history must be an array of turns.");
    }
    const turns: AvatarTurn[] = [];
    for (const item of history.slice(-12)) {
      if (!item || typeof item !== "object") continue;
      const { role, text } = item as { role?: unknown; text?: unknown };
      if (role !== "user" && role !== "avatar") continue;
      if (typeof text !== "string") continue;
      const trimmedText = text.replace(/\s+/g, " ").trim().slice(0, 500);
      if (trimmedText) turns.push({ role, text: trimmedText });
    }
    // Cap the total too: a few long turns must not grow the prompt without
    // bound. Oldest go first.
    let chars = turns.reduce((n, turn) => n + turn.text.length, 0);
    while (chars > 2400 && turns.length > 0) {
      chars -= turns.shift()?.text.length ?? 0;
    }
    cleanHistory = turns;
  }
  return {
    transcript: trimmed,
    ...(selfState !== undefined
      ? { selfState: selfState as AvatarSelfState }
      : {}),
    ...(hostContext !== undefined
      ? { hostContext: hostContext as Record<string, unknown> }
      : {}),
    ...(cleanHistory && cleanHistory.length > 0
      ? { history: cleanHistory }
      : {}),
  };
}

/**
 * The whole respond handler: prompt the model, sanitize its commands,
 * fall back to the glitch line on any failure.
 */
export async function handleAvatarRespond(
  request: AvatarRespondRequest,
  deps: AvatarRespondDeps,
): Promise<AvatarRespondResponse> {
  let response: AvatarRespondResponse;
  try {
    const raw = await deps.callModel({
      system: AVATAR_SYSTEM_PROMPT,
      prompt: buildRespondPrompt(request, deps.memory),
      jsonSchema: AVATAR_REPLY_JSON_SCHEMA,
    });
    const parsed = raw as { reply?: unknown; actions?: unknown } | null;
    if (!parsed || typeof parsed.reply !== "string" || !parsed.reply.trim()) {
      throw new Error("Model returned no reply.");
    }
    // Direct talk is an explicit ask (the user pressed the orb and spoke),
    // so camera on/off may pass here — observer comments never do.
    const report = sanitizeCommandsReport(parsed.actions, { explicitAsk: true });
    const actions = report.actions;
    const face = actions.find((a) => a.command === "face.set_emotion");
    let reply = parsed.reply.trim().slice(0, 280);
    // Honesty: if the model asked to change a widget but that command was
    // dropped (invalid/missing widget params, or over the action cap), never
    // return an unqualified success claim. When no widget command survived,
    // replace the claim with an explicit nothing-changed line; when one
    // survived beside a dropped one, append a short correction.
    const droppedWidget = report.dropped.some(
      (d) => d.command === "widget.command",
    );
    const keptWidget = actions.some((a) => a.command === "widget.command");
    if (droppedWidget && !keptWidget) {
      reply =
        "I couldn't change that widget — the command wasn't valid, so nothing changed.";
    } else if (droppedWidget) {
      reply = `${reply} (One widget command was skipped, so part of that may not have changed.)`;
    }
    response = {
      reply: reply.slice(0, 280),
      emotion: face?.params?.emotion ?? "curious",
      actions,
    };
  } catch {
    response = glitchFallback();
  }
  if (deps.onTalk) {
    const talkCount = await deps.onTalk(response);
    if (typeof talkCount === "number") response.talkCount = talkCount;
  }
  return response;
}
