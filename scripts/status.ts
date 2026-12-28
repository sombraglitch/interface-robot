// Read-only status aggregator: one screen answering "where does this
// checkout/deployment stand?" — git HEAD/cleanliness, active +
// rollback slot health, door/terminal/sidecar/brain, the brain model
// and where it came from, capability counts, and the roadmap's next
// slice. Everything here is composed from existing read-only pieces
// (the typed supervisor report, the slot pointer/pidfiles, the
// connectivity probe, the env-divergence parser, the capability
// catalog); this script adds no state, takes no locks, writes
// nothing, and can perform no lifecycle action. Exit 0 whenever the
// report was gathered, healthy or not — unhealthy states are content,
// not failure. Secrets are never printed: brain values shown are the
// two non-secret selectors from env-divergence.ts, and BRAIN_URL is
// reduced to host:port.
//
//   bun ./scripts/status.ts

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildSupervisorReport } from "./supervisor-report";
import {
  healthFromReach,
  pidMatchesPieceProgram,
} from "./supervisor-contract";
import { reach } from "./connectivity";
import {
  envDivergenceWarnings,
  parseEnvText,
} from "../server/src/env-divergence";
import {
  otherSlot,
  readActiveSlot,
  slotDir,
} from "../server/src/slots";
import { isPidAlive, readPidfileAt } from "../server/src/pidfile";
import { BUILTIN_CAPABILITY_SPECS } from "../client/src/capability-catalog";
import { CONTROL_REGISTRY } from "../client/src/registry";

const REPO_ROOT = resolve(import.meta.dir, "..");

/** Effective brain model: process env wins (Bun autoload semantics),
 *  then the repo .env, then neither (the brain service's own session
 *  default applies — reported honestly as unset, never guessed). */
export function brainModelSource(
  processEnv: Record<string, string | undefined>,
  fileEnv: Record<string, string | undefined>,
): { model: string | undefined; source: "process-env" | ".env" | "unset" } {
  if (processEnv.OPENCODE_BRAIN_MODEL) {
    return { model: processEnv.OPENCODE_BRAIN_MODEL, source: "process-env" };
  }
  if (fileEnv.OPENCODE_BRAIN_MODEL) {
    return { model: fileEnv.OPENCODE_BRAIN_MODEL, source: ".env" };
  }
  return { model: undefined, source: "unset" };
}

/** host:port only — any credentials/path in the URL never print. */
export function brainUrlDisplay(value: string | undefined): string {
  if (!value) return "unset";
  try {
    return new URL(value).host;
  } catch {
    return "unparsable";
  }
}

/** The roadmap's next-slice lines: the first few non-empty lines
 *  under "## Next slices", verbatim but bounded. Fallback when the
 *  section moves — this degrades to a placeholder, never a guess. */
export function extractNextSliceLines(roadmapText: string): string[] {
  const lines = roadmapText.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Next slices/.test(l));
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    out.push(trimmed.length > 160 ? `${trimmed.slice(0, 157)}…` : trimmed);
    if (out.length >= 3) break;
  }
  return out;
}

/** Porcelain dirty lines → count + capped name list (names only,
 *  first 20; the rest collapse to one "+N more" line at render). */
export function parseDirtyFiles(porcelain: string): string[] {
  return porcelain
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => l.slice(3).trim())
    .filter((l) => l.length > 0);
}

