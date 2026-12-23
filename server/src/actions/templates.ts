// Structured templates — editable code, managed with JSON.
//
// A template is a folder of real slot code under
// client/src/templates/<id>/ (template.html / template.css /
// template.js with {{field}} holes), registered in
// client/src/templates/manifest.json. The manifest is the
// management layer: id, keywords, bestFor / notFor, typed fields
// with limits and defaults, motion / audio options, checklist,
// enabled, order. JSON decides what exists, when it is offered,
// and what a fill may carry — without touching the code.
// "enabled": false ships a template dark or switches it off with
// a one-line JSON edit.
//
// Everything here stays optional, on purpose: a template is one
// way to build a window, never the only way. The agent may
// always choose freeform slot code instead (template: null), the
// catalog guide piece is cuttable in the wiring map (cut the
// ins-templates wire and the robot goes back to pure freeform),
// and this engine holds NO template-specific logic — it validates
// any fill against whatever the manifest declares and injects it
// into whatever code the folder holds. Adding a template is a
// new folder, one manifest entry, and one registry line below;
// nothing else in the foundation changes.
//
// The seam, per pass: the agent returns a nullable
// template: { id, fields } beside its slot edits. A valid fill
// is rendered deterministically (escaped, typed, defaults
// applied, parse-checked) and ships as replace edits for the
// three slots. An invalid fill — unknown or disabled id, a field
// the manifest doesn't declare, a value over its limit — falls
// back to the pass's freeform slot edits exactly as returned,
// narration intact, never a broken window. The dock saves the
// RENDERED slots, like any window: a saved card keeps the code
// it was saved with, and editing template code changes future
// fills, never windows already put away.

import { z } from "../sdk-shim";
import type { GuideSet } from "./map";
import { SLOT_CAPS } from "./shared";
import { jsSlotSyntaxError, sanitizeSlotHtml } from "./slots";

import manifestRaw from "../../../client/src/templates/manifest.json" with { type: "text" };
import answerCardHtmlRaw from "../../../client/src/templates/answer-card/template.html" with { type: "text" };
import answerCardCssRaw from "../../../client/src/templates/answer-card/template.css" with { type: "text" };
import answerCardJsRaw from "../../../client/src/templates/answer-card/template.js" with { type: "text" };

// Bun's text loader hands back each file's exact bytes as a
// string; the ambient types describe other loaders (HTML bundle,
// parsed JSON, a JS module), so the imports are read as the
// strings they are at runtime.
const manifestText = manifestRaw as unknown as string;
const answerCardHtml = answerCardHtmlRaw as unknown as string;
const answerCardCss = answerCardCssRaw as unknown as string;
const answerCardJs = answerCardJsRaw as unknown as string;

export interface TemplateCode {
  html: string;
  css: string;
  js: string;
}

/** The code registry: template id -> its folder's exact bytes.
 *  One line per template — the only place a new template touches
 *  foundation code, and it carries no behavior, just the files. */
export const TEMPLATE_CODE: Record<string, TemplateCode> = {
  "answer-card": { html: answerCardHtml, css: answerCardCss, js: answerCardJs },
};

// ---- The manifest schema (the management layer's contract) ----

const fieldValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
]);
export type TemplateFieldValue = z.infer<typeof fieldValue>;

const fieldSpec = z.object({
  type: z.enum(["text", "emoji", "list", "color", "choice", "number", "boolean"]),
  required: z.boolean().optional(),
  default: fieldValue.optional(),
  maxChars: z.number().int().min(1).max(2000).optional(),
  minChars: z.number().int().min(0).max(2000).optional(),
  item: z.literal("text").optional(),
  minItems: z.number().int().min(0).max(50).optional(),
  maxItems: z.number().int().min(1).max(50).optional(),
  itemMaxChars: z.number().int().min(1).max(2000).optional(),
  itemTag: z.string().regex(/^[a-z][a-z0-9-]*$/).optional(),
  itemClass: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/).optional(),
  options: z.array(z.string().min(1).max(60)).max(24).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  note: z.string().max(300).optional(),
});
export type TemplateFieldSpec = z.infer<typeof fieldSpec>;

