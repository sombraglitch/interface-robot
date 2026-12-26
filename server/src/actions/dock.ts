// The orb dock and the general-purpose library: saved windows,
// the built-in library apps (catalog, instruction sets, chain
// scripts), and the dock actions themselves.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { desc, eq } from "drizzle-orm";
import * as schema from "../schema";
import type { GuideSet } from "./map";
import { SLOT_CAPS, okResponse } from "./shared";
import {
  LIBRARY_AGENT_OPS,
  LIBRARY_REQUIRED_PARAMS,
} from "../../../client/src/library-commands";

/** Serialized JSON envelope cap for a saved dock window: twice the sum of
 *  SLOT_CAPS so JSON string escaping (quotes, backslashes, newlines) never
 *  rejects a window whose slots all fit SLOT_CAPS. The old flat 80,000-char
 *  envelope rejected legal windows above 80k chars even though their slots
 *  were inside SLOT_CAPS (which sum to 108,000). The real content limits
 *  stay per-slot SLOT_CAPS in assertDockWindowSlots. */
export const DOCK_SLOTS_JSON_MAX =
  (SLOT_CAPS.html + SLOT_CAPS.css + SLOT_CAPS.js) * 2;

// A saved dock window's thumbnail, as the agent may set it when
// the user asks for a thumbnail change: the window's id, one
// glyph (an emoji or a letter), one hex color, one animation
// name. The parts are sanitized against the window's current
// thumbnail before they reach the client (see cleanDockResult).
export const DOCK_ANIM_NAMES: readonly string[] = [
  "none",
  "bob",
  "spin",
  "pulse",
  "sway",
  "blink",
  "drift",
  "bounce",
  "dance",
  "wave",
  "wobble",
];

export const dockThumbChange = z.object({
  id: z.number(),
  glyph: z.string(),
  color: z.string(),
  anim: z.string(),
});

// A save-the-current-window order (see DOCK_GUIDE, job 3): the
// user asked the agent to file the window currently on the
// canvas into one of the dock's two lists — "windows" for
// "save this to the dock", "library" for "save this to the
// tools" / "save this to the tool library". The client carries
// it out through the same saveDockWindow path the manual
// drag-into-the-orb / drag-into-the-tool save uses.
export const dockSaveRequest = z.object({
  list: z.enum(["windows", "library"]),
});

// The JSON controls layer for chains: a predetermined chain
// the agent scripts AHEAD of time — the steps and the metadata
// (the purpose, what to write, the proof photo and which
// camera takes it) in JSON, written before anything runs. The
// deterministic foundation executes exactly what was scripted;
// the chain stays the same every time, only the metadata
// changes. The agent directs, the foundation delivers. The
// steps the foundation knows, in order: timer/start (seconds),
// camera/proof (camera: 'selfie' | 'rear' | 'current' | 'off'),
// notes/append (text: the exact line to write down),
// notify/show (text: the line spoken when the job lands).
// cleanChainScript below validates and normalizes a script
// before it ever reaches the client, so a script the
// foundation cannot execute is never registered as a promise.
export const chainStep = z.object({
  app: z.enum(["timer", "camera", "notes", "notify"]),
  op: z.string().max(40),
  seconds: z.number().optional(),
  text: z.string().max(500).optional(),
  camera: z.enum(["selfie", "rear", "current", "off"]).optional(),
});

export const chainScript = z.object({
  version: z.literal(1).optional(),
  purpose: z.string().max(200).optional(),
  steps: z.array(chainStep).min(1).max(6),
});

// A library action (see the library catalog below): the agent
// operating one of the general-purpose library apps — the app
// it names, the operation, and the operation's fields.
export const libraryAction = z.object({
  appId: z.string(),
  op: z.string(),
  expression: z.string().optional(),
  text: z.string().optional(),
  seconds: z.number().optional(),
  url: z.string().optional(),
  // Autonomous tab chain delegation (see libraryLines): when
  // this app's little task completes, its tab minimizes itself
  // and hands the result to the named app's tab, which opens
  // on its own and does its part — nobody carries the message.
  // `chain` is the direction: the whole predetermined chain
  // scripted in JSON ahead of time (see chainScript above).
  // chainTo/chainText are the legacy shorthand — timer ->
  // notes with the user's own words — which the foundation
  // expands into a default script when no script was written.
  chain: chainScript.optional(),
  chainTo: z.string().optional(),
  chainText: z.string().optional(),
});

/** A saved dock window's title with the dock status wrappers
 *  peeled off. A window named from a dock status line ("Restored
 *  “<title>” from the orb dock.") could nest the wrapper again
 *  and again until its stored title read as little but
 *  "restored, restored, restored" — and every retrieve then said
 *  that title back, wrappers and all, in the restore notice and
 *  the spoken line. The client peels the same wrappers for
 *  display (see cleanWindowName in App.tsx); the server peels
 *  them here too, so a wrapped title is never stored again and
 *  never handed to a pass as the window's name. */