function readTextFile(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function git(args: string[]): string {
  try {
    const proc = Bun.spawnSync(["git", "-C", REPO_ROOT, ...args]);
    if (proc.exitCode !== 0) return "";
    return new TextDecoder().decode(proc.stdout).trim();
  } catch {
    return "";
  }
}

async function rollbackLine(): Promise<string> {
  const active = readActiveSlot();
  if (!active) return "rollback: n/a (legacy root layout, no pointer)";
  const rollback = otherSlot(active);
  const record = await readPidfileAt(slotDir(rollback), "main");
  if (!record) return `rollback: ${rollback}: no pidfile`;
  if (!isPidAlive(record.pid)) {
    return `rollback: ${rollback}: pid ${record.pid} dead (port ${record.port})`;
  }
  // Alive is not identity: a recycled PID (or an unrelated process
  // answering on the recorded port) must never read as the rollback
  // copy. Positive program match, same check the supervisor's
  // pid-mismatch classification uses.
  if (!(await pidMatchesPieceProgram(record.pid, "main"))) {
    return `rollback: ${rollback}: pid ${record.pid} is not a main process (reused/wrong pid)`;
  }
  const health = healthFromReach(
    await reach(`http://127.0.0.1:${record.port}/health`),
  );
  return `rollback: ${rollback}: pid ${record.pid} port ${record.port} ${health.ok ? "ok" : health.label}`;
}

async function doorTargetLine(doorPort: number | null): Promise<string> {
  if (doorPort === null) return "door: port unknown";
  try {
    const res = await fetch(`http://127.0.0.1:${doorPort}/healthz`, {
      signal: AbortSignal.timeout(700),
    });
    if (!res.ok) return `door: :${doorPort} unhealthy`;
    const body = (await res.json()) as { target?: unknown };
    return `door: :${doorPort} target ${typeof body.target === "number" ? body.target : "unknown"}`;
  } catch {
    return `door: :${doorPort} unreachable`;
  }
}

async function main(): Promise<void> {
  const report = await buildSupervisorReport();
  const pad = (v: string, n: number) => v.padEnd(n);

  const head = git(["rev-parse", "HEAD"]);
  const dirty = parseDirtyFiles(
    git(["status", "--porcelain=v1", "--no-optional-locks"]),
  );

  const active = readActiveSlot();
  const fileEnv = parseEnvText(readTextFile(join(REPO_ROOT, ".env")));
  const model = brainModelSource(process.env, fileEnv);
  const warnings = envDivergenceWarnings(process.env, fileEnv);
  const doorPiece = report.pieces.find((p) => p.piece === "frontdoor");

  console.log("status (read-only)");
  console.log(
    `git: HEAD ${head || "unknown"}${dirty.length === 0 ? " · clean" : ` · dirty (${dirty.length} file${dirty.length === 1 ? "" : "s"})`}`,
  );
  for (const name of dirty.slice(0, 20)) console.log(`  dirty: ${name}`);
  if (dirty.length > 20) console.log(`  dirty: +${dirty.length - 20} more`);
  console.log(
    `slots: active ${active ?? "none (legacy root layout)"} (pidfiles: ${report.pidfiles})`,
  );
  console.log(
    `${pad("piece", 10)}${pad("pid", 9)}${pad("port", 7)}${pad("health", 9)}state`,
  );
  for (const r of report.pieces) {
    console.log(
      `${pad(r.piece, 10)}${pad(String(r.pid ?? "-"), 9)}${pad(
        String(r.port ?? "-"),
        7,
      )}${pad(r.state === "asleep" ? "asleep" : String(r.health.status ?? "down"), 9)}${r.state}`,
    );
  }
  const sidecarHealth = healthFromReach(report.sidecar);
  console.log(
    `${pad("sidecar", 10)}${pad("-", 9)}${pad("-", 7)}${pad(sidecarHealth.label, 9)}${sidecarHealth.ok ? "ok (shares the main process)" : sidecarHealth.reachable ? "unhealthy" : "unreachable"}`,
  );
  console.log(
    `${pad("brain", 10)}${pad("-", 9)}${pad("-", 7)}${pad(
      "configured" in report.brain ? "-" : String(report.brain.status ?? "down"),
      9,
    )}${"configured" in report.brain ? "not configured" : "reachable (not supervised)"}`,
  );
  console.log(await rollbackLine());
  console.log(await doorTargetLine(doorPiece?.port ?? null));
  console.log(
    `brain model: ${model.model ?? "(unset — brain service default)"} (source: ${model.source})`,
  );
  console.log(
    `brain url: ${brainUrlDisplay(process.env.BRAIN_URL ?? fileEnv.BRAIN_URL)}`,
  );
  for (const warning of warnings) console.log(warning);
  console.log(
    `capabilities: ${BUILTIN_CAPABILITY_SPECS.length} descriptors / ${CONTROL_REGISTRY.length} registry controls (live-proven status: docs/capability-migration-checklist.md)`,
  );
  const nextSlice = extractNextSliceLines(
    readTextFile(join(REPO_ROOT, "docs", "roadmap.md")),
  );
  console.log("roadmap next:");
  if (nextSlice.length === 0) {
    console.log("  — (section not found)");
  } else {
    for (const line of nextSlice) console.log(`  ${line}`);
  }
}

if (import.meta.main) {
  await main();
}
