// Read-only supervisor status (the supervisor's first slice).
//
// Reads the pidfiles the pieces write at startup, checks that each PID is
// alive and still the expected program, and reuses the connectivity probe to
// see whether the port actually answers. It reports stale pidfiles and
// orphan ports; it never starts, stops, or kills anything.
//
// Run: bun ./scripts/supervisor-status.ts [--json]
// Exit: 0 when both pieces are healthy and the sidecar answers; 1 otherwise.

import {
  isPidAlive,
  readPidfile,
  SUPERVISED_PIECES,
  supervisorDir,
  type PidRecord,
  type SupervisedPiece,
} from "../server/src/pidfile";
import {
  probeConnectivity,
  type ConnectivityReport,
  type Reach,
} from "./connectivity";
import {
  classifyPiece,
  healthFromReach,
  PIECE_PROGRAMS,
  processCmdline,
  supervisorReportSchema,
  SUPERVISOR_EXIT,
  SUPERVISOR_REPORT_VERSION,
  type PieceState,
} from "./supervisor-contract";

interface PieceSpec {
  fallbackPort: number;
}

interface Row {
  piece: SupervisedPiece;
  record: PidRecord | null;
  alive: boolean;
  health: Reach;
  state: PieceState;
}

// Keyed by the one piece list: a missing entry is a compile error.
const specs: Record<SupervisedPiece, PieceSpec> = {
  main: { fallbackPort: Number(process.env.PORT ?? 3000) },
  terminal: { fallbackPort: Number(process.env.TERMINAL_PORT ?? 3001) },
};

const records = await Promise.all(
  SUPERVISED_PIECES.map(async (piece) => ({
    piece,
    spec: specs[piece],
    record: await readPidfile(piece),
  })),
);

const portFor = (piece: SupervisedPiece): number => {
  const found = records.find((r) => r.piece === piece);
  return found?.record?.port ?? found?.spec.fallbackPort ?? 0;
};

const report: ConnectivityReport = await probeConnectivity({
  app: portFor("main"),
  terminal: portFor("terminal"),
});

const rows: Row[] = [];
for (const { piece, record } of records) {
  const alive = record ? isPidAlive(record.pid) : false;
  const health =
    piece === "main"
      ? report.reachability.app
      : report.reachability.terminal;
  const line = record && alive ? await processCmdline(record.pid) : "";
  const state = classifyPiece({
    hasRecord: !!record,
    alive,
    cmdlineMismatch: !!line && !line.includes(PIECE_PROGRAMS[piece]),
    health: healthFromReach(health),
  });
  rows.push({ piece, record, alive, health, state });
}

const asJson = process.argv.includes("--json");
const brain = report.reachability.brain;
const sidecarHealth = healthFromReach(report.reachability.sidecar);
const allOk = rows.every((r) => r.state === "ok") && sidecarHealth.ok;

// One report shape, validated at the source: field drift fails here
// instead of silently changing what a consumer sees.
const doc = supervisorReportSchema.parse({
  version: SUPERVISOR_REPORT_VERSION,
  pidfiles: supervisorDir(),
  ok: allOk,
  pieces: rows.map((r) => ({
    piece: r.piece,
    pid: r.record?.pid ?? null,
    port: r.record?.port ?? null,
    alive: r.alive,
    state: r.state,
    health: r.health,
  })),
  sidecar: report.reachability.sidecar,
  brain,
});

if (asJson) {
  console.log(JSON.stringify(doc, null, 2));
} else {
  const pad = (v: string, n: number) => v.padEnd(n);
  console.log(`supervisor status  (pidfiles: ${doc.pidfiles})`);
  console.log(
    `${pad("piece", 10)}${pad("pid", 9)}${pad("port", 7)}${pad("health", 9)}state`,
  );
  for (const r of rows) {
    console.log(
      `${pad(r.piece, 10)}${pad(String(r.record?.pid ?? "-"), 9)}${pad(
        String(r.record?.port ?? "-"),
        7,
      )}${pad(String(r.health.status ?? "down"), 9)}${r.state}`,
    );
  }
  console.log(
    `${pad("sidecar", 10)}${pad("-", 9)}${pad(String(report.ports.sidecar), 7)}${pad(
      sidecarHealth.label,
      9,
    )}${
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

process.exit(allOk ? SUPERVISOR_EXIT.ok : SUPERVISOR_EXIT.unhealthy);
