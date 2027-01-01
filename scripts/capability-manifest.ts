// P0 proof (capability roadmap): derive the capability manifest
// MECHANICALLY from the registered actions — no hand-mapping of
// actions/buttons. Every defineAction contributes name +
// description + request/response schemas (zod -> JSON Schema);
// the class is a provisional name-based heuristic for the future
// approval-gate wiring, marked "heuristic" so nobody mistakes it
// for authoring. Run directly to regenerate
// docs/capability-manifest.json; import buildCapabilityManifest
// from tests. Zero behavior change: nothing reads this yet.
import { writeFileSync } from "node:fs";
import { Actions } from "../server/src/actions";
import { z } from "zod";

export type CapabilityClass = "read" | "inference" | "write" | "destructive";

export interface CapabilityEntry {
  name: string;
  description: string;
  class: CapabilityClass;
  classBasis: "heuristic-v0" | "reviewed";
  inputSchema: unknown;
  outputSchema: unknown;
  schemaErrors: string[];
}

/** Reviewed overrides (R3): deliberate calls where the name
 *  heuristic alone would mislead future approval gating.
 *  saveCapture is vision inference AND a blob/store write — the
 *  write side wins for gating. openTerminalSession spawns a
 *  process tree and terminalWrite types arbitrary text into a
 *  live PTY; setApprovalGates rewrites the gates themselves.
 *  These three stay class "write" but are also listed in
 *  GATE_RELEVANT_ACTIONS so the wiring phase gates them
 *  explicitly rather than by class alone. */
export const REVIEWED_CAPABILITY_CLASSES: Partial<
  Record<string, CapabilityClass>
> = {
  // The driver pass itself: an inference pass by role (its
  // session-engine side effects are transport, gated at wiring).
  driverReply: "inference",
  saveCapture: "write",
  openTerminalSession: "write",
  terminalWrite: "write",
  setApprovalGates: "write",
  // Name heuristic misses this one (does not start with get/list/
  // read): terminalRead returns screen text — a read, though the
  // content is sensitive (screens can show secrets typed there).
  terminalRead: "read",
};

export const GATE_RELEVANT_ACTIONS = [
  "openTerminalSession",
  "terminalWrite",
  "setApprovalGates",
  "closeTerminalSession",
] as const;

const DESTRUCTIVE = /delete|clear|close|reset/i;
const READ = /^(get|list|read)/;
const INFERENCE =
  /^(chatReply|quickReply|speakReply|ask|analyze|react|drawFrame|placeOverlay)/;

export function classifyAction(name: string): CapabilityClass {
  if (DESTRUCTIVE.test(name)) return "destructive";
  if (READ.test(name)) return "read";
  if (INFERENCE.test(name)) return "inference";
  return "write";
}

function toJsonSchema(
  schema: unknown,
  errors: string[],
  label: string,
): unknown {
  try {
    return z.toJSONSchema(schema as z.ZodType, { unrepresentable: "any" });
  } catch (e) {
    errors.push(
      `${label}: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`,
    );
    return { type: "object" };
  }
}

export function buildCapabilityManifest() {
  const entries: CapabilityEntry[] = Object.entries(Actions).map(
    ([name, def]) => {
      const errors: string[] = [];
      const d = def as {
        description?: string;
        request: unknown;
        response: unknown;
      };
      const reviewed = REVIEWED_CAPABILITY_CLASSES[name];
      return {
        name,
        description: d.description ?? "",
        class: reviewed ?? classifyAction(name),
        classBasis: reviewed ? ("reviewed" as const) : ("heuristic-v0" as const),
        inputSchema: toJsonSchema(d.request, errors, "input"),
        outputSchema: toJsonSchema(d.response, errors, "output"),
        schemaErrors: errors,
      };
    },
  );
  return {
    version: 1,
    generatedFrom: "server/src/actions.ts (Actions registry)",
    derivation:
      "Mechanical: defineAction description + zod request/response via z.toJSONSchema. No hand-mapping.",
    classes:
      "read = pure retrieval; inference = model pass (no direct state write); write = state-changing; destructive = deletes/closes/resets. Heuristic v0 by name — refine when gates wire up.",
    actionCount: entries.length,
    actions: entries,
  };
}

/** Pointer-style summary for driver prompts (R3): class counts +
 *  action names only — never descriptions or schemas (the full
 *  manifest is ~366 KB; full schemas live behind MCP tools/list
 *  and docs/capability-manifest.json). Deterministic: manifest
 *  (registry) order within each class. */
export function buildCapabilitySummary(
  manifest: ReturnType<typeof buildCapabilityManifest> = buildCapabilityManifest(),
): string {
  const byClass = new Map<CapabilityClass, string[]>();
  for (const a of manifest.actions) {
    const list = byClass.get(a.class) ?? [];
    list.push(a.name);
    byClass.set(a.class, list);
  }
  const line = (cls: string, label: string) => {
    const names = byClass.get(cls as CapabilityClass) ?? [];
    return `${label} (${names.length}): ${names.join(", ")}`;
  };
  return [
    `CAPABILITIES (pointer summary — full schemas via MCP tools/list or docs/capability-manifest.json; call by name via POST /actions {action, args}):`,
    `${manifest.actionCount} actions.`,
    line("read", "read"),
    line("inference", "inference"),
    line("write", "write"),
    line("destructive", "destructive (approval-gated)"),
    `Gate-relevant: ${GATE_RELEVANT_ACTIONS.join(", ")}.`,
  ].join("\n");
}

if (import.meta.main) {
  const manifest = buildCapabilityManifest();
  const path = new URL("../docs/capability-manifest.json", import.meta.url)
    .pathname;
  writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
  const byClass = new Map<string, number>();
  let schemaErrorCount = 0;
  for (const a of manifest.actions) {
    byClass.set(a.class, (byClass.get(a.class) ?? 0) + 1);
    schemaErrorCount += a.schemaErrors.length;
    for (const e of a.schemaErrors) console.error(`SCHEMA-ERROR ${a.name} ${e}`);
  }
  console.log(
    `capability-manifest: ${manifest.actionCount} actions ` +
      [...byClass.entries()].map(([c, n]) => `${c}=${n}`).join(" ") +
      ` schemaErrors=${schemaErrorCount} -> ${path}`,
  );
}
