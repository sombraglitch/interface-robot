// P0 proof pin: the capability manifest derives mechanically from
// the Actions registry — every action present, described, and
// schema-convertible. If an action is added/renamed without its
// description or with an unrepresentable schema, this fails here
// instead of at attach time.
import { describe, expect, test } from "bun:test";
import { Actions } from "../server/src/actions";
import {
  buildCapabilityManifest,
  classifyAction,
} from "./capability-manifest";

describe("capability manifest derivation (P0 proof)", () => {
  const manifest = buildCapabilityManifest();

  test("covers exactly the registered actions, mechanically", () => {
    expect(manifest.actionCount).toBe(Object.keys(Actions).length);
    expect(manifest.actions.map((a) => a.name).sort()).toEqual(
      Object.keys(Actions).sort(),
    );
  });

  test("every action carries a description and convertible schemas", () => {
    for (const a of manifest.actions) {
      expect(a.description.length).toBeGreaterThan(0);
      expect(a.schemaErrors).toEqual([]);
      expect(typeof a.inputSchema).toBe("object");
      expect(typeof a.outputSchema).toBe("object");
    }
  });

  test("heuristic classes spot-check (v0, name-based)", () => {
    expect(classifyAction("listTerminalSessions")).toBe("read");
    expect(classifyAction("getMap")).toBe("read");
    expect(classifyAction("chatReply")).toBe("inference");
    expect(classifyAction("analyzeFrame")).toBe("inference");
    expect(classifyAction("saveDockWindow")).toBe("write");
    expect(classifyAction("terminalWrite")).toBe("write");
    expect(classifyAction("deleteCapture")).toBe("destructive");
    expect(classifyAction("closeTerminalSession")).toBe("destructive");
    expect(classifyAction("clearCanvasMemory")).toBe("destructive");
  });
});