export function cleanDockWindowName(name: string): string {
  let n = name.trim();
  // Peel one wrapper layer per pass — the opening "Restored “"
  // from the front, the closing "” from the orb dock." from the
  // tail — until none is left. (A name cut at the length cap
  // may have lost its closing wrapper entirely; peeling from
  // both ends handles that too.)
  for (;;) {
    const before = n;
    n = n.replace(/^Restored\s+“/, "").trim();
    n = n.replace(/\s*”\s+from the orb dock\.?$/, "").trim();
    if (n === before) break;
  }
  return n;
}

/** Validate a dock window's serialized slots — the exact checks
 *  saveDockWindow and updateDockWindow both apply before a
 *  window's JSON may enter (or re-enter) the dock: it must parse
 *  as a JSON object whose html/css/js are strings within the
 *  slot size caps — the same caps the canvas itself enforces —
 *  and it must not be an empty canvas. Throws the honest error
 *  the user sees when it isn't. */
export function assertDockWindowSlots(slotsJson: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(slotsJson);
  } catch {
    throw new Error(
      "That window's data isn't valid JSON — nothing was saved to the dock.",
    );
  }
  const slots = parsed as
    | { html?: unknown; css?: unknown; js?: unknown }
    | null;
  if (
    !slots ||
    typeof slots !== "object" ||
    typeof slots.html !== "string" ||
    typeof slots.css !== "string" ||
    typeof slots.js !== "string"
  ) {
    throw new Error(
      "That window's data isn't a window snapshot — nothing was saved to the dock.",
    );
  }
  if (
    slots.html.length > SLOT_CAPS.html ||
    slots.css.length > SLOT_CAPS.css ||
    slots.js.length > SLOT_CAPS.js
  ) {
    throw new Error("That window is too big to fit in the dock.");
  }
  if (!slots.html && !slots.css && !slots.js) {
    throw new Error(
      "The canvas is empty — there's no window to put away yet.",
    );
  }
}

/** Prompt lines handing the agent the orb dock's contents: each
 *  saved window's id, its thumbnail title (the name the user
 *  asks for it by), its thumbnail (glyph, color, animation), and
 *  its saved JSON (shortened when long) — plus the guide for the
 *  three dock jobs it can be asked to do. */
export function dockLines(
  dock: {
    id: number;
    name: string;
    slotsJson: string;
    thumbGlyph: string;
    thumbColor: string;
    thumbAnim: string;
    list: string;
  }[],
  guides: GuideSet,
  passId: string,
  opts?: { includeGuide?: boolean },
): string[] {
  const includeGuide = opts?.includeGuide ?? true;
  if (dock.length === 0) {
    return [
      includeGuide
        ? "THE ORB DOCK: the user's dock (the slot machine) holds no saved windows right now — there is nothing saved to open or re-thumbnail. The guide below still applies: its save job files the window currently on the canvas, which needs nothing saved first."
        : "THE ORB DOCK: the user's dock (the slot machine) holds no saved windows right now.",
      ...(includeGuide ? guides.line(passId, "ins-dock") : []),
    ];
  }
  const lines = [
    "THE ORB DOCK — the windows the user has saved into the dock (the slot machine), newest first. Each window's TITLE is the name under its thumbnail — the name the user knows it by and asks for it by. Each line also says which of the dock's two lists the window is filed in: the saved-windows list, or the tool library. Its saved JSON is the exact code it restores from (shortened here when long):",
  ];
  for (const w of dock) {
    const json =
      w.slotsJson.length > 1500
        ? `${w.slotsJson.slice(0, 1500)} …(shortened)`
        : w.slotsJson;
    lines.push(
      `- id ${w.id} · title "${cleanDockWindowName(w.name)}" · filed in: ${w.list === "library" ? "the tool library" : "the saved-windows list"} · thumbnail: glyph "${w.thumbGlyph}", color ${w.thumbColor}, animation ${w.thumbAnim} · saved JSON: ${json}`,
    );
  }
  if (includeGuide) lines.push(...guides.line(passId, "ins-dock"));
  return lines;
}

/** Load the dock's saved windows for an agent pass: newest
 *  first, capped so the pass prompt stays a sane size. The dock
 *  is server-persisted state, so the pass reads it directly —
 *  always the dock as it actually stands. */
export async function loadDockForPass(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  return db
    .select()
    .from(schema.dockWindows)
    .orderBy(desc(schema.dockWindows.id))
    .limit(12);
}

/** Validate a pass's dock answers against the dock list the
 *  pass was actually shown: a thumbnail change or an open
 *  request naming a window that isn't saved is dropped, and a
 *  thumbnail's parts are sanitized — an empty glyph, a malformed
 *  color, or an unknown animation falls back to that window's
 *  current value, so a change only ever lands as a complete,
 *  valid thumbnail drawn from the window's own content. The
 *  save order needs no saved window to validate against — it
 *  files the CURRENT canvas window — so only its list name is
 *  checked: anything but the dock's two real lists is dropped. */
