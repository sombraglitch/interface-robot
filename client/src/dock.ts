// The orb dock and the general-purpose library: saved windows
// as JSON snapshots, their slot-machine thumbnails, window
// naming, and the overlay slot-edit / CSS-scoping helpers the
// canvas applies. Moved verbatim from App.tsx's top section
// (2026-12-14 split).
import { type LibraryAppDef } from "./library";
import {
  type OverlaySlots,
  type SlotEdit,
} from "./app-shared";
import { scopeCssToRoot } from "./css-scope";

// ---- The orb dock: windows as JSON, the orb as the dock ----
// Every window on the canvas is a JSON snapshot — its three
// slots (HTML/CSS/JS) exactly as they are — that can be stored
// and restored. The dock (the slot machine) stays hidden until
// it is tapped: its side chip is its only standing presence,
// and tapping the chip raises it in full (the menu / a chat
// command raise it the same deliberate way); it also peeks
// while a window is being dragged (the orb peeks up), and
// opens in full when the user pinches the canvas window
// smaller with two fingers — small enough, the window turns
// into its icon. Closing it by any route dismisses it back to
// just the chip. Every window's icon and
// thumbnail animation are pre-generated when the window is
// created, so it is ready to save from the moment it exists.
// The user drags the icon into the orb to save it (the window
// is put away — the canvas clears — and its JSON is stored
// server-side); an icon that is not put away turns back into
// the normal window when the machine closes or the window is
// pinched back up. Tapping the orb activates the machine: the
// user scrolls the saved windows sideways like a feed and taps
// one to restore it from its JSON onto the canvas. A window
// left on the screen just stays — no save needed; restoring
// the window that is already open is a no-op that says so.
// Restoring LINKS the window to the dock row it came from:
// while it is on the canvas it IS that saved window, so edits
// to it update the row automatically (no put-away needed) and
// putting it away updates the row too — one window, one dock
// file, never a duplicate. Only a window that was never saved
// goes into the dock as a new row. The link is stored with the
// canvas memory server-side, so it survives the app closing
// and reopening — the window comes back still linked, its
// edits still landing in its dock row, and its card in the
// feed wears an "open now" marker while its icon card says it
// is saved instead of asking for a drag to save.
export type DockAnim =
  | "none"
  | "bob"
  | "spin"
  | "pulse"
  | "sway"
  | "blink"
  | "drift"
  | "bounce"
  | "dance"
  | "wave"
  | "wobble";

export interface DockThumb {
  glyph: string;
  color: string;
  anim: DockAnim;
}

