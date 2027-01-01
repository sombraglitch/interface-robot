# Capability API + UI Manager roadmap (research draft, 2026-12-31)

Status: RESEARCH ONLY — no code changed for this plan yet. Local
draft; owner decisions pending (see "Questions needing owner call").

## Owner decisions (2026-12-31)

- **Driver scope: ALL passes** (chat, builds, and senses) go
  through the OpenCode driver — not chat-only.
- **Response composition order: avatar → interface →
  visualizers.** Every driver response composes in staged beats
  (the existing show pattern — `ins-show`/`ins-quick-intro`):
  the avatar intro lands first so the reply *feels* instant,
  then the interface/text surface, then visualizer work
  (canvas builds, tracker overlays) as it completes. This is a
  hard requirement on P2's readback protocol, not a nicety.
- **Buttons/pieces are generated, not pre-mapped.** No need to
  hand-map every hard-coded button into the capability list:
  the manifest derives mechanically from the actions (P0 proof
  below), and OpenCode creates each piece as an editable
  container/cartridge file whose placement the UI Manager (P3)
  arranges — movable by editing files/docs, not by rewriting
  React.
- **Gradual, one proof at a time.** Each phase lands as a single
  verified proof before the next begins; nothing migrates in a
  big-bang rewrite.
- **Fast interactions via subtasks/subagents** (owner, 2026-12-31):
  most build work is delegated under the driver session so the
  user keeps talking to the avatar/interface while things are
  built. Proven mechanism: session-API child sessions
  (`parentID`) wake the parent with a background-result on
  completion. Contract: work phase (delegated) answers the
  interface beat immediately with visualizer `none` (no beat
  emitted); the visualizer lands in a completion turn
  (`runCompletionTurn`: ONLY `{visualizer}`, grounded strictly
  in the subtask result). Implemented + tested in
  `server/src/driver.ts` (`delegateBuilds`, `driverCompletion`,
  `runCompletionTurn`) and `scripts/driver-delegation-proof.test.ts`.

## Acceptance scenario (owner example, 2026-12-31)

User: *"Change the avatar to blue and make it have a new dance."*
Nothing about this is a special case in the composed design:

1. **Input bar → driver** (P2): the request frames into the
   driver OpenCode session with `ins-driver` pre-instructions +
   capability summary. OpenCode underneath is the coding
   platform — it can both *call* capabilities and *edit files*.
2. **Avatar beat first**: intro line + blue avatar spec with a
   new `machine` (dance = chained states/transitions). Note:
   today's hard-coded palette (`drawColor`) has no literal
   "blue" — cyan is nearest. That constraint is itself the
   argument for cartridge-izing: once the avatar piece is an
   editable folder, OpenCode extends the palette in its files
   and the hot-swap renders it; until then the driver uses the
   nearest in-schema color. Mechanism swaps, interface doesn't.
3. **Interface beat**: the spoken/chat line lands with the intro.
4. **Visualizer beat**: `placeOverlay` response (or, post-P4, the
   edited avatar cartridge files) reaches the live rendering
   slots through the bridge — same slot contract as today.
5. **Persistence + retrieval**: the new avatar definition saves
   into a background container (cartridge `state.json` / dock
   saved window) via capability actions; a later "bring back the
   blue dancer" retrieves saved material (`listDockWindows` /
   cartridge shelf) and re-applies it. Background containers are
   the persistence layer; the capability API is the retrieval
   layer; the bridge is the rendering layer.

Success criterion for P2+P4: this exact request works end-to-end
twice — once via schema-constrained capabilities, once via the
cartridge-ized avatar piece — with identical user-visible beats.

## The goal, in the owner's words

- A **capability API covering every action** on the app side, so an
  external interface (an agent harness) can attach and control the
  whole app.
- The main app's **input bar sends prompts to an OpenCode instance**;
  those prompts carry **instructions telling that instance how to
  handle input-bar responses the way the current passes already do**.
- **Remove the hard-coded parts** and make the app **freeform the
  way the canvas already is**: pieces are editable files, behavior
  is JSON. Background cartridges (folders with a host iframe/project
  backend + editable background files) carry the main app pieces.
- Possibly a **UI Manager** composing it all.

## What already exists (audit — the plan builds on these, not greenfield)

