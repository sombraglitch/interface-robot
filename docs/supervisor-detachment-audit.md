# Supervisor detachment audit (2026-12-22)

Environment: a Linux computer (details discovered locally), main server on
127.0.0.1:3000 with the sidecar in the same process (3002), detached terminal
service on 3001, phone as the display over the tailnet door per the roadmap.
Read-only audit: no code changed. The tree was reviewed first;
`scripts/privacy-check.sh` is clean on the tracked files.

**Update (2026-12-22, later):** Slices A–C below are now in main, with the
seams hardened. See §10 for what changed; the TL;DR and findings sections
are kept as the audit record.

## TL;DR

- **There is no supervisor.** The roadmap describes one; the code has none.
  Lifecycle today is the agent or the user running shell commands
  (`setsid nohup bun run start &`, `pgrep`, `kill <pid>`).
- **Nothing owns process identity.** No pidfiles, no registry, no status
  store. PIDs are re-derived with `pgrep` every time, and a stale process can
  silently answer on a port. This already bit us: a leftover throwaway server
  on 3100 made a verification run hit old code and look like a real failure.
- **The pieces are already separate processes, unevenly:** main server +
  sidecar share one process; the terminal service is its own; browser
  documents (canvas, avatar, dock, terminal UI) are the user's windows. A
  supervisor must decide its unit boundaries before it can restart anything.
- **Health exists but is not uniform:** `GET /health` on the main server and
  the terminal service, `GET /api/health` on the sidecar, each with a
  different body. The brain has an HTTP endpoint but no health contract.
- **Smallest slice:** a deterministic, read-only `status` that owns the
  PID/port mapping (pidfiles written at start) and reuses the connectivity
  probe. No start/stop/restart yet. Then one restartable piece behind a
  health check.

## 1. The roadmap record

`docs/roadmap.md` (2026-12-19, "Supervisor workflow"):

- "Deterministic first: supervisor process controls detached pieces, knows
  status, health-checks, restarts each."
- "Lazy-start: pieces run only when needed, so the system stays
  lighter/faster."
- "Today the agent does this babysitting by running commands; the supervisor
  exists so the agent just activates it instead."
- "Prove deterministically, then expose as agent capability (agent plugs
  into supervisor)."
- Stage: after detached pieces exist (Phases 3-4), before/with blue-green
  (Phase 5).

The current position lists the supervisor as a next foundational slice; it is
not built.

## 2. Ownership map

| Piece | Owner today | Where | Notes |
| --- | --- | --- | --- |
| Process lifecycle | the agent / user, by shell | this session's commands | no supervisor |
| Main server + sidecar | one Bun process | `server.ts` calls `startSidecar()` | restart main = restart sidecar |
| Terminal service | its own Bun process | `terminal-service.ts` | owns live PTYs |
| Browser surfaces (canvas, avatar, dock, terminal UI) | the user's browser | `client/*` | not processes the supervisor owns |
| Ports | env defaults | `PORT`, `SIDECAR_PORT`, `TERMINAL_PORT` | no port registry |
| Health | each service | `/health`, `/health`, `/api/health` | inconsistent paths/shapes |
| Logs | each service, ad hoc | `/tmp/opencode/*.log` | no rotation or collection |
| PID discovery | nobody | `pgrep` at call time | stale processes possible |
| Brain endpoint | env config | `BRAIN_URL` / `BRAIN_TOKEN` | HTTP reachable; no health contract |
| Approval / permissions | `opencode.jsonc` + app gates | shell permissions | governs what the agent may do |
| Blue-green | roadmap only | Phase 5 | the supervisor's payoff |

## 3. Lifecycle as it actually works

1. **Start:** the agent runs `setsid nohup bun run start > /tmp/opencode/ir-server.log 2>&1 </dev/null &` and, separately, `bun run terminal`. The shell prints a PID; the agent remembers it for a few turns.
2. **Discover:** later, `pgrep -af "server[.]ts"` re-derives PIDs. Nothing records which process belongs to which port or which working tree.
3. **Health:** `curl` against the port (or the new connectivity probe) is the only check.
4. **Restart:** find a PID numerically, `kill`, then start again. A missed kill leaves the old process alive; the new one may fail to bind, or a test may hit the old one.
5. **Stop:** signals handled per service (`SIGTERM`/`SIGINT`): main stops the sidecar and closes terminal handles; terminal service closes its PTYs.
6. **Phone surfaces:** refreshed in the browser; the supervisor has no say.

## 4. Live copies

| State | Copies | Which is live |
| --- | --- | --- |
| Process identity | none stored | whatever `pgrep` returns |
| Process status | each process | the process itself |
| Logs | one file per service | the file the start command chose |
| Config | `.env` on disk + each process's startup copy | the process (a change needs a restart) |
| Health | each service's own endpoint | the service |
| Brain URL/token | `.env` + each process env | the process |
| Terminal sessions | terminal service + its DB registry | the terminal service |

