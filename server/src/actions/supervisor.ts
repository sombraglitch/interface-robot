// The UI Manager's status projection: the supervisor's typed report, read-only.
//
// The supervisor owns process lifecycle; the interface only renders what the
// report says. This action builds the same document `supervisor status
// --json` prints (scripts/supervisor-report.ts) and returns it against the
// same schema. It starts, stops, and signals nothing, and writes no state:
// pidfiles are read, PIDs are probed, ports are GET-probed, and that is all.
// Lifecycle stays behind the approval-gated shell / MCP adapter.

import { defineAction, z } from "../sdk-shim";
import { buildSupervisorReport } from "../../../scripts/supervisor-report";
import {
  supervisorReportSchema,
  type SupervisorReport,
} from "../../../scripts/supervisor-contract";

export const supervisorActions = {
  getSupervisorStatus: defineAction({
    description:
      "Returns the supervisor's typed read-only status report: per supervised piece (main, terminal) the pidfile record, whether the PID is alive, its classified state (ok, stale, unhealthy, orphan, down, asleep, pid-mismatch), and port health, plus the sidecar and brain reachability. `ok` is true only when every piece is healthy or intentionally asleep and the sidecar answers. This is a projection for display only: it never starts, stops, or signals a process and writes no state.",
    request: z.object({}),
    response: supervisorReportSchema,
    handler: async (): Promise<SupervisorReport> => buildSupervisorReport(),
  }),
};
