# UI Manager boundary

Status: **implemented, 2026-12-23/24.** This records the ownership split
between the UI Manager (the interface's composition owner) and the
supervisor (the pieces' process owner). It started as a design note; the
implementation below landed in the slices listed under "What landed" —
the rule itself never changed.

## The two owners

- **UI Manager** — owns the interface: composition and the JSON documents
  that describe it. What is on the canvas and in the dock, which tabs are
  open, where controls live, what the wiring-map/instruction ledger says,
  targeting config, wallpaper, the avatar spec, and the approval-gate
  toggle's stored value. It validates, persists, and serves those
  documents; it renders what they say.
- **Supervisor** — owns process lifecycle: pidfiles, health, `status` /
  `ensure` / `restart` / `sleep` / `tick`, the cross-process lifecycle
  lock, crash backoff and the breaker, and the idle rule. It starts and
  stops pieces; it never decides what the interface looks like.

## The rule

> Each side owns its documents and its processes, and neither writes the
> other's. The UI Manager never starts, stops, or signals a process; the
> supervisor never edits an interface document.

## What each owns

| Thing | Owner |
| --- | --- |
| Slot arrangement, window placement, tab strip, dock lists, menu arrangement | UI Manager |
| Interface documents: canvas state/creations, dock windows, canvas tabs, wallpaper, wiring map (`map_doc`), targeting config, avatar spec, approval-gate value, shell layout (`shell_layout` incl. the detached pages' `terminalPage`/`canvasPage` keys), chip arrangement | UI Manager (schema, validation, persistence) |
| Pidfiles, asleep markers, health probes, restart/ensure/sleep/tick, crash history, idle clock, unhealthy clock, supervisor lock | Supervisor |
| Supervisor event log, `crash-state.json`, `idle-state.json`, `unhealthy-state.json` | Supervisor (never interface documents) |
| Read-only supervisor status shown in the interface | UI Manager renders the supervisor's typed report; the report is the source |
| Lifecycle actions (restart, sleep, ensure) | Supervisor, invoked only through the approval-gated shell or the MCP adapter (per-tool `ask` plus elicitation) |

## Where they meet

Three seams, and only these:

1. **Status projection.** The interface displays the supervisor's typed
   report as read-only state: one shared report builder backs both the
   `supervisor status` CLI and the `getSupervisorStatus` action, and the
   Settings tab's supervisor-status row renders it. The UI never infers
   lifecycle from what it renders, and never decides lifecycle from a
   toggle.
2. **Action channel.** A lifecycle action is a gated command, not a
   document write: the approval-gated shell (`opencode.jsonc`) or the MCP
   adapter with elicitation. A JSON control may *request* an action, but
   the supervisor performs it behind its own gate and lock.
3. **Park on sleep.** Before the supervisor stops the terminal, it asks
   the running service to park remembered tabs (`/internal/terminal/park`)
   so a wake relaunches them instead of refusing them. The registry
   document is the UI side; the supervisor asks the service, it does not
   edit the document itself, and the UI Manager does not stop the process.

The locks stay split for the same reason: the supervisor lock
(`supervisor.lock.db`, one `BEGIN IMMEDIATE` transaction in the slot's
state dir) guards lifecycle decisions, while the UI-side registry locks
guard shared document writes — the cartridge registry's on-disk `wx`
file lock (`.registry.lock`, stale-break + bounded wait) and the
terminal registry's companion lock DB (`BEGIN IMMEDIATE`). Neither
piece takes the other's lock.

## What landed

- **Menu arrangement** as stored JSON (`menu_arrangement`,
  `getMenuArrangement`/`saveMenuArrangement`): the sheet renders in the
  stored order; protected entries (chat chip, menu button, camera off)
  are normalized to their registry positions whatever the document
  says. The robot rearranges it through the pass `menu` order.
- **Supervisor-status projection** (`getSupervisorStatus`): the Settings
  tab renders the typed report (piece states incl. `asleep`/`unhealthy`
  come from the report, not from marker files). No lifecycle writes.
- **Chip arrangement** (`chip_arrangement`): chip spots, basket contents,
  basket-tray visibility, persisted spot and tint, preview-card spots, and
  input-bar spot/tint in one document, localStorage kept as the instant-paint
  cache.
  Every stage chip (chat included) may be basketed; the tray floats above the
  chat page so a hidden chat chip stays retrievable there.
- **Shell layout** (`shell_layout`, `getShellLayout`/`saveShellLayout`):
  page, transcript/canvas visibility, terminal mode/font/cwd, the
  detached pages' keys (`terminalPage` mode/return-chip,
  `canvasPage` mode/chip — each owned by its page, migrated up on
  first read when nothing is stored and the device has explicit local
  choices), dock mode, avatar skin/scale/mute. The pass `layout` order
  deliberately has no `avatar.muted`; a `dock.mode` order applies live
  through the dock dispatch seam (opens that list), while boot restore
  only sets the mode.
- **Dock dispatch seam** (`interface-robot:dock-command`): layout
  orders, typed/voice commands, and menu rows all raise/switch/put
  away the dock through the one event; the chip tap and boot restore
  keep their direct, mode-only setters by design.
- **Supervisor side as built:** typed report + exit codes, pidfile
  identity with cmdline verification, guarded restart, `ensure` under
  the lifecycle lock, manual `sleep` (park-then-stop), the cron `tick`
  (crash restart with backoff/breaker, alive-but-unanswering restart
  past a persisted grace clock, idle hysteresis + drain gate), the
  size-capped event log, and the gated stdio MCP adapter. Blue-green
  slot identity + front door + deploy sequence sit on top; the
  interface stays unaware of which slot serves it.

## Boundaries to keep

- A lifecycle action is never the *only* home of a UI control, and a
  lifecycle decision is never hidden inside a JSON document.
- The menu registry's protected entries (chat chip, menu button, camera
  off) are the UI Manager's arrangement guardrail; the supervisor's
  approval gate is the harness's command guardrail. They are different
  guardrails and neither substitutes for the other.
- Neither piece owns the agent runtime: the harness owns the model call.
  The UI Manager composes what the app shows, the supervisor keeps the
  app's pieces alive.
- A supervisor restart may interrupt in-flight passes or end PTY
  sessions; the interface reflects that honestly. It never rewrites the
  documents. A UI change never requires a supervisor restart (documents
  reload; mounted tabs keep running).

## Open questions (for the owner)

- Resolved: supervisor status appears in the interface — the Settings
  tab renders the typed report, and an asleep piece is shown from the
  report's `asleep` state (the marker is the supervisor's own record
  behind it, never read by the UI directly).
- Resolved deployment-side (verified live 2026-12-25): blue-green's
  sidecar stable port is the door's `/sidecar` proxy, drain on flip
  closes the old backend's pinned connections after its grace, and
  Tailscale Serve points at the front door on both mounts (443 →
  door, 8443 → door `/sidecar`). The interface stays unaware of
  which copy serves it; the swap is the supervisor's/deploy script's,
  not a UI state.
- Still open by design: the dock is deliberately not migrated to the
  cartridge registry yet (roadmap: migrate only after the slice
  proves), and a supervisor daemon (continuous observation replacing
  the five-minute cron tick) is planned, not built — it would replace
  the tick, not these rules.