There is no supervisor state to be a second copy of — that is the point: any
status the agent reports is reconstructed, not owned.

## 5. Seams and invariants

- **The supervisor must not own the agent runtime.** It supervises app
  pieces (canvas, avatar, terminal, cartridges, dock/library, tracking, voice,
  brain endpoint, mesh probe), not OpenCode itself.
- **Detached pieces are independent processes.** A crash of one must not take
  the others down (already true for the terminal service).
- **Kill by identity, not pattern.** `pkill -f server.ts` matches the agent's
  own shell; numeric PIDs are the rule (AGENTS.md says this).
- **The terminal service owns PTYs.** A supervisor restart policy needs an
  explicit "restart = lose sessions" or "relaunch remembered tabs" semantic.
- **Loopback only.** The supervisor manages local processes; the tailnet door
  stays deployment-side.
- **Approval gates.** Anything the agent activates through the supervisor is
  still subject to the user's gates and shell permissions.
- **Lazy-start needs a demand signal.** Nothing yet defines who asks for a
  piece, or when it may sleep.
- **Blue-green needs two copies and a swap.** That is why the supervisor is a
  precondition for Phase 5.

## 6. Findings, ranked

1. **No process identity (highest).** No pidfiles or registry; stale processes
   can answer on a port. The leftover 3100 server in this session is a real
   example: the tests were green against old code and red against new code
   depending on which process held the port.
2. **No uniform health contract.** Three paths and three response shapes; a
   supervisor must normalize them (or a probe must).
3. **Unit boundaries are undecided.** Main+sidecar is one process, terminal is
   another, browser surfaces are not processes. Restarting "the app" is
   ambiguous.
4. **Logs are ad hoc.** Each start picks a file under `/tmp/opencode`; nothing
   collects, rotates, or correlates them with a PID.
5. **Config is startup-captured.** Brain URL/token and terminal service URL
   are read at process start; a supervisor changing config must restart the
   piece and know that.
6. **Terminal restart semantics are destructive.** PTYs die with the terminal
   service; the registry relaunches remembered tabs only when a socket
   reconnects.
7. **Lazy-start is undefined.** No demand signal, no idle rule, no owner for
   "who wakes the avatar/canvas".
8. **The agent is the current supervisor.** Its context is the state store,
   which is why restarts are error-prone across turns.

## 7. Smallest slice

**Slice A (recommended): deterministic `status` with owned identity.**

- Each start writes a pidfile per piece (`main`, `terminal`) with PID, port,
  and start time in a known directory.
- A `supervisor status` command reads the pidfiles, verifies the PID is alive
  and the port answers, and prints one table: piece, PID, port, health, stale
  pidfile or orphan port.
- Reuse the connectivity probe for reachability; never start, stop, or kill.
- Exit criteria: a stale pidfile and an orphan port are both reported
  correctly; the agent no longer needs `pgrep` to answer "what is running?".

**Slice B: one restartable piece.** `supervisor restart terminal` behind a
health check, with an explicit "PTYs end on restart" confirmation. Prove it
deterministically before generalizing.

**Slice C: capability.** Expose `supervisor status|restart <piece>` to the
agent through a tool or a small CLI contract, subject to the approval gates.

**Not a slice:** lazy-start, blue-green, or a supervisor-owned UI. They need
the pieces and the deterministic core first.

## 8. What must not change

The app's independence from the agent runtime; loopback bindings; per-service
Origin guards; approval gates and shell permissions; terminal PTY ownership;
the brain's prompt/schema ownership; no secrets in status output.

## 9. Verification plan for Slice A

1. Start main and terminal, confirm pidfiles match the live PIDs and ports.
2. Kill one process without removing its pidfile: status says stale.
3. Bind a port without a pidfile: status says orphan.
4. Restart one piece: status converges, no duplicate entries.
5. Run at phone width (the status UI, if any) and `bun run typecheck`,
   `bun run build`, `scripts/privacy-check.sh`.

## 10. Update: what landed (2026-12-22, later)

The audit above is the record; this section is the current state.

- **Slice A (status)** and **Slice B (restart)** are built in
  `scripts/supervisor.ts` / `scripts/supervisor-status.ts`, over the pidfiles
  in `server/src/pidfile.ts` and the existing connectivity probe.
- **Slice C (capability)** is the approval-gated shell commands in
  `opencode.jsonc` (`status*`, `restart *`). (An MCP wrapper did not
  exist when this update was written; it has since been built — see
  "MCP adapter" below. `mcp-server.ts` now exists at the repo root
  and is wired as the `interface-robot` server in `opencode.jsonc`.)