| Existing piece | Where | Role it already plays |
|---|---|---|
| 45 zod actions (`defineAction` name/description/request/response) | `server/src/actions.ts` + `actions/*` | Capability **schemas already exist** — a machine-readable manifest is a derivation, not new authoring |
| Wiring-map ledger (`map_doc`: nodes/edges, instruction text lives on pieces, wires decide delivery) | `actions/map.ts` (`loadGuides`, `GUIDE_WIRING`), `robotMapSeed.ts`, 21 `*_GUIDE` constants in `actions/guides.ts` | The **instruction plane**: editing text/wires in chat already rewires passes live |
| Passes are server actions composing guides per wire | `guideSetFromMap` → each pass's system prompt (e.g. `chatReply` in `actions/chat.ts`) | The delivery mechanism a driver pass reuses verbatim |
| Control registry (plain-data controls, `protected`, availability rules, shortcuts) | `client/src/registry.ts` | The **arrangement plane's seed** — its own header names "the future JSON arrangement layer" as the thing it prepares |
| Cartridges (folders-as-truth: `manifest.json` + entry slots + `state.json`, shelf `registry.json`, sidecar API, sandboxed `allow-scripts` iframe, hot-swap, state bridge) | `server/src/cartridge-store.ts`, `sidecar.ts`, `client/src/cartridge-mount.tsx` | The **piece format** already works for windows |
| Templates (manifest + folder of editable slots per template) | `client/src/templates/` | Folder-per-piece precedent inside the client |
| Library catalog (one-line pointer per app spliced into every pass; full instructions injected only when the app is in play) | `LIBRARY_CATALOG` in `actions/dock.ts`, `ins-library` | **Progressive disclosure** pattern for capability instructions |
| `robot-driver` OpenCode agent (system prompt: drive the app via `POST /actions`, read `API.md`) | `opencode.jsonc` | An attachable OpenCode instance already exists — prompt-level, not protocol-level |
| Terminal delegation channel (`terminalWrite`/`terminalRead`, approval gates, agent tabs, quiet-readback) | `actions/terminal.ts`, `adapters/terminal-pty.ts` | How the app already talks to a live OpenCode PTY and reads structured answers back |
| Seam (`inference.complete`, `web_search`, `db`, `blobs`, `speak`, `runtime`) | `server/src/seam.ts` | Harness boundary that must survive (Space parity, one-to-one rule) |

## Inference — how the pieces compose

Four planes, each already JSON-shaped today:

```
CAPABILITIES   45 zod actions ──derive──▶ manifest (name, description,
                 input/output JSON Schema, class: read|write|destructive)
                       │
INSTRUCTIONS   map_doc ledger ──loadGuides(wires)──▶ per-pass guide text
                       │
ARRANGEMENT    registry.ts (seed) ──▶ arrangement doc (placements,
                 visibility, protected rules) ──▶ UI MANAGER renders
                       │
PIECES         cartridges/templates (folders: manifest + entry +
                 instruction text + state) mounted into host slots
```

1. **Capability plane.** Generate the manifest from the same
   `defineAction` definitions the client already type-checks
   against (single source; a test snapshots it so drift fails).
   Expose it three ways without changing the client contract:
   the existing `POST /actions` (unchanged), an **MCP server**
   (tools = actions, resources = `map_doc`/slots/dock/cartridge
   shelf, prompts = per-pass guide sets; the MCP model matches
   this shape almost 1:1 and OpenCode attaches natively), and a
   **postMessage bridge** for cartridge iframes (manifest-declared
   permission allowlist; parent validates every request against
   the action's zod schema before dispatch — the iframe stays
   `allow-scripts` opaque-origin).
2. **Instruction plane.** No new instruction store: one new
   ledger piece (`ins-driver`) + one new pass node (`pass-driver`)
   in the seed map. `loadGuides` composes them exactly like
   today's passes, so editing the ledger in chat changes driver
   behavior — "matching what already works" by construction.