export function cleanDockResult(
  dock: {
    id: number;
    thumbGlyph: string;
    thumbColor: string;
    thumbAnim: string;
  }[],
  thumb:
    | { id: number; glyph: string; color: string; anim: string }
    | null
    | undefined,
  openId: number | null | undefined,
  save: { list: string } | null | undefined,
): {
  dockThumb: z.infer<typeof dockThumbChange> | null;
  dockOpenId: number | null;
  dockSave: z.infer<typeof dockSaveRequest> | null;
} {
  let dockThumb: z.infer<typeof dockThumbChange> | null = null;
  if (thumb) {
    const cur = dock.find((d) => d.id === thumb.id);
    if (cur) {
      const glyph = thumb.glyph.trim().slice(0, 8);
      dockThumb = {
        id: cur.id,
        glyph: glyph || cur.thumbGlyph,
        color: /^#[0-9a-fA-F]{6}$/.test(thumb.color.trim())
          ? thumb.color.trim()
          : cur.thumbColor,
        anim: DOCK_ANIM_NAMES.includes(thumb.anim)
          ? thumb.anim
          : cur.thumbAnim,
      };
    }
  }
  const dockOpenId =
    openId != null && dock.some((d) => d.id === openId) ? openId : null;
  const dockSave: z.infer<typeof dockSaveRequest> | null =
    save && (save.list === "windows" || save.list === "library")
      ? { list: save.list }
      : null;
  return { dockThumb, dockOpenId, dockSave };
}

// ---- The general-purpose library: apps the agent can operate ----
// The dock's second list holds built-in general-purpose apps
// (authored client-side as overlay slots in client/src/library.ts).
// They are not just windows to display: each app registers a
// control surface and the agent OPERATES it on the user's behalf
// through this channel — libraryOpenId opens an app by id, and
// libraryAction works the open app (the client opens it first
// when it isn't up). This mirrors the dock channel above.
//
// INSTRUCTION SETS, POINTER-STYLE: the main instruction set
// carries only a one-line POINTER per app below (id, name, its
// operation names) so the standing prompt stays uncluttered.
// Each app's FULL instruction set rides along only when it is
// relevant: while the app is displayed on the canvas (detected
// from the data-lib-app marker in the current slots), or when
// the user's instruction names the app — above all when they
// ASK about it ("how do I use the timer?", "what does the
// weather app do?"), so the set is hidden by default but always
// findable on ask, never sealed away. libraryLines() below
// makes that call per pass.
export interface LibraryCatalogEntry {
  id: string;
  name: string;
  /** The one-line pointer the main instruction set carries. */
  pointer: string;
  /** Words in a user instruction that name this app. */
  names: string[];
  /** The app's operation names (validated in cleanLibraryResult). */
  ops: string[];
  /** The app's full instruction set — surfaced only while the
   *  app is displayed or the user names/asks about it. */
  instructions: string;
}

