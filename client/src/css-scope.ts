// Authored slot CSS isolation helpers.
//
// `scopeOvCss` originally only rewrote literal `#ov-root` selectors, so a
// bare selector (`body`, `[data-capability-placement]`, `*`, …) in an authored
// CSS slot was still global and could restyle/hide/move host UI. This module
// scopes every selector under the authored root, drops @import, and detects
// host-targeting CSS so the server guard can reject it with an honest note.

/** Escape a value for use inside a double-quoted CSS attribute selector. */
export function escapeCssAttrValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function isWs(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

/** Skip a CSS comment starting at `i` (pointing at `/`); returns the index
 *  after the comment closes (or end of input). */
function skipComment(input: string, i: number): number {
  const end = input.indexOf("*/", i + 2);
  return end < 0 ? input.length : end + 2;
}

/** Skip a quoted string starting at `i`; returns index after the closing
 *  quote (or end of input). Handles backslash escapes. */
function skipString(input: string, i: number): number {
  const quote = input[i]!;
  let j = i + 1;
  while (j < input.length) {
    if (input[j] === "\\") {
      j += 2;
      continue;
    }
    if (input[j] === quote) return j + 1;
    j += 1;
  }
  return input.length;
}

/** Find the next `{` or `;` outside comments/strings, starting at `i`. */
function findPreludeEnd(
  input: string,
  i: number,
): { index: number; kind: "{" | ";" | null } {
  let j = i;
  while (j < input.length) {
    const ch = input[j]!;
    if (ch === "/" && input[j + 1] === "*") {
      j = skipComment(input, j);
      continue;
    }
    if (ch === '"' || ch === "'") {
      j = skipString(input, j);
      continue;
    }
    if (ch === "{" || ch === ";") return { index: j, kind: ch };
    j += 1;
  }
  return { index: input.length, kind: null };
}

/** Given the index of `{`, return the inner text and the index after its
 *  matching `}`; skips comments, strings, and nested braces. */
function readBlock(
  input: string,
  openIndex: number,
): { inner: string; endIndex: number } {
  let depth = 0;
  let j = openIndex;
  while (j < input.length) {
    const ch = input[j]!;
    if (ch === "/" && input[j + 1] === "*") {
      j = skipComment(input, j);
      continue;
    }
    if (ch === '"' || ch === "'") {
      j = skipString(input, j);
      continue;
    }
    if (ch === "{") {
      depth += 1;
      j += 1;
      continue;
    }
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return { inner: input.slice(openIndex + 1, j), endIndex: j + 1 };
      }
      j += 1;
      continue;
    }
    j += 1;
  }
  return { inner: input.slice(openIndex + 1), endIndex: input.length };
}

/** Split a CSS selector list on top-level commas. */
export function splitCssSelectors(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let j = 0;
  let paren = 0;
  let bracket = 0;
  while (j < text.length) {
    const ch = text[j]!;
    if (ch === "/" && text[j + 1] === "*") {
      j = skipComment(text, j);
      continue;
    }
    if (ch === '"' || ch === "'") {
      j = skipString(text, j);
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);
    else if (ch === "," && paren === 0 && bracket === 0) {
      out.push(text.slice(start, j));
      start = j + 1;
    }
    j += 1;
  }
  out.push(text.slice(start));
  return out;
}

const stripComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ");

/** Scope one selector under `rootSelector`: literal `#ov-root` maps to the
 *  root itself (existing contract); every other selector is made a descendant
 *  of the root. */
