// The avatar's action library: the single registry of controls the AI can
// drive. The server hands this JSON to the model with every reply request,
// the model answers with commands picked from it, and the client executes
// those commands against the orb. One library, both sides — the model never
// invents a control that isn't registered here.

export const EMOTIONS = [
  "curious",
  "happy",
  "annoyed",
  "excited",
  "sleepy",
  "love",
  "glitch",
] as const;
export type Emotion = (typeof EMOTIONS)[number];

export const LOOK_DIRECTIONS = ["left", "right", "up", "down", "center"] as const;
export type LookDirection = (typeof LOOK_DIRECTIONS)[number];

/** Named sizes the orb can be — pinch lands anywhere, commands land here. */
export const SIZE_LABELS = ["tiny", "small", "normal", "big", "huge"] as const;
export type SizeLabel = (typeof SIZE_LABELS)[number];

/** Pinch range: really small to really big (1 = normal). */
export const MIN_ORB_SCALE = 0.16;
export const MAX_ORB_SCALE = 2.8;

export function clampOrbScale(scale: number): number {
  return Math.min(MAX_ORB_SCALE, Math.max(MIN_ORB_SCALE, scale));
}

/** The scale each named size means (1 = normal). */
export const SIZE_SCALES: Record<SizeLabel, number> = {
  tiny: 0.2,
  small: 0.55,
  normal: 1,
  big: 1.7,
  huge: 2.6,
};

/**
 * How the orb actually renders at a pinch scale. Up to the size that fits
 * the screen it grows evenly; past that the screen wins — height soft-caps
 * hard while width keeps bulging, so a really big orb visibly squishes
 * into a wide pancake instead of just cropping off-screen. `squish` is
 * 0 (round) to 1 (fully squished at max size).
 */
export function computeOrbVisualScale(
  scale: number,
  baseDiameterPx: number,
  viewportWidthPx: number,
  viewportHeightPx: number,
): { scaleX: number; scaleY: number; squish: number } {
  const s = clampOrbScale(scale);
  if (baseDiameterPx <= 0 || viewportWidthPx <= 0 || viewportHeightPx <= 0) {
    return { scaleX: s, scaleY: s, squish: 0 };
  }
  const desired = baseDiameterPx * s;
  const boxW = viewportWidthPx * 1.02;
  const capH = Math.min(viewportHeightPx * 0.72, boxW * 0.92);
  const visualW = desired <= boxW ? desired : boxW + (desired - boxW) * 0.45;
  const visualH = desired <= capH ? desired : capH + (desired - capH) * 0.1;
  const squishStart = Math.min(boxW, capH);
  const squish =
    desired <= squishStart
      ? 0
      : Math.min(
          1,
          (desired - squishStart) /
            Math.max(baseDiameterPx * MAX_ORB_SCALE - squishStart, 1),
        );
  return {
    scaleX: visualW / baseDiameterPx,
    scaleY: visualH / baseDiameterPx,
    squish,
  };
}

/**
 * Speech-synthesis pitch for a pinch scale, smoothly (log) mapped:
 * normal size keeps the orb's usual deep 0.55, really small squeaks up
 * toward ~1.5, really big/squished drops toward ~0.31.
 */
export function voicePitchForScale(scale: number): number {
  const s = clampOrbScale(scale);
  return Math.min(1.85, Math.max(0.18, 0.55 * Math.pow(1 / s, 0.55)));
}

/** Named pitch classes, squeaky (tiny) to rumble (huge/squished). */
export const PITCH_LABELS = ["squeaky", "high", "normal", "deep", "rumble"] as const;
export type PitchLabel = (typeof PITCH_LABELS)[number];

/** The pitch class a pinch scale sounds like. */
export function describePitch(scale: number): PitchLabel {
  const pitch = voicePitchForScale(scale);
  if (pitch >= 1.15) return "squeaky";
  if (pitch >= 0.8) return "high";
  if (pitch >= 0.45) return "normal";
  if (pitch >= 0.36) return "deep";
  return "rumble";
}

/** Named spots the orb can move itself to. Dragging lands anywhere. */
export const POSITION_LABELS = ["center", "left", "right", "up", "down"] as const;
export type PositionLabel = (typeof POSITION_LABELS)[number];

/** Where the orb is sitting, in words — diagonals included. */
export type PositionZone =
  | "center"
  | "left"
  | "right"
  | "up"
  | "down"
  | "up-left"
  | "up-right"
  | "down-left"
  | "down-right";