export const LIBRARY_CATALOG: LibraryCatalogEntry[] = [
  {
    id: "calculator",
    name: "Calculator",
    pointer:
      "calculator — a working calculator. Ops: calculate (expression), clear.",
    names: ["calculator", "calculate", "calculation", "math"],
    ops: [...LIBRARY_AGENT_OPS.calculator],
    instructions:
      "CALCULATOR — FULL INSTRUCTIONS (this app is in play): the calculator is a real four-function calculator on the canvas; the user can tap its keys, and you can work it for them. To compute something, return libraryAction { appId: 'calculator', op: 'calculate', expression: '<the arithmetic>' } — write the expression in plain calculator characters (digits, + - * / % . and parentheses; convert their words first: 'twelve times eight' becomes '12*8', 'half of 90' becomes '90/2', '15% of 240' becomes '240*0.15'). The app evaluates it and shows the expression and the result on its display; your narration and voice should state the result plainly ('12 × 8 = 96'). Use the calculator for any arithmetic beyond the trivial — never do long math in your head and never invent a result: if it isn't worth opening the calculator for, it isn't worth answering with a number. op 'clear' resets it. Do NOT rebuild a calculator in the slots — this one is the calculator.",
  },
  {
    id: "notes",
    name: "Notes",
    pointer:
      "notes — the user's notepad, saved on the phone. Ops: append (text), replace (text), read, clear.",
    names: ["notes", "note", "notepad"],
    ops: [...LIBRARY_AGENT_OPS.notes],
    instructions:
      "NOTES — FULL INSTRUCTIONS (this app is in play): Notes is the user's notepad; whatever is in it persists on the phone across sessions, and the user can type in it directly. To take a note for them ('take a note: …', 'write down …', 'remember this in my notes'), return libraryAction { appId: 'notes', op: 'append', text: '<the note, in the user's own words>' } — append is the default: it adds to the notes without touching what is already there. op 'replace' (text) rewrites the whole pad — only when the user explicitly asks to replace or rewrite everything. op 'read' makes the app report what the notes currently say, so you can answer 'what's in my notes?' from its real content — never recite notes from memory or guess at them. op 'clear' empties the pad and unpins any proof photos — only on an explicit ask. PROOF PINS: when a chained timer finishes, the app snaps one camera photo as evidence and pins it above the pad under a “here's the proof” link, beside the note it proves (the photo also lands in Saved captures storage); the user can tap that link to minimize the photo into the row or unpin it. You never pin, unpin, or describe a proof photo you have not actually seen — op 'read' reports how many are pinned. The user's typing in the pad is sacred (see the slot guide): never rebuild the notes app in the slots or patch around its text.",
  },
  {
    id: "timer",
    name: "Timer",
    pointer:
      "timer — countdown timer and stopwatch. Ops: start (seconds), set (seconds), stopwatch, pause, reset, read.",
    names: ["timer", "stopwatch", "countdown", "proof", "evidence"],
    ops: [...LIBRARY_AGENT_OPS.timer],
    instructions:
      "TIMER — FULL INSTRUCTIONS (this app is in play): the timer is a real countdown timer and stopwatch on the canvas. To set a countdown, return libraryAction { appId: 'timer', op: 'start', seconds: <the length in SECONDS> } — always convert what the user said into seconds yourself ('5 minutes' is 300, 'a minute and a half' is 90, 'an hour' is 3600) and say the length back in human words in the narration ('Timer set for 5 minutes and running'). op 'start' sets AND starts it — that is what 'set a timer for…' means. op 'set' (seconds) loads a length without starting. op 'stopwatch' starts a count-up stopwatch (races, workouts). op 'pause' / 'reset' work the showing timer; op 'read' reports the time currently on it. While it runs the timer shrinks itself to a small widget in the corner — counting down does not need the whole screen — and the full card comes back when it finishes. When it finishes, the app flashes TIME! and beeps by itself — you don't need to watch it. THE CHAIN — YOU SCRIPT IT AHEAD OF TIME: the note and the proof photo go together, so whenever the user sets a timer with a purpose — 'set a timer for 5 minutes, I'm about to boil the eggs', 'timer for my workout set', 'when it finishes, note that the eggs are done', 'take a picture when it's done' — you direct the whole job by scripting the predetermined chain in JSON BEFORE anything runs, in the libraryAction's `chain` field: { version: 1, purpose: '<what the job is for, in the user's terms — \'the eggs\', \'workout set 3\'>', steps: [ { app: 'timer', op: 'start', seconds }, { app: 'camera', op: 'proof', camera: 'selfie' }, { app: 'notes', op: 'append', text: '<the exact line Notes will write when it lands>' }, { app: 'notify', op: 'show', text: '<the line spoken when the job lands>' } ] } with libraryAction { appId: 'timer', op: 'start', seconds, chain: <that script> }. The chain is the same every time — timer, proof, note, notification — only the metadata changes, and you write the metadata: the purpose from what they said they're about to do, the note line as the finished record of it ('⏱️ Eggs done — 5 minute timer finished.' — write it as it should read AFTER the job, in their words where they gave words; the foundation writes it exactly as scripted, so never script a line you wouldn't want read back), and the proof camera: 'selfie' is the default (proof of the user doing the thing), 'rear' when the proof is the thing in front of them (the pan, the finished work), 'current' when they said to use the camera as it stands, 'off' only when they said no photo. Scripting a lens directs it ahead of time: if the live camera is on the other lens the app flips it as the timer starts, and if the camera is off it wakes on the scripted lens for the snap — say which camera will take the proof in your narration, so it never feels like it switched itself. Then the foundation delivers exactly what you scripted: the Timer counts down as a widget showing the purpose, minimizes itself into the tab strip when it finishes, the scripted camera snaps ONE photo at that moment as evidence (a picked photo/video feed is never hijacked, and if no photo can be taken the note honestly says so), Notes opens on its own and writes your scripted line with the proof pinned to it — note and image delivered together like a notification, the photo saved into storage behind a “here's the proof” link. Nobody carries the message, and you do NOT append the note yourself, take the photo yourself, or plan it as chain steps. A plain timer with no purpose and no when-it-finishes ask is a plain timer — no chain. Do NOT build a timer in the slots when this app serves — offer or open this one instead.",
  },
  {
    id: "weather",
    name: "Weather",
    pointer:
      "weather — live weather for your location. Ops: check, refresh, read.",
    names: ["weather", "temperature", "forecast", "rain", "sunny", "cold", "hot"],
    ops: [...LIBRARY_AGENT_OPS.weather],
    instructions:
      "WEATHER — FULL INSTRUCTIONS (this app is in play): the weather app shows the LIVE weather for the user's home, your location — current conditions, feels-like, humidity, wind, and the next four days — fetched by the app itself from Open-Meteo when it opens and when refreshed. To answer 'what's the weather?' / 'will it rain?' / 'how cold is it?', return libraryAction { appId: 'weather', op: 'check' } (op 'refresh' is the same) and let the app show the real numbers; your narration can say the app is showing your location's weather, and on a following pass you can read what's on it from the snapshot, or use op 'read' to have the app report the conditions it is currently showing. Never state a temperature or condition you haven't seen — not from memory, not from the season. The app's place is fixed to your location; if the user asks about another place, say the library's weather app covers your location and use a web lookup for the other place instead.",
  },
  {
    id: "media",
    name: "Media",
    pointer:
      "media — Media: opens the user's own files (image, video, audio) and plays YouTube/Vimeo links; analyzes an opened file on request. Ops: load (url), open, stop, analyze, ask (text), read.",
    names: ["media", "video player", "video", "player", "audio", "music", "photo", "picture"],
    ops: [...LIBRARY_AGENT_OPS.media],
    instructions:
      "MEDIA — FULL INSTRUCTIONS (this app is in play): Media (it used to be called the Video player) is the library's media app. Its main job is the user's OWN files: the Open file button opens the device's file picker, and Media displays an image, plays a video file, or plays an audio file (mp3 and the other formats the browser plays) right in its stage, with real playback controls. You cannot pick a file for the user — no agent can reach into their files — so when they ask to show a photo, play a video file, or play a song/audio file from their device, open Media and use libraryAction { appId: 'media', op: 'open' } to pop the file picker, and tell them to pick the file; the app does the rest once they choose. Media also still plays links: to play a video IN MEDIA from a link, return libraryAction { appId: 'media', op: 'load', url: '<the link>' } — the link may ONLY be one the user themselves pasted or named in their request, copied character-for-character, or an embed URL the app handed you in a video follow-up (see the video guide); never a URL you constructed, remembered, or guessed — Media itself rejects anything that isn't a YouTube or Vimeo video. When the user asks to WATCH something they haven't given a link for ('play a video about X', a how-to, a trailer), that is still the video channel: set videoQuery and let the app find the embeddable video; on the follow-up you may either build the player piece as usual or load the handed embed URL into Media with op 'load'. There is no demo clip anymore — it was removed when the app became Media; if the user asks for it, say the demo clip is gone and Media now opens their own files instead. op 'stop' clears Media. The user's own channel rule is unchanged: his videos are a channel card, not a player load. MEDIA ANALYSIS — ON REQUEST ONLY, never automatic: Media can analyze the file the user has opened, but only when the user asks — opening a file never triggers it. When they ask you to analyze / describe / say what's in the opened file ('analyze this', 'what's in this photo?', 'what happens in this video?'), return libraryAction { appId: 'media', op: 'analyze' }: the app itself grabs the stills (the photo itself, or frames sampled across the video) and runs the analysis, and the write-up lands in Media's analysis panel — your narration should just say the analysis is running and will land there, never state findings you haven't seen. Follow-up questions about that same file ('what's the red thing?', 'how many people are in it?') go through op 'ask' with text = their question in their own words; the app answers in the panel. op 'read' makes the app report its latest analysis text, so you can speak or quote it on a later pass. Honest limits, which the app itself states in the panel: analysis works on the user's OWN opened files — a YouTube/Vimeo LINK playing in the embed cannot be analyzed (no stills can be pulled out of an embed), and audio files cannot be listened to yet (the app says so plainly and reports the file's length and format instead) — never claim you heard, transcribed, or analyzed the content of an audio file, and never invent an analysis of a file that isn't open.",
  },
];

