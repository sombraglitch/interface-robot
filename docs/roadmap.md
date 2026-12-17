# Roadmap — sidecar first, then cartridges, then separation

_Written 2026-12-17 at the owner's ask. This is the build order for the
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
**computer build** — the phone has ~5 GB RAM and lags at three
terminals; cartridges (folders + state) apply everywhere, phone
included.

## Phase 0 — Where we are (done, don't rebuild)

- Interface Robot running in Termux → proot Ubuntu on the phone,
  OpenCode connected, robot delegates builds to OpenCode in the
  terminal and renders live.
- Detached terminal app toggled by chip; agent writes to it; chip
  lights when in use.
- Shizuku bridge for phone browser/UI automation (outside repo,
  robot delegates through terminal).
- Approval gates toggle: default OFF on phone (the owner's call);
  gates govern the agent's *unasked* terminal channel.

## Phase 1 — Sidecar server (foundation, build FIRST)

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

**Entry:** the owner picks it up (queued task 4 points here).
**Exit / verify:** sidecar auto-starts with the app; serves a
hand-made test cartridge folder; editing its file hot-swaps on the
canvas; killing the cartridge view leaves sidecar + main app fine;
phone RAM/lag no worse than today with the same workload.

**Do NOT start in this phase:** cartridge backends (Python/Bun
processes per window), detached canvas, avatar split, dock
migration. Foundation only.

## Phase 2 — File-backed windows / cartridges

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

## Phase 3 — Detached canvas app (computer build)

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

## Phase 4 — Avatar as its own system (later)

Face/voice detachable from brain and canvas, assembled by the
environment like every other piece. Computer build, same placement
logic as Phase 3.

**Entry:** Phase 3 exit verified and the owner calls for it.
**Exit / verify:** avatar runs as separate piece; swapping it
doesn't touch brain, canvas, or cartridges.

## Placement summary

| Piece | Phone | Computer |
|---|---|---|
| Sidecar server | yes (lean, one process) | yes |
| Cartridges (folders/state) | yes | yes |
| Cartridge backends | only if measured OK | yes |
| Detached canvas app | not yet (RAM) | yes, Phase 3 |
| Avatar system | not yet | yes, Phase 4 |

## What NOT to start yet (any phase)

- Backend-per-window work before Phase 1 + static cartridges prove.
- Detached splits on the phone before RAM measurements justify.
- Waking/scheduling the agent on its own — no job for it yet;
  autonomy needs a job first (the owner, 2026-12-17).
- Packaging/installer polish before the environment shape settles.

## Open questions (the owner's calls, when reached)

- Cartridges private in `data/windows/` vs repo `windows/`
  (publish flow).
- Fork-on-write for kid customization of a cartridge.
- Python vs Bun for cartridge backends (Phase 2, late).
- Sidecar transport details (WS vs SSE) — follow existing server
  conventions unless measured otherwise.