const templateEntry = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/).max(64),
  name: z.string().min(1).max(80),
  enabled: z.boolean().default(true),
  order: z.number().int().min(0).max(999).default(0),
  keywords: z.array(z.string().min(1).max(40)).max(24).default([]),
  bestFor: z.string().max(400).default(""),
  notFor: z.string().max(400).default(""),
  code: z.string().max(120).optional(),
  fields: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/), fieldSpec),
  motion: z
    .object({
      enter: z.string().max(40).optional(),
      field: z.string().max(40).optional(),
    })
    .optional(),
  audio: z
    .object({
      listenButton: z.boolean().optional(),
      reads: z.array(z.string().max(40)).max(12).optional(),
      label: z.string().min(1).max(16).optional(),
      className: z
        .string()
        .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/)
        .max(60)
        .optional(),
      ariaLabel: z.string().min(1).max(80).optional(),
    })
    .optional(),
  /** Rearrangeable regions of the template's HTML, named by
   *  <!-- block:<id> --> ... <!-- /block:<id> --> markers. A fill may
   *  reorder them (arrangement.blocks); anything not declared here
   *  stays exactly where the code puts it. */
  blocks: z
    .array(z.string().regex(/^[a-z][a-z0-9-]*$/).max(40))
    .max(12)
    .default([]),
  checklist: z.array(z.string().min(1).max(300)).max(12).default([]),
});
export type TemplateEntry = z.infer<typeof templateEntry>;

const manifestSchema = z.object({
  version: z.number().int().min(1).max(99).default(1),
  templates: z.array(templateEntry).max(64),
});

/** Parse + validate a manifest document. A manifest that doesn't
 *  parse or doesn't validate means NO templates are offered —
 *  the robot simply builds freeform, exactly as before templates
 *  existed. A bad edit to the JSON can never break a pass. */
