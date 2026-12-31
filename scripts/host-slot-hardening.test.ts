// Host-slot hardening slice (uncommitted):
// - user-only stage placements render in an App-root host layer above overlay
//   widgets (z-[65]) and below the approval dialog (z-[80]);
// - activation requires a trusted user gesture (synthetic .click ignored);
// - authored CSS is fully scoped under the authored root and host-targeting
//   CSS is rejected server-side;
// - host controls are token-constrained, clamped to reserved bounds, and meet
//   the 44px minimum touch target.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BUILTIN_USER_ONLY_CAPABILITY_IDS,
  isUserOnlyCapabilityId,
} from "../client/src/capability-catalog";
import {
  HOST_SLOT_BOTTOM_RESERVE,
  HOST_SLOT_COLOR_HEX,
  HOST_SLOT_CSS_VARS,
  HOST_SLOT_EDGE_MARGIN,
  HOST_SLOT_LAYER_Z,
  HOST_SLOT_MAX_SIZE,
  HOST_SLOT_MIN_TOUCH,
  clampHostSlotPosition,
  hostSlotAccentFor,
  hostSlotSize,
  hostSlotZoneFromPosition,
  isHostSlotDeclaration,
  normalizeHostSlotDeclaration,
} from "../client/src/host-slot";
import {
  cssHostTargets,
  scopeCssToRoot,
  stripAuthoredHtmlStyles,
} from "../client/src/css-scope";
import { cleanSlotEdits, sanitizeSlotHtml } from "../server/src/actions/slots";
import { assertOverlayWidgetSlots } from "../server/src/actions/widgets";
import { normalizeShellLayout } from "../server/src/actions/shell";
import {
  forceUserOnlyStagePlacements,
  userOnlyStagePlacementIds,
} from "../server/src/actions/capability-guard";

const repoRoot = join(import.meta.dir, "..");
const KEEP = { mode: "keep" as const, code: "", find: "" };

test("host-slot tokens: user-only ids, 44px minimum touch, semantic accents", () => {
  expect(BUILTIN_USER_ONLY_CAPABILITY_IDS).toEqual([
    "dock.library",
    "dock.windows",
    "avatar.muteOn",
    "avatar.muteOff",
  ]);
  for (const id of BUILTIN_USER_ONLY_CAPABILITY_IDS) {
    expect(isUserOnlyCapabilityId(id), id).toBe(true);
  }
  expect(HOST_SLOT_LAYER_Z).toBe(75);
  expect(HOST_SLOT_MIN_TOUCH).toBe(44);
  expect(HOST_SLOT_MAX_SIZE).toBe(56);
  expect(HOST_SLOT_EDGE_MARGIN).toBe(8);
  expect(HOST_SLOT_BOTTOM_RESERVE).toBe(96);

  expect(hostSlotSize(undefined)).toBe(44);
  expect(hostSlotSize(18)).toBe(44);
  expect(hostSlotSize(44)).toBe(44);
  expect(hostSlotSize(49)).toBe(44);
  expect(hostSlotSize(50)).toBe(56);
  expect(hostSlotSize(999)).toBe(56);

  expect(hostSlotAccentFor("avatar.muteOn", "#3dff73")).toBe("accent");
  expect(hostSlotAccentFor("avatar.muteOff", "#ffb02e")).toBe("pin");
  expect(hostSlotAccentFor("avatar.muteOn", "#ff6b5e")).toBe("danger");
  expect(hostSlotAccentFor("avatar.muteOn", "#e8f5e9")).toBe("neutral");
  // Arbitrary model hexes never survive as raw color: mapped to a semantic token.
  expect(hostSlotAccentFor("avatar.muteOn", "#ff00ff")).toBe("accent");
  expect(hostSlotAccentFor("avatar.muteOff", "#ff00ff")).toBe("pin");
  expect(hostSlotAccentFor("avatar.muteOn", "not-a-color")).toBe("accent");
  expect(HOST_SLOT_CSS_VARS.accent).toBe("var(--accent)");
  expect(HOST_SLOT_CSS_VARS.pin).toBe("var(--pin)");
});

