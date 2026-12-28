// Routing predicate for capability-authoring asks (batch four): a
// create/author/panel request that mentions one of the stop-direction
// capability ids (`tracking.off`, `camera.flashOff`) is an authoring
// job for the Robot pass — the user is asking for a button/panel that
// CARRIES the id, not asking for the stop itself. Without this guard
// the local command interpreter's tracking/flash branches can swallow
// the message ("…stop tracking…" / "flashlight off" inside the ask)
// and the panel never gets authored. Direct stop commands keep their
// local routes: they use the natural phrases ("tracking off", "stop
// tracking", "flashlight off"), never the literal dotted ids, and a
// bare literal id with no authoring word is not matched here either
// (it falls through the local branches to the authoring pass below).

const STOP_CAPABILITY_ID_RE = /\btracking\.off\b|\bcamera\.flashoff\b/i;

// Authoring intent: a creation verb or the thing being created.
const AUTHORING_RE =
  /\b(create|author|build|make|add|put|place|panel|window|button|buttons|lab|widget|card)\b/i;

/** Whether `text` is a create/author/panel request that mentions a
 *  batch-four stop capability id (`tracking.off` / `camera.flashOff`),
 *  and therefore belongs to the Robot authoring pass, not to the
 *  local camera/tracking commands. */
export function isCapabilityAuthoringRequest(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  return STOP_CAPABILITY_ID_RE.test(instruction) && AUTHORING_RE.test(instruction);
}