export const DOCK_ANIMS: DockAnim[] = [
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

// ---- The general-purpose library: the dock's second list ----
// The dock carries TWO lists in the same sideways-feed design.
// The first is the user's saved windows (above). The second is
// the general-purpose library: a shelf of reusable general-
// purpose apps the robot can pull out and work with — the
// desktop's general tool set, living in the dock. It is reached
// by SWIPING UP on the orb while the orb is displayed but the
// machine is not selected (no list is up): the swipe only
// DISPLAYS the tool (a wrench on an amber glow) — the library
// itself opens on the tool's TAP, and tapping the tool again
// puts the library away, back to the tool displayed; a swipe
// up on the tool flips it back into the orb the same
// display-only way.
// The mode is a saved state — the dock reopens in whichever
// form it was left in, and the dock chip wears the form's
// icon. Windows the user drags onto the tool are saved INTO
// the library and ride its feed beside the built-in apps.
//
// THE APPS: LIBRARY_APPS (client/src/library.ts) is the
// library's catalog — Calculator, Notes, Timer, Weather, and
// Media — each a real working app authored as
// overlay slots, rendered as a card in the library feed in the
// windows feed's exact design. Tapping a card puts the app on
// the canvas. The apps are AGENT-OPERABLE too: each registers
// a control surface (root.__lib.exec) the agent drives through
// the library channel on its passes (libraryOpenId /
// libraryAction — see openLibraryApp / applyLibraryResult and
// the server's LIBRARY_GUIDE), so the agent can calculate, set
// the timer, write a note, check the weather, or load media
// on the user's behalf, not just show the window.
export type LibraryApp = LibraryAppDef;

/** A window's pre-generated dock thumbnail — its icon (glyph)
 *  and its slot-machine animation — made from the window's own
 *  content the moment the window is created (and remade whenever
 *  its code changes): the first emoji in its HTML as the glyph
 *  (else the first letter of its visible text), the first hex
 *  color in its code as the color, and the first ov-* animation
 *  its code already uses (else a gentle pulse). Pre-generating it
 *  at creation means every window is ready to save into the dock
 *  from the moment it exists; the stored copy rides with the
 *  window's JSON when it is put away, so the slot machine has
 *  something true to show while scrolling. */
export function deriveDockThumb(slots: OverlaySlots): DockThumb {
  const emoji = slots.html.match(/\p{Extended_Pictographic}/u)?.[0];
  let glyph = emoji ?? "";
  if (!glyph) {
    const text = slots.html.replace(/<[^>]*>/g, " ");
    glyph = (text.match(/[A-Za-z0-9]/)?.[0] ?? "✦").toUpperCase();
  }
  const color =
    `${slots.css} ${slots.html}`.match(/#[0-9a-fA-F]{6}\b/)?.[0] ??
    "#3dff73";
  const hay = `${slots.html} ${slots.css}`;
  const anim =
    DOCK_ANIMS.find((a) => hay.includes(`ov-${a}`)) ?? "pulse";
  return { glyph, color, anim };
}

/** A saved window's title, cleaned of dock status wrappers.
 *  Restoring a window logs "Restored “<title>” from the orb
 *  dock." in the build log, and a window named from that log —
 *  or saved from a name that was — could nest the wrapper again
 *  and again ("Restored “Restored “…” from the orb dock" from
 *  the orb dock") until its title read as little but "restored,
 *  restored, restored". Unwrapping peels the status wrappers
 *  back off, however deep they nested, leaving the window's own
 *  title. */
export function cleanWindowName(name: string): string {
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

/** True for build-log entries that are dock status lines, not
 *  builds: "Restored “…” from the orb dock.", "Put “…” away in
 *  the orb dock.", "Erased “…” from its icon." A window's name
 *  is never one of these — they say what HAPPENED to a window,
 *  not what the window IS. */
export function isDockStatusSummary(summary: string): boolean {
  return /^(Restored|Put|Erased|Opened)\s+“/.test(summary.trim());
}

/** Apply one pass of slot edits to the current slot code. A
 *  patch swaps the first exact occurrence of `find` for the
 *  new code; if the snippet isn't there (the slots moved since
 *  the pass was sent), the slot is left as is and a note says so
 *  — landing must never silently pretend the edit landed. */
export function applySlotEdits(
  cur: OverlaySlots,
  edits: { html: SlotEdit; css: SlotEdit; js: SlotEdit },
): { slots: OverlaySlots; notes: string[] } {
  const notes: string[] = [];
  const one = (label: string, current: string, e: SlotEdit): string => {
    if (e.mode === "replace") return e.code;
    if (e.mode === "patch" && e.find) {
      const i = current.indexOf(e.find);
      if (i >= 0) {
        return current.slice(0, i) + e.code + current.slice(i + e.find.length);
      }
      notes.push(`${label} patch didn't match anything on screen — skipped.`);
    }
    return current;
  };
  return {
    slots: {
      html: one("HTML", cur.html, edits.html),
      css: one("CSS", cur.css, edits.css),
      js: one("JS", cur.js, edits.js),
    },
    notes,
  };
}

// Base CSS the runner always puts in front of the CSS slot:
// the overlay root ignores touches except on real controls,
// and in selfie mode — where the root is mirrored so frame
// coordinates land where aimed — every top-level piece is
// counter-flipped in place, so the agent's HTML (cards, text,
// games, video players) reads correctly instead of reversed.
// The counter-flip rides the standalone `scale` property, not
// `transform`, so it composes with whatever transform a piece
// gives itself (the ov-* animation classes, a tilt, a JS-set
// transform) instead of overriding it: a bobbing or spinning
// piece stays readable. It used to be opt-in (the agent had to
// tag pieces .ov-unflip, and untagged HTML came out reversed);
// the class is now a harmless no-op — the automatic flip
// already covers every piece, tagged or not.
export const OV_BASE_CSS = [
  "#ov-root button, #ov-root input, #ov-root textarea, #ov-root select, #ov-root a, #ov-root iframe, #ov-root [data-touch], #ov-root [data-say] { pointer-events: auto; }",
  "#ov-root.ov-mirrored > * { scale: -1 1; }",
  // Per-card audio: a card's listen button ([data-say]) wears
  // this while its card is being read aloud — a pulse and an
  // accent ring, so the speaking card is visible, not just
  // audible. The root's click delegation adds/removes it.
  "#ov-root .ir-saying { animation: overlay-pulse 0.9s ease-in-out infinite; outline: 2px solid #3dff73; outline-offset: 2px; }",
].join("\n");

// Every open tab mounts its own overlay root at once (background
// tabs keep running — see TabOverlay), so the one shared
// `#ov-root` name the agent and the library write their CSS
// against is scoped per tab before it lands in that tab's
// <style>: each root carries data-ov-root="<tab id>", and the
// rewrite points the slot's #ov-root selectors at its own root
// only. The root element itself still carries id="ov-root"
// while its tab is the displayed one, so anything addressing
// the visible window by that id keeps working. A background
// tab's stylesheet is additionally DISABLED while it is in the
// background, so even unscoped selectors in its CSS slot can
// never restyle the window on screen; its script and DOM run
// on regardless, and the sheet re-enables the moment its tab
// comes forward.
export function scopeOvCss(css: string, tabId: string): string {
  const rootSelector = `[data-ov-root="${tabId.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"]`;
  return scopeCssToRoot(css, rootSelector);
}
