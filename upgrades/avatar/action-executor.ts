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
}

/** Run one command. Returns false for anything not in the library. */
export function executeCommand(
  command: AvatarActionCommand,
  effects: AvatarEffects,
): boolean {
  switch (command.command) {
    case "face.set_emotion":
      if (command.params?.emotion) effects.setEmotion(command.params.emotion);
      return true;
    case "eyes.look":
      effects.look(command.params?.direction ?? "center");
      return true;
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
    case "body.set_size":
      effects.setSize(command.params?.size ?? "normal");
      return true;
    case "body.move_to":
      effects.moveTo(command.params?.position ?? "center");
      return true;
    case "skin.set":
      effects.setSkin(command.params?.skin ?? "orb");
      return true;
    case "chips.move":
      effects.moveChip(command.params?.chip ?? "dock", command.params?.spot ?? "home");
      return true;
    case "chips.recolor":
      effects.recolorChip(command.params?.chip ?? "dock", command.params?.color ?? "default");
      return true;
    case "chips.basket":
      effects.basketChip(command.params?.chip ?? "dock", command.params?.basket ?? "put");
      return true;
    case "terminal.command":
      effects.runTerminalCommand(
        command.params?.terminalCommand ?? "terminal.putAway",
      );
      return true;
    case "dock.command":
      effects.runDockCommand(command.params?.dockCommand ?? "dock.open");
      return true;
    case "canvas.command":
      effects.runCanvasCommand(command.params?.canvasCommand ?? "canvas.show");
      return true;
    case "camera.command":
      // Bare/invalid never arrives past the sanitizer; if it somehow does,
      // the safe default is off, never on.
      effects.runCameraCommand(command.params?.cameraCommand ?? "camera.off");
      return true;
    case "chat.command":
      effects.runChatCommand(command.params?.chatCommand ?? "chat.hide");
      return true;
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
