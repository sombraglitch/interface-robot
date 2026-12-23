// Read-only supervisor status (the supervisor's first slice).
//
// Prints the typed report built by supervisor-report.ts: pidfiles, live
// PIDs, program checks, and port reachability. It never starts, stops, or
// kills anything.
//
// Run: bun ./scripts/supervisor-status.ts [--json]
// Exit: 0 when every piece is healthy or intentionally asleep and the
// sidecar answers; 1 otherwise.

import {
  healthFromReach,
  sidecarPort,
  SUPERVISOR_EXIT,
} from "./supervisor-contract";
import { buildSupervisorReport } from "./supervisor-report";

const doc = await buildSupervisorReport();
const asJson = process.argv.includes("--json");

if (asJson) {
  console.log(JSON.stringify(doc, null, 2));
} else {
  const pad = (v: string, n: number) => v.padEnd(n);
  const sidecarHealth = healthFromReach(doc.sidecar);
  const brain = doc.brain;
  console.log(`supervisor status  (pidfiles: ${doc.pidfiles})`);
  console.log(
    `${pad("piece", 10)}${pad("pid", 9)}${pad("port", 7)}${pad("health", 9)}state`,
  );
  for (const r of doc.pieces) {
    console.log(
      `${pad(r.piece, 10)}${pad(String(r.pid ?? "-"), 9)}${pad(
        String(r.port ?? "-"),
        7,
      )}${pad(
        r.state === "asleep" ? "asleep" : String(r.health.status ?? "down"),
        9,
      )}${r.state}`,
    );
  }
  console.log(
    `${pad("sidecar", 10)}${pad("-", 9)}${pad(
      String(sidecarPort()),
      7,
    )}${pad(sidecarHealth.label, 9)}${
      sidecarHealth.ok
        ? "ok (shares the main process)"
        : sidecarHealth.reachable
          ? "unhealthy"
          : "unreachable"
    }`,
  );
  console.log(
    `${pad("brain", 10)}${pad("-", 9)}${pad("-", 7)}${pad(
      "configured" in brain ? "-" : String(brain.status ?? "down"),
      9,
    )}${"configured" in brain ? "not configured" : "reachable (not supervised)"}`,
  );
}

process.exit(doc.ok ? SUPERVISOR_EXIT.ok : SUPERVISOR_EXIT.unhealthy);
