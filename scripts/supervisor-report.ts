// The supervisor's read-only status report, built once and shared by the CLI
// (`supervisor-status.ts`) and the app's getSupervisorStatus action.
//
// Reads the pidfiles the pieces write at startup, checks that each PID is
// alive and still the expected program, and reuses the connectivity probe to
// see whether the port actually answers. It writes nothing: no pidfile, lock,
// marker, or state file is touched, and nothing is started, stopped, or
// killed. The returned document is validated against the typed contract at
// the source, so field drift fails here instead of reaching a consumer.

import {
  isPidAlive,
  readAsleepMarker,
  readPidfile,
  SUPERVISED_PIECES,
  supervisorDir,
  type SupervisedPiece,
} from "../server/src/pidfile";
import {
  probeConnectivity,
  reach,
  type ConnectivityReport,
} from "./connectivity";
import {
  classifyPiece,
  defaultPortFor,
  healthFromReach,
  isSleepablePiece,
  pidMatchesPieceProgram,
  piecesOk,
  supervisorReportSchema,
  SUPERVISOR_REPORT_VERSION,
  type SupervisorReport,
} from "./supervisor-contract";

export async function buildSupervisorReport(): Promise<SupervisorReport> {
  const records = await Promise.all(
    SUPERVISED_PIECES.map(async (piece) => ({
      piece,
      record: await readPidfile(piece),
      asleep: await readAsleepMarker(piece),
    })),
  );

  const portFor = (piece: SupervisedPiece): number => {
    const found = records.find((r) => r.piece === piece);
    return found?.record?.port ?? defaultPortFor(piece);
  };

  const report: ConnectivityReport = await probeConnectivity({
    app: portFor("main"),
    terminal: portFor("terminal"),
  });

  const pieces = [];
  for (const { piece, record, asleep } of records) {
    const alive = record ? isPidAlive(record.pid) : false;
    // The door's health is its own /healthz, never the proxied
    // backend's /health (a dead backend must not read as a dead door).
    const health =
      piece === "main"
        ? report.reachability.app
        : piece === "frontdoor"
          ? await reach(
              `http://127.0.0.1:${portFor(piece)}/healthz`,
            )
          : report.reachability.terminal;
    const state = classifyPiece({
      hasRecord: !!record,
      alive,
      // Exact argv identity (executable + script argument), fail-closed
      // on unreadable cmdline — substring mentions never count.
      cmdlineMismatch:
        !!record &&
        alive &&
        !(await pidMatchesPieceProgram(record.pid, piece)),
      health: healthFromReach(health),
      asleep: !!asleep,
      canSleep: isSleepablePiece(piece),
    });
    pieces.push({
      piece,
      pid: record?.pid ?? null,
      port: record?.port ?? null,
      alive,
      state,
      health,
    });
  }

  const sidecarHealth = healthFromReach(report.reachability.sidecar);
  const allOk = piecesOk(
    pieces.map((r) => r.state),
    sidecarHealth.ok,
  );

  return supervisorReportSchema.parse({
    version: SUPERVISOR_REPORT_VERSION,
    pidfiles: supervisorDir(),
    ok: allOk,
    pieces,
    sidecar: report.reachability.sidecar,
    brain: report.reachability.brain,
  });
}
