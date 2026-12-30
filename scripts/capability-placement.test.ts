// Capability placement surface + Robot placement order:
// - canvas placements hide/show with canvasHidden without touching the ledger;
// - stage placements (reserved) stay visible;
// - placement orders clamp/validate and ignore unknown ids;
// - menu controls placed from the ledger render through the real
//   renderMenuControl(def) fallback; descriptor controls through current/invoke.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  applyCapabilityPlacementOrder,
  placementsForSurface,
  visibleCapabilityPlacements,
  type CapabilityPlacement,
} from "../client/src/capability-bridge";
import { CONTROL_REGISTRY } from "../client/src/registry";
import {
  menuArrangementLines,
  normalizeMenuArrangement,
} from "../server/src/actions/menu";

const repoRoot = join(import.meta.dir, "..");

const base: CapabilityPlacement = {
  capabilityId: "transcript.toggle",
  surface: "canvas",
  x: 6,
  y: 18,
  size: 44,
  color: "#3dff73",
  label: "Transcript",
};

test("visibleCapabilityPlacements hides canvas placements with canvasHidden and keeps stage placements", () => {
  const placements: CapabilityPlacement[] = [
    base,
    { ...base, capabilityId: "stage.control", surface: "stage" },
    { ...base, capabilityId: "legacy.canvas", surface: undefined },
  ];
  expect(
    visibleCapabilityPlacements(placements, false).map((p) => p.capabilityId),
  ).toEqual(["transcript.toggle", "stage.control", "legacy.canvas"]);
  expect(
    visibleCapabilityPlacements(placements, true).map((p) => p.capabilityId),
  ).toEqual(["stage.control"]);
  expect(
    placementsForSurface(placements, "canvas").map((p) => p.capabilityId),
  ).toEqual(["transcript.toggle", "legacy.canvas"]);
  expect(
    placementsForSurface(placements, "stage").map((p) => p.capabilityId),
  ).toEqual(["stage.control"]);
});

test("applyCapabilityPlacementOrder places/removes, clamps, and drops unknown ids", () => {
  const current: CapabilityPlacement[] = [base];
  const resolve = (id: string) =>
    id === "live-ai"
      ? "Live AI"
      : id === "panels"
        ? "Panels"
        : id === "transcript.toggle"
          ? "Transcript"
          : undefined;

  const placed = applyCapabilityPlacementOrder(
    current,
    [
      {
        op: "place",
        capabilityId: "live-ai",
        x: 150,
        y: -5,
        size: 999,
        color: "not-a-color",
        label: "",
      },
      {
        op: "place",
        capabilityId: "unknown.control",
        x: 10,
        y: 10,
      },
    ],
    resolve,
  );
  expect(placed).toEqual([
    base,
    {
      capabilityId: "live-ai",
      surface: "canvas",
      x: 100,
      y: 0,
      size: 80,
      color: "#3dff73",
      label: "Live AI",
    },
  ]);

  const removed = applyCapabilityPlacementOrder(
    placed,
    [
      { op: "remove", capabilityId: "transcript.toggle" },
      { op: "place", capabilityId: "panels", surface: "stage", x: 20, y: 30 },
    ],
    resolve,
  );
  expect(removed.map((p) => p.capabilityId)).toEqual(["live-ai", "panels"]);
  expect(removed[1]?.surface).toBe("stage");
  expect(removed[1]?.label).toBe("Panels");

  // Removing the last placement yields an explicit [] (not null/default).
  expect(
    applyCapabilityPlacementOrder(
      [base],
      [{ op: "remove", capabilityId: "transcript.toggle" }],
      resolve,
    ),
  ).toEqual([]);
  expect(visibleCapabilityPlacements([], false)).toEqual([]);
  expect(visibleCapabilityPlacements([], true)).toEqual([]);

  // update changes only supplied fields and preserves the rest in place.
  const updated = applyCapabilityPlacementOrder(
    [base],
    [
      {
        op: "update",
        capabilityId: "transcript.toggle",
        x: 42,
        y: 77,
        color: "#ff6bd6",
        label: "Chat log",
      },
    ],
    resolve,
  );
  expect(updated).toEqual([
    {
      capabilityId: "transcript.toggle",
      surface: "canvas",
      x: 42,
      y: 77,
      size: 44,
      color: "#ff6bd6",
      label: "Chat log",
    },
  ]);
  // Updating only the surface preserves position/size/color/label.
  expect(
    applyCapabilityPlacementOrder(
      updated,
      [{ op: "update", capabilityId: "transcript.toggle", surface: "stage" }],
      resolve,
    ),
  ).toEqual([{ ...updated[0]!, surface: "stage" }]);
  // size-only update keeps the rest too, and unknown update is a no-op.
  expect(
    applyCapabilityPlacementOrder(
      updated,
      [
        { op: "update", capabilityId: "transcript.toggle", size: 60 },
        { op: "update", capabilityId: "missing.control", color: "#000000" },
      ],
      resolve,
    ),
  ).toEqual([{ ...updated[0]!, size: 60 }]);
});