3. **Input-bar → OpenCode driver flow.**
   Input bar submit → new `driverReply` action → loads guides
   wired to `pass-driver` (capability manifest summary + relevant
   instruction sets, pointer-first like the library catalog) →
   writes the framed prompt into the driver OpenCode session via
   the existing terminal host → quiet-readback (the waiter's
   pattern from `use-terminal-watch`) → expects structured JSON
   conforming to the **existing** response schemas (`chatReply`,
   `quickReply`, draw/place unions) → zod-validates → falls back
   to today's seam pass on timeout/invalid, behind a settings
   toggle. The client cannot tell which engine answered.
4. **Arrangement plane / UI Manager.** `registry.ts` becomes the
   seed of a stored arrangement document (same doc pattern as
   `map_doc`: schema-validated, editable in chat, protected
   entries — chat chip, menu button, camera-off — rejected by
   validation if removed/moved). The UI Manager is the executor:
   it owns host slots (stage corners, chat bar, menu tabs, dock
   shelf, canvas mount), mounts pieces into them, enforces
   availability rules, and handles toggle/visibility.
5. **Pieces as background cartridges.** A piece folder gains
   manifest fields: `kind` (`window` | `background` | `tool`),
   `permissions[]` (capability allowlist), `guides[]` (ledger
   instruction ids), `placement` (host slot), existing entry +
   `state.json`. Window pieces keep today's sandboxed-iframe
   mount. **Background pieces** (senses/trackers/reaction —
   behavior without a face) start as **hidden iframes** hosted by
   the UI Manager (JS runs in-browser like today's trackers,
   state bridge unchanged); a Bun-Worker backend is a later spike
   if server-side background work is ever needed. Each migrated
   piece deletes its hard-coded React counterpart; the seed
   defaults remain the reset point, as with the map.

## Phased roadmap

- **P0 — Manifest derivation (no behavior change). DONE as proof
  2026-12-31.** `scripts/capability-manifest.ts` derives the
  manifest mechanically from `Actions` (description + zod→JSON
  Schema, `unrepresentable: "any"`): **45/45 actions, 0 schema
  errors**; classes read=9, inference=11, write=19,
  destructive=6 (heuristic v0 by name). Output:
  `docs/capability-manifest.json`; pinned by
  `scripts/capability-manifest.test.ts` (3 tests). Nothing reads
  it yet — client build untouched, zero behavior change.
