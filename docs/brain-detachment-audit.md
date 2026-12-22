# Brain detachment audit (2026-12-22)

Environment: a Linux computer (details discovered locally), Bun server on
127.0.0.1:3000, the local OpenCode service as the configured brain
(`LLM_PROVIDER=opencode`), phone as the display over the tailnet door per the
roadmap. Read-only audit: no code changed. The tree was reviewed first;
`scripts/privacy-check.sh` is clean on the tracked files.

The question, from `docs/roadmap.md` (current position): brain is one of the
pieces that will separate. Before the shell, each piece gets a seam audit:
what it owns, which copies are live, and the smallest next slice.

## What the roadmap already says

Reading `docs/roadmap.md` first, as the environment asks:

- **Full detached picture (2026-12-19):** the end state is "main processes
  detached into services, shell coordinates", and the detached list includes
  **brain** beside canvas, avatar, terminal, cartridges, dock/library,
  tracking, voice, and the mesh helper.
- **Supervisor workflow:** a deterministic supervisor comes after the pieces
  exist (Phases 3-4) and before/with blue-green (Phase 5); it health-checks,
  restarts, and lazy-starts pieces, then is exposed to the agent as a
  capability. The brain would be one supervised piece.
- **Current position:** the per-piece status list says `brain: pending`.
  Nothing here is built as a separate piece yet.
- **What NOT to start yet:** "waking/scheduling the agent on its own" is
  explicitly deferred until autonomy has a job; the brain piece must not turn
  into an always-on agent.
- **Placement summary:** brain is not in the phone/computer table at all,
  because the model side is harness-provided. That matches what this audit
  found: the model already runs outside the app, and what remains is the
  app-side transport and the pieces that read it.

This audit does not change the roadmap's `pending` status: it maps the seams
so the first slice can be chosen.

## TL;DR

- **The model already runs outside the app.** The app process holds an
  adapter, not weights, not a GPU, not an agent runtime. `inference.complete`
  is an HTTP call to the local OpenCode service (or any OpenAI-compatible
  endpoint). In that sense the brain is already the most detached piece.
- **What stays in the app is the contract:** the prompts, the zod schemas,
  the instruction ledger (the wiring map), and the conversation memory the
  client holds per session. That is the app's half and must not move into
  the brain service.
- **The remaining coupling is discovery and auth, not inference:**
  `adapters/opencode.ts` shells out to `opencode service status` and reads
  the service password from `~/.config/opencode/service.json`. That is a
  filesystem/CLI dependency on the harness runtime in the app process.
- **One seam, no shared state:** prompt + schema in, JSON out. The adapter
  validates with the app's Zod schema. The brain service needs no database,
  no blobs, no cartridge or terminal access.
- **Smallest slice:** make the brain endpoint explicit configuration
  (`BRAIN_URL` / `OPENCODE_SERVICE_URL` plus a token), so the adapter is pure
  HTTP and the app no longer discovers or reads the OpenCode runtime's files.
  After that, the brain piece is a URL.

## 1. Ownership map

| Piece | Owner today | Where | Live copies |
| --- | --- | --- | --- |
| Model weights + inference | the provider / local OpenCode service | outside this repo | 1 service (not ours) |
| Inference transport | `adapters/llm.ts`, `adapters/opencode.ts` | `server/src/adapters/` | 1 adapter instance per app process |
| Seam singleton | `getSeam()` | `server/src/seam.ts` | 1 per process, env read once |
| Prompts | the app's actions + guides | `server/src/actions/*`, `guides.ts` | code + the wiring-map document |
| Response schemas | the app | the same action modules | 1 authority (Zod) |
| Instruction ledger | `map_doc` row | `robotMapSeed.ts`, `map.ts`, migration 0011 | DB row (truth), seed defaults, client query cache |
| Conversation memory (chat/ask) | the client | React state, sent per request | 1 per open session, none server-side |
| Region Q&A history | the server | `region_questions` table | persisted rows |
| Avatar conversation memory | the orb client | `AvatarOrb.tsx` `historyRef` | 1 per orb instance, session only |
| Agent runtime | OpenCode | external | never owned by the app |
| Terminal delegation | the app's terminal channel | `terminal.ts`, PTY service | 1 terminal service |

The app's `ctx.agent` is deliberately unavailable standalone and no action
calls it; the agent runtime is the harness, not the app.

## 2. Data flow (one pass)

1. The client builds an action request (slots, tracks, camera still, history,
   targeting, memory, stage, instruction) and POSTs `/actions`.
2. The action composes the prompt from its own text, the loaded guides
   (`loadGuides()` reads the wiring-map document), and the request facts.
3. `ctx.inference.complete(prompt, { schema, images, system, timeout_secs })`
   reaches `seam.inference`.