test("App renders canvas placements through descriptor or real menu-control fallback", async () => {
  const app = await readFile(
    join(repoRoot, "client/src/App.tsx"),
    "utf8",
  );
  expect(app).toContain("placementsForSurface(");
  expect(app).toContain('placementsForSurface(\n    capabilityPlacements,\n    "canvas",\n  )');
  expect(app).toContain('placementsForSurface(\n    capabilityPlacements,\n    "stage",\n  )');
  expect(app).toContain("stageCapabilityPlacements.map(renderPlacementControl)");
  expect(app).toContain("capabilityLayer={canvasCapabilityPlacements.map(");
  expect(app).toContain(
    "if (getCapabilityDescriptor(placement.capabilityId)) {",
  );
  expect(app).toContain('item.tab !== "stage" && item.id === placement.capabilityId');
  expect(app).toContain("{renderMenuControl(def)}");
  // Every non-stage menu control is eligible for the generic fallback.
  expect(CONTROL_REGISTRY.filter((d) => d.tab !== "stage").length).toBe(47);
  const tabOverlay = await readFile(
    join(repoRoot, "client/src/tab-overlay.tsx"),
    "utf8",
  );
  expect(tabOverlay).toContain("data-canvas-capability-layer");
  expect(tabOverlay).toContain("overflow-hidden");
  expect(tabOverlay).toContain("{capabilityLayer}");
  // The pass response applies placement ops on both draw and place landings.
  const passes = await readFile(
    join(repoRoot, "client/src/use-passes.ts"),
    "utf8",
  );
  expect(passes.match(/applyCapabilityPlacementResult\(data\)/g)?.length).toBe(
    2,
  );
  expect(app).toContain("applyCapabilityPlacementResult,");
  // Empty stored placements are applied literally (no default fallback).
  expect(app).toContain("setCapabilityPlacements(doc.capabilities.placements)");
  expect(app).not.toContain(
    "setCapabilityPlacements(\n        doc.capabilities.placements.length",
  );
});

test("generic shell auto-save never rewrites capability placements", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const assembleStart = app.indexOf("const assembleShellLayout");
  const assembleEnd = app.indexOf("const doc = shellLayoutQuery.data", assembleStart);
  expect(assembleStart).toBeGreaterThan(-1);
  expect(assembleEnd).toBeGreaterThan(assembleStart);
  const assemble = app.slice(assembleStart, assembleEnd);
  expect(assemble).not.toContain("capabilities");
  expect(app).toContain("const capabilityPlacementsLoadedRef = useRef(false)");
  expect(app).toContain("const lastSavedPlacementsRef = useRef(\"\")");
  expect(app).toContain(
    "saveShellLayoutMutateRef.current({\n      capabilities: { placements: capabilityPlacements },\n    });",
  );
});

test("menuArrangementLines tells the Robot the control ids and current placements", () => {
  const doc = normalizeMenuArrangement(null);
  const text = menuArrangementLines(doc, [
    {
      capabilityId: "transcript.toggle",
      surface: "canvas",
      label: "Transcript",
      x: 6,
      y: 18,
      size: 44,
      color: "#3dff73",
    },
  ]).join("\n");
  expect(text).toContain("MENU CONTROLS ON THE FREE CANVAS");
  expect(text).toContain("capabilityPlacements");
  expect(text).toContain("op:'place'|'update'|'remove'");
  expect(text).toContain("`surface:'canvas'`");
  expect(text).toContain("`surface:'stage'`");
  expect(text).toContain("`update` changes only the supplied fields");
  expect(text).toContain("- controls: live-ai · Live AI | tracker · Tracker | panels · Panels | transcript · Transcript");
  expect(text).toContain(
    "CURRENT CAPABILITY PLACEMENTS (capabilityId · label · surface · x,y · size · color): transcript.toggle · Transcript · surface=canvas · x=6 · y=18 · size=44 · color=#3dff73",
  );
  expect(menuArrangementLines(doc).join("\n")).toContain(
    "CURRENT CAPABILITY PLACEMENTS (capabilityId · label · surface · x,y · size · color): (none)",
  );
});