- **Typed contract** (`scripts/supervisor-contract.ts`): a versioned
  `SupervisorReport` zod schema, one health meaning (healthy only on HTTP
  200; reachability still proves a port is occupied), shared exit codes
  (0 ok / 1 unhealthy / 2 usage), and the pure state classifier. The piece
  list lives once in `pidfile.ts` (`SUPERVISED_PIECES`); the type, the
  guard, the restart table, and the status table all derive from it.
- **Restart safety**:
  - the recorded PID's `/proc/<pid>/cmdline` must still name the piece's
    program (`PIECE_PROGRAMS`) before SIGTERM; an unreadable command line
    fails closed;
  - after the stop, every port the piece binds (app + sidecar for main) must
    stop answering; if one is still held, it aborts instead of starting a
    second copy;
  - `SUPERVISOR_LOG_DIR` is created before the log file is opened.
- **Ensure** (`ensure <piece>`): the start primitive lazy-start will call.
  It starts only a genuinely absent piece, is a no-op when the piece is
  healthy, and refuses an orphan port, a mismatched PID, or an unhealthy
  process instead of adopting or killing it.
- **One lock** (`withSupervisorLock`): restart and ensure serialize on a
  SQLite write transaction in `SUPERVISOR_DIR` (`BEGIN IMMEDIATE`, bounded
  wait). A killed holder's lock is released by the kernel, so there is no
  stale lock file to break and no takeover race; an in-process queue also
  serializes callers inside one process.
- **Demand wake** (`server/src/terminal-wake.ts`): the main server's
  terminal proxy is the demand signal. When a terminal socket arrives and
  the service does not answer, it runs `ensure terminal` once (coalesced
  across tabs, bounded by a wait timeout and a readiness poll) before
  connecting the backend; a failed wake closes the socket honestly. The
  timeout never kills the ensure child: it may hold the supervisor lock
  mid-start, and a killed holder would let a second copy start. It
  never stops the service and never opens a PTY session. `terminal-wake.test.ts`
  injects the spawn and health seams; the real path was verified against a
  throwaway server with temp data.
- **Idle facts** (`GET /internal/terminal/facts`): read-only facts a future
  idle rule would read — live sessions, attached sockets, and last activity
  (PTY output or client input) — behind the loopback Host guard. There is no
  sleep, stop, or policy yet; the facts are exposed so the rule can be
  audited before it can act. `terminal-idle-facts.test.ts` verifies them
  against a throwaway terminal service.
- **Sleep decision** (`decidePieceSleep` in `supervisor-contract.ts`): the
  strict zero-live rule plus a grace window, pure and tested. Only
  sleepable pieces are considered (`terminal`; `main` never sleeps), and
  any doubt keeps the piece awake: unknown or invalid activity, NaN
  counts, a future timestamp, or an unusable policy.
- **Asleep marker** (`server/src/pidfile.ts` and status/ensure): a marker
  records an intentional stop so status can say `asleep` instead of
  `down`. It is believed only with no pidfile, no live PID, and a silent
  port, and only for a sleepable piece; a leftover pidfile (a crash) or an
  answering port wins, and `main` can never be asleep. `asleep` counts as
  ok for the report's exit code; ensure and restart start the piece and
  clear the marker.
- **Manual sleep** (`supervisor sleep <piece>`, approval-gated): runs under
  the supervisor lock. It reads the service's idle facts, applies the
  strict rule, refuses `main`, verifies the recorded PID is still the
  piece's program, parks remembered tabs, stops the process, waits for
  every port to release, and only then writes the marker. A failed stop or
  a still-answering port leaves no marker. `SUPERVISOR_SLEEP_GRACE_MS`
  overrides the grace window for tests.
- **Lossless wake**: `POST /internal/terminal/park` (loopback Host guard,
  Origin-rejected) flips remembered `exited` tabs to `idle` before the
  stop; the relaunch lookup refuses `exited`, so a returning attach would
  otherwise close 4404 and the tab would look gone. If parking fails, the
  sleep command keeps the piece awake instead.
- **Cron tick** (`scripts/sleep-tick.sh`): the timer owner is the
  supervisor side, never the terminal (a piece cannot own its lifecycle)
  or the agent runtime. The tick pins cwd (the repo root) and
  PATH/`SUPERVISOR_DIR`, runs `supervisor tick`, and appends a timestamped,
  size-capped block to `$SUPERVISOR_DIR/sleep-tick.log`. It is idempotent
  (kept-awake and already-asleep both exit 0) and is installed locally
  every five minutes.
- **Persisted hysteresis** (`scripts/idle-state.ts`): the tick requires the
  piece to have been fully idle for the whole grace window, not merely
  quiet: `updateIdleSince()` keeps a per-piece clock in
  `SUPERVISOR_DIR/idle-state.json`, cleared by demand, and
  `decidePieceSleepWithHysteresis()` applies it.