4. The adapter carries the prompt to the model (OpenAI-compatible chat
   completions, or the OpenCode service's session API), then validates the
   reply against the action's Zod schema.
5. The action returns JSON to the client. The client applies it (slots,
   tracks, targeting, camera orders, avatar direction, voice slot).
6. Nothing about the model or its session is stored in the app database.

The contract is deliberately asymmetric: the app owns everything before and
after the call; the brain owns only the call.

## 3. Render paths / surfaces of the brain

| Surface | What it shows | Source |
| --- | --- | --- |
| Chat reply | plain text | `chatReply` |
| Canvas / placement reply | narration + slot edits + marks | `placeOverlay`, `drawFrame` |
| Live AI narration | one line per pass | `analyzeFrame`, `analyzeSection` |
| Avatar directive | line + spec + machine | `placeOverlay` response fields |
| Voice slot | words read aloud | `speakReply` (TTS is a separate privilege) |
| Wiring map (chat) | the ledger diagram | `map_doc` via `chatReply` `showMap` |
| Offer card | scenario + tool | `analyzeFrame` |

The brain produces text and JSON; every visible surface is the app's render.

## 4. Which copy is live

| Copy | Live? | Notes |
| --- | --- | --- |
| The model in the provider/service | yes | outside the app process |
| Adapter instance | yes | one per server process (`getSeam` caches) |
| OpenCode session | yes, ephemeral | one per pass, created and deleted |
| Prompt text in code | yes, default | the ledger can override guide text |
| `map_doc` row | yes, truth | seed is only the reset/default |
| Client map cache | yes, view | react-query copy |
| Chat conversation | yes, client-only | sent per request, max 8 turns |
| Region Q&A rows | yes, persisted | a server-side exception |
| Orb conversation | yes, memory-only | cleared on refresh |
| Stub replies | test only | `IR_STUB_AGENT=1`, never live |

No two copies compete to be "the brain": there is one model service, and the
app's copies are inputs (prompts, history, ledger) or caches.

## 5. Seams and invariants

- **Prompt/schema ownership stays app-side.** The brain returns JSON; the app
  validates it. A brain service never gets the DB, blobs, cartridges, terminal,
  or the instruction ledger.
- **The wiring map is the instruction ledger.** `*_GUIDE` constants are
  defaults; the stored document's text and wires decide what a pass loads. A
  detached brain must receive composed prompts, not read the map itself.
- **Per-session conversation memory.** Chat/ask history is client-held and
  never persisted server-side; region asks are the documented exception.
- **The agent runtime is not the brain.** OpenCode may also be the model
  transport, but the app never owns its process, tools, or sessions.
- **Honest failure.** Missing keys throw a named error; the stub is explicit;
  a schema mismatch raises `InferenceSchemaError`.
- **No secrets in the repo.** Model/service credentials come from env or the
  OpenCode credential store, never the client.

## 6. Findings, ranked

1. **Discovery couples the app to the harness runtime (highest for
   detachment).** `opencode.ts` spawns `opencode service status` and reads
   `~/.config/opencode/service.json`. That is a CLI + filesystem dependency in
   the app process, even though `OPENCODE_SERVICE_URL` already exists as an
   override.
2. **Configuration is read once.** `getSeam()` caches `process.env`; changing
   brain settings needs a server restart. Fine today, but a detached brain
   should be a runtime URL, not a startup capture.
3. **The instruction ledger has three representations:** DB row, seed
   constants, and the client cache. They are reconciled by design, but a
   detached brain must never become a fourth copy that reads stale guides.
4. **Conversation persistence is inconsistent by surface:** chat/ask history is
  client-only, region Q&A writes rows, the orb keeps its own capped memory.
   That is a product shape, not a bug, but a brain split must not accidentally
   centralize chat history server-side.
5. **Session-per-pass is cheap but chatty:** each pass creates and deletes an
   OpenCode session. Moving the transport into a brain service would move that
   lifecycle too.
6. **The fallback chain is a live policy in the adapter** (primary model, then
   `LLM_FALLBACK_MODELS`, with `opencode/` targets routed to the local
   service). It is part of the brain's behavior and must be documented with
   whatever service owns it.

## 7. Smallest slice

**Slice A (recommended): a pure-HTTP brain endpoint.**

- Require an explicit endpoint (`BRAIN_URL`, falling back to
  `OPENCODE_SERVICE_URL`) and a token (`BRAIN_TOKEN`, falling back to the
  existing service config read **outside** the app, or an env password).
- Remove the `execFile("opencode", ["service", "status"])` discovery and the
  direct `service.json` read from the request path.
- Exit check: with only the URL and token set, a pass completes; with neither,
  the adapter fails with a clear message naming the env vars (no CLI call).
- This keeps the prompts, schemas, ledger, and history exactly where they are
  and makes the brain piece addressable like any other detached service. It
  also matches the roadmap's supervisor direction: a supervised brain is a
  process behind a URL the shell can start, health-check, and swap.

**Slice B (later): a brain service process.** Wrap the existing adapter in a
tiny loopback HTTP service speaking the same `complete` contract, and point
`BRAIN_URL` at it. The app then has zero model-transport code.

**Not a slice:** moving prompt composition, the wiring-map ledger, or the
conversation history into the brain service. Those are the app's half of the
contract and the reason the brain stays replaceable.

## 8. What must not change

The 45 action names and schemas; prompt and schema ownership in the app; the
wiring-map ledger contract; per-session client-held chat memory; honest
failure (no invented replies, stub only under `IR_STUB_AGENT=1`); the app
never owning the agent runtime; keys only server-side.

## 9. Verification plan for Slice A

1. Temp env with only `BRAIN_URL` + `BRAIN_TOKEN` against the running OpenCode
   service; run one chat pass and one schema-bearing pass (placement).
2. Unset both: assert a clear error naming the env vars and no child process.
3. Confirm no `opencode` spawn and no `service.json` read on the request path
   (strace or a logged wrapper in a temp test).
4. Re-run the wiring-map edit test: edit a guide in `map_doc`, assert the next
   pass uses it (the ledger is still app-side).
5. `bun run typecheck`, `bun run build`, `scripts/privacy-check.sh`.
