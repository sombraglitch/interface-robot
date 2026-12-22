// Read-only supervisor status (the supervisor's first slice).
//
// Reads the pidfiles the pieces write at startup, checks that each PID is
// alive and still the expected program, and reuses the connectivity probe to
// see whether the port actually answers. It reports stale pidfiles and
// orphan ports; it never starts, stops, or kills anything.
//
// Run: bun ./scripts/supervisor-status.ts [--json]
// Exit: 0 when both pieces are healthy and the sidecar answers; 1 otherwise.

import { readFile } from "node:fs/promises";
import {
  isPidAlive,
  readPidfile,
  supervisorDir,
  type PidRecord,
  type SupervisedPiece,
} from "../server/src/pidfile";
import {
  probeConnectivity,
  type ConnectivityReport,
  type Reach,
} from "./connectivity";

interface PieceSpec {
  piece: SupervisedPiece;
  fallbackPort: number;
  /** What /proc/<pid>/cmdline should contain for this piece. */
  hint: string;
}

interface Row {
  piece: SupervisedPiece;
  record: PidRecord | null;
  alive: boolean;
  health: Reach;
  state: "ok" | "stale" | "stale+orphan" | "unhealthy" | "orphan" | "down" | "pid-mismatch";
}

const specs: PieceSpec[] = [
  {
    piece: "main",
    fallbackPort: Number(process.env.PORT ?? 3000),
    hint: "server.ts",
  },
  {
    piece: "terminal",
    fallbackPort: Number(process.env.TERMINAL_PORT ?? 3001),
    hint: "terminal-service.ts",
  },
];

async function cmdline(pid: number): Promise<string> {
  try {
    const raw = await readFile(`/proc/${pid}/cmdline`, "utf8");
    return raw.split("\0").join(" ").trim();
  } catch {
    return "";
  }
}

const records = await Promise.all(
  specs.map(async (spec) => ({
    spec,
    record: await readPidfile(spec.piece),
  })),
);

const portFor = (piece: SupervisedPiece): number => {
  const found = records.find((r) => r.spec.piece === piece);
  return found?.record?.port ?? found?.spec.fallbackPort ?? 0;
};

const report: ConnectivityReport = await probeConnectivity({
  app: portFor("main"),
  terminal: portFor("terminal"),
});

const rows: Row[] = [];
for (const { spec, record } of records) {
  const alive = record ? isPidAlive(record.pid) : false;
  const health =
    spec.piece === "main"
      ? report.reachability.app
      : report.reachability.terminal;
  const line = record && alive ? await cmdline(record.pid) : "";
  const mismatched = !!line && !line.includes(spec.hint);
  let state: Row["state"];
  if (record && alive && mismatched) state = "pid-mismatch";
  else if (record && alive && health.reachable) state = "ok";
  else if (record && !alive)
    state = health.reachable ? "stale+orphan" : "stale";
  else if (record && alive) state = "unhealthy";
  else if (health.reachable) state = "orphan";
  else state = "down";
  rows.push({ piece: spec.piece, record, alive, health, state });
}

const asJson = process.argv.includes("--json");
const brain = report.reachability.brain;
const sidecarUp = report.reachability.sidecar.reachable;
const allOk =
  rows.every((r) => r.state === "ok") && sidecarUp;

if (asJson) {
  console.log(
    JSON.stringify(
      {
        pidfiles: supervisorDir(),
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
        ok: allOk,
      },
      null,
      2,
    ),
  );
} else {
  const pad = (v: string, n: number) => v.padEnd(n);
  console.log(`supervisor status  (pidfiles: ${supervisorDir()})`);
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
      String(report.reachability.sidecar.status ?? "down"),
      9,
    )}${sidecarUp ? "ok (shares the main process)" : "unreachable"}`,
  );
  console.log(
    `${pad("brain", 10)}${pad("-", 9)}${pad("-", 7)}${pad(
      "configured" in brain ? "-" : String(brain.status ?? "down"),
      9,
    )}${"configured" in brain ? "not configured" : "reachable (not supervised)"}`,
  );
}

process.exit(allOk ? 0 : 1);
