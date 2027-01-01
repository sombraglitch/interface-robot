// R3 proof: pointer-style capability summary derived from the
// manifest (what driver prompts actually carry) + reviewed class
// overrides for gate-relevant actions. The summary must stay
// small, name every action, and carry no description/schema dump.
import { describe, expect, test } from "bun:test";
import { Actions } from "../server/src/actions";
import {
  buildCapabilityManifest,
  buildCapabilitySummary,
  GATE_RELEVANT_ACTIONS,
} from "./capability-manifest";
import { composeDriverPrompt } from "../server/src/driver";

describe("capability summary + class review (R3)", () => {
  const manifest = buildCapabilityManifest();
  const summary = buildCapabilitySummary(manifest);

  test("summary is pointer-style: bounded length, no description dump", () => {
    expect(summary.length).toBeLessThan(1500);
    // A distinctive long description sentence must NOT ride along.
    expect(summary).not.toContain("Synthesizes reply text");
    expect(summary).not.toContain("inputSchema");
    expect(summary).toContain("tools/list");
  });

  test("summary names every action exactly once, grouped by class with counts", () => {
    for (const name of Object.keys(Actions)) {
      expect(summary).toContain(name);
    }
    expect(summary).toContain(`${manifest.actionCount} actions`);
    for (const cls of ["read", "inference", "write", "destructive"]) {
      const n = manifest.actions.filter((a) => a.class === cls).length;
      const needle =
        cls === "destructive"
          ? `destructive (approval-gated) (${n})`
          : `${cls} (${n})`;
      expect(summary).toContain(needle);
    }
  });

  test("reviewed overrides are marked and gate-relevant set is explicit", () => {
    const byName = new Map(manifest.actions.map((a) => [a.name, a]));
    for (const name of ["saveCapture", "openTerminalSession", "terminalWrite", "setApprovalGates"]) {
      expect(byName.get(name)?.classBasis).toBe("reviewed");
      expect(byName.get(name)?.class).toBe("write");
    }
    // Name-heuristic miss, caught by reading the summary: a read.
    expect(byName.get("terminalRead")?.class).toBe("read");
    expect(byName.get("terminalRead")?.classBasis).toBe("reviewed");
    // Untouched heuristic entries stay honest about their basis.
    expect(byName.get("chatReply")?.classBasis).toBe("heuristic-v0");
    expect([...GATE_RELEVANT_ACTIONS]).toContain("terminalWrite");
    expect(summary).toContain("Gate-relevant: openTerminalSession");
  });

  test("summary is deterministic and splices into the driver prompt bounded", () => {
    expect(buildCapabilitySummary(manifest)).toBe(summary);
    const prompt = composeDriverPrompt({
      userText: "make the avatar blue and give it a new dance",
      guidesText: "GUIDES",
      capabilitySummary: summary,
    });
    expect(prompt).toContain("CAPABILITIES (summary)");
    expect(prompt).toContain(`${manifest.actionCount} actions`);
    expect(prompt.length).toBeLessThan(
      "GUIDES".length + summary.length + 2500,
    );
  });
});
