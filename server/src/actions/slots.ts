// The overlay code slots' safety machinery: sanitizing the
// HTML slot, parse-checking the JS slot, and repairing a
// provably broken script before it can ship.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { z } from "../sdk-shim";
import { parse as acornParse } from "acorn";
import {
  cssHostTargets,
  stripAuthoredHtmlStyles,
} from "../../../client/src/css-scope";
import {
  SLOT_CAPS,
  overlaySlots,
  slotEdit,
  slotEditResult,
  slotEdits,
  slotEditsResult,
} from "./shared";

// The only iframe sources allowed on the canvas: well-formed
// video embed URLs — the kind searchVideos derives server-side
// from a real search result. A watch-page URL, a srcdoc frame, or
// anything the model made up does not match and gets stripped.
export const EMBED_SRC =
  /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/[A-Za-z0-9_-]{6,20}(?:\?[^\s"'<>]*)?$|^https:\/\/player\.vimeo\.com\/video\/\d{6,12}(?:\?[^\s"'<>]*)?$/;

/** Strip every <iframe> from a piece of slot HTML whose src is
 *  not an allowed video embed URL (see EMBED_SRC). Allowed video
 *  players pass through untouched. Applied to the html slot's
 *  edit code — the declared path for a video piece — so an iframe
 *  can only ever be a real video the app itself found. */
export function sanitizeSlotHtml(code: string): string {
  // Inline <style>/<link> tags would bypass the scoped CSS slot and could
  // restyle host UI; authored styling belongs in the scoped CSS slot.
  let out = stripAuthoredHtmlStyles(code);
  if (!/<iframe/i.test(out)) return out;
  const srcOf = (tag: string): string | null => {
    const m = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    return m ? (m[1] ?? m[2] ?? "") : null;
  };
  // Whole <iframe>…</iframe> elements first, then any lone tags.
  out = out.replace(
    /<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi,
    (whole) => {
      const open = /<iframe\b[^>]*>/i.exec(whole)?.[0] ?? whole;
      const src = srcOf(open);
      return src !== null && EMBED_SRC.test(src) ? whole : "";
    },
  );
  out = out.replace(/<iframe\b[^>]*>/gi, (tag) => {
    const src = srcOf(tag);
    return src !== null && EMBED_SRC.test(src) ? tag : "";
  });
  return out;
}

// Validate the model's slot edits against the current slot
// code: a patch whose `find` snippet isn't in the slot (or is
// empty) can't land, so it downgrades to "keep" rather than
// corrupting the slot; code is capped to the slot limits.
// ---- JS slot syntax check + brace repair ----
// A JS slot with a syntax error runs NOTHING when the client
// injects it: the whole script fails to parse before a single
// line executes, so no button on the piece ever gets a handler
// and the wrapper's try/catch can't catch it (it only catches
// errors in code that runs). The classic cause is one missing
// closing brace in a long game script — the agent ships a
// "fixed" game, the save reports success, and the user finds
// every control dead (this is exactly how the Dungeon Gunner's
// START button died, twice, while its build log claimed the
// start was fixed). So every JS edit is parse-checked here,
// server-side, before it can reach the client or storage.

/** Parse-check a JS slot the way the client runs it: as the
 *  body of a function taking (root, api), wrapped in that same
 *  function shape and handed to a real parser (acorn). Parse-
 *  only — the parser never executes anything. Returns the
 *  syntax error's message, or null when the slot parses (or is
 *  empty). Any failure of the check itself that is not a parse
 *  error fails open (null), so a parser hiccup can't make every
 *  healthy script look broken. */
export function jsSlotSyntaxError(js: string): string | null {
  if (!js.trim()) return null;
  try {
    acornParse(`(function (root, api) {\n${js}\n})`, {
      ecmaVersion: "latest",
      sourceType: "script",
    });
    return null;
  } catch (e) {
    return e instanceof SyntaxError ? e.message : null;
  }
}

export type JsBraceScan = {
  /** Brace depth at the end of the scan (0 = balanced). */
  finalDepth: number;
  /** Lowest brace depth reached (-1 or less = an extra closer). */
  minDepth: number;
  /** Every `function` keyword in real code (never inside a
   *  string, comment, template text, or regex): its offset and
   *  the brace depth it sits at. */
  functionStarts: Array<{ index: number; depth: number }>;
};

/** Scan JS tracking `{}` depth, skipping strings, template
 *  literals (with ${} interpolation), comments, and regex
 *  literals, and recording where each `function` keyword sits.
 *  Used to locate a missing closing brace: when a function's
 *  body never closes, every later top-level function shows up
 *  nested at depth ≥ 1 instead of at depth 0. */
export function scanJsBraces(js: string): JsBraceScan {
  const functionStarts: Array<{ index: number; depth: number }> = [];
  let depth = 0;
  let minDepth = 0;
  let i = 0;
  const n = js.length;
  // Template interpolation stack: the brace depth at which each
  // `${` opened; a `}` seen at exactly that depth + 0 closes the
  // interpolation (depth returns to the pushed value) and the
  // scan resumes in template text.
  const interp: number[] = [];
  let state:
    | "code"
    | "sq"
    | "dq"
    | "tpl"
    | "line"
    | "block"
    | "regex"
    | "regexClass" = "code";
  // Previous significant code character, for the regex/division
  // call: a `/` opens a regex unless the previous token could
  // end an expression (identifier char, digit, `)`, `]`, quote).
  let prev = "";
  const isWordChar = (c: string) => /[A-Za-z0-9_$]/.test(c);
  // Keywords after which an expression (so a regex) may follow,
  // even though they end in a word character.
  const exprKeywords = new Set([
    "return",
    "typeof",
    "case",
    "delete",
    "void",
    "in",
    "of",
    "new",
    "throw",
    "else",
    "do",
    "yield",
    "await",
  ]);
  while (i < n) {
    const c = js[i] as string;
    const next = i + 1 < n ? (js[i + 1] as string) : "";
    if (state === "line") {
      if (c === "\n") state = "code";
      i++;
      continue;
    }
    if (state === "block") {
      if (c === "*" && next === "/") {
        state = "code";
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (state === "sq" || state === "dq") {
      const quote = state === "sq" ? "'" : '"';
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === quote) {
        state = "code";
        prev = quote;
      }
      i++;
      continue;
    }
    if (state === "tpl") {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "`") {
        state = "code";
        prev = "`";
        i++;
        continue;
      }
      if (c === "$" && next === "{") {
        interp.push(depth);
        depth++;
        state = "code";
        prev = "{";
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (state === "regex") {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "[") {
        state = "regexClass";
        i++;
        continue;
      }
      if (c === "/" || c === "\n") {
        state = "code";
        prev = "/";
        i++;
        continue;
      }
      i++;
      continue;
    }
    if (state === "regexClass") {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "]") state = "regex";
      i++;
      continue;
    }
    // state === "code"
    if (c === "/" && next === "/") {
      state = "line";
      i += 2;
      continue;
    }
    if (c === "/" && next === "*") {
      state = "block";
      i += 2;
      continue;
    }
    if (c === "'") {
      state = "sq";
      i++;
      continue;
    }
    if (c === '"') {
      state = "dq";
      i++;
      continue;
    }
    if (c === "`") {
      state = "tpl";
      i++;
      continue;
    }
    if (c === "/") {
      const afterValue =
        isWordChar(prev) ||
        prev === ")" ||
        prev === "]" ||
        prev === "'" ||
        prev === '"' ||
        prev === "`";
      if (!afterValue) {
        state = "regex";
        i++;
        continue;
      }
      prev = "/";
      i++;
      continue;
    }
    if (c === "{") {
      depth++;
      prev = "{";
      i++;
      continue;
    }
    if (c === "}") {
      const top = interp[interp.length - 1];
      depth--;
      if (depth < minDepth) minDepth = depth;
      if (top !== undefined && depth === top) {
        // This } closed a template interpolation.
        interp.pop();
        state = "tpl";
      }
      prev = "}";
      i++;
      continue;
    }
    if (isWordChar(c)) {
      let j = i;
      while (j < n && isWordChar(js[j] as string)) j++;
      const word = js.slice(i, j);
      if (word === "function") functionStarts.push({ index: i, depth });
      prev = exprKeywords.has(word) ? "" : (js[j - 1] as string);
      i = j;
      continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return { finalDepth: depth, minDepth, functionStarts };
}

/** Try to repair a JS slot that doesn't parse by restoring
 *  missing closing braces. A candidate repair is accepted only
 *  when the result provably parses AND the script's top-level
 *  shape is preserved: closing a dangling block right before the
 *  next function that starts inside it frees that function (and
 *  everything after it) back to the top level, where the script
 *  expects it — appending braces at the very end would parse
 *  too, but would leave every later function and every handler
 *  binding trapped inside the unclosed function, still dead.
 *  End-appending is accepted only when no function starts
 *  inside the dangling block (the unclosed block is the last
 *  thing in the script, so appending is exactly right there).
 *  Returns the repaired script, or null when no provable repair
 *  exists — the caller then keeps the previous working script
 *  instead of shipping a dead one. */
export function repairJsSlot(js: string): string | null {
  if (!jsSlotSyntaxError(js)) return js;
  let cur = js;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!jsSlotSyntaxError(cur)) return cur;
    const scan = scanJsBraces(cur);
    const topCount = (s: JsBraceScan) =>
      s.functionStarts.filter((f) => f.depth === 0).length;
    const baseTop = topCount(scan);
    let next: string | null = null;
    for (const f of scan.functionStarts) {
      if (f.depth < 1) continue;
      const trial = `${cur.slice(0, f.index)}}${cur.slice(f.index)}`;
      const tScan = scanJsBraces(trial);
      if (!jsSlotSyntaxError(trial)) {
        if (topCount(tScan) >= baseTop) {
          next = trial;
          break;
        }
        continue;
      }
      // Partial progress toward a multi-brace repair: the
      // insertion strictly reduces the unclosed deficit without
      // ever dipping negative.
      if (tScan.minDepth >= 0 && tScan.finalDepth < scan.finalDepth) {
        next = trial;
        break;
      }
    }
    if (
      !next &&
      scan.finalDepth > 0 &&
      scan.functionStarts.every((f) => f.depth === 0)
    ) {
      const trial = cur + "}".repeat(scan.finalDepth);
      if (!jsSlotSyntaxError(trial)) next = trial;
    }
    if (!next) return null;
    cur = next;
  }
  return jsSlotSyntaxError(cur) ? null : cur;
}

/** The slot CSS must never position or size #ov-root itself (a
 *  bare #ov-root rule outranks the app's own classes and can
 *  collapse the overlay). Checked on the RESULTING css so both
 *  freeform edits and rendered templates are held to it. */
export function cssBreaksRootRule(css: string): boolean {
  const bareRoot = /#ov-root\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = bareRoot.exec(css)) !== null) {
    if (/(^|;)\s*(position|inset|top|right|bottom|left|width|height)\s*:/.test(m[1]!)) {
      return true;
    }
  }
  return false;
}

/** Apply a slot edit exactly the way the client does (a patch
 *  swaps the first exact occurrence of `find` for `code`). */
export function applySlotEditText(cur: string, mode: string, code: string, find: string): string {
  if (mode === "replace") return code;
  if (mode === "patch" && find) {
    const i = cur.indexOf(find);
    if (i >= 0) return cur.slice(0, i) + code + cur.slice(i + find.length);
  }
  return cur;
}

/** The JS edit a pass may ship: apply the edit and parse-check
 *  the result. If it doesn't parse, try the brace repair and
 *  ship the repaired script whole; if no provable repair exists,
 *  downgrade to "keep" — a broken rewrite never replaces a
 *  working script, so the canvas can never be left with buttons
 *  that silently do nothing. */
export function guardJsEdit(
  cur: string,
  edit: z.infer<typeof slotEdit>,
): z.infer<typeof slotEdit> {
  if (edit.mode === "keep") return edit;
  const next = applySlotEditText(cur, edit.mode, edit.code, edit.find);
  if (!jsSlotSyntaxError(next)) return edit;
  const repaired = repairJsSlot(next);
  if (repaired && repaired !== next && repaired.length <= SLOT_CAPS.js) {
    return { mode: "replace", code: repaired, find: "" };
  }
  return { mode: "keep", code: "", find: "" };
}

/** Clean a pass's slot edits against the slots the pass was shown,
 *  collecting plain-words notes for every edit that did not land as
 *  written — over the cap (DROPPED to keep, never silently truncated
 *  into a half-written slot), a patch whose snippet is absent or
 *  matches several places, sanitized HTML, unparseable JS. The
 *  notes ride the response (`slotNotes`) so the client can surface
 *  them and the build log carries the truth to the next pass. */
export function cleanSlotEdits(
  current: z.infer<typeof overlaySlots>,
  edits: z.infer<typeof slotEditsResult>,
): { edits: z.infer<typeof slotEdits>; notes: string[] } {
  const notes: string[] = [];
  const one = (
    label: string,
    cur: string,
    e: z.infer<typeof slotEditResult>,
    cap: number,
  ): z.infer<typeof slotEdit> => {
    if (e.mode === "replace") {
      if (e.code.length > cap) {
        notes.push(
          `${label} edit dropped — over the ${cap.toLocaleString()}-char cap (was ${e.code.length.toLocaleString()}).`,
        );
        return { mode: "keep", code: "", find: "" };
      }
      return { mode: "replace", code: e.code, find: "" };
    }
    if (e.mode === "patch") {
      if (!e.find || !cur.includes(e.find)) {
        notes.push(
          `${label} patch didn't match anything in the slot as sent — skipped.`,
        );
        return { mode: "keep", code: "", find: "" };
      }
      const projected = cur.length - e.find.length + e.code.length;
      if (projected > cap) {
        notes.push(
          `${label} patch dropped — the result would be ${projected.toLocaleString()} chars, over the ${cap.toLocaleString()}-char cap.`,
        );
        return { mode: "keep", code: "", find: "" };
      }
      const hits = cur.split(e.find).length - 1;
      if (hits > 1) {
        notes.push(
          `${label} patch matched ${hits} places — applied to the first only.`,
        );
      }
      return { mode: "patch", code: e.code, find: e.find };
    }
    return { mode: "keep", code: "", find: "" };
  };
  const htmlRaw = one("HTML", current.html, edits.html, SLOT_CAPS.html);
  const htmlCode = sanitizeSlotHtml(htmlRaw.code);
  if (htmlRaw.mode !== "keep" && htmlCode !== htmlRaw.code) {
    notes.push(
      "HTML edit sanitized — non-video iframes and inline style/link tags were removed.",
    );
  }
  const jsCleaned = one("JS", current.js, edits.js, SLOT_CAPS.js);
  const jsGuarded = guardJsEdit(current.js, jsCleaned);
  if (jsGuarded.mode === "keep" && jsCleaned.mode !== "keep") {
    notes.push(
      "JS edit dropped — it would not parse, so the working script was kept.",
    );
  }
  let cssEdit = one("CSS", current.css, edits.css, SLOT_CAPS.css);
  if (cssEdit.mode !== "keep") {
    const projectedCss = applySlotEditText(
      current.css,
      cssEdit.mode,
      cssEdit.code,
      cssEdit.find,
    );
    if (cssBreaksRootRule(projectedCss)) {
      notes.push(
        "CSS edit dropped — it would position or size #ov-root itself, which the app positions; style the pieces inside it instead.",
      );
      cssEdit = { mode: "keep", code: "", find: "" };
    } else {
      const hostTargets = cssHostTargets(projectedCss);
      if (hostTargets.length > 0) {
        notes.push(
          `CSS edit dropped — it targets host UI or a global root (${hostTargets.join(", ")}). Keep every selector scoped to #ov-root and never style the host controls.`,
        );
        cssEdit = { mode: "keep", code: "", find: "" };
      }
    }
  }
  return {
    edits: {
      html: { ...htmlRaw, code: htmlCode },
      css: cssEdit,
      js: jsGuarded,
    },
    notes,
  };
}