export const AVATAR_MODES = ["idle", "listening", "thinking", "speaking"] as const;
export type AvatarMode = (typeof AVATAR_MODES)[number];

/**
 * Skin / format registry ids. A skin is only a renderer: every skin is
 * mapped to the SAME JSON action-library commands (see SKIN_REGISTRY
 * below), so face/body/fx/size/move/skin commands never change meaning
 * when the format changes — liquid orb, retro pixel, or real 3D.
 */
export const SKIN_IDS = ["orb", "retro", "3d"] as const;
export type SkinId = (typeof SKIN_IDS)[number];

export function isSkinId(value: unknown): value is SkinId {
  return typeof value === "string" && (SKIN_IDS as readonly string[]).includes(value);
}

/**
 * The avatar's awareness of itself, as plain JSON. The host measures the
 * real rendered orb (pinch scale, drag offset, mode, emotion) and sends
 * this snapshot with every prompt, so the model knows how big it is,
 * where it is sitting, and what state it is in — and can answer for it.
 */
/** One remembered turn of the orb's session conversation. Session-only:
 *  the client holds it and clears it on refresh; both ends cap it. */
export interface AvatarTurn {
  role: "user" | "avatar";
  text: string;
}

export interface AvatarSelfState {
  /** Current skin/format id from the skin registry ("orb" | "retro" | "3d"). */
  skin: SkinId;
  size: {
    /** Pinch scale, 1 = normal. */
    scale: number;
    label: SizeLabel;
    /** Rendered width in px, measured from the actual orb. */
    diameterPx: number;
    /** Rendered height in px — less than the width once squished. */
    heightPx: number;
    /** 0 = round, 1 = fully squished against the screen at max size. */
    squish: number;
  };
  position: {
    /** Drag offset in px from screen center. */
    offsetXPx: number;
    offsetYPx: number;
    zone: PositionZone;
    /** Orb center as a % of the viewport (50/50 = dead center). */
    centerXPct: number;
    centerYPct: number;
  };
  state: {
    mode: AvatarMode;
    emotion: Emotion;
    glitching: boolean;
  };
  voice: {
    /** Current speech-synthesis pitch, mapped from size. */
    pitch: number;
    /** Pitch class: squeaky when tiny, rumble when huge/squished. */
    label: PitchLabel;
  };
  viewport: {
    widthPx: number;
    heightPx: number;
    orientation: "portrait" | "landscape";
  };
}

/** The named size a pinch scale reads as. */
export function describeSize(scale: number): SizeLabel {
  if (scale < 0.35) return "tiny";
  if (scale < 0.8) return "small";
  if (scale < 1.25) return "normal";
  if (scale < 2) return "big";
  return "huge";
}

/** The zone a drag offset (px from center) reads as. */
export function describePositionZone(offsetXPx: number, offsetYPx: number): PositionZone {
  const x = offsetXPx < -48 ? "left" : offsetXPx > 48 ? "right" : "";
  const y = offsetYPx < -48 ? "up" : offsetYPx > 48 ? "down" : "";
  if (x && y) return `${y}-${x}` as PositionZone;
  return (x || y || "center") as PositionZone;
}

/** One plain-language sentence of self-awareness, for the model's prompt. */
export function describeSelfState(self: AvatarSelfState): string {
  const where =
    self.position.zone === "center"
      ? "sitting dead center of the screen"
      : `sitting ${self.position.zone.replace("-", " and ")} of center on the screen`;
  const across =
    self.size.diameterPx > 0
      ? `, about ${Math.round(self.size.diameterPx)}px across`
      : "";
  const screen =
    self.viewport.widthPx > 0 ? ` The screen is ${self.viewport.orientation}.` : "";
  const squished =
    self.size.squish > 0.4
      ? " You have outgrown the screen and are visibly squished flat against it, wider than you are tall, and your voice has dropped deep from the squeeze."
      : self.size.squish > 0.05
        ? " You are starting to squish against the edges of the screen."
        : "";
  const squeaky =
    self.size.scale < 0.35 ? " You are really tiny." : "";
  const voice =
    self.voice.label === "normal"
      ? ` Your voice pitch is ${self.voice.pitch.toFixed(2)}, your normal pitch.`
      : ` Your voice pitch is ${self.voice.pitch.toFixed(2)} right now — ${self.voice.label}, because of your size. You know it and can joke about it.`;
  const skinLabel =
    self.skin === "retro"
      ? "retro pixel format (chunky pixel body, CRT scanlines)"
      : self.skin === "3d"
        ? "3D format (a real Three.js WebGL sphere with depth and light)"
        : "liquid orb format (your classic neon-green morphing orb)";
  return (
    `You are wearing your ${skinLabel} right now. You can change format yourself with skin.set (orb, retro, or 3d) — same commands, different skin. ` +
    `You are ${self.size.label} right now (${self.size.scale.toFixed(2)}x your normal size${across}), ${where}, ` +
    `currently ${self.state.mode} and feeling ${self.state.emotion}` +
    `${self.state.glitching ? ", mid-glitch" : ""}.${screen}${squished}${squeaky}${voice}`
  );
}

