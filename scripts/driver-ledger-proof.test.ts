// Proof #4 (capability roadmap P2 ledger weld): ins-driver +
// pass-driver exist in the seed, carry the staged-beat default
// text, are composed by loadGuides' guideSetFromMap exactly like
// the seam passes, arrive in existing v7 documents via the v8
// upgrade (idempotently), and obey the ledger rule — cut the
// wire and the guide leaves the driver prompt. Unwired: no
// driverReply action exists yet; this proves the instruction
// plane half only.
import { describe, expect, test } from "bun:test";
import { buildSeedMap, SEED_NODES } from "../server/src/robotMapSeed";
import {
  GUIDE_DEFAULTS,
  guideSetFromMap,
  robotMapSchema,
  upgradeMapDoc,
} from "../server/src/actions/map";
import { composeDriverPrompt } from "../server/src/driver";

const seedDoc = () => robotMapSchema.parse(buildSeedMap());

describe("driver ledger weld (proof #4)", () => {
  test("seed carries ins-driver + pass-driver with default text", () => {
    const ids = SEED_NODES.map((n) => n.id);
    expect(ids).toContain("ins-driver");
    expect(ids).toContain("pass-driver");
    const text = GUIDE_DEFAULTS["ins-driver"] ?? "";
    expect(text.length).toBeGreaterThan(300);
    expect(text).toContain("THREE BEATS");
    expect(text).toContain("AVATAR");
    expect(text).toContain("VISUALIZER");
    expect(text).toContain("ONLY one JSON object");
  });

  test("guideSetFromMap composes the driver pre-instructions from the seed", () => {
    const gs = guideSetFromMap(seedDoc());
    expect(gs.wired("pass-driver", "ins-driver")).toBe(true);
    const lines = gs.line("pass-driver", "ins-driver");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("THE DRIVER LOOP");
    // The broad set rides along (scope: all passes), chat guide stays out.
    expect(gs.wired("pass-driver", "ins-sense")).toBe(true);
    expect(gs.wired("pass-driver", "ins-slot")).toBe(true);
    expect(gs.wired("pass-driver", "ins-terminal")).toBe(true);
    expect(gs.wired("pass-driver", "ins-chat")).toBe(false);
  });

  test("v7 documents gain the driver pieces via upgrade, idempotently", () => {
    const v7 = seedDoc();
    v7.version = 7;
    v7.nodes = v7.nodes.filter(
      (n) => n.id !== "ins-driver" && n.id !== "pass-driver",
    );
    v7.edges = v7.edges.filter(
      (e) => e.from !== "ins-driver" && e.to !== "pass-driver",
    );
    const upgraded = upgradeMapDoc(v7);
    expect(upgraded.version).toBe(8);
    expect(upgraded.nodes.some((n) => n.id === "ins-driver")).toBe(true);
    expect(upgraded.nodes.some((n) => n.id === "pass-driver")).toBe(true);
    const gs = guideSetFromMap(upgraded);
    expect(gs.wired("pass-driver", "ins-driver")).toBe(true);
    const again = upgradeMapDoc(upgraded);
    expect(again.version).toBe(8);
    expect(again.nodes).toHaveLength(upgraded.nodes.length);
    expect(again.edges).toHaveLength(upgraded.edges.length);
  });

  test("cutting the wire takes the guide out of the driver prompt (ledger governs)", () => {
    const doc = seedDoc();
    doc.edges = doc.edges.filter(
      (e) => !(e.from === "ins-driver" && e.to === "pass-driver"),
    );
    const gs = guideSetFromMap(doc);
    expect(gs.wired("pass-driver", "ins-driver")).toBe(false);
    expect(gs.line("pass-driver", "ins-driver")).toEqual([]);
  });

  test("ledger guides splice into the driver core prompt verbatim", () => {
    const gs = guideSetFromMap(seedDoc());
    const guidesText = gs.line("pass-driver", "ins-driver").join("\n");
    const prompt = composeDriverPrompt({
      userText: "make the avatar blue and give it a new dance",
      guidesText,
      capabilitySummary: "45 tools",
    });
    expect(prompt).toContain("THE DRIVER LOOP");
    expect(prompt).toContain("make the avatar blue and give it a new dance");
    expect(prompt).toContain("CAPABILITIES (summary)");
  });
});