export function scopeCssSelector(
  selector: string,
  rootSelector: string,
): string {
  const cleaned = stripComments(selector).trim();
  if (!cleaned) return "";
  const replaced = cleaned.replace(/#ov-root(?![\w-])/g, rootSelector);
  return replaced.startsWith(rootSelector)
    ? replaced
    : `${rootSelector} ${replaced}`;
}

/** At-rules whose block contents are not selector rules and must stay raw. */
const RAW_BLOCK_AT_RULES = new Set([
  "keyframes",
  "-webkit-keyframes",
  "-moz-keyframes",
  "font-face",
  "property",
  "page",
  "counter-style",
  "font-feature-values",
  "font-palette-values",
  "viewport",
  "-ms-viewport",
  "color-profile",
  "position-try",
]);

/** Scope every selector in a stylesheet under `rootSelector`. Grouping
 *  at-rules (@media, @supports, @container, @layer, …) recurse; @import is
 *  dropped. Existing `#ov-root` semantics are preserved. */
export function scopeCssToRoot(css: string, rootSelector: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (isWs(ch)) {
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = skipComment(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    const { index, kind } = findPreludeEnd(css, i);
    if (kind === null) break;
    const prelude = css.slice(i, index);
    if (kind === ";") {
      const trimmed = prelude.trim().toLowerCase();
      if (!trimmed.startsWith("@import")) out += prelude + ";";
      i = index + 1;
      continue;
    }
    const { inner, endIndex } = readBlock(css, index);
    const trimmedPrelude = prelude.trim();
    if (trimmedPrelude.startsWith("@")) {
      const name = (/^@([\w-]+)/.exec(trimmedPrelude)?.[1] ?? "").toLowerCase();
      if (RAW_BLOCK_AT_RULES.has(name)) {
        out += `${prelude}{${inner}}`;
      } else if (name !== "import") {
        out += `${prelude}{${scopeCssToRoot(inner, rootSelector)}}`;
      }
    } else {
      const selectors = splitCssSelectors(trimmedPrelude)
        .map((s) => scopeCssSelector(s, rootSelector))
        .filter((s) => s.length > 0);
      if (selectors.length > 0) {
        out += `${selectors.join(", ")} {${inner}}`;
      }
    }
    i = endIndex;
  }
  return out;
}

const HOST_TARGET_ATTRS = [
  "data-capability-placement",
  "data-host-slot",
  "data-host-slot-layer",
  "data-overlay-widget",
  "data-overlay-widget-layer",
  "data-overlay-widget-root",
  "data-avatar-surface",
  "data-approval-surface",
  "data-canvas-capability-layer",
];

/** Collect selector preludes from a stylesheet (comments/strings skipped). */
export function collectCssSelectors(css: string): string[] {
  const selectors: string[] = [];
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (isWs(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      i = skipComment(css, i);
      continue;
    }
    const { index, kind } = findPreludeEnd(css, i);
    if (kind === null) break;
    const prelude = css.slice(i, index).trim();
    if (kind === ";") {
      i = index + 1;
      continue;
    }
    const { inner, endIndex } = readBlock(css, index);
    if (prelude.startsWith("@")) {
      const name = (/^@([\w-]+)/.exec(prelude)?.[1] ?? "").toLowerCase();
      if (!RAW_BLOCK_AT_RULES.has(name)) {
        selectors.push(...collectCssSelectors(inner));
      }
    } else if (prelude) {
      selectors.push(...splitCssSelectors(prelude).map((s) => s.trim()).filter(Boolean));
    }
    i = endIndex;
  }
  return selectors;
}

/** Reasons an authored CSS stylesheet targets host UI or escapes scoping
 *  through @import / global root selectors. Empty = allowed. */
export function cssHostTargets(css: string): string[] {
  const reasons: string[] = [];
  const cleaned = stripComments(css);
  if (/@import\b/i.test(cleaned)) reasons.push("@import");
  for (const selector of collectCssSelectors(css)) {
    if (/\[\s*data-(?:capability-placement|host-slot|host-slot-layer|overlay-widget|overlay-widget-layer|overlay-widget-root|avatar-surface|approval-surface|canvas-capability-layer)\b/i.test(selector)) {
      reasons.push("host UI selector");
      break;
    }
    const lower = selector.toLowerCase();
    if (/(^|[\s>+~,(])(html|body)(?=$|[\s>+~,.#:[])/.test(lower)) {
      reasons.push("global html/body selector");
      break;
    }
    if (/(^|[\s>+~,(]):root(?![a-z0-9_-])/.test(lower)) {
      reasons.push(":root selector");
      break;
    }
  }
  for (const attr of HOST_TARGET_ATTRS) {
    if (
      cleaned.includes(attr) &&
      !reasons.includes("host UI selector")
    ) {
      reasons.push("host UI selector");
      break;
    }
  }
  return [...new Set(reasons)];
}

/** Strip inline <style>/<link> from authored HTML before innerHTML so a
 *  hidden style block cannot bypass the CSS slot scoping. */
export function stripAuthoredHtmlStyles(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<link\b[^>]*>/gi, "");
}