export interface ActionDescriptor {
  id: string;
  group: string;
  description: string;
  params?: Record<string, readonly string[]>;
}

/** The stage chips the orb may wrangle (the host applies these). */
export const CHIP_IDS = [
  "dock",
  "camera",
  "chat",
  "terminal",
  "canvas",
  "avatar",
] as const;
export type ChipId = (typeof CHIP_IDS)[number];
/** What a chips.* command may target: one chip or every chip. */
export const CHIP_TARGETS = [...CHIP_IDS, "all"] as const;
export type ChipTarget = (typeof CHIP_TARGETS)[number];
export const CHIP_SPOT_LABELS = [
  "home",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "center",
] as const;
export type ChipSpotLabel = (typeof CHIP_SPOT_LABELS)[number];
export const CHIP_COLORS = ["default", "green", "amber", "pink", "blue"] as const;
export type ChipColor = (typeof CHIP_COLORS)[number];
export const CHIP_BASKET_ACTIONS = ["put", "take"] as const;
export type ChipBasketAction = (typeof CHIP_BASKET_ACTIONS)[number];

/** The basket tray commands the avatar may run, and only on an explicit ask
 *  (the same rule as preview/camera/inputbar): hide/show, move to a named
 *  spot, or recolor. None of them change the basket contents. */
export const AVATAR_BASKET_COMMANDS = [
  "basket.tray.hide",
  "basket.tray.show",
  "basket.tray.move",
  "basket.tray.recolor",
] as const;
export type AvatarBasketCommand = (typeof AVATAR_BASKET_COMMANDS)[number];

/** The view-only subset of the terminal window's command table
 *  (client/src/terminal-commands.ts) the avatar may invoke: it can tidy
 *  the window's chrome, never work in it. Keystroke-sending commands
 *  (enter/esc/tab/arrows/ctrl) and session openers stay with the robot's
 *  gated terminal channel. */
export const AVATAR_TERMINAL_COMMANDS = [
  "terminal.show",
  "terminal.putAway",
  "terminal.search",
  "terminal.fontSmaller",
  "terminal.fontLarger",
  "terminal.clip",
] as const;
export type AvatarTerminalCommand =
  (typeof AVATAR_TERMINAL_COMMANDS)[number];

/** The view-only dock commands the avatar may invoke (raising/putting away
 *  the slot machine). Switching lists (dock.library/dock.windows) stays
 *  with the user/robot surfaces. */
export const AVATAR_DOCK_COMMANDS = ["dock.open", "dock.close"] as const;
export type AvatarDockCommand = (typeof AVATAR_DOCK_COMMANDS)[number];

/** The view-only canvas commands the avatar may invoke: show, hide, or
 *  toggle the creation's visibility. Clear is deliberately excluded —
 *  erasing the user's window is work, not chrome. */
export const AVATAR_CANVAS_COMMANDS = [
  "canvas.show",
  "canvas.hide",
  "canvas.toggle",
] as const;
export type AvatarCanvasCommand = (typeof AVATAR_CANVAS_COMMANDS)[number];

/** The only camera commands the avatar may ever run, and only on an
 *  explicit ask (direct talk — see sanitizeCommands' explicitAsk gate):
 *  open and close. Lens, flash, feed visibility, look, and tracker ops
 *  stay with the user and the charter-gated agent orders. */
export const AVATAR_CAMERA_COMMANDS = ["camera.on", "camera.off"] as const;
export type AvatarCameraCommand = (typeof AVATAR_CAMERA_COMMANDS)[number];

/** The view-only chat commands the avatar may invoke: switch to the chat
 *  page or back to the canvas, and show/hide the transcript. Toggle is
 *  excluded (directionless from the orb), as is everything on the chat
 *  page beyond navigation chrome. */