/** The library app currently displayed on the canvas, if any:
 *  every library app's HTML carries a data-lib-app marker, so
 *  the app in play is read straight off the current slots. */
export function openLibraryAppId(slotsHtml: string): string | null {
  const m = /data-lib-app="([a-z]+)"/.exec(slotsHtml);
  if (!m) return null;
  const raw = m[1] as string;
  // Media used to be the Video player: slots saved before the
  // rename still carry the old "video" marker.
  const id = raw === "video" ? "media" : raw;
  return LIBRARY_CATALOG.some((a) => a.id === id) ? id : null;
}

/** Prompt lines for the library: the pointer list always (one
 *  line per app — the main set stays uncluttered), the open
 *  channel guide, and then the FULL instruction set of each app
 *  that is in play this pass — displayed on the canvas, or named
 *  in the user's instruction (which includes asking about it:
 *  "how do I use the timer?" surfaces the timer's set, so the
 *  agent can explain the app from its own instructions). */
export function libraryLines(opts: {
  slotsHtml: string;
  instruction?: string;
  guides: GuideSet;
  passId: string;
}): string[] {
  const guideText = opts.guides.wired(opts.passId, "ins-library")
    ? opts.guides.text("ins-library")
    : null;
  if (!guideText) return [];
  const pointers = LIBRARY_CATALOG.map((a) => `- ${a.pointer}`).join("\n");
  const lines = [guideText.replace("{{app pointers}}", pointers)];
  const inPlay = new Set<string>();
  const openId = openLibraryAppId(opts.slotsHtml);
  if (openId) inPlay.add(openId);
  const text = (opts.instruction ?? "").toLowerCase();
  if (text) {
    for (const a of LIBRARY_CATALOG) {
      if (a.names.some((n) => text.includes(n))) inPlay.add(a.id);
    }
  }
  for (const a of LIBRARY_CATALOG) {
    if (inPlay.has(a.id)) {
      const appText = opts.guides.text(`tool-${a.id}`);
      if (appText) lines.push(appText);
    }
  }
  return lines;
}