test("authored [data-capability] buttons and api.invokeCapability share the host bridge", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const overlay = await readFile(
    join(repoRoot, "client/src/tab-overlay.tsx"),
    "utf8",
  );
  const placement = await readFile(
    join(repoRoot, "client/src/capability-placement.tsx"),
    "utf8",
  );
  const dom = await readFile(
    join(repoRoot, "client/src/capability-dom.ts"),
    "utf8",
  );
  expect(app).toContain('closest<HTMLElement>(\n        "[data-capability]",');
  expect(app).toContain("invokeCapability(id, params, { caller: \"canvas\" })");
  expect(app).toContain("updateCapabilityElement(el, id, result, { force: true })");
  const runner = await readFile(
    join(repoRoot, "client/src/slot-script-runner.ts"),
    "utf8",
  );
  expect(runner).toContain("invokeCapability: (id: unknown, params?: unknown) =>");
  expect(runner).toContain(
    "invokeHostCapability(capabilityId, p, { caller: \"canvas\" })",
  );
  expect(overlay).toContain("createSlotApi({");
  expect(overlay).toContain("runSlotScript({");
  expect(overlay).toContain("syncCapabilityElements(root)");
  expect(placement).toContain("invokeCapability(");
  expect(dom).toContain('el.setAttribute("data-capability-active", next)');
  expect(dom).toContain('el.setAttribute("aria-pressed", next)');
  expect(dom).toContain('"interface-robot:capability-state"');
  const canvas = await readFile(
    join(repoRoot, "server/src/actions/canvas.ts"),
    "utf8",
  );
  expect(canvas).toContain('data-capability="<id>"');
  expect(canvas).toContain("api.invokeCapability(id, params)");
  expect(canvas).toContain("Descriptor-backed ids invokable from canvas slots and overlay widgets are currently: ${CANVAS_INVOKABLE_CAPABILITY_IDS.join(\", \")}");
  expect(canvas).toContain("userOnlyStagePlacementGuide()");
  expect(canvas).toContain("checkUserOnlyStageRouting({");
  expect(canvas).toContain("returns Unknown capability");
  expect(canvas).toContain("capabilityAuthoringRelevant(args.instruction)");
  expect(canvas).toContain("capabilityStateLines({");
  expect(canvas).toContain("transcriptHidden: shellLayoutDoc.chat.transcriptHidden,");
  expect(canvas).toContain("page: shellLayoutDoc.chat.page,");
  expect(canvas).toContain("canvasHidden: shellLayoutDoc.canvas.hidden,");
  expect(canvas).toContain("dockMode: shellLayoutDoc.dock.mode,");
  expect(canvas.match(/\.\.\.capabilityStatePrompt/g)?.length).toBe(2);
});

test("canvas passes carry capabilityPlacements only on a user ask", async () => {
  const canvas = await readFile(
    join(repoRoot, "server/src/actions/canvas.ts"),
    "utf8",
  );
  expect(canvas).toContain(
    "capabilityPlacements: capabilityPlacementOrder.nullable(),",
  );
  expect(canvas).toContain(
    "capabilityPlacements: capabilityPlacementOrder.nullable().optional(),",
  );
  expect(canvas).toContain(
    "placements: args.instruction\n          ? (result.capabilityPlacements ?? null)\n          : null,",
  );
  expect(canvas).toContain(
    "capabilityPlacements: args.instruction && !userOnlyGuard.blockAll\n          ? userOnlyGuard.normalizedPlacements\n          : null,",
  );
  expect(canvas).toContain(
    "capabilityPlacements:\n          (result.intro && !args.chainStep) ||\n          result.failed ||\n          userOnlyGuard.blockAll\n            ? null\n            : userOnlyGuard.normalizedPlacements,",
  );
});
