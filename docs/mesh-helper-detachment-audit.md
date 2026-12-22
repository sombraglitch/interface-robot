# Mesh helper detachment audit (2026-12-22)

Environment: a Linux computer (details discovered locally), Bun server on
127.0.0.1:3000, sidecar 3002, terminal service 3001, phone as the display over
the tailnet door per the roadmap. Read-only audit: no code changed. The tree
was reviewed first; `scripts/privacy-check.sh` is clean on the tracked files.

## TL;DR

- **There is no mesh helper in the code.** The name appears only in
  `docs/roadmap.md`; no process, module, table, or setting owns it. The
  roadmap itself says the slot is undecided, so there is nothing to detach
  yet.
- The "mesh" matches in the source are geometry (MediaPipe face mesh, Three.js
  meshes), not this piece.
- What exists today is the **substrate** the helper would sit on: the
  loopback-bound servers, the tailnet HTTPS door in front of them, the
  same-origin sidecar proxy, three separate origin/address guards, and the
  context paths (host context, avatar bridge, instruction ledger).
- **Decision (2026-12-22): connectivity only.** The context-injection and
  orchestrator readings are out: context already has owners (host context,
  avatar bridge, instruction ledger), and the supervisor is the orchestrator
  candidate. The smallest slice is a read-only connectivity status probe; the
  shared origin/address module is the small cleanup beneath it.

## 1. The roadmap record

The only references in the repo (`docs/roadmap.md`):

- Full detached picture (2026-12-19): the detached list is "canvas, avatar,
  terminal, cartridges, dock/library, tracking, voice, brain, mesh helper
  (connectivity + context injection/orchestrator)".
- Current position: "mesh helper: pending".
- Closing line: "Mesh Helper slot undecided."

So the roadmap gives a name and three possible jobs, and explicitly says the
slot is not decided. That is the whole specification.

## 2. What exists today under those words

| Idea in the name | Existing piece | Where | Owns it? |
| --- | --- | --- | --- |
| Connectivity | Loopback binding + tailnet HTTPS door (Tailscale Serve, outside the repo) | `server.ts` (`hostname: "127.0.0.1"`), deployment | the deployment, not the app |
| Connectivity | Same-origin sidecar proxy | `server.ts` (`/sidecar/*`) | main server |
| Connectivity | Origin/address guards | `server.ts`, `sidecar.ts`, `terminal-service.ts` | each server, separately |
| Context injection | `hostContext` (chips, card, terminal) built per ask | `App.tsx` → `AvatarOrb` | the app |
| Context injection | Avatar directive bridge | `App.tsx` → `WS /api/avatar-bridge` → `sidecar.ts` | main app publishes, sidecar relays |
| Context injection | Instruction ledger (wiring map) | `map_doc` DB row, `map.ts`, `robotMapSeed.ts` | the app |
| Orchestration | Supervisor | roadmap only (2026-12-19), not built | nobody yet |
| Orchestration | Agent runtime | OpenCode, external | never the app |

There is no "mesh" socket, no peer list, no node registry, no context router
process. The context paths above are ordinary app features, not a mesh.

## 3. Ownership map

| Piece | Owner today | Notes |
| --- | --- | --- |
| Mesh helper concept | the user / roadmap | slot undecided; no code |
| Tailnet reachability | deployment (Tailscale Serve) | app only binds loopback |
| Origin allowlists | three servers, separately | main, sidecar, terminal service |
| Avatar bridge relay | sidecar | stateless, 200 KB cap |
| Host context | main app | rebuilt at ask time |
| Instruction ledger | app DB | the deepest context seam |
| Supervisor | not built | roadmap stage: after pieces, with blue-green |

## 4. Live copies

Nothing for the mesh helper. Nearby live copies worth knowing:

- **`ownIpv4Addresses()` is implemented three times** (main server, sidecar,
  terminal service), each reading `node:os` interfaces for its own origin
  check. They are copies of one policy, not one shared module.
- Host context is a fresh object per orb ask (no stored copy).
- Avatar directives are a relayed JSON string (no stored copy).
- The instruction ledger is one DB row plus seed defaults and a client cache.
- The tailnet address is whatever the OS reports; no app state holds it.

## 5. Seams and invariants

- Servers bind loopback; the tailnet door is external. No code listens on the
  mesh.
- Every server validates Host/Origin itself; the app never trusts a foreign
  page.
- The sidecar is reached only through the same-origin `/sidecar` proxy.
- The avatar bridge relays verbatim; it does not interpret.
- The instruction ledger is the app's, not a mesh's; the agent composes
  prompts and the brain answers.
- The app never owns the agent runtime.
- Keys and service tokens stay server-side.

## 6. Findings, ranked

1. **The slot was undefined; now it is "connectivity only" (2026-12-22).**
   The remaining risk is scope creep back into context injection or
   orchestration, which already have owners. Building a process before the
   probe proves useful would repeat that mistake.
2. **Origin policy is triplicated.** Three `ownIpv4Addresses()` copies can
   drift (one gains IPv6 or a normalization fix, the others don't). This is
   the most concrete connectivity seam that exists today.
3. **Context has three homes already:** hostContext (pull), bridge
   directives (push), instruction ledger (persistent). A "mesh helper" that
   injects context would overlap all three unless its scope is defined.
4. **The supervisor is the real orchestrator candidate** and the roadmap
   already places it after the pieces (Phases 3-4) and before blue-green.
   Making the mesh helper an orchestrator would duplicate it.
5. **No mesh state exists to detach.** Unlike voice or brain, this piece
   starts from zero; there is no regression risk, only a design risk.

## 7. Smallest slice

**Decided 2026-12-22: connectivity only.** The mesh helper answers "can the
pieces reach each other, and where is this thing?" It does not inject context,
route prompts, or manage processes; lifecycle stays with the future supervisor.

**Slice 1 (recommended): a read-only connectivity probe.**

- Reports the listening addresses (loopback plus the device's own IPv4s), the
  app URL(s) the phone can use, reachability of the sidecar
  (`GET /api/health`) and the terminal service (`GET /`), whether the brain
  endpoint answers at the HTTP level (no model call), and what is bound where.
- Never opens a listener, changes a binding, or starts/stops a service.
- Delivered as a server action (or a tiny CLI) first, not a new process: it is
  useful on its own for the phone/computer connection questions, testable
  without a mesh, and is exactly what a supervisor would later consume.
- No secrets: it reports addresses and reachability only, never tokens.

**Slice 2: one shared origin/address module** used by the main server, the
sidecar, and the terminal service instead of three `ownIpv4Addresses()` copies.

**Not a slice:** a mesh process, a peer registry, a context router, or an
orchestrator. Those are either owned elsewhere or not asked for.

## 8. What must not change

Loopback binding and the external tailnet door; per-server Host/Origin
validation; the same-origin sidecar proxy; bridge relay semantics; the
instruction ledger's app ownership; the app never owning the agent runtime;
keys only server-side.

## 9. Verification plan if a slice lands

- For the shared origin module: for each of the three servers, a foreign
  Origin is still refused and a loopback/local origin is still accepted;
  `bun run typecheck`, the terminal and sidecar tests, and a Tailscale-door
  smoke request from the phone.
- For a connectivity probe: it must be read-only, report loopback vs device
  addresses without secrets, and change no listener.