/** Validate and normalize a chain script the agent wrote,
 *  before anything runs: the foundation executes exactly what
 *  was scripted, so the script is checked against the steps
 *  the foundation actually knows — timer/start, an optional
 *  camera/proof, notes/append, an optional notify/show — and
 *  rebuilt in that canonical order with capped metadata. A
 *  script missing its timer or its note, or naming steps the
 *  foundation cannot execute, comes back null: the delegation
 *  is dropped rather than registered as a promise nothing can
 *  keep. The legacy chainTo/chainText shorthand expands into
 *  the default script (current camera, the user's own words
 *  composed into the note line), so every chain that runs —
 *  scripted or shorthand — runs through the one script path. */
export function cleanChainScript(
  action: z.infer<typeof libraryAction>,
): z.infer<typeof chainScript> | null {
  const capSeconds = (n: number | undefined): number | null => {
    if (typeof n !== "number" || !isFinite(n) || n <= 0) return null;
    const rounded = Math.round(n);
    // 0.4 rounds to 0 — a scripted zero-length timer would start the
    // card's stale duration instead, so it is not a valid script.
    return rounded >= 1 ? Math.min(rounded, 359_999) : null;
  };
  if (action.chain) {
    const steps = action.chain.steps;
    const timer = steps.find((s) => s.app === "timer");
    const notes = steps.find((s) => s.app === "notes");
    const proof = steps.find((s) => s.app === "camera");
    const notify = steps.find((s) => s.app === "notify");
    const known = steps.every(
      (s) =>
        (s.app === "timer" && s.op === "start") ||
        (s.app === "camera" && s.op === "proof") ||
        (s.app === "notes" && s.op === "append") ||
        (s.app === "notify" && s.op === "show"),
    );
    const seconds = capSeconds(timer?.seconds ?? action.seconds);
    if (!known || !timer || !notes || seconds == null) return null;
    const purpose = action.chain.purpose?.trim().slice(0, 200);
    const noteText = notes.text?.trim().slice(0, 500);
    const notifyText = notify?.text?.trim().slice(0, 300);
    return {
      version: 1,
      ...(purpose ? { purpose } : {}),
      steps: [
        { app: "timer", op: "start", seconds },
        ...(proof
          ? [
              {
                app: "camera" as const,
                op: "proof",
                camera: proof.camera ?? ("current" as const),
              },
            ]
          : []),
        {
          app: "notes",
          op: "append",
          ...(noteText ? { text: noteText } : {}),
        },
        ...(notify
          ? [
              {
                app: "notify" as const,
                op: "show",
                ...(notifyText ? { text: notifyText } : {}),
              },
            ]
          : []),
      ],
    };
  }
  if (action.chainTo === "notes") {
    const seconds = capSeconds(action.seconds);
    if (seconds == null) return null;
    const words = action.chainText?.trim().slice(0, 500);
    return {
      version: 1,
      steps: [
        { app: "timer", op: "start", seconds },
        { app: "camera", op: "proof", camera: "current" },
        {
          app: "notes",
          op: "append",
          ...(words
            ? { text: `⏱️ Timer done — ${words.replace(/\.+$/, "")}.` }
            : {}),
        },
        { app: "notify", op: "show" },
      ],
    };
  }
  return null;
}

/** An agent action missing a field its op cannot run without
 *  (LIBRARY_REQUIRED_PARAMS) is dropped whole — dispatching it
 *  would execute the wrong thing (a timer start on the card's
 *  stale duration) or silently no-op behind a success narration. */
function hasRequiredParams(
  appId: string,
  action: z.infer<typeof libraryAction>,
): boolean {
  const fields =
    LIBRARY_REQUIRED_PARAMS[appId as keyof typeof LIBRARY_REQUIRED_PARAMS]?.[
      action.op
    ] ?? [];
  for (const field of fields) {
    if (field === "seconds") {
      if (
        typeof action.seconds !== "number" ||
        !isFinite(action.seconds) ||
        Math.round(action.seconds) < 1
      ) {
        return false;
      }
    } else if (field === "text" && appId === "notes" && action.op === "replace") {
      // Present-as-string suffices: "" clears the pad in the exec.
      if (typeof action.text !== "string") return false;
    } else if (
      typeof action[field] !== "string" ||
      (action[field] as string).trim().length === 0
    ) {
      return false;
    }
  }
  return true;
}