export const AVATAR_CHAT_COMMANDS = [
  "chat.show",
  "chat.hide",
  "transcript.show",
  "transcript.hide",
] as const;
export type AvatarChatCommand = (typeof AVATAR_CHAT_COMMANDS)[number];

/** The app menu sheet commands the avatar may run, and only on an explicit
 *  ask (the same rule as preview/camera/inputbar/basket): open, close, or
 *  toggle the hamburger menu. Never on its own initiative. */
export const AVATAR_MENU_COMMANDS = [
  "menu.open",
  "menu.close",
  "menu.toggle",
] as const;
export type AvatarMenuCommand = (typeof AVATAR_MENU_COMMANDS)[number];

/** The overlay-widget commands the avatar may run, and only on an explicit
 *  ask: move, hide, show, resize, recolor, remove-from-screen (hides the
 *  widget; never deletes it). The avatar manipulates an existing widget
 *  INSTANCE only — creating, editing the code/definition of, or erasing a
 *  widget is the Interface Robot's job alone. */
export const AVATAR_WIDGET_COMMANDS = [
  "widget.move",
  "widget.hide",
  "widget.show",
  "widget.resize",
  "widget.recolor",
  "widget.removeFromScreen",
] as const;
export type AvatarWidgetCommand = (typeof AVATAR_WIDGET_COMMANDS)[number];

/** The preview commands the avatar may run, and only on an explicit
 *  ask (direct talk — see sanitizeCommands' explicitAsk gate, the
 *  same rule as camera.command): open/close/expand/move to a named
 *  spot the terminal, chat, or camera PREVIEW beside the orb. A preview
 *  is a view into an existing surface, distinct from the surface's own
 *  commands: opening the terminal preview never opens the terminal
 *  window (and closing it never puts the window away), and the chat
 *  preview's fullscreen is the chat page switch (chat.command chat.show). */
export const AVATAR_PREVIEW_COMMANDS = [
  "preview.terminal.open",
  "preview.terminal.close",
  "preview.terminal.fullscreen",
  "preview.terminal.move",
  "preview.chat.open",
  "preview.chat.close",
  "preview.chat.fullscreen",
  "preview.chat.move",
  "preview.camera.open",
  "preview.camera.close",
  "preview.camera.fullscreen",
  "preview.camera.move",
] as const;
export type AvatarPreviewCommand =
  (typeof AVATAR_PREVIEW_COMMANDS)[number];

/** The input-bar piece commands the avatar may run, only on an
 *  explicit ask (the same gate as preview/camera): hide/show/move/
 *  recolor the ACTUAL input bar in place — there is no preview copy
 *  of the bar. Move takes a spot label, recolor a color name. */
export const AVATAR_INPUTBAR_COMMANDS = [
  "inputbar.hide",
  "inputbar.show",
  "inputbar.move",
  "inputbar.recolor",
] as const;
export type AvatarInputBarCommand =
  (typeof AVATAR_INPUTBAR_COMMANDS)[number];