- **Crash-restart tick**: the same `tick` also runs `decideCrashRestart()`
  per piece with persisted history (`crash-state.json`): only a stale
  pidfile, exponential backoff, and a breaker; never asleep, down, orphan,
  unhealthy, or a mismatched PID.
- **Front door supervised**: `frontdoor` joined `SUPERVISED_PIECES`
  (pidfile at the slots root — slot-agnostic — native `/healthz`
  liveness never proxied, its own `FRONT_PORT` spawn env), so
  status/ensure/restart/tick and the gated MCP tools all cover it;
  deploy still requires it running and does not start it.
- **Alive-but-unanswering tick restart**: an `unhealthy` piece (recorded PID
  live, command line still its own program, health not HTTP 200) was
  previously held for a human. The tick now persists a per-piece
  `unhealthySince` clock (`unhealthy-state.json`, cleared by any other
  observed state and by a healthy `ensure` or manual restart) and
  restarts the piece only once it has been continuously unhealthy for
  the whole grace window (default ten minutes;
  `SUPERVISOR_UNHEALTHY_GRACE_MS` overrides) — through the guarded
  `restartPiece` path, counted on the same crash streak (one breaker
  for every auto-restart loop). Pure decisions live in
  `decideUnhealthyRestart()` / `updateUnhealthySince()` beside the crash
  rules; `ensure` still refuses an unhealthy piece.
- **Event log** (`scripts/supervisor-log.ts`): JSON lines with a closed
  vocabulary (keep/sleep/wake/restart/refusal), allowlisted fields only
  (never the environment), size-capped by whole lines.
- **MCP adapter** (`mcp-server.ts`): stdio, official SDK. `supervisor_status`
  is read-only; `ensure`/`restart`/`sleep` are gated by explicit per-tool
  `ask` rules plus elicitation for restart/sleep. No `tick` tool.
- **Blue-green shadow + migration gate** (`scripts/shadow-check.ts`): a
  second main+sidecar on scratch ports with its own supervisor dir and
  shared data is health-checked, takes the SQLite write lock and a blob
  write, and stops with the active copy's records untouched. The shadow
  starts with `IR_MIGRATE_ON_START=0`, so only the active copy migrates.
- **Tests**: `scripts/supervisor-contract.test.ts` runs over a throwaway
  `SUPERVISOR_DIR` under `/tmp/opencode` and scratch ports, never `data/run`
  or the live services. It covers the report schema and drift rejection,
  every piece state (including asleep), and end-to-end status for down /
  stale / orphan / pid-mismatch, plus restart refusing a foreign live PID
  and aborting while a port stays held. It also starts a throwaway terminal
  service end-to-end (temp `SUPERVISOR_DIR`, scratch port, temp SQLite DB,
  blobs, and log dir): the first `ensure` starts it, the second no-ops on
  the same PID, two concurrent ensures start it exactly once, and restart +
  ensure serialize on the lock. Sleep coverage: `main` is refused, a live
  session keeps the piece awake, an idle piece sleeps (status then reads
  asleep), ensure wakes it, a remembered exited tab relaunches after wake,
  and the cron tick logs a keep and an idempotent second sleep. The tick
  restarts a stale piece once and holds on the breaker; the event log covers
  all five names; the MCP adapter is exercised over stdio with elicitation
  accept/decline; the shadow copy leaves blue untouched; and a gated copy
  creates no database while the active one migrates. Lock tests prove
  cross-process exclusivity and kernel release when a holder is killed.
- **Still open**: a supervisor daemon (what cron cannot do: continuous
  observation instead of five-minute ticks, a seal for the last-round-trip
  wake window, and owning the crash-restart loop between ticks), uniform
  `/health` endpoints, and log rotation. Blue-green still needs the traffic
  swap and rollback.

## 11. UI Manager boundary (2026-12-23, documented)

The supervisor owns process lifecycle, never interface composition; the
UI Manager owns composition and the interface's JSON documents, never
process lifecycle. They meet only at a read-only projection of the
supervisor's typed report, the approval-gated action channels (shell /
MCP), and park-on-sleep (the supervisor asks the terminal service to
park remembered tabs; it does not edit the registry). The supervisor lock
and the registry lock stay separate, each guarding its own owner's
writes. Documented in `docs/ui-manager-boundary.md`; nothing is
implemented.

**Update (2026-12-24):** implemented and synced — see the boundary
doc's "What landed" (menu/chip/shell-layout documents, the
`getSupervisorStatus` projection in Settings, park-on-sleep as built,
split locks named concretely) and the roadmap's UI Manager bullet.
