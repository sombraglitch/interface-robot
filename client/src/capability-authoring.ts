// Routing predicate for capability-authoring asks: a create/author/
// build/panel/lab request that mentions ANY registered descriptor id
// (`panels.show`, `tracking.off`, `camera.flashOff`, `terminal.show`,
// …) is an authoring job for the Robot pass — the user is asking for a
// button/panel that CARRIES the id, not asking for the control itself.
// Without this guard the local command interpreter's branches can
// swallow the message ("…stop tracking…" / "flashlight off" inside
// the ask, "show panels" inside a panel request) and the panel never
// gets authored.
//
// Direct commands keep their local routes: they use the natural
// phrases ("tracking off", "show panels", "flashlight off"), never the
// literal dotted ids, and a bare literal id with no authoring word is
// not matched here either (it falls through the local branches to the
// authoring pass below, as before).
//
// The id list comes from the catalog itself, so a newly registered
// descriptor is covered with no edit here (regression test pins that).

import { BUILTIN_CAPABILITY_IDS } from "./capability-catalog";

// Authoring intent: a creation verb or the thing being created.
const AUTHORING_RE =
  /\b(create|author|build|make|add|put|place|panel|window|button|buttons|lab|widget|card)\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when `text` contains `id` as a whole dotted token (not a
 *  prefix/suffix of a longer id or word). */
export function mentionsCapabilityId(
  text: string,
  id: string,
  ids: readonly string[] = BUILTIN_CAPABILITY_IDS,
): boolean {
  if (!ids.includes(id)) return false;
  const re = new RegExp(
    `(^|[^A-Za-z0-9_.])${escapeRegExp(id)}($|[^A-Za-z0-9_.])`,
    "i",
  );
  return re.test(text);
}

/** Whether `text` is a create/author/panel request that mentions any
 *  registered descriptor id, and therefore belongs to the Robot
 *  authoring pass, not to the local camera/tracking/menu commands. */
export function isCapabilityAuthoringRequest(
  instruction?: string | null,
  ids: readonly string[] = BUILTIN_CAPABILITY_IDS,
): boolean {
  if (!instruction) return false;
  if (!AUTHORING_RE.test(instruction)) return false;
  return ids.some((id) => mentionsCapabilityId(instruction, id, ids));
}

// The Panels deck's words: the deck is named "Panels" in the menu and
// the messages address it as panel(s), or by the aliases the old local
// branch accepted (controls / info / deck) alongside a show/hide verb.
const PANELS_WORD_RE = /\bpanels?\b/i;
const PANELS_ALIAS_RE = /\b(panels?|controls?|info|deck)\b/i;
const PANELS_ALIAS_VERB_RE =
  /\b(show|hide|minimize|collapse|close|open|expand|bring back)\b/i;

/** Whether `text` is Panels-deck intent: the word panel/panels, a
 *  panels descriptor id, or one of the deck's aliases (controls /
 *  info / deck) with a show/hide verb. Such messages reach the Robot
 *  pass — it understands the intent and either invokes
 *  panels.show/hide or authors the surface asked for. There is no
 *  local pre-trigger for these words; the menu row and the registered
 *  capability pair remain the direct controls. */
export function mentionsPanelsDeck(instruction?: string | null): boolean {
  if (!instruction) return false;
  if (PANELS_WORD_RE.test(instruction)) return true;
  if (
    PANELS_ALIAS_RE.test(instruction) &&
    PANELS_ALIAS_VERB_RE.test(instruction)
  ) {
    return true;
  }
  return ["panels.show", "panels.hide"].some((id) =>
    mentionsCapabilityId(instruction, id),
  );
}

// Widget lifecycle verbs: any request that names widget(s) AND a
// removal/hide verb is a widget job for the Robot pass (its
// overlayWidgetOps remove/hide act on the overlay_widgets ledger) —
// never the local clear/remove-canvas branches.
const WIDGET_WORD_RE = /\bwidgets?\b/i;
const WIDGET_REMOVE_VERB_RE =
  /\b(remove|erase|delete|hide|clear|get rid of)\b/i;

/** Whether `text` names widget(s) with a remove/erase/delete/hide (or
 *  clear) verb, so it must reach the Interface Robot pass instead of the
 *  local clear/remove-canvas routes. Direct canvas commands ("clear
 *  canvas", "remove the overlay", "remove the laser") name no widget
 *  and return false, keeping their local routes. */
export function isWidgetRemoveRequest(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  return (
    WIDGET_WORD_RE.test(instruction) &&
    WIDGET_REMOVE_VERB_RE.test(instruction)
  );
}
