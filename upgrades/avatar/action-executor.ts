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