/** Validate a pass's library answers against the catalog: an
 *  open or action naming an app that doesn't exist is dropped,
 *  an unknown op is dropped, an action missing a required field
 *  is dropped, and an action's fields are capped to sane sizes
 *  (a video URL must at least look like a link — the player
 *  itself enforces YouTube/Vimeo). */
export function cleanLibraryResult(
  openId: string | null | undefined,
  action: z.infer<typeof libraryAction> | null | undefined,
): {
  libraryOpenId: string | null;
  libraryAction: z.infer<typeof libraryAction> | null;
} {
  const libraryOpenId =
    openId != null && LIBRARY_CATALOG.some((a) => a.id === openId)
      ? openId
      : // Media's old id, from before the rename.
        openId === "video"
        ? "media"
        : null;
  let cleanedAction: z.infer<typeof libraryAction> | null = null;
  if (action) {
    const app = LIBRARY_CATALOG.find(
      (a) => a.id === (action.appId === "video" ? "media" : action.appId),
    );
    if (app && app.ops.includes(action.op) && hasRequiredParams(app.id, action)) {
      // The chain script, validated before anything runs (see
      // cleanChainScript): only a timer start can carry one,
      // and only a script the foundation can execute survives
      // — anything else is dropped here, so the client never
      // registers a promise nothing can keep (the guide tells
      // the agent the same, so its narration stays honest).
      const script =
        app.id === "timer" && action.op === "start"
          ? cleanChainScript(action)
          : null;
      const scriptSeconds = script?.steps.find(
        (s) => s.app === "timer",
      )?.seconds;
      cleanedAction = {
        appId: app.id,
        op: action.op,
        ...(action.expression
          ? { expression: action.expression.slice(0, 120) }
          : {}),
        ...(action.text
          ? { text: action.text.slice(0, 2000) }
          : // notes replace with "" is a deliberate clear-the-pad;
            // keep the field present so cleaning doesn't turn it
            // into a missing-text no-op.
            app.id === "notes" &&
              action.op === "replace" &&
              typeof action.text === "string"
            ? { text: "" }
            : {}),
        // The script's timer step is authoritative for the
        // length: what was scripted is what counts down.
        ...(scriptSeconds != null
          ? { seconds: scriptSeconds }
          : typeof action.seconds === "number" &&
              isFinite(action.seconds) &&
              action.seconds > 0
            ? { seconds: Math.min(Math.round(action.seconds), 359_999) }
            : {}),
        ...(action.url && /^https?:\/\/\S+$/.test(action.url.trim())
          ? { url: action.url.trim().slice(0, 500) }
          : {}),
        ...(script
          ? {
              chain: script,
              // The shorthand rides along so the Timer card's
              // arm shows exactly as it always has.
              chainTo: "notes",
              ...(action.chainText
                ? { chainText: action.chainText.slice(0, 500) }
                : {}),
            }
          : {}),
      };
    }
  }
  return { libraryOpenId, libraryAction: cleanedAction };
}

