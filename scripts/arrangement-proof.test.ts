// P3 proof (capability roadmap): arrangement doc + UI Manager
// validation core, unwired. Proves: seed arrangement derived
// mechanically from the control registry validates and reproduces
// today's layout; protected controls cannot be hidden, moved, or
// dropped; unknown/duplicate placements fail; applyArrangement
// reorders/hides non-protected controls and defaults controls
// the document predates.
import { describe, expect, test } from "bun:test";
import { CONTROL_REGISTRY } from "../client/src/registry";
import {
  applyArrangement,
  buildSeedArrangement,
  PROTECTED_CONTROL_IDS,
  validateArrangement,
} from "../server/src/arrangement";

const seed = () => buildSeedArrangement();

describe("arrangement proof (P3, unwired)", () => {
  test("protected three are derived from the registry, not hard-coded here", () => {
    expect([...PROTECTED_CONTROL_IDS].sort()).toEqual([
      "camera-power",
      "chat-chip",
      "menu-button",
    ]);
    for (const id of PROTECTED_CONTROL_IDS) {
      expect(CONTROL_REGISTRY.some((c) => c.id === id && c.protected)).toBe(true);
    }
  });

  test("seed arrangement validates and covers every control exactly once", () => {
    const doc = seed();
    expect(validateArrangement(doc).ok).toBe(true);
    expect(doc.placements.map((p) => p.controlId).sort()).toEqual(
      CONTROL_REGISTRY.map((c) => c.id).sort(),
    );
  });

  test("seed arrangement reproduces today's per-surface order", () => {
    const effective = applyArrangement(seed());
    for (const surface of ["controls", "camera", "windows", "settings", "stage"] as const) {
      expect(effective.filter((c) => c.surface === surface).map((c) => c.id)).toEqual(
        CONTROL_REGISTRY.filter((c) => c.tab === surface).map((c) => c.id),
      );
    }
  });

  test("protected controls cannot be hidden, moved, or dropped", () => {
    const hidden = seed();
    const chat = hidden.placements.find((p) => p.controlId === "chat-chip")!;
    chat.hidden = true;
    const r1 = validateArrangement(hidden);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.issues.join(" ")).toContain("chat-chip");

    const moved = seed();
    const menu = moved.placements.find((p) => p.controlId === "menu-button")!;
    menu.surface = "windows";
    const r2 = validateArrangement(moved);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.issues.join(" ")).toContain("menu-button");

    const dropped = seed();
    dropped.placements = dropped.placements.filter(
      (p) => p.controlId !== "camera-power",
    );
    const r3 = validateArrangement(dropped);
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.issues.join(" ")).toContain("camera-power");
  });

  test("unknown and duplicate placements fail validation", () => {
    const unknown = seed();
    unknown.placements.push({
      controlId: "no-such-control",
      surface: "controls",
      order: 99,
      hidden: false,
    });
    expect(validateArrangement(unknown).ok).toBe(false);

    const dup = seed();
    dup.placements.push({ ...dup.placements[0]! });
    expect(validateArrangement(dup).ok).toBe(false);
  });

  test("apply moves and hides non-protected controls; missing ones default", () => {
    const doc = seed();
    const terminal = doc.placements.find((p) => p.controlId === "terminal")!;
    terminal.order = 0; // windows surface: jump the queue (others keep seed orders >=0, terminal wins ties by stable sort input order? make deterministic below)
    doc.placements.forEach((p) => {
      if (p.surface === "windows" && p.controlId !== "terminal") p.order += 100;
    });
    const removed = doc.placements.find((p) => p.controlId === "history")!;
    removed.hidden = true;
    doc.placements = doc.placements.filter((p) => p.controlId !== "react");

    const checked = validateArrangement(doc);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    const effective = applyArrangement(checked.doc);
    const windows = effective.filter((c) => c.surface === "windows");
    expect(windows[0]?.id).toBe("terminal");
    expect(effective.find((c) => c.id === "history")?.hidden).toBe(true);
    // Not in the document: registry default (visible, home surface).
    const react = effective.find((c) => c.id === "react");
    expect(react?.hidden).toBe(false);
    expect(react?.surface).toBe(
      CONTROL_REGISTRY.find((c) => c.id === "react")?.tab,
    );
  });
});
