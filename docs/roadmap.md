# Roadmap — sidecar first, then cartridges, then separation

_Written 2026-12-17 at the user's ask. This is the build order for the
architecture direction he set that day, so the agent working in this
environment starts in the correct order. The rule behind it, his
words: don't start backend work when the foundation isn't ready.
Stack small wins; each phase usable on its own._

## The direction in one paragraph

One small **sidecar server** beside the main app hosts all the little
apps (cartridges) in a single shared process — optimized versus a
server per app. On top of that foundation, windows/games become
**file-backed cartridges**: own folder, own state, isolated,
swappable (see `docs/file-backed-windows.md`). Only after those two
land do systems **separate**: detached canvas app (overlay over
video/terminal, or main screen when there's nothing behind it), and
later the avatar as its own system. Heavy detached splits are a
**computer build** — phones are RAM-limited and lag with several terminals; cartridges (folders + state) apply everywhere, phone
included.

## Phase 0 — Where we are (done, don't rebuild)

- Interface Robot running in Termux → proot Ubuntu on the phone,
  OpenCode connected, robot delegates builds to OpenCode in the
  terminal and renders live.
- Detached terminal app toggled by chip; agent writes to it; chip
  lights when in use.
- Shizuku bridge for phone browser/UI automation (outside repo,
  robot delegates through terminal).
- Approval gates toggle: default OFF on phone (the user's call);
  gates govern the agent's *unasked* terminal channel.

## Phase 1 — Sidecar server (done, in main)

One small isolated server beside the main app that runs all the
little apps together. Auto-starts when the app icon is clicked /
server starts; no manual second step.

- Single shared process hosting many cartridges — isolation by
  folder + state, not by process. This is the optimization: many
  little apps, one server.
- Serves cartridge files, watches them (file-watch hot-swap),
  carries the state bridge and the stream to the canvas
  (WS/SSE per existing transport conventions).
- Localhost only, env scrubbed of key-shaped vars (same rule as
  terminal sessions), folder jail per cartridge.
- Health/lifecycle: starts with the main server, stops cleanly,
  crash of one cartridge never takes the sidecar or main app down.

**Entry:** the user picks it up (queued task 4 points here).
**Exit / verify:** sidecar auto-starts with the app; serves a
hand-made test cartridge folder; editing its file hot-swaps on the
canvas; killing the cartridge view leaves sidecar + main app fine;
phone RAM/lag no worse than today with the same workload.

**Do NOT start in this phase:** cartridge backends (Python/Bun
processes per window), detached canvas, avatar split, dock
migration. Foundation only.

## Phase 2 — File-backed windows / cartridges (static + state done; backends/dock migration pending)

Per `docs/file-backed-windows.md`, now hosted by the Phase 1
sidecar instead of bolted onto the main server.

- Cartridge store: create/list/read/write, folder jail,
  `manifest.json` + slots + `state.json` (see blueprint).
- Canvas mount + state bridge (`window.cartridge.state`, atomic
  writes).
- Registry JSON = shelf order; folders are truth. Dock becomes a
  view over pinned cartridges — migrate only after the slice proves.
- Optional per-cartridge backend (the capsule idea, structured)
  comes **last within this phase**, after static cartridges +
  state are proven. Gates govern unasked backend spawns.

**Entry:** Phase 1 exit verified.
**Exit / verify:** robot builds a game → lands as a folder → edit
`main.js` from a terminal tab → canvas updates live → restart app →
game + state still there → swap cartridges, states separate.

**Do NOT start in this phase:** detached canvas app, avatar system,
publishing/sharing flow for cartridges.

## Phase 3 — Detached canvas app (first slices done, in main)

Canvas/overlay as its own detached app, same pattern as the
detached terminal: chip toggles it, agent writes to it through the
server/sidecar.

- One layer, two modes: transparent overlay over video/terminal/
  phone UI (pointer-events pass through except its own controls —
  the tutorial layer), or solid main screen when nothing is behind
  it.
- Cartridges from Phase 2 mount inside it unchanged — content and
  stage stay separate layers.
- **Placement: computer first.** Detached heavy pieces cost memory
  the phone doesn't have. Phone keeps the lean integrated canvas +
  cartridges until/unless measurements say otherwise.

**Entry:** Phase 2 exit verified; Linux computer environment up.
**Exit / verify:** canvas app toggles by chip; cartridge mounts in
it; overlay mode passes touches to what's underneath except its own
controls; main-screen mode works with no video behind it.

## Phase 4 — Avatar as its own system (upgrade installed 2026-12-21; observer feed landed)

Face/voice detachable from brain and canvas, assembled by the
environment like every other piece. Computer build, same placement
logic as Phase 3.

**Entry:** Phase 3 exit verified and the user calls for it.
**Exit / verify:** avatar runs as separate piece; swapping it
doesn't touch brain, canvas, or cartridges.

## Phase 5 — Blue-green self-update (later, the user's concept 2026-12-18)

Two server copies: A live, agent builds/updates B, health-check B,
swap, A becomes rollback. App updates itself without dying; terminal
and robot don't depend on each other during update.

**Entry:** autostart proven (tap icon, server alive), packaging
shape settled, the user understands/calls for it.
**Exit / verify:** update applied to idle copy, swap with no dead
terminal/robot, rollback to previous copy works.

**First slice done:** a shadow copy (second main + sidecar, scratch
ports, its own supervisor dir, shared DB and blobs) starts beside the
active one, passes both health checks, takes the SQLite write lock and
a blob write, and stops without the active copy's records or health
changing. It never migrates (the startup gate keeps that to the
active copy, logged); the shared DB runs WAL with a busy timeout, so a
second copy's writer waits instead of failing; it never takes traffic;
the swap and rollback are built (deploy sequence below).

**Slot identity (2026-12-23):** the supervisor's state is per slot now.
`SUPERVISOR_DIR` is the slots root, an `active` pointer names the served
slot, and the state dir is `<root>/<slot>` (no pointer keeps the legacy
root layout, so an existing install is untouched). `scripts/slots.ts`
reads and sets the pointer; every supervisor command, its lifecycle
lock, the event log, idle/crash history, and the pieces' pidfiles
resolve through it. The swap itself (start the idle slot, verify, then
point) and rollback are built in the deploy sequence below.

**Front door (2026-12-23):** `scripts/front-door.ts` is one stable
loopback port in front of the active slot: HTTP, SSE, and WebSocket
upgrades are forwarded to the active slot's main server, resolved per
request from its pidfile, so a flip is only the pointer (`slots.ts set`)
and Tailscale Serve never moves. Host and Origin are forwarded verbatim,
and the door runs the browser guard and the terminal peer rule itself
(the backend only ever sees loopback). The backend learns the
browser-facing port (`PUBLIC_PORT`) so its origin guard accepts the
door's origin; the `/sidecar` proxy forwards Host verbatim for the same
reason. Drain on flip is built: when the resolved target changes (or
becomes unresolvable), the door closes the old backend's pinned
WebSockets (1012) and aborts its SSE streams after a grace
(`FRONT_DOOR_DRAIN_GRACE_MS`, default 5s), so clients reconnect onto
the new slot through their own reconnect paths instead of pinning
forever. The door also proxies `/sidecar/*` to the active slot's
sidecar (port by the deploy env convention, prefix stripped;
`/sidecar/terminal/*` stays on the main path for its peer rule and
detached-service wake), which is the stable sidecar port: Serve needs
only ever point at the door. Rollback is built (deploy-internal restore,
`slots clear`, and full flip cycles verified live).

**Deploy sequence (2026-12-23):** `scripts/deploy.ts` starts the inactive
slot through `supervisor ensure`, gates it on app + sidecar health, flips
the active pointer, verifies the pointer, the target's health, and the
front door, and restores the pointer on failure (the failed copy is left
running for inspection). The terminal service is shared
(`TERMINAL_SERVICE_URL`) and is never started or stopped by the deploy;
the target starts with the migration gate closed, so schema migrations
stay an explicit operator step. Slot ports are conventions: blue
3010/3012, green 3020/3022, front door 3080 (overridable). The whole
sequence runs under a cross-process deploy lock (`deploy.lock.db` at the
slots root, kernel-released if a holder dies): the pointer is read only
after acquiring it, so a queued deploy acts on the state the previous one
left, and a deploy that times out (`DEPLOY_LOCK_WAIT_MS`) exits without
touching anything. Inside the deploy lock it also holds the active
slot's supervisor lock, so an operator restart cannot kill the old
backend mid-verify or mid-rollback (lock order deploy -> supervisor;
the ensure child locks the target slot dir, a different file).
`scripts/slots.ts set` writes the pointer under the
same lock, so a manual flip queues behind a running deploy or refuses
past its wait budget instead of racing the deploy's flip/rollback.
`slots.ts clear` removes the pointer under the same lock (manual
rollback to the legacy layout), the shared terminal service's pidfile
is slot-agnostic at the root like the front door's, and supervisor
sidecar probing follows the active slot's port convention.

## Placement summary

| Piece | Phone | Computer |
|---|---|---|
| Sidecar server | yes (lean, one process) | yes |
| Cartridges (folders/state) | yes | yes |
| Cartridge backends | only if measured OK | yes |
| Detached canvas app | displays computer build | yes, Phase 3 |
| Avatar system | displays computer build | yes, Phase 4 |

## What NOT to start yet (any phase)

- Backend-per-window work before Phase 1 + static cartridges prove.
- Detached splits on the phone before RAM measurements justify.
- Waking/scheduling the agent on its own — no job for it yet;
  autonomy needs a job first (the user, 2026-12-17).
- Packaging/installer polish before the environment shape settles.

## Open questions (the user's calls, when reached)

- Cartridges private in `data/windows/` vs repo `windows/`
  (publish flow).
- Fork-on-write for kid customization of a cartridge.
- Python vs Bun for cartridge backends (Phase 2, late).
- Sidecar transport details (WS vs SSE) — follow existing server
  conventions unless measured otherwise.

## Full detached picture (2026-12-19)

End state: main processes detached into services, shell coordinates.
Detached list: canvas, avatar, terminal, cartridges, dock/library,
tracking, voice, brain, mesh helper (connectivity + context
injection/orchestrator). Each piece health-checked, restartable,
swappable — the precondition that makes blue-green deployment
(Phase 5) natural: update idle copy, health-check, swap, rollback.

## Supervisor workflow (2026-12-19, far stage)
Deterministic first: supervisor process controls detached pieces,
knows status, health-checks, restarts each. Lazy-start: pieces run
only when needed, so the system stays lighter/faster. Today the
agent does this babysitting by running commands; the supervisor
exists so the agent just activates it instead. Prove deterministically,
then expose as agent capability (agent plugs into supervisor).
The timer today is the cron tick (`sleep-tick.sh` → `supervisor tick`,
every five minutes, with hysteresis and crash history persisted in
`SUPERVISOR_DIR`); a daemon would replace the tick with continuous
observation and own the crash-restart loop, not add new rules.
Stage: after detached pieces exist (Phases 3-4), before/with
blue-green (Phase 5).

## UI Manager boundary (2026-12-23, documented; implemented 2026-12-24)

The interface side and the process side get separate owners: the UI
Manager owns composition and the JSON documents (slot arrangement,
dock windows, tab strip, targeting config, wallpaper, avatar spec, the
wiring-map instruction ledger, the menu registry's arrangement), while
the supervisor owns process lifecycle (pidfiles, health,
start/stop/restart/sleep/ensure, crash recovery). Neither writes the
other's documents: the UI never signals a process, the supervisor never
edits interface JSON. They meet only at a read-only projection of the
supervisor's typed report, at the approval-gated action channels
(shell / MCP), and at park-on-sleep (the supervisor asks the terminal
service to park remembered tabs; it does not edit the registry). The
locks stay split: lifecycle lock vs registry lock. See
`docs/ui-manager-boundary.md` (status synced 2026-12-24: implemented —
menu/chip/shell documents, the supervisor-status projection, the dock
dispatch seam, and the split locks are all in main).

## Current position (2026-12-25)

Phase 1 sidecar + Phase 2 static cartridges done in main.
Phase 3 detached canvas and Phase 4 detached avatar first slices
in main. Computer is the server/workspace; phone is the display
over a tailnet-only HTTPS door (loopback bind, same-origin sidecar
proxy). Chip overlay toggle: terminal/canvas/avatar overlay on the
main page, one instance each. Avatar upgrade (orb, skin registry:
Orb/Retro/3D, pinch, mute/poke-unmute, direct-talk via the sidecar
respond route, input bar belongs to the Interface Robot only)
installed and verified 2026-12-21. The canvas chip hides/shows
the real creation (stays mounted and running) and the chip basket
tray governs the stage chips.

Done this evening, pushed: the **observer feed** (the avatar
observes input-bar sends, cards, delegation, and terminal events
and comments briefly — throttled, merged in bursts, dropped while
muted; it never does the work — since hardened: observer replies are
fenced in the sanitizer to self-expression commands only (face/eyes/
body-feel/fx/glow; chips, dock, canvas, chat, camera, skin, size, and
position strip out), and the executor drops param-less commands
instead of inventing defaults) and the **chip wrangler** (the orb
moves, recolors, and baskets stage chips through its command
registry: one, several, or all per ask, laid out as a
non-overlapping grid, fully reversible). Voice seams closed: one
shared voice lock (Robot and orb never overlap), one mic
listening at a time, poke-unmute syncs both mutes.

Since then, pushed:

- **tracking:** the tracker compute (edge detector + MediaPipe
  object/hand/body engines) runs in a web worker; outputs are
  unchanged and the main thread is free. Camera orders are gated
  server-side (`gatedCameraOrder`): automatic passes (uninstructed
  draws, intro-only and failed place landings) cannot flip the
  camera — orders drop to `none` whatever the model returns, the
  charter being guidance rather than the lock. The worker client now
  bounds every frame with a 5s timeout and respawns a crashed
  worker that had been delivering (instant-death workers reject
  fast instead of respawn-looping), so a dead/hung engine can no
  longer stall the loops silently.
- **voice:** a cross-document speaking/listening lease; the local
  eSpeak NG voice in a worker as the second voice (the API voice
  stays first); orb session memory; amplitude-synced mouth and
  squish on both voices; a Settings choice between them. The Google
  speech-synthesis path is gone.
- **brain:** a pure-HTTP endpoint (`BRAIN_URL` / `BRAIN_TOKEN`) with
  no shell-out and no OpenCode config reads; the model already runs
  in the harness service. A server restart now needs those two
  values in `.env`.
- **cartridges:** the sidecar is the only cartridge writer, and the
  registry lock is cross-process safe.
- **terminal:** the session registry document is mutated under a
  cross-process SQLite lock shared by the main server and the
  terminal service, so concurrent open/close/resize write-backs
  cannot drop tabs. The window's buttons/keys run through one
  command table (`terminal-commands.ts`) with a dispatch event seam
  (`interface-robot:terminal-command`) the orb/voice/ask bar can
  invoke by id, and the × put-away exit now shows in fullscreen as
  well as Termux mode. The avatar invokes the view-only subsets
  through those seams (terminal show/putAway/search/fonts/clip, dock
  open/close, canvas show/hide/toggle, chat show/hide + transcript
  show/hide) - never keystrokes, session opens, or clearing the
  canvas, which stay the robot's gated channel.
- **dock/library:** the apps' ops live in one shared registry
  (`library-commands.ts`) the server catalog validates against, with
  internal foundation ops (proof pins, chain arming) declared apart
  from agent-invocable ones; the dock itself gained a dispatch seam
  (`interface-robot:dock-command`: open/close/library/windows), and
  the avatar may raise/put it away (`dock.open`/`dock.close`) through
  the same view-only path as terminal show. A command `dock.open`
  activates the feed (the chip tap still opens unselected). Since then:
  library actions validate required params server-side (missing
  expression/text/url/seconds drops the action; a timer can no longer
  start on a stale duration), and each app's reported outcome line
  loops back to the brain on the next instructed pass as the optional
  `libraryResult` request field (consumed once) — the pass no longer
  narrates results it has not seen. Dock saves no longer implicitly
  mirror to cartridge folders (explicit pins only), dock auto-sync
  failures retry loudly instead of silently unlinking, and the dock
  `slotsJson` envelope cap derives from `SLOT_CAPS`. Canvas memory
  and tab-strip save failures are loud now (one error notice per
  failure streak, retrying on the next change) instead of silent, and
  a menu-registry pin test ties every non-stage control id to exactly
  one `renderMenuControl` case. Slot edits that
  do not land as written are now signaled instead of silent: over-cap
  edits drop to keep (never truncated), unmatched/ambiguous patches
  and JS drops carry `slotNotes` on the pass response, the client
  reports patches that no longer match on screen and in-flight slot
  changes (conflicts), and the notes persist into the build-log
  summary the next pass carries — including freeform CSS that would
  position/size `#ov-root` itself, now dropped in code (not just the
  guide) on the resulting CSS, templates included. Every app-side
  dock opening now routes through the one dispatch seam — layout
  orders, typed/voice commands, and menu rows dispatch
  `dock.open`/`close`/`library`/`windows` (handlers derived from the
  registry type), so a layout `dock.mode` order opens the dock on
  that list instead of only storing the mode.
- **camera/tracking:** the camera ops got the same treatment - one
  command table (`camera-commands.ts`: power, lens, flash, feed
  visibility, look, tracker modes, tracking gate) with an App-level
  dispatch seam the chip power button and voice branches now route
  through. The avatar's subset is on/off only, behind an
  explicit-ask gate in the sanitizer (observer comments can never
  flip the camera); lens, flash, feed-hiding, look, and tracker ops
  stay with the user and the charter-gated agent orders. Its
  instructions list every command as a compact one-liner generated
  from the registry instead of a JSON dump, so skills stay
  discoverable without cluttering the context. The chat, canvas, and
  terminal dispatch handlers are handler records keyed by their
  registry id types (the dock shape), so a registry row without a
  handler is a compile error; the pin tests were re-pointed at the
  record keys (the camera dispatch stays derived via its pass-order
  map and tracker prefixing, pinned by its own test). The guides'
  anti-illusion prohibitions — the robot must fire the real mechanism
  (menu/layout orders, terminalAction, library and dock channels,
  look-photo hydration) instead of building a slot lookalike — are
  pinned to their exact phrases in `scripts/illusion-pins.test.ts`.
  That registry now also covers the fake camera feed (camera charter
  rule 6: return the camera order, never dress a recreation as live)
  and dead-or-fake controls generally (slot guide: every control
  rendered must work, no faked results or status), and the fake dock
  save (dock guide: never draw a dock strip in the slots — dockSave
  or it did not happen); the remaining documented gap is surfaces
  with no robot field to fire at all (e.g. opening Saved Captures).
- **guards:** the browser guard covers `GET /blobs/*` (a rebinding
  page could otherwise read private camera captures), and the
  sidecar accepts a `*.ts.net` Origin only when it names the Host it
  addressed, not any tailnet's page.
- **avatar awareness:** precise card and terminal observations
  (card title/summary, terminal tab title and what happened,
  per-session debounce) and the card summary in host context. Its
  mute is a Settings registry row + avatar-scoped voice phrases
  (distinct from the Robot's voice mute), still user-owned only -
  no avatar command can mute or unmute it.
- **supervisor:** owned pidfiles, read-only status over the
  connectivity probe, restart of the terminal piece behind a
  health check, a typed report contract with tests, safety-checked
  restart, and `ensure` under a cross-process lock.
- **templates:** the structured-template engine now generates the
  listen button from the manifest's audio declaration (the flag
  actually gates it) and lets a fill rearrange the template's
  declared blocks (`arrangement.blocks`, validated against the
  manifest) - fill and arrange, never rewrite. Engine tests added.
- **deploy/supervisor hardening:** the deploy sequence is serialized
  by a cross-process SQLite lock and holds the active slot's
  supervisor lock inside it (deploy -> supervisor order); `slots set`
  and the new `slots clear` write the pointer under the deploy lock.
  The browser guard and env scrubber are consolidated
  (`browser-guard.ts` + `scrub-env.ts`), and `POST /actions` carries a
  32MiB body cap. Supervisor restart escalates SIGTERM -> SIGKILL only
  after re-verifying the program, and a startup crash retries once
  immediately on both the manual restart and tick stale-restart
  paths. Slot port conventions (blue 3010/3012, green 3020/3022) now
  resolve in code for spawn, probing, and status — a plain
  post-reboot `ensure main` with no surviving pidfile spawns the
  active slot on its convention ports, and an `@reboot` cron tick
  brings the stack back seconds after boot (a cleanly stopped stack
  deliberately stays down).
- **front door:** flip detection is pointer-watch plus a 1s poll,
  pinned WebSockets/SSE drain after a 5s grace (1012/abort), and
  `/sidecar` proxies to the active slot's sidecar — the stable
  sidecar port. Tailscale Serve terminates at the door on both
  mounts (443 -> door, 8443 -> door `/sidecar`), verified with
  browser-Origin requests; real flip cycles blue<->green have run
  live with rollback copies retained.
- **preview foundation:** terminal, chat, and camera preview cards
  beside the orb share one shell (chrome + corner drag + persisted
  spot in the chip-arrangement doc): terminal is a read-only second
  socket attach, chat a read view, camera feed-only (blank when the
  stage feed is blank/hidden). Expanding hands off to the real
  surface; voice and explicit-ask orb commands drive them.
- **input bar piece:** the real input bar is operated in place (no
  preview copy) — drag grip, hide with restore pill, persisted
  spot/tint, session-only hidden state — by voice and the orb's
  explicit-ask subset. The terminal gained a `/copy` phone-row
  shortcut.

Seam audits written this round in `docs/`: tracking-camera, voice,
brain, cartridges, avatar awareness, mesh helper, supervisor, terminal
scroll/render.

Detached status, per piece:

- terminal: **partial** (window + Clip clipboard relay on the main page;
  the supervisor can start, restart, and sleep/wake it behind health and
  idle checks)
- dock / library: pending
- tracking: pending as a detached piece (compute is a worker in the main app)
- voice: **partial** (seams audited; cross-document lease and the local
  eSpeak voice live in the main app)
- brain: **partial** (pure-HTTP endpoint; no separate brain process yet)
- mesh helper: **decided connectivity only**; the read-only probe is built
- supervisor: **partial** (typed, tested status/restart/ensure contract;
  restart and ensure share a cross-process lock; `ensure` starts a
  missing piece, proven end-to-end against a throwaway service, and
  refuses orphan, mismatched, or unhealthy ones; the terminal proxy
  wakes the service on demand with a bounded, coalesced ensure that is
  never killed on timeout (a wake that gives up leaves the child to
  finish its start); the
  terminal service exposes read-only idle facts — live sessions,
  attached sockets, last activity; restart verifies the PID's program,
  aborts while old ports still answer, creates its log dir, and escalates
  a SIGTERM-ignoring piece to SIGKILL only after re-verifying its
  program at escalation time (the tick's unhealthy restart shares the
  path), and a copy that crashes on startup is retried once immediately
  (an alive-but-unhealthy copy is left to the tick grace, never
  respawned over); exposed
  to the agent through the approval-gated shell; the idle rule for
  lazy-start has its pure sleep decision built and tested (strict
  zero-live rule plus a grace window), an asleep marker that status
  reads and ensure clears, and an approval-gated manual `sleep` that
  stops a piece only when the rule allows (under the lock) and parks
  remembered tabs so wake relaunches them, with a logged cron tick
  installed every five minutes, persisted zero-live hysteresis, a
  drain gate that lets demand cancel a pending sleep, and a
  size-capped JSON-lines event log (keep/sleep/wake/restart/refusal);
  the crash-restart decision (stale pidfile only, exponential
  backoff, breaker) runs from `supervisor tick` with persisted
  history, alongside the sleep rule under one lock, and cron calls
  it; an alive-but-unanswering piece (live PID, its own program,
  health not ok) restarts from the same tick only after ten
  continuously-unhealthy minutes (`SUPERVISOR_UNHEALTHY_GRACE_MS`
  overrides), on the same persisted streak, through the guarded
  manual restart path; the front door is supervised too (root
  pidfile, native `/healthz` health independent of the backend,
  tick crash-restart); the MCP adapter is a stdio server exposing supervisor
  status/ensure/restart/sleep (official SDK; restart and sleep ask
  twice: explicit per-tool ask rules plus elicitation), and a
  supervisor daemon remains)
- shell: **last**, after every piece above

The separation payoff: every piece can be verified, swapped, and
restarted on its own; the avatar observes without ever blocking
the Robot's work, and one voice and one mic own the page at a
time.

Before the shell: **audits of each piece's seams** (render paths,
who owns the state, which copy is live), like the canvas chip
audit, so the shell is wired to known-good pieces.

## Next slices (2026-12-23 refresh)

Status words: **implemented** (in main, tested), **partial** (a slice
works, the piece is not finished), **planned** (decided, not built).

- **Supervisor - partial.**
  - implemented: status / ensure / restart / sleep and the cron `tick`;
    the cross-process lifecycle lock; idle hysteresis, the drain gate,
    and the event log; crash restart with backoff and a breaker; the
    tick's alive-but-unanswering restart past a persisted grace clock
    (shared breaker, guarded restart path); SIGKILL escalation only
    after re-verifying the program; a startup crash retried once
    immediately (manual restart and tick stale-restart paths); the
    gated stdio MCP adapter.
  - **cron vs daemon:** the five-minute cron tick is the timer today
    and stays the fallback; a **daemon is planned, not built** - it
    would observe continuously instead of every five minutes, seal the
    last-round-trip wake window, and own the crash-restart loop between
    ticks. It replaces the tick, not the rules.
  - health endpoints: implemented per piece (main `/health`,
    terminal `/health`, door `/healthz` by design).
  - planned: log rotation for the unbounded app log (`ir-server.log`
    in /tmp); the sleep-tick and supervisor event logs are already
    capped in code.
- **Blue-green - partial.** implemented: the shadow copy with the
  migration gate and WAL, slot identity (the `active` pointer), the
  stable front door (HTTP / SSE / WebSocket, with drain-on-flip: pinned
  connections to the old backend close 1012 / abort after the grace so
  clients reconnect onto the new slot), a `/sidecar` proxy to the
  active slot's sidecar (the stable sidecar port), and the deploy
  sequence (start, health gate, flip, verify, rollback). Deployment
  (verified live 2026-12-25): Tailscale Serve points at the door on
  both mounts — 443 → door :3080 and 8443 → door :3080/sidecar
  (browser-Origin verified) — so a flip leaves Serve untouched.
- **UI Manager - partial.** implemented: the boundary
  (`docs/ui-manager-boundary.md`) and its proofs. First: the menu
  arrangement as stored JSON (`menu_arrangement`, `getMenuArrangement` /
  `saveMenuArrangement`): the sheet renders in the stored order and the
  protected entries (chat chip, menu button, camera off) are normalized to
  always stay at their registry position, whatever the document says.
  The robot is wired to it: the menu instruction set (`ins-menu`, map
  document v10) rides the place and draw passes and returns a `menu`
  order the client persists - never a mock menu in the slots. Second:
  the read-only supervisor-status projection (`getSupervisorStatus`):
  the Settings tab renders the supervisor's typed report (one shared
  builder behind the CLI and the action), with no lifecycle writes -
  lifecycle stays behind the gated shell/MCP commands. Third: the stage
  chips' arrangement as stored JSON (`chip_arrangement`,
  `getChipArrangement` / `saveChipArrangement`): stage spots, the
  basket, the preview cards' spots (`preview.terminal` /
  `preview.chat` / `preview.camera`), and the input bar piece's
  spot+tint in one document (localStorage kept as the instant-paint
  cache, migrating up on first read). Every stage chip (chat included)
  may be basketed; the tray/restore pill is hideable, draggable with a
  persisted spot, and floats above the chat page so a hidden chat chip
  stays retrievable there. Chip colors stay session-only (preview spots
  and the input bar's spot/tint persist).
  Fourth: the shell layout (`shell_layout`, `getShellLayout` /
  `saveShellLayout`) - one document over the surfaces' composition
  state (page, transcript/canvas visibility, terminal mode/font/cwd,
  the detached terminal page's `terminalPage` mode/return-chip spot
  and the detached canvas page's `canvasPage` mode/chip spot,
  dock mode, avatar skin/scale/mute — skin and scale now apply live
  to the mounted orb via events, not just at next mount) that was session-only or
  per-device localStorage, with those values kept as the
  instant-paint cache and migrated up on first read. The robot
  rearranges it through a `layout` pass order (applied live, then
  persisted; a `dock.mode` order opens the dock on that list through
  the dispatch seam, while boot restore only sets the mode) whose
  schema deliberately has no `avatar.muted` - the
  mute stays the user's switch alone.
- Deliberately not started: dock migration and cartridge backends.
- Mesh Helper slot: connectivity only (the read-only probe is built).
