// Executes JSON control commands from the action library against whatever
// host renders the avatar. Plain TypeScript, no Space or React dependencies:
// in the Interface Robot repo, implement AvatarEffects with that host's
// renderer and this file works unchanged.

import type {
  AvatarActionCommand,
  Emotion,
  LookDirection,
  PositionLabel,
  SizeLabel,
  SkinId,
} from "./action-library";

export interface AvatarEffects {
  setEmotion: (emotion: Emotion) => void;
  look: (direction: LookDirection) => void;
  spin: () => void;
  bounce: () => void;
  squish: () => void;
  glitch: () => void;
  hearts: () => void;
  ripple: () => void;
  glowPulse: () => void;
  /** Resize the orb to a named size and stay there. */
  setSize: (size: SizeLabel) => void;
  /** Move the orb to a named spot on the screen and stay there. */
  moveTo: (position: PositionLabel) => void;
  /** Swap format/skin via the registry — same commands, new renderer. */
  setSkin: (skin: SkinId) => void;
  /** Move a stage chip to a named spot (the host applies it). */
  moveChip: (chip: string, spot: string) => void;
  /** Recolor a stage chip ("default" restores it). */
  recolorChip: (chip: string, color: string) => void;
  /** Put a stage chip into the basket, or take it back out. */
  basketChip: (chip: string, action: string) => void;
  /** Hide/show/move/recolor the floating basket tray by command id;
   *  `value` is the spot label for move, the color name for recolor. */
  runBasketCommand: (command: string, value?: string) => void;
  /** Run one view-only terminal-window command by id (host applies it). */
  runTerminalCommand: (command: string) => void;
  /** Raise or put away the dock by command id (host applies it). */
  runDockCommand: (command: string) => void;
  /** Show, hide, or toggle the canvas creation by command id (host applies it). */
  runCanvasCommand: (command: string) => void;
  /** Turn the camera on/off by command id — explicit asks only (host applies it). */
  runCameraCommand: (command: string) => void;
  /** Switch chat page / transcript visibility by command id (host applies it). */
  runChatCommand: (command: string) => void;
  /** Open, close, or toggle the app menu by command id (host applies it). */
  runMenuCommand: (command: string) => void;
  /** Open/close/expand/move a preview (terminal, chat, or camera)
   *  beside the orb — explicit asks only (host applies it; previews are
   *  views, distinct from the surfaces' own show/putAway/page commands).
   *  `value` is the spot label for move. */
  runPreviewCommand: (command: string, value?: string) => void;
  /** Show/hide/move/recolor the actual input bar — explicit asks only
   *  (host applies it; `value` is the spot label for move, the color
   *  name for recolor, undefined for hide/show). */
  runInputBarCommand: (command: string, value?: string) => void;
  /** Move/hide/show/resize/recolor/remove-from-screen one existing overlay
   *  widget — explicit asks only (host applies it to the instance only;
   *  `widgetId` is the widget's numeric id or exact name; `value` is the
   *  spot/size/color label when that command needs one). */
  runWidgetCommand: (
    command: string,
    widgetId: string,
    value?: string,
  ) => void;
}

/** Run one command. Returns false for anything not in the library —
 *  and for a registered command missing the param it cannot run
 *  without: no invented defaults at this seam (a bare dock.command
 *  must not raise the dock, a bare camera.command must not flip
 *  the camera either way). The server sanitizer drops those first;
 *  this is the same rule enforced where effects actually fire. */
