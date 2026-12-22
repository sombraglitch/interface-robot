// Read-only connectivity probe (the mesh helper's first slice, decided
// 2026-12-22 as connectivity only). The logic lives in ./connectivity.ts so
// the supervisor status command can reuse it.
//
// It answers: where is this app reachable, and can its pieces reach each
// other? It opens no listener, changes no binding, starts or stops no
// process, and reads no credential. The brain is checked at the HTTP level
// only (any response proves the endpoint is up) — no model call, no auth,
// no token ever read or printed.
//
// Run: bun ./scripts/connectivity-probe.ts
// Exit: 0 when the app, sidecar, and terminal service all answer; 1 when
// any of those three is unreachable (the brain's state is reported, not
// fatal).

import { coreReachable, probeConnectivity } from "./connectivity";

const report = await probeConnectivity();
console.log(JSON.stringify(report, null, 2));
process.exit(coreReachable(report) ? 0 : 1);