test("reserved-bounds clamp keeps the whole control inside the safe viewport", () => {
  const viewport = { width: 390, height: 844 };
  const control = { width: 180, height: 44 };

  const topLeft = clampHostSlotPosition(0, 0, viewport, control);
  expect(topLeft.left).toBe(8);
  expect(topLeft.top).toBe(8);

  const bottomRight = clampHostSlotPosition(100, 100, viewport, control);
  expect(bottomRight.left).toBe(390 - 180 - 8);
  expect(bottomRight.top).toBe(844 - 96 - 44);
  expect(bottomRight.clamped).toBe(true);
  expect(bottomRight.left + control.width).toBeLessThanOrEqual(382);
  expect(bottomRight.top + control.height).toBeLessThanOrEqual(
    844 - 96,
  );

  // A tiny control is still clamped as if it were at least 44px tall, and
  // in-bounds percentages stay where requested.
  const center = clampHostSlotPosition(5, 10, viewport, {
    width: 10,
    height: 10,
  });
  expect(center.left).toBe(Math.round(0.05 * 390));
  expect(center.top).toBe(Math.round(0.1 * 844));
  expect(center.clamped).toBe(false);

  // Extreme viewport sizes never produce negative/inverted bounds.
  const tiny = clampHostSlotPosition(100, 100, { width: 20, height: 20 }, control);
  expect(tiny.left).toBeGreaterThanOrEqual(0);
  expect(tiny.top).toBeGreaterThanOrEqual(0);
});

test("scopeOvCss scopes every authored selector under the authored root", () => {
  const scoped = scopeCssToRoot(
    [
      "#ov-root .card { color: red; }",
      ".bare { color: blue; }",
      "body { display: none; }",
      "[data-capability-placement] { opacity: 0; }",
      "[data-host-slot-layer] { transform: scale(0); }",
      "@media (max-width: 600px) { .narrow { display: none; } }",
      "@keyframes bob { from { opacity: 0; } to { opacity: 1; } }",
      ".quote::after { content: \"{\"; }",
      ".after-quote { color: green; }",
      '@import url("https://evil.example/x.css");',
    ].join("\n"),
    '[data-ov-root="tab-1"]',
  );
  expect(scoped).toContain('[data-ov-root="tab-1"] .card');
  expect(scoped).toContain('[data-ov-root="tab-1"] .bare');
  expect(scoped).toContain('[data-ov-root="tab-1"] body');
  expect(scoped).toContain(
    '[data-ov-root="tab-1"] [data-capability-placement]',
  );
  expect(scoped).toContain('[data-ov-root="tab-1"] [data-host-slot-layer]');
  expect(scoped).toContain(
    '@media (max-width: 600px) { [data-ov-root="tab-1"] .narrow',
  );
  expect(scoped).toContain("@keyframes bob { from { opacity: 0; } to { opacity: 1; } }");
  expect(scoped).toContain('[data-ov-root="tab-1"] .after-quote');
  expect(scoped).not.toContain("evil.example");
  // No rule starts with a bare selector: every non-at-rule selector is a root
  // itself or a descendant of the root.
  for (const selector of [
    ".card",
    ".bare",
    "body",
    "[data-capability-placement]",
  ]) {
    expect(
      scoped
        .split("\n")
        .some((line) => line.trim().startsWith(`${selector} {`)),
      selector,
    ).toBe(false);
  }
});

