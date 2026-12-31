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

import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_USER_ONLY_CAPABILITY_IDS,
} from "./capability-catalog";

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

/** Find user-only descriptor ids that authored slot/widget HTML or JS tries
 *  to drive as a canvas control: a `data-capability="<id>"` attribute (also
 *  setAttribute/dataset.capability) or an `invokeCapability("<id>", …)` call
 *  (with or without the `api.` prefix). Such controls are refused by the
 *  bridge because user-only descriptors may only be invoked by the user
 *  tapping a host stage placement; the server guard uses this to block them
 *  from being presented as working controls. Returns unique ids in catalog
 *  order. */
export function userOnlyCapabilityIdsInCode(
  code: string,
  ids: readonly string[] = BUILTIN_USER_ONLY_CAPABILITY_IDS,
): string[] {
  if (!code) return [];
  const allowed = new Set(ids);
  const found = new Set<string>();
  const take = (raw: string | undefined) => {
    // Handles quoted values directly and escaped quotes inside JS strings
    // (e.g. `data-capability=\"avatar.muteOn\"`).
    const id = (raw ?? "")
      .trim()
      .replace(/\\?["'`]/g, "")
      .trim();
    if (id && allowed.has(id)) found.add(id);
  };
  for (const m of code.matchAll(
    /\bdata-capability\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|([^\s>]+))/gi,
  )) {
    take(m[1] ?? m[2] ?? m[3] ?? m[4]);
  }
  for (const m of code.matchAll(
    /\bsetAttribute\s*\(\s*["']data-capability["']\s*,\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)\s*\)/gi,
  )) {
    take(m[1] ?? m[2] ?? m[3]);
  }
  for (const m of code.matchAll(
    /\bdataset\s*\.\s*capability\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/gi,
  )) {
    take(m[1] ?? m[2] ?? m[3]);
  }
  for (const m of code.matchAll(
    /\b(?:api\s*\.\s*)?invokeCapability\s*\(\s*(["'`])([^"'`]+)\1/g,
  )) {
    take(m[2]);
  }
  return ids.filter((id) => found.has(id));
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

// ---- Camera / tracker / look / capture mention-vs-command guard ----
// Local commands like "camera on", "selfie camera", "hide the feed", "look at
// this", "body tracking", and "capture that" are matched by unanchored regexes
// in App's runCommand. A question or explanation ABOUT one of those controls
// ("what does camera on do", "what is selfie camera", "how does hide the feed
// work") must not execute it: such mentions route to the Interface Robot pass
// instead, and the Robot answers without touching the hardware. Direct
// imperatives ("camera on", "hide the feed", "look at this", …) keep their
// local behavior.
const CAMERA_CONTROL_SUBJECT_RE =
  /\b(camera|feed|selfie|lens|tracker|tracking|capture|captures|snapshot|snap|still|look|scan|photo|picture|mirror mode|tv mode)\b|\bcheck\s+this\s+out\b/i;

// A sentence that asks about a control (or asks for an explanation), rather
// than ordering it. Imperatives are checked separately so "can you turn the
// camera on?" stays an imperative while "can you explain camera on?" is a
// question.
const MENTION_QUESTION_RE =
  /^(what|what's|whats|how|why|does|do|is|are|where|when|which|who|can i|could i|should i|may i)\b/i;
const MENTION_EXPLANATION_RE =
  /\b(explain|explanation|meaning|means|define|definition|difference|versus|vs\.?|button|toggle|control|controls|capability|capabilities|descriptor|descriptors|documentation|docs)\b/i;

// Leading phrase that orders a camera/tracker/look/capture action locally.
// Politeness ("please", "can you") is stripped first; "can you explain" is
// deliberately not an imperative.
const IMPERATIVE_START_RE =
  /^(turn\b|camera\s+(on|off)\b|start\b|stop\b|kill\b|selfie\b|front\s+camera\b|rear\s+camera\b|back\s+camera\b|flip\b|switch\b|swap\b|hide\b|show\b|unhide\b|bring\s+back\b|mirror\s+mode\b|tv\s+mode\b|look\b|scan\b|take\b|check\s+this\s+out\b|capture\b|snap\b|save\b|snapshot\b|grab\b|keep\b|store\b|next\b|cycle\b|change\b|body\b|pose\b|full[- ]body\b|hand\b|hands\b|face\b|object\b|rectangle\b|track\b|tracker\b|tracking\b|pause\b|resume\b|unpause\b|(do\s+not|don'?t)\b)/i;

/** Whether `text` is a question/explanation ABOUT a camera, selfie, hide-feed,
 *  look, tracker, or capture control (not an order). Such messages route to the
 *  Interface Robot pass and never execute locally. Direct imperatives return
 *  false so their local routes are preserved. */
export function isCameraControlMention(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim();
  if (!text) return false;
  if (!CAMERA_CONTROL_SUBJECT_RE.test(text)) return false;
  const explanation = MENTION_EXPLANATION_RE.test(text);
  const bare = text
    .replace(
      /^(?:please\s+|pls\s+|can\s+you\s+|could\s+you\s+|would\s+you\s+|will\s+you\s+)+/i,
      "",
    )
    .trim();
  // A command with an explanation word ("camera on button", "hide feed
  // toggle") is still an authoring/explanation ask, not an order.
  if (IMPERATIVE_START_RE.test(bare) && !explanation) return false;
  return MENTION_QUESTION_RE.test(text) || /\?$/.test(text) || explanation;
}

// ---- Avatar mute mention-vs-command guard ----
// Direct commands ("mute avatar", "unmute the orb", "silence the avatar")
// keep the local orb quiet switch. Authoring/placement requests ("Create
// avatar mute stage buttons", "place avatar mute controls", "show the avatar
// mute placement") and questions/hypotheticals ("what does mute avatar do",
// "what happens if I mute the avatar", "avatar mute?") belong to the Robot
// pass, which places host stage controls via capabilityPlacements and must
// never mute as a side effect. Live regression on green 05b7313: "Create
// avatar mute stage buttons" hit the local mute branch.
const AVATAR_MUTE_SUBJECT_RE =
  /\b(mute|mutes|muted|muting|unmute|unmutes|unmuted|unmuting|silence|silenced|silencing|quiet|quieted|quieting)\b[^.]*\b(avatar|orb)\b|\b(avatar|orb)\b[^.]*\b(mute|mutes|muted|muting|unmute|unmutes|unmuted|unmuting|silence|silenced|silencing|quiet|quieted|quieting)\b/i;

const AVATAR_MUTE_AUTHORING_VERB_RE =
  /\b(create|author|build|make|add|put|place|show|hide|remove|delete|erase|update|change|edit|move|resize|recolor|relabel|install|setup|set\s+up)\b/i;

const AVATAR_MUTE_CONTROL_NOUN_RE =
  /\b(button|buttons|control|controls|placement|placements|stage|panel|panels|switch|switches|toggle|toggles|widget|widgets|slot|slots|ui|capability|capabilities)\b/i;

// Questions and hypotheticals (including conditionals that don't end with
// a question mark). Polite imperatives ("can you mute…", "could you unmute…")
// are deliberately not matched here so they keep the local direct route.
const AVATAR_MUTE_QUESTION_RE =
  /^(?:what|what's|whats|how|why|does|do|is|are|was|were|where|when|which|who|can i|could i|should i|may i|if|suppose|imagine)\b|\bwhat happens\b|\bwould\s+(?:it|muting|mute|unmute|silencing|quieting)\b|\bwill\s+(?:it|muting|mute|unmute)\b|\bhypothetical\b/i;

/** Whether `text` is about avatar/orb mute in a way that belongs to the
 *  Robot pass rather than the local mute switch: a create/place/add/show/
 *  remove/... request, a control/button/placement/stage mention, or a
 *  question/hypothetical. Direct commands return false so they stay local. */
export function isAvatarMuteControlMention(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim();
  if (!text) return false;
  if (!AVATAR_MUTE_SUBJECT_RE.test(text)) return false;
  if (
    AVATAR_MUTE_AUTHORING_VERB_RE.test(text) ||
    AVATAR_MUTE_CONTROL_NOUN_RE.test(text)
  ) {
    return true;
  }
  const explanation = MENTION_EXPLANATION_RE.test(text);
  const bare = text
    .replace(
      /^(?:please\s+|pls\s+|can\s+you\s+|could\s+you\s+|would\s+you\s+|will\s+you\s+)+/i,
      "",
    )
    .trim();
  const directImperative =
    /^(mute|unmute|silence|quiet)\b/i.test(bare) &&
    !explanation &&
    !AVATAR_MUTE_QUESTION_RE.test(text);
  if (directImperative) return false;
  return AVATAR_MUTE_QUESTION_RE.test(text) || /\?$/.test(text) || explanation;
}

// ---- Exact-bare local gate ----
// After the G1–G6 mention/authoring guards, only fully anchored exact bare
// commands (and the safety/direct commands that must stay local) may reach
// the loose local regex branches. Everything else goes to the Robot intent
// pass, so prose/questions/hypotheticals can never execute local state changes.
// Trailing '?' is deliberately excluded: question-shaped text routes Robot.
export type LocalInputClass = "local" | "robot";

const LOCAL_POLITE =
  "(?:please\\s+|pls\\s+|can\\s+you\\s+|could\\s+you\\s+|would\\s+you\\s+|will\\s+you\\s+)?";
const LOCAL_END = "[.!]?";

export const LOCAL_EXACT_ALLOWLIST: readonly {
  id: string;
  pattern: RegExp;
}[] = [
  {
    id: "camera.on",
    pattern: new RegExp(
      `^${LOCAL_POLITE}(?:camera\\s+on|turn\\s+on\\s+the\\s+camera|start\\s+the\\s+camera)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "camera.off",
    pattern: new RegExp(
      `^${LOCAL_POLITE}(?:camera\\s+off|turn\\s+off\\s+the\\s+camera|stop\\s+the\\s+camera|kill\\s+the\\s+camera)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "avatar.mute",
    pattern: new RegExp(
      `^${LOCAL_POLITE}(?:mute|silence|quiet)\\s+(?:the\\s+)?(?:avatar|orb)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "avatar.unmute",
    pattern: new RegExp(
      `^${LOCAL_POLITE}unmute\\s+(?:the\\s+)?(?:avatar|orb)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "avatar.mute.reversed",
    pattern: new RegExp(
      `^${LOCAL_POLITE}(?:the\\s+)?(?:avatar|orb)\\s+(?:mute|unmute|silence|quiet)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "approval.gates",
    pattern: new RegExp(
      `^${LOCAL_POLITE}approval\\s+gates?\\s+(?:on|off)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "live-ai.plain",
    pattern:
      /^(?:please\s+)?(?:can\s+you\s+)?(?:the\s+)?live\s*ai(?:\s+(?:on|off))?[.!]?$/i,
  },
  {
    id: "live-ai.turn",
    pattern:
      /^(?:please\s+)?(?:turn|switch)\s+(?:on|off)\s+(?:the\s+)?live\s*ai[.!]?$/i,
  },
  {
    id: "live-ai.turn.postfix",
    pattern:
      /^(?:please\s+)?(?:turn|switch)\s+(?:the\s+)?live\s*ai\s+(?:on|off)[.!]?$/i,
  },
  {
    id: "live-ai.enable",
    pattern:
      /^(?:please\s+)?(?:enable|disable|arm)\s+(?:the\s+)?live\s*ai[.!]?$/i,
  },
  {
    id: "live-ai.watching",
    pattern: /^(?:please\s+)?(?:start|stop)\s+watching[.!]?$/i,
  },
  {
    id: "tracking.on",
    pattern:
      /^(?:please\s+)?(?:can\s+you\s+)?(?:turn|switch)\s+on\s+(?:the\s+)?tracking[.!]?$/i,
  },
  {
    id: "tracking.on.plain",
    pattern: /^tracking on[.!]?$/i,
  },
  {
    id: "tracking.off",
    pattern:
      /^(?:please\s+)?(?:tracking\s+off|stop\s+tracking|turn\s+off\s+(?:the\s+)?tracking|tracker\s+off|targeting\s+off|stop\s+targeting|cancel\s+targeting|turn\s+off\s+(?:the\s+)?targeting|untrack)[.!]?$/i,
  },
  {
    id: "feed.pause",
    pattern:
      /^(?:pause|stop)(?:\s+the)?(?:\s+(?:feed|tracking|video))?[.!]?$/i,
  },
  {
    id: "feed.resume",
    pattern:
      /^(?:resume|unpause|keep\s+going|start)(?:\s+the)?(?:\s+(?:feed|tracking))?[.!]?$/i,
  },
  {
    id: "clear.canvas",
    pattern: new RegExp(
      `^${LOCAL_POLITE}(?:clear|remove|erase)\\s+(?:the\\s+)?(?:canvas|overlay|screen|elements?)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "clear.drawings",
    pattern: new RegExp(
      `^${LOCAL_POLITE}(?:clear|erase)\\s+(?:the\\s+)?(?:drawings?|marks?)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "tab.new",
    pattern: new RegExp(
      `^${LOCAL_POLITE}(?:new\\s+tab|open\\s+another\\s+tab)${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "tab.close",
    pattern: new RegExp(
      `^${LOCAL_POLITE}close\\s+(?:the\\s+|this\\s+)?tab${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "tab.next",
    pattern: new RegExp(
      `^${LOCAL_POLITE}(?:next|switch)(?:\\s+to)?\\s+(?:the\\s+)?tab${LOCAL_END}$`,
      "i",
    ),
  },
  {
    id: "track.select",
    pattern:
      /^(?:please\s+)?(?:select|highlight|show|open)?\s*(?:the\s+)?(?:rectangle|rect|track|box|number|#)\s*#?\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:one)?[.!]?$/i,
  },
];

/** Exact-bare gate: true only for a fully anchored command in the allowlist
 *  (no arbitrary prose, no question mark). Pure function, shared by the App
 *  route and the tests. */
export function isExactLocalCommand(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim().replace(/\s+/g, " ");
  if (!text) return false;
  return LOCAL_EXACT_ALLOWLIST.some((entry) => entry.pattern.test(text));
}

/** Pure local-vs-Robot classifier used right after the G1–G6 guards. */
export function classifyLocalInput(
  instruction?: string | null,
): LocalInputClass {
  return isExactLocalCommand(instruction) ? "local" : "robot";
}