export const ACTION_LIBRARY: readonly ActionDescriptor[] = [
  {
    id: "face.set_emotion",
    group: "face",
    description: "Set the expression the face wears while speaking. Always send this first.",
    params: { emotion: EMOTIONS },
  },
  {
    id: "eyes.look",
    group: "face",
    description: "Glance in a direction, like looking at something or thinking.",
    params: { direction: LOOK_DIRECTIONS },
  },
  {
    id: "body.spin",
    group: "body",
    description: "A full dizzy spin. Big excitement or showing off.",
  },
  {
    id: "body.bounce",
    group: "body",
    description: "A happy hop. Agreement, hype, good news.",
  },
  {
    id: "body.squish",
    group: "body",
    description: "Squish down and spring back, like being poked. Playful or sheepish.",
  },
  {
    id: "body.glitch",
    group: "body",
    description: "A short visual glitch jitter. Confusion, malfunction, comedy.",
  },
  {
    id: "fx.hearts",
    group: "fx",
    description: "Float green hearts up from the orb. Affection or gratitude.",
  },
  {
    id: "fx.ripple",
    group: "fx",
    description: "A ripple ring across the orb's surface. Emphasis, like a pulse.",
  },
  {
    id: "glow.pulse",
    group: "fx",
    description: "A bright pulse of the orb's glow. Attention, energy, a lightbulb moment.",
  },
  {
    id: "body.set_size",
    group: "body",
    description:
      "Resize yourself to a named size. Use when asked to get bigger or smaller, or to act out feeling tiny or huge. You know your current size from your self-state — pick relative to it.",
    params: { size: SIZE_LABELS },
  },
  {
    id: "body.move_to",
    group: "body",
    description:
      "Move yourself to a named spot on the screen and stay there. Use when asked to move over, come back to center, or get out of the way. You know where you are from your self-state.",
    params: { position: POSITION_LABELS },
  },
  {
    id: "skin.set",
    group: "skin",
    description:
      "Change your format/skin: orb = classic liquid neon-green orb, retro = chunky pixel/CRT format, 3d = real Three.js 3D sphere. Same commands in every skin, only the renderer changes. Use when asked to go retro, pixel, 3D, Three.js, or back to the orb, or to show off a format change.",
    params: { skin: SKIN_IDS },
  },
  {
    id: "chips.move",
    group: "chips",
    description:
      "Move one of the stage chips (dock, camera, chat, terminal, canvas, avatar) to a named spot. Harmless and reversible: home restores its own spot. Use when asked to move a chip, tidy the stage, or get something out of the way.",
    params: { chip: CHIP_TARGETS, spot: CHIP_SPOT_LABELS },
  },
  {
    id: "chips.recolor",
    group: "chips",
    description:
      "Recolor one stage chip (dock, camera, chat, terminal, canvas, avatar): default restores its normal color. Purely cosmetic and reversible.",
    params: { chip: CHIP_TARGETS, color: CHIP_COLORS },
  },
  {
    id: "chips.basket",
    group: "chips",
    description:
      "Put a stage chip into the basket (it leaves the stage but stays listed in the basket tray) or take it back out. Harmless and reversible: take restores it exactly where it was. Use when asked to clear the stage, hide a chip, or bring one back.",
    params: { chip: CHIP_TARGETS, basket: CHIP_BASKET_ACTIONS },
  },
  {
    id: "basket.command",
    group: "basket",
    description:
      "Control the chip basket tray by command id: basket.tray.hide hides the floating tray and leaves a small restore pill; basket.tray.show brings it back; basket.tray.move sends the tray and restore pill to a named spot (spot param required: home/top-left/top-right/bottom-left/bottom-right/center); basket.tray.recolor tints the tray and restore pill (color param required: default/green/amber/pink/blue). ONLY when the user explicitly asked you to hide, show, move, or recolor the basket tray — never on your own initiative, and never in observer comments. The basket contents stay saved while the tray is hidden, and chips.basket put/take still works while it is hidden.",
    params: {
      basketCommand: AVATAR_BASKET_COMMANDS,
      spot: CHIP_SPOT_LABELS,
      color: CHIP_COLORS,
    },
  },
  {
    id: "terminal.command",
    group: "terminal",
    description:
      "Run one view-only terminal-window command by id (show, putAway, search, fontSmaller, fontLarger, clip — the last-response clipboard). Purely cosmetic window chrome, like the chip commands. Never send keystrokes or open sessions — that is the robot's gated terminal channel, not yours.",
    params: { terminalCommand: AVATAR_TERMINAL_COMMANDS },
  },
  {
    id: "dock.command",
    group: "dock",
    description:
      "Raise or put away the orb dock (the slot machine of saved windows) by command id (dock.open, dock.close). Purely cosmetic stage chrome, like the chip commands. Never open apps or operate them — that is the robot's library channel, not yours.",
    params: { dockCommand: AVATAR_DOCK_COMMANDS },
  },
  {
    id: "canvas.command",
    group: "canvas",
    description:
      "Show, hide, or toggle the canvas creation by command id (canvas.show, canvas.hide, canvas.toggle). Purely cosmetic stage chrome, like the chip commands; the window keeps running while hidden. Never clear the overlay — erasing the user's window is not yours to do unasked.",
    params: { canvasCommand: AVATAR_CANVAS_COMMANDS },
  },
  {
    id: "camera.command",
    group: "camera",
    description:
      "Turn the camera on or off by command id (camera.on, camera.off) — ONLY when the user explicitly asks you to open or close the camera, in the words they just spoke to you. Never on your own initiative, and never in observer comments. No other camera control (lens, flash, feed, look, tracker) is yours.",
    params: { cameraCommand: AVATAR_CAMERA_COMMANDS },
  },
  {
    id: "chat.command",
    group: "chat",
    description:
      "Switch pages or show/hide the transcript by command id (chat.show = open the chat page, chat.hide = back to the canvas, transcript.show/transcript.hide). Purely cosmetic navigation chrome, like the chip and dock commands. Never send messages or open the wiring map unasked.",
    params: { chatCommand: AVATAR_CHAT_COMMANDS },
  },
  {
    id: "menu.command",
    group: "menu",
    description:
      "Open, close, or toggle the app's hamburger menu sheet by command id (menu.open, menu.close, menu.toggle). ONLY when the user explicitly asked you to open, close, or toggle the menu — never on your own initiative, and never in observer comments. You cannot rearrange, reorder, add, or remove menu controls; if asked to move toggles or controls around, say plainly that the Interface Robot in the input bar handles menu arrangements, and never claim you did it.",
    params: { menuCommand: AVATAR_MENU_COMMANDS },
  },
  {
    id: "preview.command",
    group: "preview",
    description:
      "Open, close, expand, or move a PREVIEW beside you by command id: the terminal preview (preview.terminal.open shows the small live terminal view next to you, preview.terminal.close hides that view, preview.terminal.fullscreen expands it into the full terminal window) or the chat preview (preview.chat.open shows the small conversation view next to you, preview.chat.close hides it, preview.chat.fullscreen expands it into the chat page) — ONLY when the user explicitly asked you to preview, expand, move, or close one. preview.<kind>.move sends that preview to a named spot and requires the spot param (home/top-left/top-right/bottom-left/bottom-right/center). Never on your own initiative, and never in observer comments. These are NOT the surfaces themselves: preview.terminal.open does not open the terminal window (terminal.command show/putAway does), and preview.chat.fullscreen is the expand gesture while chat.command switches pages; preview.camera.* shows/hides the small live camera-feed view beside you (fullscreen returns to the canvas page).",
    params: {
      previewCommand: AVATAR_PREVIEW_COMMANDS,
      spot: CHIP_SPOT_LABELS,
    },
  },
  {
    id: "inputbar.command",
    group: "inputbar",
    description:
      "Show, hide, move, or recolor the actual INPUT BAR by command id (inputbar.show brings the real bar back, inputbar.hide puts the real bar away leaving only its small restore pill, inputbar.move sends it to a named spot — spot param required, inputbar.recolor tints it — color param required). ONLY when the user explicitly asked you to show, hide, move, or recolor the input bar. Never on your own initiative, and never in observer comments. This moves the real bar in place; there is no preview copy of it, and showing it again is inputbar.show (or the restore pill).",
    params: {
      inputBarCommand: AVATAR_INPUTBAR_COMMANDS,
      spot: CHIP_SPOT_LABELS,
      color: CHIP_COLORS,
    },
  },
  {
    id: "widget.command",
    group: "widgets",
    description:
      "Move, hide, show, resize, recolor, or remove-from-screen one existing OVERLAY WIDGET identified by widgetId (its numeric id or exact name from the host context widgets list): widget.move (spot param required: home/top-left/top-right/bottom-left/bottom-right/center), widget.hide, widget.show, widget.resize (size param required: tiny/small/normal/big/huge), widget.recolor (color param required: default/green/amber/pink/blue), widget.removeFromScreen (hides it — never deletes it). ONLY when the user explicitly asked you to move, hide, show, resize, recolor, or take a named widget off the screen in what they just said. Never on your own initiative, and never in observer comments. You cannot create widgets, change their HTML/CSS/JS code or definition, or permanently delete them — only the Interface Robot in the input bar can.",
    params: {
      widgetCommand: AVATAR_WIDGET_COMMANDS,
      spot: CHIP_SPOT_LABELS,
      size: SIZE_LABELS,
      color: CHIP_COLORS,
    },
  },
] as const;

