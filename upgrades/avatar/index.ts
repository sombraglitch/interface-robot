// Client-side barrel for the Avatar upgrade. The server contract is
// deliberately not re-exported here (it must never bundle into the
// client) — import it from "./server/respond" in your route handler.

export * from "./action-library";
export * from "./action-executor";
export * from "./voice-input";
export { RetroFace, ThreeAvatar, type SkinFaceProps } from "./skins";
export {
  AvatarOrb,
  createFetchResponder,
  type AvatarOrbProps,
  type AvatarReply,
  type AvatarRespondFn,
  type Zone as AvatarPokeZone,
} from "./AvatarOrb";