- **P1 — Attach surface.** In-process MCP server (tools/resources/
  prompts over the same handlers); `robot-driver` switched from
  prose instructions to MCP attach; action classes wired into the
  existing approval-gate settings (read auto, destructive gated —
  MCP guidance likewise expects user-visible tool exposure +
  confirmation for operations). Verify: an OpenCode session lists
  tools, reads the map doc as a resource, calls a read action.
  - **P1a proof DONE 2026-12-31 (unwired):** `server/src/mcp.ts` —
    initialize/ping/tools/list generated mechanically from the
    P0 manifest (45 tools, annotations from class), `tools/call`
    read-class-only behind an injected dispatcher, notifications
    → 202. Proven over real HTTP on an ephemeral port in
    `scripts/mcp-proof.test.ts` (8 tests with P0). NOT mounted in
    the live server yet — mounting + real dispatch + resources/
    prompts is the next proof, at a planned restart window.
    Note: the input-bar→OpenCode bridge itself is P2 and is NOT
    built by P1a (P0/P1a are manifest + attach surface only).
  - **P1 WIRED 2027-01-01 (registration, proof #6):** `POST /mcp`
    mounted in the main server behind the same browser-origin
    guard as `/actions`; dispatch runs the real zod-validated
    action handlers (read-class gate unchanged). Live-verified
    after supervisor restart: tools/list = 46, read dispatch
    returns real sessions, destructive refused -32001, dispatch
    errors return `isError` results.
- **P2 — Input-bar driver pass.** `ins-driver` + `pass-driver`
  seed nodes; `driverReply` action (terminal delegation +
  structured readback + zod gate + seam fallback + settings
  toggle). Verify: input-bar turns return schema-identical
  shapes; a ledger edit visibly changes driver behavior; toggle
  off = today's behavior byte-for-byte.
  - **P2 core proof DONE 2026-12-31 (unwired):** `server/src/driver.ts`
    — prompt composition (guides + capability summary + user),
    injected transport, noisy-screen envelope extraction, zod
    validation against the *existing* intro/chatReply/place
    schemas, owner-ordered avatar→interface→visualizer beats,
    honest timeout/invalid results for seam fallback. 5 tests in
    `scripts/driver-proof.test.ts`. Not registered, no live PTY.
  - **P2 ledger weld DONE 2026-12-31 (proof #4, still unwired):**
    `DRIVER_GUIDE` in `actions/guides.ts`; `ins-driver` +
    `pass-driver` seed nodes/edges in `robotMapSeed.ts` (seed
    version 8); `GUIDE_DEFAULTS`/`GUIDE_WIRING` entries mirroring
    the broad pass set; v7→v8 `addDriverPieces` upgrade chained
    after the capture upgrade. Proven in
    `scripts/driver-ledger-proof.test.ts`: `guideSetFromMap`
    composes the pre-instructions for `pass-driver`, v7 docs gain
    the pieces idempotently, cutting the wire removes the guide,
    and the composed text splices verbatim into proof #3's
    prompt. Existing stored maps gain the nodes on next upgrade
    read; no pass consumes them until `driverReply` is registered.
  - **P2 handler+adapter proof DONE 2026-12-31 (proof #5, still
    unwired):** `server/src/driver-action.ts` — `driverReply`
    request/response schemas (envelope-typed), `handleDriverTurn`
    (ledger guides → driver turn → seam fallback on
    timeout/invalid/transport-error, fallback envelope parsed so
    a broken seam result fails loudly), and
    `createTerminalDriverTransport`/`ensureTerminalDriverTransport`
    adapters over the terminal host's existing write/snapshot
    capability channel. Proven against a fake terminal host in
    `scripts/driver-action-proof.test.ts` (6 tests), incl. the
    owner's blue-avatar-dance fixture. Registering the action +
    client toggle is proof #6, at a planned restart window.
  - **P2 REGISTERED 2027-01-01 (proof #6):** `driverReply` is
    action #46 (`server/src/actions/driver.ts`), DEFAULT OFF —
    unless `INTERFACE_ROBOT_DRIVER=session`, it answers via the
    seam fast lane envelope-shaped (quickReply intro → avatar
    beat, answer → interface, visualizer none) with the reason
    in `note`. Enabled path: staged turn over the R1 session
    transport into a fixed driver session at the repo root
    (agent `robot-driver`), ledger guides subset + pointer
    capability summary, seam fallback on any failure. Live-
    verified default-off via curl (source=seam-fallback,
    envelope valid). CLIENT-WIRED 2027-01-01 (proof #7, same
    restart window): Settings → Advanced gains an “OpenCode
    driver (experimental)” toggle (registry entry `driver-mode`,
    persisted `interface-robot.driver-mode=session`); when on,
    the simple-conversation lane (`askQuick`) routes through
    `driverReply` with recent history as context lines,
    normalized into the exact {answer, intro} shape the existing
    intro performance consumes — avatar beat first, transcript
    settles the interface reply. Scope is the simple lane only:
    build asks still ride the placement pass, and visualizer
    beats from the driver are not yet applied client-side
    (server default-off returns none anyway). Beat streaming
    (avatar ack before work completes) remains future work.
  - **CLIENT VISUALIZER + LIVE ENABLEMENT 2027-01-01 (proof #7
    completed):** driver visualizer beats apply client-side via
    the placement primitives (tracking orders, slot edits,
    annotations, persist-on-change; takeover skipped on this
    lane). Server enabled with `INTERFACE_ROBOT_DRIVER=session`
    in `.env` + restart. **Live driver turn verified:** source=
    `driver`, both phases in ~8.5s. **Explicit-id trap found
    the hard way:** creating the driver session with a
    client-fixed `id` reproducibly lands in
    `provider.free-limit` empty turns (3/3 fail vs 0/6 id-less,
    same credential/prompt/agent — bisected live); sessions are
    now adopt-or-create by exact title+directory, never
    client-id'd. Ack prompt also slimmed (ins-driver only, no
    capability summary) and poll budgets raised (ack 240, work
    480). To use: flip Settings→Advanced→OpenCode driver on the
    phone; simple turns then run the real staged loop. Build
    asks still ride the placement pass (simple lane only).
  - **VISIBLE DRIVER TAB 2027-01-01 (proof #8):** enabled driver
    turns ensure a `Driver` terminal tab running
    `opencode -s <driverSessionId>` (TUI attached to the same
    structured session) and return `driverTabId`/
    `driverSessionId`; the client, on receipt, lights the
    chip's activity dot and remembers the tab — the terminal
    does NOT auto-open (owner correction 2027-01-01: background
    by default, user toggles to inspect); when the user opens
    it, it lands on the Driver tab (postMessage `goto-tab` →
    `focusRequest`), so background work is watchable on demand.
    Session persistence: ONE driver session per install-home —
    adopt-or-create by exact title+directory (never client-fixed
    id, per the explicit-id free-limit trap), cached per server
    process and re-adopted after restarts; every response holds
    to it. Live-verified: source=driver in ~10s, Driver tab
    running with TUI header showing the attached session on the
    repo branch. Also fixed en route: the menu Advanced
    collapsible rendered only for the Windows tab, hiding the
    Settings toggle entirely — now any tab with advanced
    entries gets it.
    Arrangement storage (P3b) and P4 live mounting remain
    unwired.
- **P3 — UI Manager + arrangement doc.** Arrangement schema +
  storage actions; registry seed import; manager renders menu/
  chips from the doc; protected-entry validation. Verify: a JSON
  edit rearranges the menu; removing a protected entry is
  rejected; default arrangement reproduces today's layout.
  - **P3 core proof DONE 2026-12-31 (proof #6 overall, unwired):**
    `server/src/arrangement.ts` — arrangement schema (placements:
    controlId/surface/order/hidden) with superRefine validation
    (duplicates, unknown controls, and the protected three —
    derived from `CONTROL_REGISTRY` itself: `camera-power`,
    `chat-chip`, `menu-button` — can never be hidden, moved off
    their home surface, or dropped); `buildSeedArrangement`
    derives today's layout mechanically from the registry;
    `applyArrangement` resolves effective controls (document
    placements applied, predated controls defaulted). Proven in
    `scripts/arrangement-proof.test.ts` (6 tests): seed validates
    and reproduces per-surface order; protected violations all
    rejected; reorder/hide of non-protected controls applies.
    Storage actions + client consumption are the next proof,
    still unwired and restart-free until registration.
- **P4 — Cartridge-ize pieces (pilot → sweep).** Pilot: the five
  library apps (catalog pattern already describes them) as
  folders mounted by the manager — Calculator first. Then chat/
  input, terminal window; each migration deletes the hard-coded
  original. Verify per piece: same actions callable, state
  persists across remount, crash stays inside its iframe.
  - **P4 pilot proof DONE 2026-12-31 (test dir only):** a
    Calculator cartridge authored as FILES (store-shaped
    `manifest.json` + index.html/style.css/main.js + state.json
    + new `capabilities.json`) round-trips the real store in a
    child process against a test `SIDECAR_DIR` (manifest/slots/
    shelf listing all correct; live `data/cartridges` untouched,
    verified). `server/src/cartridge-capabilities.ts` (unwired):
    capabilities schema (action allowlist, ledger guide ids,
    placement surface/slot), validation against the live Actions
    + GUIDE_DEFAULTS registries, deny-by-default authorizer with
    destructive actions never grantable (validated AND refused
    at authorize time). The pilot piece is self-contained
    (empty allowlist) and runs under guides
    `ins-library` + `tool-calculator`. Proven in
    `scripts/cartridge-pilot-proof.test.ts` (5 tests). Note the
    pre-existing store test's safety gate: it refuses to run
    without `SIDECAR_DIR` isolation — run suites accordingly.
- **P5 — Background pieces + dock migration.** Senses/reaction
  as hidden background cartridges; dock windows migrate onto the
  cartridge registry (already the deferred roadmap item). Remove
  the last hard-coded surfaces. Verify: seed/reset restores the
  full default app from folders + docs alone.

Cross-cutting: one-to-one Space rule (manifest/arrangement are
harness-agnostic data; the seam stays the only harness seam),
phone-class resources (MCP in-process is cheap; driver turns
reuse the already-running OpenCode), tests at every phase
(schema snapshot, bridge allowlist, arrangement validation,
driver readback parsing).

## Questions needing owner call

1. **Driver scope** — DECIDED 2026-12-31: **all passes** via the
   driver (see Owner decisions). Open sub-point for P2 design:
   staged readback must emit avatar beat first, then interface,
   then visualizers, for sense passes too.
2. **Driver session** — one shared visible `robot-driver` tab, or
   a dedicated hidden driver session? *(Recommendation: dedicated
   hidden session; the visible tab stays yours.)*
3. **Attach transport** — MCP server (standard, OpenCode-native)
   in addition to today's HTTP? *(Recommendation: yes.)*
4. **Permissions** — per-piece manifest allowlists **plus**
   approval gates on destructive classes, or allowlists alone?
   *(Recommendation: both.)*
5. **Pilot piece** — Calculator (smallest, catalog exists) or the
   chat/input piece itself? *(Recommendation: Calculator, then
   Notes; chat piece comes with P2's driver.)*
6. **Arrangement editing** — a chat-mode doc/diagram like the
   wiring map, or files only? *(Recommendation: doc first —
   proven pattern — file export later.)*
7. **Background execution** — hidden-iframe first (recommended),
   Bun Worker later only if a piece truly needs server CPU?

## Audit 2026-12-31 (stop-and-review, owner-requested)

Score against the main goal: terminal-side maturity work is LIVE
(typing fixes, IME janitor, composed iframe terminal, WebGL +
Unicode11 + output batcher, sessions drawer — client bundle
only, refresh-to-apply). The capability stack is PROVEN BUT
UNWIRED: P0 manifest (done), P1a MCP tools/list+read-gate
handler (unwired, no resources/prompts, no real dispatch),
P2 driver core + ledger weld + handler/adapter (unwired),
P3 arrangement core (unwired). Nothing in server.ts/sidecar.ts/
Actions registers any of it. Proofs are accumulating faster
than integration — the top risk is proof debt.

Weak points found (ranked):
- W1. Driver transport realism: PTY screen-scrape extraction is
  fragile against a real OpenCode TUI (line wrapping at terminal
  width breaks JSON mid-string; constant redraws; 500-parse cap
  per poll × 120 polls of phone CPU). The structured alternative
  (OpenCode's own session/server API, already running on this
  phone as `opencode serve`) is unresearched — highest-leverage
  unknown.
- W2. "Avatar first so it feels quick" is ordered but NOT timed:
  beats emit only after the full envelope validates. True staged
  delivery needs a two-phase protocol (instant avatar ack beat,
  then the rest) — not yet designed.
- W3. Senses through the driver are glossed: analyzeFrame etc.
  need image input; a text PTY prompt cannot attach one. Scope
  "all passes" has no proven image path yet.
- W4. MCP proof is tools-only: no resources (map_doc/slots),
  no prompts (guide sets), no real dispatch through ctx/gates,
  never attached to a real OpenCode client.
- W5. Manifest classes are name-heuristic v0 (e.g. process-
  spawning opens and screen-reading classify too innocently for
  future gates); generated docs/capability-manifest.json can
  drift from the derivation (test pins derivation, not file);
  no pointer-style capabilitySummary builder exists yet for
  driver prompts (full manifest is 366 KB — undumpable).
- W6. Arrangement: server imports client registry (layering
  debt to repay when wiring); no storage/migration/client
  consumption; sort stability for equal orders is implicit.
- W7. Terminal live changes lack device verification reports:
  dictation/space duplication after janitor, WebGL context-loss
  behavior on backgrounding, iframe keyboard resize, drawer
  ergonomics — all unit-proven, none user-confirmed on-device.
- W8. Operational: driver polling + headless emulator per
  session + OpenCode turns on phone silicon is unmeasured
  (battery/thermal); driver session lifecycle (reuse/reset/
  context bloat) undesigned.

Raise-the-bar next steps (in order):
- R1. Transport spike: prove ONE real driver turn against the
  OpenCode structured session API on loopback (or prove PTY
  scrape survives a real wide envelope; whichever wins becomes
  the transport). Decides W1 before any wiring.
  - **R1 DONE 2026-12-31 — structured session API wins.** Live
    spike against the loopback service (v2.7.0): created a
    scratch session (deleted
    after), prompted with a minimal envelope instruction, waited
    via `/api/experimental/session/:id/wait`, read assistant
    messages — the `text` part parsed directly as the
    {avatar, interface, visualizer} envelope (325 chars,
    finish=stop), no screen scraping. Catch recorded: the model
    returned avatar color "blue", outside `drawColor`'s enum —
    the envelope gate rejects it and the seam fallback answers
    (schema discipline working as intended). Adapter built:
    `server/src/driver-session-transport.ts` (HTTP client over
    POST /api/session, /prompt (files[] attachments ride here —
    the W3 image path), /wait, GET /message text-parts;
    transport waits once + caches). Proven with fake-HTTP tests
    (`scripts/driver-session-proof.test.ts`, 4 tests); live API
    shape verified by the spike itself. PTY-scrape transport
    remains only as the proof-#3/#5 fake-transport seam — the
    composition now targets the session API. Remaining W1
    residue: wait semantics are server-blocking (core poll loop
    collapses to one wait/read per turn; per-turn timeout needs
    an abort race at wiring time), and file-attachment image
    delivery is API-supported but not yet live-proven.
- R2. Two-phase staged protocol design (avatar ack beat emitted
  before the work completes; envelope follows).
  - **R2 DONE 2026-12-31 (proof, unwired):** `runStagedDriverTurn`
    in `server/src/driver.ts` — phase A prompts for ONLY the
    avatar beat (`driverAck` = introSpec) and emits it on
    validation (ack budget default 40 polls ≈10s); phase B
    prompts for ONLY {interface, visualizer} (`driverWork`) and
    emits those beats on validation; assembled result is a plain
    `DriverEnvelope`. Failure semantics are explicit: ack
    timeout/invalid aborts before any beat and before the work
    prompt is sent (caller seam-falls-back whole-turn); work
    failure after a landed ack returns phase:"work" with ONLY
    the avatar delivered — the wiring must not re-emit it on
    fallback. Extractor generalized (`extractCandidate`) and
    shared with the single-phase envelope path. Proven in
    `scripts/driver-staged-proof.test.ts` (4 tests). The session
    transport composes unchanged (its send() resets the cached
    read; phase reads are per-send waits). Still to prove live:
    ack latency on the real service (two model turns vs one) —
    measured at registration time (#6), where the toggle can
    compare staged vs single-phase honestly.
- R3. capabilitySummary builder (pointer-style, from manifest)
  + per-action class review for the gate-relevant subset.
  - **R3 DONE 2026-12-31:** `buildCapabilitySummary` in
    `scripts/capability-manifest.ts` — 1,034 chars: class counts,
    every action name grouped by class, pointer to full schemas
    (MCP tools/list, manifest JSON), gate-relevant list. No
    descriptions/schemas ride along. Reviewed overrides
    (`classBasis: "reviewed"`): saveCapture→write (inference +
    store dual nature), openTerminalSession/terminalWrite/
    setApprovalGates→write (gate-relevant set exported:
    +closeTerminalSession), terminalRead→read (heuristic miss
    caught by reading the printed summary; screen-content
    sensitivity noted). Classes now: read=10, inference=11,
    write=18, destructive=6. Proven in
    `scripts/capability-summary-proof.test.ts` (bounded length,
    all names present, deterministic, splices into driver
    prompts). Manifest JSON regenerated to match.
  - **Keyword index DONE 2027-01-01 (owner-directed):**
    `server/src/driver-index.ts` — guides grouped into
    categories (senses/canvas/apps/interaction/system,
    partitioning the seed instruction set exactly once) with
    curated unlock keywords; the work prompt now carries
    `ins-driver` + keyword-matched guides only (measured: the
    previous fixed subset was 46,338 chars ≈11.6k tokens every
    turn; a typical turn now carries ~2–8k, hi-only = core
    only), plus a <900-char pointer index summary. Ack phase was
    already slim (ins-driver only). The driver proof tab was
    retitled “OpenCode Driver” (adopted + renamed in place) for
    findability. Proven in `scripts/driver-index-proof.test.ts`
    and live-verified (source=driver, renamed tab running).
- R4. Wire-or-sunset checkpoint: at the next planned restart
  window, register MCP read dispatch + driverReply behind the
  settings toggle (default off) — or explicitly retire a proof.
  No proof #9 without a wiring step.
- R5. Device verification pass for the terminal changes (W7
  checklist) before further terminal work.