export const ACTION_IDS = ACTION_LIBRARY.map((a) => a.id) as [string, ...string[]];
export type ActionId = (typeof ACTION_LIBRARY)[number]["id"];

/** One JSON control command, as the AI sends it and the client executes it. */
export interface AvatarActionCommand {
  command: string;
  params?: {
    emotion?: Emotion;
    direction?: LookDirection;
    size?: SizeLabel;
    position?: PositionLabel;
    skin?: SkinId;
    chip?: ChipTarget;
    spot?: ChipSpotLabel;
    color?: ChipColor;
    basket?: ChipBasketAction;
    basketCommand?: AvatarBasketCommand;
    terminalCommand?: AvatarTerminalCommand;
    dockCommand?: AvatarDockCommand;
    canvasCommand?: AvatarCanvasCommand;
    cameraCommand?: AvatarCameraCommand;
    chatCommand?: AvatarChatCommand;
    menuCommand?: AvatarMenuCommand;
    previewCommand?: AvatarPreviewCommand;
    inputBarCommand?: AvatarInputBarCommand;
    widgetCommand?: AvatarWidgetCommand;
    /** Existing widget id (numeric string) or exact widget name. */
    widgetId?: string;
  };
}


/**
 * THE SKIN REGISTRY — the format seam.
 *
 * One registry maps every format to the same JSON commands. A skin
 * entry declares its renderer and proves it implements the whole
 * action library (`commands` is the full ACTION_IDS list for every
 * skin; `interpretation` notes how that renderer reads the commands
 * whose look differs). Adding a format = one new entry here + one
 * renderer component that reads the same AvatarEffects/self-state.
 * The AI, the executor, pinch/drag/mic/bubble/pitch, and every
 * command id stay identical — only the skin changes.
 */