export const dockActions = {
  saveDockWindow: defineAction({
    description:
      "Saves one window into the orb dock (the slot machine): the window's name, its three overlay code slots (HTML/CSS/JS) serialized as JSON, and its pre-generated animated thumbnail (a glyph, a color, and one of the overlay animation names) — pre-generated by the client from the window's own content when the window was created, so it has been ready since the window first existed. The dock restores the window later by re-applying these slots to the canvas. The window is filed into one of the dock's two lists: 'windows' (dropped on the orb — the saved-windows list) or 'library' (dropped on the tool, the orb's tool form — the window then rides the general-purpose library's feed beside the built-in apps).",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      // Which of the dock's two lists the window is filed into:
      // the saved-windows list (dropped on the orb) or the
      // general-purpose library (dropped on the tool).
      list: z.enum(["windows", "library"]).default("windows"),
      // The window's slots, serialized by the client. Must parse
      // as a JSON object whose html/css/js are strings within the
      // slot size caps — the same caps the canvas itself enforces.
      slotsJson: z.string().min(2).max(DOCK_SLOTS_JSON_MAX),
      thumbGlyph: z.string().trim().min(1).max(8),
      thumbColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .default("#3dff73"),
      thumbAnim: z
        .enum([
          "none",
          "bob",
          "spin",
          "pulse",
          "sway",
          "blink",
          "drift",
          "bounce",
          "dance",
          "wave",
          "wobble",
        ])
        .default("pulse"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      assertDockWindowSlots(args.slotsJson);
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.dockWindows)
        .values({
          // The stored title is the window's own name, never a
          // dock status line about it: peel any "Restored “…”"
          // wrappers before storing, so a wrapped title can
          // never enter the dock again (see cleanDockWindowName).
          name: cleanDockWindowName(args.name) || args.name,
          slotsJson: args.slotsJson,
          thumbGlyph: args.thumbGlyph,
          thumbColor: args.thumbColor,
          thumbAnim: args.thumbAnim,
          list: args.list,
        })
        .returning({ id: schema.dockWindows.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that window to the dock. Try again.");
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  listDockWindows: defineAction({
    description:
      "Lists the windows saved in the orb dock (the slot machine), newest first: each window's name, its slots JSON for restoring, its pre-generated animated thumbnail (glyph, color, animation), and which of the dock's two lists it is filed in — 'windows' (the saved-windows list) or 'library' (the general-purpose library, dropped on the tool).",
    request: z.object({
      limit: z.number().int().positive().max(100).default(60),
    }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          slotsJson: z.string(),
          thumbGlyph: z.string(),
          thumbColor: z.string(),
          thumbAnim: z.string(),
          list: z.enum(["windows", "library"]),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.dockWindows)
        .orderBy(desc(schema.dockWindows.id))
        .limit(args.limit);
      return {
        entries: rows.map((row) => ({
          id: row.id,
          name: row.name,
          slotsJson: row.slotsJson,
          thumbGlyph: row.thumbGlyph,
          thumbColor: row.thumbColor,
          thumbAnim: row.thumbAnim,
          list: row.list,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  }),

  deleteDockWindow: defineAction({
    description: "Deletes one saved window from the orb dock.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.dockWindows)
        .where(eq(schema.dockWindows.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  updateDockWindowThumb: defineAction({
    description:
      "Changes one saved dock window's thumbnail — its glyph, its color, and its animation — leaving its name and its saved JSON untouched. This persists a thumbnail change the agent agreed to in a pass at the user's request (for example 'change the thumbnail on that window'): the pass names the window and its new thumbnail, the client calls this, and the dock card wears the new thumbnail from then on.",
    request: z.object({
      id: z.number().int().positive(),
      thumbGlyph: z.string().trim().min(1).max(8),
      thumbColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      thumbAnim: z.enum([
        "none",
        "bob",
        "spin",
        "pulse",
        "sway",
        "blink",
        "drift",
        "bounce",
        "dance",
        "wave",
        "wobble",
      ]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const updated = await db
        .update(schema.dockWindows)
        .set({
          thumbGlyph: args.thumbGlyph,
          thumbColor: args.thumbColor,
          thumbAnim: args.thumbAnim,
        })
        .where(eq(schema.dockWindows.id, args.id))
        .returning({ id: schema.dockWindows.id });
      if (updated.length === 0) {
        throw new Error("That saved window isn't in the dock anymore.");
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  updateDockWindow: defineAction({
    description:
      "Updates one saved window in the orb dock (the slot machine) IN PLACE — its name, its three overlay code slots (HTML/CSS/JS) serialized as JSON, and its animated thumbnail — on the very row it was saved as, instead of inserting a second copy. This is the update path for a window restored from the dock: restoring links the canvas window to its dock row, and the client writes edits to the linked window back through this action automatically as they happen (and when the window is put away again), so the window keeps one identity in the dock and anything later attached to the window — comments, for instance — attaches to the right row. A window that was never saved still goes through saveDockWindow. When the put-away names a list ('windows' or 'library'), the row is filed into that list — that is how dragging a linked window onto the tool moves it into the library (or onto the orb moves it back); the automatic edit syncs omit the list and leave the filing untouched.",
    request: z.object({
      id: z.number().int().positive(),
      // Optional: file the row into this list. Only a put-away
      // (a drop on the orb or the tool) sends it; the automatic
      // edit syncs omit it and never move the window.
      list: z.enum(["windows", "library"]).optional(),
      name: z.string().trim().min(1).max(80),
      // The window's slots, serialized by the client — validated
      // exactly as saveDockWindow validates them.
      slotsJson: z.string().min(2).max(DOCK_SLOTS_JSON_MAX),
      thumbGlyph: z.string().trim().min(1).max(8),
      thumbColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .default("#3dff73"),
      thumbAnim: z
        .enum([
          "none",
          "bob",
          "spin",
          "pulse",
          "sway",
          "blink",
          "drift",
          "bounce",
          "dance",
          "wave",
          "wobble",
        ])
        .default("pulse"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      assertDockWindowSlots(args.slotsJson);
      const db = ctx.db<typeof schema>();
      const updated = await db
        .update(schema.dockWindows)
        .set({
          // Same title hygiene as saving: the stored title is
          // the window's own name, never a dock status line.
          name: cleanDockWindowName(args.name) || args.name,
          slotsJson: args.slotsJson,
          thumbGlyph: args.thumbGlyph,
          thumbColor: args.thumbColor,
          thumbAnim: args.thumbAnim,
          // A put-away onto the orb or the tool files the row
          // into that list; an edit sync sends no list and the
          // filing stays where it was.
          ...(args.list ? { list: args.list } : {}),
        })
        .where(eq(schema.dockWindows.id, args.id))
        .returning({ id: schema.dockWindows.id });
      const row = updated[0];
      if (!row) {
        throw new Error("That saved window isn't in the dock anymore.");
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),
};