export function executeCommand(
  command: AvatarActionCommand,
  effects: AvatarEffects,
): boolean {
  switch (command.command) {
    case "face.set_emotion": {
      const emotion = command.params?.emotion;
      if (!emotion) return false;
      effects.setEmotion(emotion);
      return true;
    }
    case "eyes.look": {
      const direction = command.params?.direction;
      if (!direction) return false;
      effects.look(direction);
      return true;
    }
    case "body.spin":
      effects.spin();
      return true;
    case "body.bounce":
      effects.bounce();
      return true;
    case "body.squish":
      effects.squish();
      return true;
    case "body.glitch":
      effects.glitch();
      return true;
    case "fx.hearts":
      effects.hearts();
      return true;
    case "fx.ripple":
      effects.ripple();
      return true;
    case "glow.pulse":
      effects.glowPulse();
      return true;
    case "body.set_size": {
      const size = command.params?.size;
      if (!size) return false;
      effects.setSize(size);
      return true;
    }
    case "body.move_to": {
      const position = command.params?.position;
      if (!position) return false;
      effects.moveTo(position);
      return true;
    }
    case "skin.set": {
      const skin = command.params?.skin;
      if (!skin) return false;
      effects.setSkin(skin);
      return true;
    }
    case "chips.move": {
      const { chip, spot } = command.params ?? {};
      if (!chip || !spot) return false;
      effects.moveChip(chip, spot);
      return true;
    }
    case "chips.recolor": {
      const { chip, color } = command.params ?? {};
      if (!chip || !color) return false;
      effects.recolorChip(chip, color);
      return true;
    }
    case "chips.basket": {
      const { chip, basket } = command.params ?? {};
      if (!chip || !basket) return false;
      effects.basketChip(chip, basket);
      return true;
    }
    case "basket.command": {
      const id = command.params?.basketCommand;
      if (!id) return false;
      const value =
        id === "basket.tray.move"
          ? command.params?.spot
          : id === "basket.tray.recolor"
            ? command.params?.color
            : undefined;
      if (
        (id === "basket.tray.move" || id === "basket.tray.recolor") &&
        !value
      ) {
        return false;
      }
      effects.runBasketCommand(id, value);
      return true;
    }
    case "terminal.command": {
      const id = command.params?.terminalCommand;
      if (!id) return false;
      effects.runTerminalCommand(id);
      return true;
    }
    case "dock.command": {
      const id = command.params?.dockCommand;
      if (!id) return false;
      effects.runDockCommand(id);
      return true;
    }
    case "canvas.command": {
      const id = command.params?.canvasCommand;
      if (!id) return false;
      effects.runCanvasCommand(id);
      return true;
    }
    case "camera.command": {
      const id = command.params?.cameraCommand;
      if (!id) return false;
      effects.runCameraCommand(id);
      return true;
    }
    case "chat.command": {
      const id = command.params?.chatCommand;
      if (!id) return false;
      effects.runChatCommand(id);
      return true;
    }
    case "menu.command": {
      const id = command.params?.menuCommand;
      if (!id) return false;
      effects.runMenuCommand(id);
      return true;
    }
    case "preview.command": {
      const id = command.params?.previewCommand;
      if (!id) return false;
      const value =
        id.endsWith(".move") ? command.params?.spot : undefined;
      if (id.endsWith(".move") && !value) return false;
      effects.runPreviewCommand(id, value);
      return true;
    }
    case "inputbar.command": {
      const id = command.params?.inputBarCommand;
      if (!id) return false;
      // Move/recolor cannot run without their value: no invented
      // defaults at this seam (same rule as bare commands elsewhere).
      const value =
        id === "inputbar.move"
          ? command.params?.spot
          : id === "inputbar.recolor"
            ? command.params?.color
            : undefined;
      if ((id === "inputbar.move" || id === "inputbar.recolor") && !value) {
        return false;
      }
      effects.runInputBarCommand(id, value);
      return true;
    }
    case "widget.command": {
      const id = command.params?.widgetCommand;
      const widgetId = command.params?.widgetId;
      if (!id || !widgetId) return false;
      // Move/resize/recolor cannot run without their value: no invented
      // defaults at this seam (same rule as bare commands elsewhere).
      const value =
        id === "widget.move"
          ? command.params?.spot
          : id === "widget.resize"
            ? command.params?.size
            : id === "widget.recolor"
              ? command.params?.color
              : undefined;
      if (
        (id === "widget.move" ||
          id === "widget.resize" ||
          id === "widget.recolor") &&
        !value
      ) {
        return false;
      }
      effects.runWidgetCommand(id, widgetId, value);
      return true;
    }
    default:
      return false;
  }
}

/** Run a reply's commands in order, staggered so the sequence reads. */
export function executeCommands(
  commands: AvatarActionCommand[],
  effects: AvatarEffects,
  staggerMs = 350,
): void {
  commands.forEach((command, i) => {
    if (i === 0) executeCommand(command, effects);
    else window.setTimeout(() => executeCommand(command, effects), i * staggerMs);
  });
}
