// The camera/tracking command table: stable ids for the camera power,
// lens, flash, feed-visibility, look, and tracker-mode ops. The App listens
// for these ids on interface-robot:camera-command and runs them through the
// same handlers the chip, menu, voice matcher, and agent pass orders use —
// one vocabulary instead of three. Pure data — no imports.
//
// Camera activation stays charter-gated on the agent side (pass orders are
// unchanged); this table only gives the existing handlers ids. The avatar's
// camera subset is camera.on/off only, behind the explicit-ask gate in the
// orb sanitizer (upgrades/avatar/server/respond.ts) — observer comments can
// never flip the camera. Lens, flash, feed visibility, look, and tracker ops
// stay with the user and the charter-gated agent orders.

export const CAMERA_COMMANDS = [
  { id: "camera.on", label: "Camera on", aria: "Turn the camera on" },
  { id: "camera.off", label: "Camera off", aria: "Turn the camera off" },
  { id: "camera.selfie", label: "Selfie camera", aria: "Switch to the selfie camera" },
  { id: "camera.rear", label: "Rear camera", aria: "Switch to the rear camera" },
  { id: "camera.flashOn", label: "Flashlight on", aria: "Turn the flashlight on" },
  { id: "camera.flashOff", label: "Flashlight off", aria: "Turn the flashlight off" },
  { id: "camera.hideFeed", label: "Hide feed", aria: "Hide the camera feed (mirror mode)" },
  { id: "camera.showFeed", label: "Show feed", aria: "Show the camera feed" },
  { id: "camera.look", label: "Look", aria: "Take a look (snap a still, feed stays hidden)" },
  { id: "tracker.off", label: "Tracker off", aria: "Tracker: off" },
  { id: "tracker.objects", label: "Objects tracker", aria: "Tracker: objects" },
  { id: "tracker.hands", label: "Hands tracker", aria: "Tracker: hands" },
  { id: "tracker.body", label: "Body tracker", aria: "Tracker: body" },
  { id: "tracking.on", label: "Tracking on", aria: "Turn tracking on" },
  { id: "tracking.off", label: "Tracking off", aria: "Turn tracking off" },
  {
    id: "tracking.handOcclusionOff",
    label: "Hand occlusion off",
    aria: "Turn hand occlusion off",
  },
  {
    id: "tracking.autoLabelOff",
    label: "Auto label off",
    aria: "Turn tracking auto labels off",
  },
] as const;

export type CameraCommandId = (typeof CAMERA_COMMANDS)[number]["id"];

export const CAMERA_COMMAND_EVENT = "interface-robot:camera-command";

/** The agent pass order each camera id runs (cameraAction enum values in
 *  server/src/actions/shared.ts). Tracker and tracking ids are not pass
 *  camera orders — the App dispatch handles those directly. */
export const CAMERA_PASS_ORDER: Partial<Record<CameraCommandId, string>> = {
  "camera.on": "on",
  "camera.off": "off",
  "camera.selfie": "selfie",
  "camera.rear": "rear",
  "camera.flashOn": "flashOn",
  "camera.flashOff": "flashOff",
  "camera.hideFeed": "hideFeed",
  "camera.showFeed": "showFeed",
  "camera.look": "look",
};

/** The command's meta row by id, or undefined for an unknown id. */
export function cameraCommandMeta(
  id: string,
): (typeof CAMERA_COMMANDS)[number] | undefined {
  return CAMERA_COMMANDS.find((c) => c.id === id);
}