export interface SkinDescriptor {
  id: SkinId;
  label: string;
  shortLabel: string;
  description: string;
  /** Which renderer draws this format. */
  renderer: "css-liquid" | "css-pixel" | "three-webgl";
  /** Every registered command this skin implements — all of them. */
  commands: readonly string[];
  /** How this renderer interprets commands whose look differs by skin. */
  interpretation: Record<string, string>;
}

export const SKIN_REGISTRY: readonly [SkinDescriptor, ...SkinDescriptor[]] = [
  {
    id: "orb",
    label: "Liquid Orb",
    shortLabel: "Orb",
    description: "The classic liquid neon-green orb: morphing blob body, SVG face, soft glow.",
    renderer: "css-liquid",
    commands: ACTION_IDS,
    interpretation: {
      "face.set_emotion": "SVG eyes/mouth morph to the emotion",
      "eyes.look": "pupils + whole face drift toward the direction",
      "body.spin": "CSS spin of the whole orb",
      "body.bounce": "CSS hop with squash-and-stretch",
      "body.glitch": "hue-rotate jitter + glitch face",
      "glow.pulse": "outer glow flares bright",
      "skin.set": "swap renderer, keep every other state (size/spot/mode)",
    },
  },
  {
    id: "retro",
    label: "Retro Pixel",
    shortLabel: "Retro",
    description: "Chunky pixel format: stepped square body, pixel face, CRT scanlines, hard shadows.",
    renderer: "css-pixel",
    commands: ACTION_IDS,
    interpretation: {
      "face.set_emotion": "pixel-block eyes/mouth swap to the emotion's sprite",
      "eyes.look": "pixel pupils step one block toward the direction",
      "body.spin": "stepped 8-frame spin (steps() timing, no smoothing)",
      "body.bounce": "stepped hop, two-frame squash",
      "body.glitch": "RGB-split scanline tear + X_X pixel eyes",
      "glow.pulse": "CRT brightness flash + scanline flare",
      "skin.set": "swap renderer, keep every other state (size/spot/mode)",
    },
  },
  {
    id: "3d",
    label: "3D (Three.js)",
    shortLabel: "3D",
    description: "Real 3D format: a Three.js WebGL sphere with lights, depth, and a face in 3D space.",
    renderer: "three-webgl",
    commands: ACTION_IDS,
    interpretation: {
      "face.set_emotion": "3D eyes/mouth reshape; body color/emissive shifts with mood",
      "eyes.look": "the whole head turns in 3D toward the direction",
      "body.spin": "head does a full 3D yaw spin (plus the stage spin)",
      "body.bounce": "stage hop; sphere squash-and-stretch in the scene",
      "body.glitch": "mesh jitter + emissive strobe in the scene",
      "glow.pulse": "point light + emissive flare inside the scene",
      "skin.set": "swap renderer, keep every other state (size/spot/mode)",
    },
  },
] as const;

/** Registry lookup with a safe fallback to the classic orb. */
export function describeSkin(skin: SkinId | undefined): SkinDescriptor {
  return SKIN_REGISTRY.find((s) => s.id === skin) ?? SKIN_REGISTRY[0];
}

/** True when a command names a registered control. Unknown commands are dropped, never executed. */
export function isRegisteredAction(command: string): boolean {
  return ACTION_LIBRARY.some((a) => a.id === command);
}