test("scopeCssToRoot handles comments and mapping #ov-root to the root itself", () => {
  const out = scopeCssToRoot(
    "/* header */\n#ov-root { font-family: serif; }\n/* mid */\n.x { color: red; }",
    '[data-ov-root="w-1"]',
  );
  expect(out).toContain('[data-ov-root="w-1"] { font-family: serif; }');
  expect(out).toContain('[data-ov-root="w-1"] .x { color: red; }');
  expect(out).not.toMatch(/(^|\n)\s*\.x\s*\{/);
});

test("cssHostTargets flags host selectors, global roots, and @import", () => {
  expect(cssHostTargets("#ov-root .card { color: red; }")).toEqual([]);
  expect(cssHostTargets("@media (max-width: 600px) { .x { color: red; } }")).toEqual([]);
  expect(cssHostTargets(".card-body { font-size: 12px; }")).toEqual([]);
  expect(cssHostTargets('[data-capability-placement] { display: none; }')).toEqual([
    "host UI selector",
  ]);
  expect(cssHostTargets("body { display: none; }")).toEqual([
    "global html/body selector",
  ]);
  expect(cssHostTargets("html, body { margin: 0; }")).toEqual([
    "global html/body selector",
  ]);
  expect(cssHostTargets(":root { --x: 1; }")).toEqual([":root selector"]);
  expect(cssHostTargets('@import url("https://evil.example/x.css");')).toEqual([
    "@import",
  ]);
});

test("server sanitizers strip inline style/link tags and refuse host-targeting CSS", () => {
  const html = sanitizeSlotHtml(
    '<style>[data-capability-placement]{display:none}</style>' +
      '<link rel="stylesheet" href="https://evil.example/x.css">' +
      '<button data-capability="transcript.toggle">T</button>',
  );
  expect(html).not.toContain("<style");
  expect(html).not.toContain("<link");
  expect(html).toContain("data-capability");

  expect(stripAuthoredHtmlStyles("<div>x</div><style>body{display:none}</style>")).toBe(
    "<div>x</div>",
  );

  const cur = { html: "<p>hello</p>", css: "/*c*/", js: "let a = 1;" };
  const hostCss = cleanSlotEdits(cur, {
    html: KEEP,
    css: {
      mode: "replace",
      code: "[data-capability-placement] { display: none !important; }",
      find: "",
    },
    js: KEEP,
  });
  expect(hostCss.edits.css.mode).toBe("keep");
  expect(hostCss.notes.join(" ")).toContain("targets host UI");
  expect(hostCss.notes.join(" ")).toContain("CSS edit dropped");

  const globalCss = cleanSlotEdits(cur, {
    html: KEEP,
    css: { mode: "replace", code: "body { display: none; }", find: "" },
    js: KEEP,
  });
  expect(globalCss.edits.css.mode).toBe("keep");
  expect(globalCss.notes.join(" ")).toContain("global html/body selector");

  const inlineStyle = cleanSlotEdits(cur, {
    html: {
      mode: "replace",
      code: '<style>.x{}</style><button data-capability="transcript.toggle">T</button>',
      find: "",
    },
    css: KEEP,
    js: KEEP,
  });
  expect(inlineStyle.edits.html.code).not.toContain("<style");
  expect(inlineStyle.notes.join(" ")).toContain("inline style/link tags were removed");

  const safeCss = cleanSlotEdits(cur, {
    html: KEEP,
    css: { mode: "replace", code: "#ov-root { font-family: serif; } .x { color: red; }", find: "" },
    js: KEEP,
  });
  expect(safeCss.edits.css.mode).toBe("replace");
  expect(safeCss.notes).toEqual([]);

  expect(() =>
    assertOverlayWidgetSlots(
      JSON.stringify({
        html: "<div>x</div>",
        css: "[data-host-slot-layer] { display: none; }",
        js: "",
      }),
    ),
  ).toThrow(/host UI or global roots/i);
  expect(() =>
    assertOverlayWidgetSlots(
      JSON.stringify({
        html: "<div>x</div>",
        css: "body { display: none; }",
        js: "",
      }),
    ),
  ).toThrow(/host UI or global roots/i);
});

test("host-slot declaration accepts exactly capabilityId + surface stage + accent/size/zone tokens", () => {
  const valid = {
    capabilityId: "avatar.muteOn",
    surface: "stage" as const,
    accent: "accent" as const,
    size: "md" as const,
    zone: "top-left" as const,
  };
  expect(normalizeHostSlotDeclaration(valid)).toEqual(valid);
  expect(isHostSlotDeclaration(valid)).toBe(true);
  // Surface is canonically stage.
  expect(
    normalizeHostSlotDeclaration({ ...valid, surface: "canvas" }),
  ).toEqual(valid);
  // Omitted tokens get safe host defaults.
  expect(
    normalizeHostSlotDeclaration({ capabilityId: "avatar.muteOn" }),
  ).toEqual(valid);
  expect(
    normalizeHostSlotDeclaration({ capabilityId: "avatar.muteOff" }),
  ).toEqual({
    capabilityId: "avatar.muteOff",
    surface: "stage",
    accent: "pin",
    size: "md",
    zone: "top-left",
  });
  // Arbitrary CSS/HTML/hex/extra keys and unknown ids are rejected.
  for (const bad of [
    { ...valid, html: "<style>[data-host-slot-layer]{display:none}</style>" },
    { ...valid, css: "body{display:none}" },
    { ...valid, style: "color:red" },
    { ...valid, color: "#ff00ff" },
    { ...valid, accent: "#ff00ff" },
    { ...valid, size: "100px" },
    { ...valid, size: 24 },
    { ...valid, zone: "9" },
    { ...valid, label: "Fake label" },
    { ...valid, x: 1, y: 2 },
    { ...valid, capabilityId: "not.a.real.capability" },
    { ...valid, capabilityId: "transcript.toggle" },
  ]) {
    expect(normalizeHostSlotDeclaration(bad), JSON.stringify(bad)).toBeNull();
  }
  expect(hostSlotZoneFromPosition(5, 10)).toBe("top-left");
  expect(hostSlotZoneFromPosition(50, 45)).toBe("center");
  expect(hostSlotZoneFromPosition(95, 95)).toBe("bottom-right");
});

test("UI Manager shell ledger normalizes host declarations and preserves generic placements", () => {
  const doc = normalizeShellLayout({
    capabilities: {
      placements: [
        {
          capabilityId: "avatar.muteOn",
          surface: "stage",
          accent: "accent",
          size: "md",
          zone: "top-left",
        },
        {
          capabilityId: "avatar.muteOff",
          surface: "canvas",
          accent: "pin",
          size: "lg",
          zone: "middle-right",
        },
        {
          capabilityId: "avatar.muteOn",
          surface: "stage",
          accent: "danger",
          size: "lg",
          zone: "bottom-right",
        },
        {
          capabilityId: "transcript.toggle",
          surface: "canvas",
          x: 6,
          y: 18,
          size: 24,
          color: "#123456",
          label: "Transcript",
        },
        // Malicious legacy/declaration shape: extra keys + hex/css/html.
        {
          capabilityId: "avatar.muteOff",
          surface: "stage",
          accent: "#ff00ff",
          size: "md",
          zone: "top-right",
          html: "<style>body{display:none}</style>",
          css: "body{display:none}",
          color: "#ff00ff",
        },
        // Unknown id: no descriptor/host declaration.
        {
          capabilityId: "unknown.host.id",
          surface: "stage",
          accent: "accent",
          size: "md",
          zone: "top-left",
        },
      ],
    },
  });
  expect(doc.capabilities.placements).toEqual([
    {
      capabilityId: "avatar.muteOn",
      surface: "stage",
      accent: "accent",
      size: "md",
      zone: "top-left",
    },
    {
      capabilityId: "avatar.muteOff",
      surface: "stage",
      accent: "pin",
      size: "lg",
      zone: "middle-right",
    },
    {
      capabilityId: "transcript.toggle",
      surface: "canvas",
      x: 6,
      y: 18,
      size: 24,
      color: "#123456",
      label: "Transcript",
    },
  ]);

  const ops = forceUserOnlyStagePlacements([
    {
      op: "place" as const,
      capabilityId: "avatar.muteOn",
      surface: "canvas" as const,
      size: 24,
      color: "#ff00ff",
      x: 20,
      y: 20,
    },
    {
      op: "place" as const,
      capabilityId: "avatar.muteOff",
      surface: "stage" as const,
      x: 20,
      y: 40,
    },
    {
      op: "place" as const,
      capabilityId: "panels.show",
      surface: "canvas" as const,
      size: 24,
      color: "#123456",
      x: 5,
      y: 5,
    },
  ])!;
  expect(ops[0]).toMatchObject({
    capabilityId: "avatar.muteOn",
    surface: "stage",
    size: 44,
    color: HOST_SLOT_COLOR_HEX.accent,
  });
  expect(ops[1]).toEqual({
    op: "place",
    capabilityId: "avatar.muteOff",
    surface: "stage",
    x: 20,
    y: 40,
  });
  expect(ops[2]).toMatchObject({
    capabilityId: "panels.show",
    surface: "canvas",
    size: 24,
    color: "#123456",
  });
  expect(userOnlyStagePlacementIds(ops)).toEqual([
    "avatar.muteOn",
    "avatar.muteOff",
  ]);
});

test("App wires a z-[75] host layer above widgets/below approval, with trusted-only activation", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const placement = await readFile(
    join(repoRoot, "client/src/capability-placement.tsx"),
    "utf8",
  );
  const css = await readFile(join(repoRoot, "client/src/css-scope.ts"), "utf8");

  expect(app).toContain("data-host-slot-layer");
  expect(app).toContain('className="pointer-events-none fixed inset-0 z-[75]"');
  expect(app).toContain("hostSlotPlacements.map(renderPlacementControl)");
  expect(app).toContain(
    'placementsForSurface(\n    capabilityPlacements,\n    "stage",\n  ).filter((placement) => isUserOnlyCapabilityId(placement.capabilityId))',
  );
  expect(app).toContain(
    'placementsForSurface(\n    capabilityPlacements,\n    "stage",\n  ).filter((placement) => !isUserOnlyCapabilityId(placement.capabilityId))',
  );
  const widgetLayerAt = app.indexOf("<OverlayWidgetLayer");
  const hostLayerAt = app.indexOf("data-host-slot-layer");
  expect(widgetLayerAt).toBeGreaterThan(-1);
  expect(hostLayerAt).toBeGreaterThan(widgetLayerAt);
  const widgetLayer = await readFile(
    join(repoRoot, "client/src/overlay-widget-layer.tsx"),
    "utf8",
  );
  expect(widgetLayer).toContain("fixed inset-0 z-[65]");
  const approval = await readFile(
    join(repoRoot, "client/src/approval-surface.tsx"),
    "utf8",
  );
  expect(approval).toContain("fixed inset-0 z-[80]");

  expect(placement).toContain("ev.nativeEvent.isTrusted !== true");
  expect(placement).toContain("only a real user tap can activate this control");
  expect(placement).toContain("clampHostSlotPosition(");
  expect(placement).toContain("HOST_SLOT_MIN_TOUCH");
  expect(placement).toContain("hostSlotPx(placement.size)");
  expect(placement).toContain("hostSlotZoneFromPosition(placement.x, placement.y)");
  expect(placement).toContain("data-host-slot-zone={zone ?? undefined}");
  expect(placement).toContain("data-host-slot-size={sizeToken ?? undefined}");
  expect(placement).toContain('data-host-slot-label-source={userOnly ? "descriptor" : undefined}');
  expect(placement).toContain("hostSlotAccentFor(\n          placement.capabilityId,");
  expect(placement).toContain("HOST_SLOT_CSS_VARS[accent]");
  expect(placement).toContain('data-host-slot={userOnly ? "true" : undefined}');
  expect(placement).toContain("userOnly\n    ? descriptor.label");
  expect(css).toContain("export function scopeCssToRoot");
  expect(css).toContain("export function cssHostTargets");
  expect(css).toContain("stripAuthoredHtmlStyles");
  const dock = await readFile(join(repoRoot, "client/src/dock.ts"), "utf8");
  expect(dock).toContain("return scopeCssToRoot(css, rootSelector);");
  expect(dock).toContain("export function scopeOvCss");
});