export function parseManifest(text: string): TemplateEntry[] {
  try {
    const parsed = manifestSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return [];
    const seen = new Set<string>();
    return parsed.data.templates.filter((t) => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
  } catch {
    return [];
  }
}

/** The templates on offer right now: enabled in the manifest AND
 *  with code in the registry, in manifest order. */
export function offeredTemplates(
  manifest: TemplateEntry[] = parseManifest(manifestText),
  code: Record<string, TemplateCode> = TEMPLATE_CODE,
): TemplateEntry[] {
  return manifest
    .filter((t) => t.enabled && code[t.id] !== undefined)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

// ---- The fill the agent returns, beside its slot edits ----

export const templateFill = z.object({
  id: z.string().trim().min(1).max(64),
  fields: z.record(z.string().max(40), fieldValue),
  /** Optional rearrangement of the template's declared blocks: the
   *  named blocks come first in this order, the rest keep their code
   *  order after them. An undeclared or duplicated block voids the
   *  fill (freeform fallback), like any other invalid fill. */
  arrangement: z
    .object({ blocks: z.array(z.string().min(1).max(40)).max(12) })
    .optional(),
});
export type TemplateFill = z.infer<typeof templateFill>;

// ---- Field validation against the manifest ----

const EMOJI_RE = /^[\p{Extended_Pictographic}\uFE0F\u200D]+$/u;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** One field value checked against its spec. Returns the cleaned
 *  value, or null when the value breaks the contract (the whole
 *  fill then falls back to freeform — never a half-valid card). */
function cleanFieldValue(
  spec: TemplateFieldSpec,
  value: TemplateFieldValue,
): TemplateFieldValue | null {
  switch (spec.type) {
    case "text": {
      if (typeof value !== "string") return null;
      const v = value.trim();
      if (v.length < (spec.minChars ?? (spec.required ? 1 : 0))) return null;
      if (spec.maxChars !== undefined && v.length > spec.maxChars) return null;
      return v;
    }
    case "emoji": {
      if (typeof value !== "string") return null;
      const v = value.trim();
      if (v.length === 0 || v.length > 8 || !EMOJI_RE.test(v)) return null;
      return v;
    }
    case "color": {
      if (typeof value !== "string" || !COLOR_RE.test(value.trim())) return null;
      return value.trim().toLowerCase();
    }
    case "choice": {
      if (typeof value !== "string") return null;
      if (!spec.options || !spec.options.includes(value)) return null;
      return value;
    }
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      if (spec.min !== undefined && value < spec.min) return null;
      if (spec.max !== undefined && value > spec.max) return null;
      return value;
    }
    case "boolean": {
      return typeof value === "boolean" ? value : null;
    }
    case "list": {
      if (!Array.isArray(value)) return null;
      const items = value.map((s) => s.trim());
      if (items.some((s) => s.length === 0)) return null;
      if (items.length < (spec.minItems ?? (spec.required ? 1 : 0))) return null;
      if (spec.maxItems !== undefined && items.length > spec.maxItems) return null;
      if (
        spec.itemMaxChars !== undefined &&
        items.some((s) => s.length > spec.itemMaxChars!)
      ) {
        return null;
      }
      return items;
    }
  }
}

/** Validate a whole fill against its manifest entry: every field
 *  the agent sent must be declared, every required field must be
 *  present (or carry a default), defaults fill the gaps. Returns
 *  the cleaned field set, or null for an invalid fill. */
export function validateFill(
  entry: TemplateEntry,
  fields: Record<string, TemplateFieldValue>,
): Record<string, TemplateFieldValue> | null {
  for (const key of Object.keys(fields)) {
    if (!(key in entry.fields)) return null;
  }
  const out: Record<string, TemplateFieldValue> = {};
  for (const [name, spec] of Object.entries(entry.fields)) {
    const raw = fields[name] ?? spec.default;
    if (raw === undefined) {
      if (spec.required) return null;
      continue;
    }
    const cleaned = cleanFieldValue(spec, raw);
    if (cleaned === null) return null;
    out[name] = cleaned;
  }
  return out;
}

// ---- Deterministic injection into the template code ----

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A value as it lands in the HTML slot: text escaped (attribute
 *  contexts included), a list as item elements per the manifest's
 *  itemTag/itemClass, numbers/booleans plain. */
function htmlValue(spec: TemplateFieldSpec | undefined, value: TemplateFieldValue): string {
  if (Array.isArray(value)) {
    const tag = spec?.itemTag ?? "li";
    const cls = spec?.itemClass ? ` class="${spec.itemClass}"` : "";
    return value.map((item) => `<${tag}${cls}>${escapeHtml(item)}</${tag}>`).join("\n");
  }
  return escapeHtml(String(value));
}

/** A value as it lands in the CSS slot: validated colors, choices
 *  and numbers pass through; free text is stripped of anything
 *  that could break out of a declaration. */
function cssValue(spec: TemplateFieldSpec | undefined, value: TemplateFieldValue): string {
  if (Array.isArray(value)) return value.map((v) => cssValue(spec, v)).join(", ");
  const s = String(value);
  if (spec && (spec.type === "color" || spec.type === "choice" || spec.type === "number")) {
    return s;
  }
  return s.replace(/[^a-zA-Z0-9 #.,%()/-]/g, "");
}

/** The listen button's markup, generated from the manifest's audio
 *  declaration (listenButton, reads via sayText, label, className,
 *  ariaLabel) — the manifest is the source of truth for the button,
 *  and listenButton:false ships no button at all. Template code
 *  places it with a {{listenButton}} hole. */
function listenButtonFor(entry: TemplateEntry, sayText: string): string {
  if (!entry.audio?.listenButton) return "";
  const cls = entry.audio.className ?? "tpl-listen";
  const aria = entry.audio.ariaLabel ?? "Listen to this card";
  const label = entry.audio.label ?? "🔊";
  return (
    `<button class="${escapeHtml(cls)}" data-say="${escapeHtml(sayText)}" ` +
    `aria-label="${escapeHtml(aria)}">${escapeHtml(label)}</button>`
  );
}

/** Reorder a template's declared blocks in its HTML. Blocks are marked
 *  <!-- block:<id> --> ... <!-- /block:<id> -->; the named ones come
 *  first in the requested order, the rest keep code order after them,
 *  and everything outside blocks stays put. Null when the arrangement
 *  names an undeclared or duplicated block (the fill then falls back
 *  to freeform, like any invalid fill). */
function arrangeBlocks(
  html: string,
  entry: TemplateEntry,
  order: readonly string[] | undefined,
): string | null {
  if (!order || order.length === 0) return html;
  const declared = new Set(entry.blocks ?? []);
  if (order.some((id) => !declared.has(id))) return null;
  if (new Set(order).size !== order.length) return null;
  const BLOCK_RE =
    /<!--\s*block:([a-z][a-z0-9-]*)\s*-->([\s\S]*?)<!--\s*\/block:\1\s*-->/g;
  type Segment = { id: string | null; text: string };
  const segments: Segment[] = [];
  let last = 0;
  for (const m of html.matchAll(BLOCK_RE)) {
    if (!declared.has(m[1]!)) continue;
    if (m.index > last) segments.push({ id: null, text: html.slice(last, m.index) });
    segments.push({ id: m[1]!, text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < html.length) segments.push({ id: null, text: html.slice(last) });
  const present = segments.filter((s) => s.id !== null).map((s) => s.id!);
  const named = order.filter((id) => present.includes(id));
  const rest = present.filter((id) => !order.includes(id));
  const byId = new Map(
    segments.filter((s) => s.id !== null).map((s) => [s.id!, s.text] as const),
  );
  const reordered = [...named, ...rest].map((id) => byId.get(id)!).join("");
  let emitted = false;
  return segments
    .map((s) => {
      if (s.id === null) return s.text;
      if (emitted) return "";
      emitted = true;
      return reordered;
    })
    .join("");
}

/** The spoken text for a template's listen button, derived from
 *  the manifest's audio.reads fields: their values as plain
 *  sentences, in order. Available to template code as {{sayText}}. */
function sayTextFor(
  entry: TemplateEntry,
  fields: Record<string, TemplateFieldValue>,
): string {
  const reads = entry.audio?.reads ?? [];
  const parts: string[] = [];
  for (const name of reads) {
    const v = fields[name];
    if (v === undefined) continue;
    if (Array.isArray(v)) parts.push(...v);
    else parts.push(String(v));
  }
  return parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((p) => (/[.!?]$/.test(p) ? p : `${p}.`))
    .join(" ")
    .slice(0, 1200);
}

const HOLE_RE = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

/** Inject validated fields into one slot's code. HTML holes get
 *  escaped markup, CSS holes declaration-safe values, JS holes
 *  JSON values (a quoted "{{title}}" hole is replaced whole, so
 *  template JS reads naturally before and after filling).
 *  A hole naming no declared field (and not the derived
 *  {{sayText}}) makes the template itself invalid: null. */
function inject(
  slot: "html" | "css" | "js",
  code: string,
  entry: TemplateEntry,
  fields: Record<string, TemplateFieldValue>,
  sayText: string,
  listenButton = "",
): string | null {
  let bad = false;
  // In JS a quoted hole — const title = "{{title}}"; — is replaced
  // whole (quotes included) by the field's JSON value, so template
  // code stays valid, readable JS before and after filling.
  const prepared =
    slot === "js"
      ? code.replace(/"\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}"/g, "{{$1}}")
      : code;
  const out = prepared.replace(HOLE_RE, (_whole, name: string) => {
    if (name === "listenButton") {
      // Generated markup: only meaningful in HTML (a JSON string in JS,
      // nothing in CSS). Already escaped by listenButtonFor.
      if (slot === "js") return JSON.stringify(listenButton);
      if (slot === "css") return "";
      return listenButton;
    }
    if (name === "sayText") {
      if (slot === "js") return JSON.stringify(sayText);
      if (slot === "css") return cssValue(undefined, sayText);
      return escapeHtml(sayText);
    }
    const spec = entry.fields[name];
    if (!spec) {
      bad = true;
      return "";
    }
    const value = fields[name];
    if (value === undefined) {
      // An optional field the fill left out: empty in markup and
      // CSS, null in JS — the template code decides what that means.
      return slot === "js" ? "null" : "";
    }
    if (slot === "js") return JSON.stringify(value);
    if (slot === "css") return cssValue(spec, value);
    return htmlValue(spec, value);
  });
  return bad ? null : out;
}

/** The slot CSS must never position or size #ov-root itself (a
 *  bare #ov-root rule outranks the app's own classes and can
 *  collapse the overlay). Checked on the rendered CSS so a
 *  hand-edited template can't ship that failure either. */
function cssBreaksRootRule(css: string): boolean {
  const bareRoot = /#ov-root\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = bareRoot.exec(css)) !== null) {
    if (/(^|;)\s*(position|inset|top|right|bottom|left|width|height)\s*:/.test(m[1]!)) {
      return true;
    }
  }
  return false;
}

export interface RenderedTemplate {
  id: string;
  /** The validated fields, defaults applied — what was filled. */
  fields: Record<string, TemplateFieldValue>;
  /** Replace edits for the three slots, ready for cleanSlotEdits. */
  edits: {
    html: { mode: "replace"; code: string; find: string };
    css: { mode: "replace"; code: string; find: string };
    js: { mode: "replace"; code: string; find: string };
  };
}

/** Render one fill, or null when anything about it is invalid —
 *  unknown/disabled template, undeclared or out-of-limit field,
 *  a hole the manifest doesn't declare, JS that doesn't parse,
 *  CSS that breaks the #ov-root rule, slots over their caps.
 *  Null always means: fall back to freeform. The manifest/code
 *  overrides exist so proofs (and future tooling) can render
 *  against an edited manifest or hand-edited code without
 *  touching the shipped files. */
export function renderTemplate(
  fill: TemplateFill | null | undefined,
  opts: {
    manifest?: TemplateEntry[];
    code?: Record<string, TemplateCode>;
  } = {},
): RenderedTemplate | null {
  if (!fill) return null;
  const code = opts.code ?? TEMPLATE_CODE;
  const entry = offeredTemplates(opts.manifest, code).find((t) => t.id === fill.id);
  if (!entry) return null;
  const fields = validateFill(entry, fill.fields);
  if (!fields) return null;
  const tpl = code[entry.id]!;
  const sayText = sayTextFor(entry, fields);
  const listenButton = listenButtonFor(entry, sayText);
  const arranged = arrangeBlocks(tpl.html, entry, fill.arrangement?.blocks);
  if (arranged === null) return null;
  const html = inject("html", arranged, entry, fields, sayText, listenButton);
  const css = inject("css", tpl.css, entry, fields, sayText, listenButton);
  const js = inject("js", tpl.js, entry, fields, sayText, listenButton);
  if (html === null || css === null || js === null) return null;
  if (
    html.length > SLOT_CAPS.html ||
    css.length > SLOT_CAPS.css ||
    js.length > SLOT_CAPS.js
  )
    return null;
  if (cssBreaksRootRule(css)) return null;
  if (jsSlotSyntaxError(js)) return null;
  return {
    id: entry.id,
    fields,
    edits: {
      html: { mode: "replace", code: sanitizeSlotHtml(html), find: "" },
      css: { mode: "replace", code: css, find: "" },
      js: { mode: "replace", code: js, find: "" },
    },
  };
}

// ---- The catalog, delivered through the wiring map ----

function fieldLine(name: string, spec: TemplateFieldSpec): string {
  const bits: string[] = [`${name} (${spec.type}${spec.required ? ", required" : ""}`];
  if (spec.maxChars !== undefined) bits.push(`max ${spec.maxChars} chars`);
  if (spec.minItems !== undefined || spec.maxItems !== undefined) {
    bits.push(`${spec.minItems ?? 0}-${spec.maxItems ?? "many"} items`);
  }
  if (spec.itemMaxChars !== undefined) bits.push(`each max ${spec.itemMaxChars} chars`);
  if (spec.options) bits.push(`one of: ${spec.options.join(", ")}`);
  if (spec.min !== undefined || spec.max !== undefined) {
    bits.push(`${spec.min ?? "-inf"} to ${spec.max ?? "inf"}`);
  }
  if (spec.default !== undefined) bits.push(`default ${JSON.stringify(spec.default)}`);
  let line = `${bits.join(", ")})`;
  if (spec.note) line += ` — ${spec.note}`;
  return line;
}

/** The catalog text spliced into the ins-templates guide at the
 *  {{template catalog}} line: every offered template with when to
 *  use it, when not to, its fields, and its checklist. Generated
 *  from the manifest each pass, so a JSON edit (disable, reorder,
 *  tighten a limit) is exactly what the agent is told next. */
export function templateCatalogText(
  manifest?: TemplateEntry[],
  code?: Record<string, TemplateCode>,
): string {
  const offered = offeredTemplates(manifest, code);
  if (offered.length === 0) return "(no templates are enabled right now)";
  return offered
    .map((t) => {
      const lines = [
        `- ${t.id} — ${t.name}. Best for: ${t.bestFor || "a repeatable window shape"}. Not for: ${t.notFor || "anything the shape doesn't fit"}. Keywords: ${t.keywords.join(", ")}.`,
        `  Fields: ${Object.entries(t.fields).map(([n, s]) => fieldLine(n, s)).join("; ")}.`,
      ];
      if (t.audio?.listenButton) {
        lines.push(
          `  Audio: the template carries its own listen button reading ${(t.audio.reads ?? []).join(" + ") || "its fields"} — you write no button code.`,
        );
      }
      if (t.blocks.length > 0) {
        lines.push(
          `  Blocks you may rearrange (arrangement: { blocks: [...] }, named blocks first, the rest keep their order): ${t.blocks.join(", ")}.`,
        );
      }
      if (t.checklist.length > 0) {
        lines.push(`  Checklist the code already keeps: ${t.checklist.join("; ")}.`);
      }
      return lines.join("\n");
    })
    .join("\n");
}

/** Prompt lines for a pass that may return a template fill: the
 *  ins-templates guide text with the live catalog spliced in.
 *  Empty when the wire is cut, the guide text is cleared, or no
 *  template is enabled — in every one of those cases the agent
 *  simply builds freeform, as it always has. */
export function templateLines(guides: GuideSet, passId: string): string[] {
  if (!guides.wired(passId, "ins-templates")) return [];
  if (offeredTemplates().length === 0) return [];
  const text = guides.text("ins-templates");
  if (!text) return [];
  return [text.replace("{{template catalog}}", templateCatalogText())];
}

/** Whether a pass may render a template fill at all: the catalog
 *  wire must be live in the map. Cutting the wire returns the
 *  robot to pure freeform even if a fill somehow arrives. */
export function templatesWired(guides: GuideSet, passId: string): boolean {
  return guides.wired(passId, "ins-templates") && guides.text("ins-templates") !== null;
}