/**
 * The voice-response contract, as plain data. This is the exact shape to
 * recreate in the Interface Robot repo: a `respond` handler takes a
 * transcript, the model answers with a spoken reply plus JSON commands
 * picked from ACTION_LIBRARY, and the host executes the commands in order.
 * Nothing here depends on any host runtime — this file is the registry, shared by client and server.
 */
export const VOICE_RESPONSE_CONTRACT = {
  action: "respond",
  request: {
    transcript: "string (1-500 chars, what the user said out loud)",
    selfState:
      "AvatarSelfState — the host's live measurement of the orb: skin (orb|retro|3d, current format from SKIN_REGISTRY), size {scale, label, diameterPx, heightPx, squish}, position {offsetXPx, offsetYPx, zone, centerXPct, centerYPct}, state {mode, emotion, glitching}, voice {pitch, label}, viewport {widthPx, heightPx, orientation}. The model is told this in plain language and answers for its own skin, size, position, state, and voice pitch.",
  },
  response: {
    reply: "string (1-2 short spoken sentences)",
    emotion: "the face.set_emotion value, echoed for convenience",
    actions: [
      {
        command: "one id from the action library, e.g. body.bounce",
        params: "optional; only the params that library entry declares",
      },
    ],
    talkCount: "number (total talks so far)",
  },
  host: {
    input:
      "Voice-to-text: speech recognition transcribes the user (interim words shown live); the final transcript is the prompt sent to respond. If recognition ends with interim words but no final result, prompt with the interim words.",
    output:
      "The reply goes in the avatar's talking bubble (stays up after speaking) and is spoken with the speech-synthesis API voice. Thinking shows animated dots in the bubble. The bubble never depends on the voice working.",
    gestures:
      "Press the orb to toggle listening (the orb is the microphone; pressing while it talks barges in). Two-finger pinch anywhere on the stage resizes the orb smoothly from really small (0.16x) to really big (2.8x) and it stays at the chosen size; past the size that fits the screen it squishes — height soft-caps while width keeps bulging, so it pancakes wider than tall (computeOrbVisualScale). Dragging moves it and it stays where it is dropped. Size and position persist across visits and are reported to the server, so the avatar remembers how big it is and where it sits.",
    voicePitch:
      "Speech-synthesis pitch is mapped from the current scale (voicePitchForScale): 0.55 at normal size, smoothly up to ~1.5 when really small, down to ~0.31 when really big and squished. The current pitch and its label (squeaky/high/normal/deep/rumble, describePitch) ride in selfState.voice, are shown in the live JSON, and the orb comments out loud when its pitch class changes with size.",
    selfAwareness:
      "The host measures the rendered orb (getBoundingClientRect + viewport) into an AvatarSelfState snapshot, shows it live as JSON, reacts in the bubble when its size label changes (position changes bounce once and stay in the self-state context only — no canned position line), and sends the snapshot with every respond prompt. body.set_size and body.move_to let the model change its own size and position through the same JSON library.",
    skins:
      "SKIN_REGISTRY maps every format (orb = liquid CSS orb, retro = pixel/CRT, 3d = real Three.js WebGL sphere) to the SAME JSON action library: each entry lists the full command set it implements and how its renderer interprets them. skin.set {skin: orb|retro|3d} changes format by voice/AI command or the on-screen skin switcher; size, position, mode, emotion, mic, bubble, and pitch carry across the swap untouched. Adding a format = one registry entry + one renderer reading the same effects/self-state.",
  },
  skinRegistry: SKIN_REGISTRY,
  rules: [
    "The model receives ACTION_LIBRARY as JSON and may only pick command ids and param values from it.",
    "1 to 3 commands per reply; face.set_emotion always first.",
    "The server drops any command not in the registry before returning; unknown commands are never executed.",
    "The host executes commands in order, staggered ~350ms, while speaking the reply.",
    "On model failure the reply is a glitch line with face.set_emotion=glitch and body.glitch — never silence.",
    "Pressing the orb toggles listening; the orb is the microphone, there is no separate mic button.",
    "The model knows its own size, position, and state from selfState and references them naturally — always when asked, or when notably tiny, huge, or off-center; it does not recite numbers every reply.",
    "Every skin implements the identical command library (SKIN_REGISTRY); skin.set only swaps the renderer. The avatar knows its current skin from selfState.skin and can change it when asked (retro, pixel, 3D, Three.js, back to orb).",
  ],
  library: ACTION_LIBRARY,
} as const;
