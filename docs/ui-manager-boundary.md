# UI Manager boundary

Status: **design note, 2026-12-23. Nothing is implemented.** This records
the ownership split between the UI Manager (the interface's composition
owner) and the supervisor (the pieces' process owner) so a later
implementation has one rule to follow instead of two overlapping ones.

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
| Interface documents: canvas state/creations, dock windows, canvas tabs, wallpaper, wiring map (`map_doc`), targeting config, avatar spec, approval-gate value | UI Manager (schema, validation, persistence) |
| Pidfiles, asleep markers, health probes, restart/ensure/sleep/tick, crash history, idle clock, supervisor lock | Supervisor |
| Supervisor event log, `crash-state.json`, `idle-state.json` | Supervisor (never interface documents) |
| Read-only supervisor status shown in the interface | UI Manager renders the supervisor's typed report; the report is the source |
| Lifecycle actions (restart, sleep, ensure) | Supervisor, invoked only through the approval-gated shell or the MCP adapter (per-tool `ask` plus elicitation) |

## Where they meet

Three seams, and only these:

1. **Status projection.** The interface may display the supervisor's
   report (`status --json` / the typed `SupervisorReport`) as read-only
   state. The UI never infers lifecycle from what it renders, and never
   decides lifecycle from a toggle.
2. **Action channel.** A lifecycle action is a gated command, not a
   document write: the approval-gated shell (`opencode.jsonc`) or the MCP
   adapter with elicitation. A JSON control may *request* an action, but
   the supervisor performs it behind its own gate and lock.
3. **Park on sleep.** Before the supervisor stops the terminal, it asks
   the running service to park remembered tabs (`/internal/terminal/park`)
   so a wake relaunches them instead of refusing them. The registry
   document is the UI side; the supervisor asks the service, it does not
   edit the document itself, and the UI Manager does not stop the process.

The locks stay split for the same reason: the supervisor lock guards
lifecycle decisions, the registry lock guards shared document writes.
Neither piece takes the other's lock.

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

- Whether supervisor status appears in the interface at all, and where
  (Settings tab, a status chip, or nowhere but the agent's shell).
- Whether an asleep piece is shown from the supervisor report or from the
  asleep marker, and who words it.
- Blue-green: the interface should stay unaware of which copy serves it;
  the swap is the supervisor's, not a UI state.
